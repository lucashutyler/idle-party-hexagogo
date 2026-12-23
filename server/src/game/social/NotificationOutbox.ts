import type { NotificationEntry, OutboundChannel } from '@idle-party-rpg/shared';
import { renameMapKey } from '../UsernameKeyed.js';
import type { OutboxState, OutboxStore, SentEmail, WaitingDigest } from './OutboxStore.js';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const SAVE_EVERY_MS = 5_000;

export const MAX_WAITING_ENTRIES = 100;
/** Notification emails per player, over every kind of event. Sign-in emails are never counted. */
export const EMAILS_PER_PLAYER = { hour: 5, day: 24 };

/** What is waiting for the next summary, and how many emails went out. See docs/architecture/notifications.md → Summaries. */
export class NotificationOutbox {
  private readonly waiting = new Map<string, WaitingDigest>();
  /** Summaries that were due but have to wait, by when to look again. In memory only. */
  private readonly heldUntil = new Map<string, number>();
  private emails: SentEmail[] = [];
  private store?: OutboxStore;
  private changed = false;
  private savedAt = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private dailyLimitLoggedAt = -Infinity;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly emailsPerDay: () => number = () => Infinity,
  ) {}

  /** Picks up what waited before a restart. Without this nothing is written to disk. */
  async open(store: OutboxStore): Promise<void> {
    const { waiting, emails } = await store.load();
    this.store = store;
    for (const digest of waiting) this.waiting.set(keyOf(digest), digest);
    this.emails = emails;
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
    for (const sent of this.emails) {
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

  /** Counts one notification email to `username`, or returns false when a limit is reached. */
  takeEmail(username: string): boolean {
    const now = this.now();
    this.emails = this.emails.filter(sent => sent.at > now - DAY_MS);
    if (this.emails.length >= this.emailsPerDay()) {
      this.logDailyLimit(now);
      return false;
    }
    if (!this.hasOwnRoom(username, now)) return false;
    this.emails.push({ username, at: now });
    this.changed = true;
    return true;
  }

  /** Whether an email to `username` would go out with `planned` others before it, using only `share` of the day's limit. Counts nothing. */
  hasRoomForEmail(username: string, share: number, planned: number): boolean {
    const now = this.now();
    const sentToday = this.emails.filter(sent => sent.at > now - DAY_MS).length;
    return sentToday + planned < this.emailsPerDay() * share && this.hasOwnRoom(username, now);
  }

  returnEmail(username: string): void {
    const last = this.emails.filter(sent => sent.username === username).pop();
    this.emails = this.emails.filter(sent => sent !== last);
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

  private hasOwnRoom(username: string, now: number): boolean {
    const own = this.emails.filter(sent => sent.username === username && sent.at > now - DAY_MS);
    return own.length < EMAILS_PER_PLAYER.day && own.filter(sent => sent.at > now - HOUR_MS).length < EMAILS_PER_PLAYER.hour;
  }

  private snapshot(): OutboxState {
    return { waiting: [...this.waiting.values()], emails: this.emails };
  }

  private logDailyLimit(now: number): void {
    if (now - this.dailyLimitLoggedAt < HOUR_MS) return;
    this.dailyLimitLoggedAt = now;
    console.warn(`[NotificationOutbox] ${this.emails.length} notification emails went out in the last day, which is the limit. Raise it with NOTIFICATION_EMAILS_PER_DAY.`);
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
