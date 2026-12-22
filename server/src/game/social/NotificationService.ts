import { randomUUID } from 'crypto';
import { getNotificationEventDefinition, isQuietAt } from '@idle-party-rpg/shared';
import { SlidingWindowLimiter } from '../../RateLimiter.js';
import type { NotificationChannel, NotificationEntry, NotificationEventDefinition, NotificationPreferences } from '@idle-party-rpg/shared';

export interface NotificationDeliveryContext {
  username: string;
  entry: NotificationEntry;
  /** Keep the entry but show no live toast: the player has this event off in-app. */
  inboxOnly?: true;
}

/** Add a new delivery avenue (SMS, Discord, ...) by implementing this — no dispatcher changes needed. */
export interface NotificationChannelDriver {
  readonly channel: NotificationChannel;
  deliver(ctx: NotificationDeliveryContext): void | Promise<void>;
}

export interface NotifyVars {
  title: string;
  body: string;
  payload?: Record<string, unknown>;
  /** Of the channels the player has on, use only these. */
  onlyChannels?: readonly NotificationChannel[];
  /** The player already got this in-app, so quiet hours must not add it to the inbox again. */
  inInbox?: boolean;
}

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

/** How long more mentions by the same player stay quiet. */
export const MENTION_NOTICE_WINDOW_MS = 2 * 60_000;
export const TRADE_NOTICE_WINDOW_MS = 2 * 60_000;

/** Per player and event. In-app entries have no limit. See docs/architecture/notifications.md → Outbound limits. */
export const OUTBOUND_LIMITS = {
  browser_push: { limit: 5, windowMs: 10 * 60_000 },
  email: { limit: 3, windowMs: 60 * 60_000 },
} as const;

const DEDUPE_PRUNE_EVERY_MS = 60_000;

function resolveEnabledChannels(
  eventKey: string,
  defaultChannels: NotificationChannel[],
  prefs: NotificationPreferences | undefined,
): NotificationChannel[] {
  const configured = prefs?.events[eventKey] ?? defaultChannels;
  return configured.filter(ch => !prefs?.channelDisabled?.[ch]);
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
  /** Pushes and emails held back since the last one that went out. */
  private heldBack = new Map<string, { count: number; until: number }>();

  constructor(
    private getPreferences: (username: string) => NotificationPreferences | undefined,
    private drivers: NotificationChannelDriver[],
    private now: () => number = () => Date.now(),
  ) {
    this.lastDedupePruneAt = now();
    const { browser_push, email } = OUTBOUND_LIMITS;
    this.outbound = {
      browser_push: new SlidingWindowLimiter(browser_push.limit, browser_push.windowMs, now),
      email: new SlidingWindowLimiter(email.limit, email.windowMs, now),
    };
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
    if (heldForQuiet && vars.inInbox) return;
    const inboxOnly = heldForQuiet && !channels.includes('in_app');
    const sending: NotificationChannel[] = heldForQuiet ? ['in_app'] : channels;

    const entry: NotificationEntry = {
      id: randomUUID(),
      category: def.category,
      eventKey,
      title: vars.title,
      body: vars.body,
      payload: vars.payload,
      createdAt: Date.now(),
      readAt: null,
    };

    for (const channel of sending) {
      const driver = this.drivers.find(d => d.channel === channel);
      if (!driver) continue;
      const outgoing = this.withinLimit(username, channel, entry);
      if (!outgoing) continue;
      try {
        void driver.deliver({ username, entry: outgoing, ...(inboxOnly ? { inboxOnly } : {}) });
      } catch (err) {
        console.error(`[NotificationService] driver "${channel}" failed for ${username}:`, err);
      }
    }
  }

  /** Whether `username` gets this event on `channel`. */
  reaches(username: string, eventKey: string, channel: NotificationChannel): boolean {
    const def = getNotificationEventDefinition(eventKey);
    return def !== undefined && this.channelsFor(username, def).includes(channel);
  }

  private channelsFor(username: string, def: NotificationEventDefinition): NotificationChannel[] {
    return def.required ? def.defaultChannels : resolveEnabledChannels(def.eventKey, def.defaultChannels, this.getPreferences(username));
  }

  /** The entry to send, saying how many were held back before it, or null to hold this one back too. */
  private withinLimit(username: string, channel: NotificationChannel, entry: NotificationEntry): NotificationEntry | null {
    if (channel === 'in_app') return entry;
    const key = JSON.stringify([username, entry.eventKey]);
    const heldKey = `${channel}:${key}`;
    const held = this.heldBack.get(heldKey)?.count ?? 0;
    if (!this.outbound[channel].tryTake(key)) {
      this.heldBack.set(heldKey, { count: held + 1, until: this.now() + 2 * OUTBOUND_LIMITS[channel].windowMs });
      return null;
    }
    this.heldBack.delete(heldKey);
    return held === 0 ? entry : { ...entry, title: `${entry.title} (and ${held} more)` };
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
    this.outbound.browser_push.prune();
    this.outbound.email.prune();
    for (const [key, held] of this.heldBack) {
      if (held.until <= now) this.heldBack.delete(key);
    }
    for (const [key, until] of this.dedupeUntil) {
      if (until <= now) this.dedupeUntil.delete(key);
    }
  }
}
