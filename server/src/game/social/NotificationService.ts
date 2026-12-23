import { randomUUID } from 'crypto';
import { DIGEST_PERIOD_MS, OUTBOUND_CHANNELS, enabledChannels, getNotificationEventDefinition, isQuietAt } from '@idle-party-rpg/shared';
import { SlidingWindowLimiter } from '../../RateLimiter.js';
import { renameInListKey, renameMapKey, renamed } from '../UsernameKeyed.js';
import type { DigestCadence, NotificationChannel, NotificationEntry, NotificationEventDefinition, NotificationPreferences, OutboundChannel } from '@idle-party-rpg/shared';
import { NotificationOutbox, isMetered } from './NotificationOutbox.js';
import type { MeteredChannel, WaitingDigest } from './OutboxStore.js';
import { digestText, outsideBody } from './OutsideText.js';
import type { DigestText } from './OutsideText.js';

export interface NotificationDeliveryContext {
  username: string;
  entry: NotificationEntry;
  /** Keep the entry but show no live toast: the player has this event off in-app. */
  inboxOnly?: true;
  /** When the news is out of date (epoch ms), and a push that hasn't arrived should not. */
  expiresAt?: number;
}

/** Add a new delivery avenue (SMS, ...) by implementing this — no dispatcher changes needed. */
export interface NotificationChannelDriver {
  readonly channel: NotificationChannel;
  deliver(ctx: NotificationDeliveryContext): void | Promise<void>;
  /** False when this server has no way to use the channel. Absent means always true. */
  isSetUp?(): boolean;
  /** False when nothing sent now could arrive, such as to an address that bounced. Absent means always true. */
  canReach?(username: string): boolean;
  /** Sends several notifications as one. */
  deliverDigest?(username: string, digest: DigestText): Promise<void>;
}

export interface NotifyVars {
  title: string;
  body: string;
  payload?: Record<string, unknown>;
  /** The entry's id, when one notification goes out in more than one call. */
  entryId?: string;
  /** Of the channels the player has on, use only these. */
  onlyChannels?: readonly NotificationChannel[];
  /** The player already got this in-app, so quiet hours must not add it to the inbox again. */
  inInbox?: boolean;
  /** See `NotificationDeliveryContext.expiresAt`. */
  expiresAt?: number;
  /** The body where it is read later, after `body` stopped being true: in a summary, or in the inbox when quiet hours sent it only there. */
  summaryBody?: string;
}

/** Whether news that can wait should go out now. */
export interface NotificationReadiness {
  /** `off`: no channel the player has on can reach them. */
  state: 'off' | 'wait' | 'go';
  /** Why to wait. */
  heldBy?: 'quiet_hours' | 'send_limit';
  /** It would go out now as a message of its own on these. */
  sendsOn?: MeteredChannel[];
  /** On these it would, but there is no room under their limits. */
  noRoomOn?: MeteredChannel[];
}

/** Keys here are `[username, eventKey, dedupeKey?]`, and a dedupe key can be a username. */
const NAME_PARTS = [0, 2];

/** Skips delivery when this recipient got the same event with the same `dedupeKey` within the last `withinMs`. */
export interface NotifyDedupe {
  dedupeKey: string;
  withinMs: number;
}

/** How long a repeat of these from the same sender stays quiet. The request or invite itself still goes through. */
export const FRIEND_REQUEST_NOTICE_WINDOW_MS = 10 * 60_000;
export const PARTY_INVITE_NOTICE_WINDOW_MS = 2 * 60_000;
export const GUILD_INVITE_NOTICE_WINDOW_MS = 10 * 60_000;
export const GUILD_APPLICATION_NOTICE_WINDOW_MS = 10 * 60_000;
export const GUILD_ALLIANCE_NOTICE_WINDOW_MS = 10 * 60_000;

/** How long more mentions by the same player stay quiet. */
export const MENTION_NOTICE_WINDOW_MS = 2 * 60_000;
export const TRADE_NOTICE_WINDOW_MS = 2 * 60_000;

/** Per player and event. In-app entries have no limit. See docs/architecture/notifications.md → Outbound limits. */
export const OUTBOUND_LIMITS = {
  browser_push: { limit: 5, windowMs: 10 * 60_000 },
  email: { limit: 3, windowMs: 60 * 60_000 },
  discord: { limit: 3, windowMs: 60 * 60_000 },
} as const;

/** World event news in any 24 hours, across all admins. General announcements, such as maintenance, don't count. */
export const WORLD_EVENTS_PER_DAY = 3;

const DEDUPE_PRUNE_EVERY_MS = 60_000;

