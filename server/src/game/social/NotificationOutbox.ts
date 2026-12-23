import type { NotificationChannel, NotificationEntry, OutboundChannel } from '@idle-party-rpg/shared';
import { renameMapKey } from '../UsernameKeyed.js';
import type { MeteredChannel, OutboxState, OutboxStore, SentMessage, WaitingDigest } from './OutboxStore.js';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const SAVE_EVERY_MS = 5_000;

export const MAX_WAITING_ENTRIES = 100;
/** Per player and metered channel, over every kind of event. Sign-in emails are never counted. */
export const SENDS_PER_PLAYER = { hour: 5, day: 24 };

const METERED: Readonly<Record<MeteredChannel, { what: string; setting: string }>> = {
  email: { what: 'notification emails', setting: 'NOTIFICATION_EMAILS_PER_DAY' },
  discord: { what: 'Discord messages', setting: 'DISCORD_MESSAGES_PER_DAY' },
};

export type DailyLimits = Readonly<Record<MeteredChannel, () => number>>;

export function isMetered(channel: NotificationChannel): channel is MeteredChannel {
  return channel in METERED;
}

/** What is waiting for the next summary, and how many emails and Discord messages went out. See docs/architecture/notifications.md → Summaries. */
export class NotificationOutbox {
  private readonly waiting = new Map<string, WaitingDigest>();
  /** Summaries that were due but have to wait, by when to look again. In memory only. */
  private readonly heldUntil = new Map<string, number>();
  private readonly sent: Record<MeteredChannel, SentMessage[]> = { email: [], discord: [] };
  private store?: OutboxStore;
  private changed = false;
  private savedAt = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private readonly dailyLimitLoggedAt: Partial<Record<MeteredChannel, number>> = {};

  constructor(
    private readonly now: () => number = Date.now,
    private readonly perDay: DailyLimits = { email: () => Infinity, discord: () => Infinity },
  ) {}

  /** Picks up what waited before a restart. Without this nothing is written to disk. */
  async open(store: OutboxStore): Promise<void> {
    const { waiting, emails, discord = [] } = await store.load();
    this.store = store;
    for (const digest of waiting) this.waiting.set(keyOf(digest), digest);
    this.sent.email = emails;
    this.sent.discord = discord;
  }

  add(username: string, channel: OutboundChannel, entry: NotificationEntry): void {
    const key = keyOf({ username, channel });
    const digest = this.waiting.get(key) ?? { username, channel, since: this.now(), entries: [], missed: 0 };
    digest.entries.push(entry);
    trim(digest);
    this.waiting.set(key, digest);
    this.changed = true;
  }

  /** Leaves out what the player has read or removed in the game; every entry when no ids are given. */
  forget(username: string, ids?: ReadonlySet<string>): void {
    for (const [key, digest] of this.waiting) {
      if (digest.username !== username) continue;
      const left = ids ? digest.entries.filter(entry => !ids.has(entry.id)) : [];
      if (left.length === digest.entries.length) continue;
      this.changed = true;
      if (left.length === 0) this.waiting.delete(key);
      else digest.entries = left;
    }
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const [key, digest] of [...this.waiting]) {
      if (digest.username !== oldUsername) continue;
      digest.username = newUsername;
      renameMapKey(this.waiting, key, keyOf(digest));
      renameMapKey(this.heldUntil, key, keyOf(digest));
      this.changed = true;
    }
    for (const sent of [...this.sent.email, ...this.sent.discord]) {
      if (sent.username !== oldUsername) continue;
      sent.username = newUsername;
      this.changed = true;
    }
  }

  /** Every waiting summary that isn't being held. */
  ready(): WaitingDigest[] {
    const now = this.now();
    return [...this.waiting].filter(([key]) => (this.heldUntil.get(key) ?? 0) <= now).map(([, digest]) => digest);
  }

  hold(digest: WaitingDigest, ms: number): void {
    this.heldUntil.set(keyOf(digest), this.now() + ms);
  }

  remove(digest: WaitingDigest): void {
    this.waiting.delete(keyOf(digest));
    this.heldUntil.delete(keyOf(digest));
    this.changed = true;
  }

  /** Puts back a removed summary, in front of whatever came in since. */
  putBack(digest: WaitingDigest): void {
    const newer = this.waiting.get(keyOf(digest));
    const merged = { ...digest, entries: [...digest.entries, ...(newer?.entries ?? [])], missed: digest.missed + (newer?.missed ?? 0) };
    trim(merged);
    this.waiting.set(keyOf(digest), merged);
    this.changed = true;
  }

  /** Counts one message to `username` on `channel`, or returns false when a limit is reached. */
  takeSend(channel: MeteredChannel, username: string): boolean {
    const now = this.now();
    this.sent[channel] = this.sent[channel].filter(sent => sent.at > now - DAY_MS);
    if (this.sent[channel].length >= this.perDay[channel]()) {
      this.logDailyLimit(channel, now);
      return false;
    }
    if (!this.hasOwnRoom(channel, username, now)) return false;
    this.sent[channel].push({ username, at: now });
    this.changed = true;
    return true;
  }

  /** Whether a message to `username` would go out with `planned` others before it, using only `share` of the day's limit. Counts nothing. */
  hasRoom(channel: MeteredChannel, username: string, share: number, planned: number): boolean {
    const now = this.now();
    const sentToday = this.sent[channel].filter(sent => sent.at > now - DAY_MS).length;
    return sentToday + planned < this.perDay[channel]() * share && this.hasOwnRoom(channel, username, now);
  }

  returnSend(channel: MeteredChannel, username: string): void {
    const last = this.sent[channel].filter(sent => sent.username === username).pop();
    this.sent[channel] = this.sent[channel].filter(sent => sent !== last);
  }

  /** Resolves once everything up to now is on disk, and rejects when it couldn't be written. */
  save(): Promise<void> {
    const write = async (): Promise<void> => {
      if (!this.store || !this.changed) return;
      this.changed = false;
      this.savedAt = this.now();
      try {
        await this.store.save(this.snapshot());
      } catch (err) {
        this.changed = true;
        throw err;
      }
    };
    this.saveQueue = this.saveQueue.then(write, write);
    return this.saveQueue;
  }

  async saveIfDue(): Promise<void> {
    if (this.changed && this.now() - this.savedAt >= SAVE_EVERY_MS) await this.save();
  }

  private hasOwnRoom(channel: MeteredChannel, username: string, now: number): boolean {
    const own = this.sent[channel].filter(sent => sent.username === username && sent.at > now - DAY_MS);
    return own.length < SENDS_PER_PLAYER.day && own.filter(sent => sent.at > now - HOUR_MS).length < SENDS_PER_PLAYER.hour;
  }

  private snapshot(): OutboxState {
    return { waiting: [...this.waiting.values()], emails: this.sent.email, discord: this.sent.discord };
  }

  private logDailyLimit(channel: MeteredChannel, now: number): void {
    if (now - (this.dailyLimitLoggedAt[channel] ?? -Infinity) < HOUR_MS) return;
    this.dailyLimitLoggedAt[channel] = now;
    const { what, setting } = METERED[channel];
    console.warn(`[NotificationOutbox] ${this.sent[channel].length} ${what} went out in the last day, which is the limit. Raise it with ${setting}.`);
  }
}

function keyOf({ username, channel }: Pick<WaitingDigest, 'username' | 'channel'>): string {
  return `${channel}:${username}`;
}

function trim(digest: WaitingDigest): void {
  const over = digest.entries.length - MAX_WAITING_ENTRIES;
  if (over <= 0) return;
  digest.entries = digest.entries.slice(over);
  digest.missed += over;
}