/** Summaries sent in one pass, which runs every second. */
export const DIGESTS_PER_PASS = 5;
const QUIET_RECHECK_MS = 5 * 60_000;
const OVER_LIMIT_RECHECK_MS = 10 * 60_000;
const SAVE_FAILED_RECHECK_MS = 60_000;
const STOP_WAIT_MS = 5_000;

export interface NotificationServiceOptions {
  outbox?: NotificationOutbox;
  /** Whether the player has already seen what `entry` is about. */
  isRead?: (username: string, entry: NotificationEntry) => boolean;
}

function canReach(driver: NotificationChannelDriver | undefined, username: string): boolean {
  return driver !== undefined && (driver.canReach?.(username) ?? true);
}

/**
 * Central dispatcher — resolves a game event to its enabled channels for the
 * recipient, persists the inbox entry, and fans out to each channel's driver.
 * This is the only place that needs to know about the registry + preferences;
 * drivers stay ignorant of each other and of the calling game system.
 */
export class NotificationService {
  /** When each deduped key stops suppressing. In memory only. */
  private dedupeUntil = new Map<string, number>();
  private lastDedupePruneAt: number;
  private readonly outbound: Record<keyof typeof OUTBOUND_LIMITS, SlidingWindowLimiter>;
  /** Outbound messages held back since the last one that went out. */
  private heldBack = new Map<string, { count: number; until: number }>();
  private readonly outbox: NotificationOutbox;
  private readonly isRead: (username: string, entry: NotificationEntry) => boolean;
  private digestPass?: Promise<void>;
  /** Summaries out of the outbox and on their way. */
  private claimed: WaitingDigest[] = [];
  /** Channels whose last summaries are still on their way, so a slow one doesn't hold up the others. */
  private readonly busyChannels = new Set<OutboundChannel>();
  /** Notifications sent at once that are still on their way. */
  private readonly deliveries = new Set<Promise<void>>();

  constructor(
    private getPreferences: (username: string) => NotificationPreferences | undefined,
    private drivers: NotificationChannelDriver[],
    private now: () => number = () => Date.now(),
    { outbox = new NotificationOutbox(now), isRead = () => false }: NotificationServiceOptions = {},
  ) {
    this.outbox = outbox;
    this.isRead = isRead;
    this.lastDedupePruneAt = now();
    const limiter = (channel: OutboundChannel) => new SlidingWindowLimiter(OUTBOUND_LIMITS[channel].limit, OUTBOUND_LIMITS[channel].windowMs, now);
    this.outbound = { browser_push: limiter('browser_push'), email: limiter('email'), discord: limiter('discord') };
  }

  notify(username: string, eventKey: string, vars: NotifyVars, dedupe?: NotifyDedupe): void {
    const def = getNotificationEventDefinition(eventKey);
    if (!def) {
      console.warn(`[NotificationService] Unknown eventKey "${eventKey}" — skipping`);
      return;
    }
    this.pruneIfDue(this.now());
    if (dedupe && this.isDuplicate(username, eventKey, dedupe)) return;

    const channels = this.channelsFor(username, def).filter(ch => vars.onlyChannels?.includes(ch) ?? true);
    if (channels.length === 0) return;

    const heldForQuiet = isQuietAt(this.getPreferences(username)?.quietHours, this.now());
    const inboxOnly = heldForQuiet && !channels.includes('in_app');
    const summarised = channels.filter(ch => ch !== 'in_app' && this.cadenceOf(username, ch) !== 'instant');
    const immediate = channels.filter(ch => !summarised.includes(ch));
    const heldInInbox: NotificationChannel[] = vars.inInbox ? [] : ['in_app'];
    const sending = heldForQuiet ? heldInInbox : immediate;

    const entry: NotificationEntry = {
      id: vars.entryId ?? randomUUID(),
      category: def.category,
      eventKey,
      title: vars.title,
      body: (inboxOnly ? vars.summaryBody : undefined) ?? vars.body,
      payload: vars.payload,
      createdAt: Date.now(),
      readAt: null,
    };

    for (const channel of sending) {
      const driver = this.driverFor(channel);
      if (!driver) continue;
      const outgoing = this.withinLimit(username, channel, entry);
      if (!outgoing) continue;
      try {
        this.track(driver.deliver({ username, entry: outgoing, ...(inboxOnly ? { inboxOnly } : {}), ...(vars.expiresAt !== undefined ? { expiresAt: vars.expiresAt } : {}) }), username, channel);
      } catch (err) {
        console.error(`[NotificationService] driver "${channel}" failed for ${username}:`, err);
      }
    }
    if (def.fleeting) return;
    for (const channel of summarised) this.addToDigest(username, channel, vars.summaryBody === undefined ? entry : { ...entry, body: vars.summaryBody });
  }

  /** Sends the summaries that are due. Overlapping calls share one pass. */
  flushDigests(): Promise<void> {
    this.digestPass ??= this.runDigestPass().finally(() => { this.digestPass = undefined; });
    return this.digestPass;
  }

  /** Lets what is on its way finish, within reason, and writes down what still waits. */
  async stopDigests(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise<void>(resolve => { timer = setTimeout(resolve, STOP_WAIT_MS); });
    const underway = async (): Promise<void> => {
      await this.digestPass?.catch(() => {});
      await Promise.all(this.deliveries);
    };
    await Promise.race([underway(), enough]);
    clearTimeout(timer);
    await this.outbox.save();
  }

  /** Whether `username` gets this event on `channel`. */
  reaches(username: string, eventKey: string, channel: NotificationChannel): boolean {
    const def = getNotificationEventDefinition(eventKey);
    return def !== undefined && this.channelsFor(username, def).includes(channel);
  }

  /** The ways out of the game that this server has set up. */
  channelsSetUp(): OutboundChannel[] {
    return OUTBOUND_CHANNELS.filter(channel => {
      const driver = this.driverFor(channel);
      return driver !== undefined && (driver.isSetUp?.() ?? true);
    });
  }

  /** Whether quiet hours now hold back a message that `username` gets at once for this event. */
  isHeldForQuiet(username: string, eventKey: string): boolean {
    return isQuietAt(this.getPreferences(username)?.quietHours, this.now())
      && OUTBOUND_CHANNELS.some(channel => this.cadenceOf(username, channel) === 'instant' && this.reaches(username, eventKey, channel));
  }

  /** Looks only: nothing is sent or counted. An email or Discord message of its own may use `share` of the day's limit, after `planned` others. */
  readiness(username: string, eventKey: string, { share, planned }: { share: number; planned: Readonly<Record<MeteredChannel, number>> }): NotificationReadiness {
    const def = getNotificationEventDefinition(eventKey);
    const channels = def ? this.channelsFor(username, def).filter(channel => canReach(this.driverFor(channel), username)) : [];
    if (channels.length === 0) return { state: 'off' };
    const atOnce = channels.filter(channel => channel !== 'in_app' && this.cadenceOf(username, channel) === 'instant');
    if (atOnce.length === 0) return { state: 'go' };
    if (isQuietAt(this.getPreferences(username)?.quietHours, this.now())) return { state: 'wait', heldBy: 'quiet_hours' };
    const metered = atOnce.filter(isMetered);
    const sendsOn = metered.filter(channel => this.outbox.hasRoom(channel, username, share, planned[channel]));
    const noRoomOn = metered.filter(channel => !sendsOn.includes(channel));
    return { state: noRoomOn.length > 0 ? 'wait' : 'go', ...(noRoomOn.length > 0 ? { heldBy: 'send_limit' } : {}), sendsOn, noRoomOn };
  }

  private track(delivery: void | Promise<void>, username: string, channel: NotificationChannel): void {
    if (!delivery) return;
    const settled: Promise<void> = delivery
      .catch(err => console.error(`[NotificationService] driver "${channel}" failed for ${username}:`, err))
      .finally(() => this.deliveries.delete(settled));
    this.deliveries.add(settled);
  }

  private driverFor(channel: NotificationChannel): NotificationChannelDriver | undefined {
    return this.drivers.find(d => d.channel === channel);
  }

  private cadenceOf(username: string, channel: NotificationChannel): DigestCadence {
    if (channel === 'in_app') return 'instant';
    return this.getPreferences(username)?.cadence?.[channel] ?? 'instant';
  }

  /** Chat text and payloads stay out: this is written to disk and leaves the game. */
  private addToDigest(username: string, channel: NotificationChannel, { payload: _payload, ...entry }: NotificationEntry): void {
    if (channel === 'in_app' || !canReach(this.driverFor(channel), username)) return;
    this.outbox.add(username, channel, { ...entry, body: outsideBody(entry) });
  }

  private async runDigestPass(): Promise<void> {
    const claimed: WaitingDigest[] = [];
    this.claimed = claimed;
    for (const digest of this.outbox.ready()) {
      if (claimed.length >= DIGESTS_PER_PASS) break;
      if (this.busyChannels.has(digest.channel)) continue;
      if (this.claimIfDue(digest)) claimed.push(digest);
    }
    if (claimed.length === 0) {
      await this.outbox.saveIfDue();
      return;
    }
    // Off the disk before anything is sent: a crash from here on loses a summary rather than sending it twice.
    try {
      await this.outbox.save();
    } catch (err) {
      for (const digest of claimed) {
        this.outbox.putBack(digest);
        this.outbox.hold(digest, SAVE_FAILED_RECHECK_MS);
        if (isMetered(digest.channel)) this.outbox.returnSend(digest.channel, digest.username);
      }
      throw err;
    }
    for (const channel of new Set(claimed.map(digest => digest.channel))) {
      this.busyChannels.add(channel);
      const sending = claimed.filter(digest => digest.channel === channel).map(digest => this.sendDigest(digest));
      const settled: Promise<void> = Promise.all(sending).then(() => {
        this.busyChannels.delete(channel);
        this.deliveries.delete(settled);
      });
      this.deliveries.add(settled);
    }
  }

  /** Takes a due summary out of the outbox, without what the player has read or turned off since. */
  private claimIfDue(digest: WaitingDigest): boolean {
    const { username, channel } = digest;
    if (this.now() - digest.since < DIGEST_PERIOD_MS[this.cadenceOf(username, channel)]) return false;
    const wanted = canReach(this.driverFor(channel), username)
      ? digest.entries.filter(entry => this.reaches(username, entry.eventKey, channel) && !this.isRead(username, entry))
      : [];
    if (wanted.length === 0) {
      this.outbox.remove(digest);
      return false;
    }
    if (isQuietAt(this.getPreferences(username)?.quietHours, this.now())) {
      this.outbox.hold(digest, QUIET_RECHECK_MS);
      return false;
    }
    if (isMetered(channel) && !this.outbox.takeSend(channel, username)) {
      this.outbox.hold(digest, OVER_LIMIT_RECHECK_MS);
      return false;
    }
    this.outbox.remove(digest);
    digest.entries = wanted;
    return true;
  }

  private async sendDigest({ username, channel, entries, missed }: WaitingDigest): Promise<void> {
    const driver = this.driverFor(channel);
    try {
      if (entries.length === 1 && missed === 0) await driver?.deliver({ username, entry: entries[0] });
      else await driver?.deliverDigest?.(username, digestText(entries, missed));
    } catch (err) {
      console.error(`[NotificationService] summary on "${channel}" failed for ${username}:`, err);
    }
  }

  private channelsFor(username: string, def: NotificationEventDefinition): NotificationChannel[] {
    return def.required ? def.defaultChannels : enabledChannels(def, this.getPreferences(username));
  }

  /** The entry to send, saying how many were held back before it, or null to hold this one back too. */
  private withinLimit(username: string, channel: NotificationChannel, entry: NotificationEntry): NotificationEntry | null {
    if (channel === 'in_app') return entry;
    if (!canReach(this.driverFor(channel), username)) return null;
    const key = JSON.stringify([username, entry.eventKey]);
    const heldKey = `${channel}:${key}`;
    const held = this.heldBack.get(heldKey)?.count ?? 0;
    const allowed = this.outbound[channel].allows(key) && (!isMetered(channel) || this.outbox.takeSend(channel, username));
    if (!allowed) {
      this.heldBack.set(heldKey, { count: held + 1, until: this.now() + 2 * OUTBOUND_LIMITS[channel].windowMs });
      return null;
    }
    this.outbound[channel].tryTake(key);
    this.heldBack.delete(heldKey);
    return held === 0 ? entry : { ...entry, title: `${entry.title} (and ${held} more)` };
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const digest of this.claimed) digest.username = renamed(digest.username, oldUsername, newUsername);
    const newKey = (key: string): string => renameInListKey(key, NAME_PARTS, oldUsername, newUsername);
    for (const limiter of Object.values(this.outbound)) limiter.rekey(newKey);
    for (const key of [...this.dedupeUntil.keys()]) renameMapKey(this.dedupeUntil, key, newKey(key));
    for (const key of [...this.heldBack.keys()]) {
      const listAt = key.indexOf(':') + 1;
      renameMapKey(this.heldBack, key, key.slice(0, listAt) + newKey(key.slice(listAt)));
    }
  }

  get dedupeKeyCount(): number {
    return this.dedupeUntil.size;
  }

  /** Records a call that isn't a duplicate, so the window runs from the last delivered one. */
  private isDuplicate(username: string, eventKey: string, { dedupeKey, withinMs }: NotifyDedupe): boolean {
    const now = this.now();
    const key = JSON.stringify([username, eventKey, dedupeKey]);
    const until = this.dedupeUntil.get(key);
    if (until !== undefined && now < until) return true;
    this.dedupeUntil.set(key, now + withinMs);
    return false;
  }

  private pruneIfDue(now: number): void {
    if (now - this.lastDedupePruneAt < DEDUPE_PRUNE_EVERY_MS) return;
    this.lastDedupePruneAt = now;
    for (const limiter of Object.values(this.outbound)) limiter.prune();
    for (const [key, held] of this.heldBack) {
      if (held.until <= now) this.heldBack.delete(key);
    }
    for (const [key, until] of this.dedupeUntil) {
      if (until <= now) this.dedupeUntil.delete(key);
    }
  }
}
