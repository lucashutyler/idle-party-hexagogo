import { ALL_NOTIFICATION_CHANNELS, WEEKLY_AWAY_DAYS, guildWeekEnd, weekSummaryText } from '@idle-party-rpg/shared';
import type { NotificationChannel } from '@idle-party-rpg/shared';
import type { PlayerSession } from './PlayerSession.js';
import type { NotificationService } from './social/NotificationService.js';
import type { MeteredChannel } from './social/OutboxStore.js';

const WEEKLY_EVENT = 'weekly_stats';
const DAY_MS = 24 * 60 * 60_000;
const PASS_EVERY_MS = 60_000;
/** After this long a summary goes out without what holds it back: to the bell in quiet hours, and without the channels that have no room. */
const LATE_AFTER_MS = 3 * DAY_MS;

export const WEEKLY_PER_PASS = 20;
/** Of the day's notification emails, and of its Discord messages, how many may have gone out before weekly ones wait. */
export const WEEKLY_SEND_SHARE = 0.5;

interface WeeklyStatsSenderDeps {
  sessions: ReadonlyMap<string, PlayerSession>;
  notify: Pick<NotificationService, 'notify' | 'readiness'>;
  /** Puts every session's save on disk. */
  save: () => Promise<void>;
  /** When the player was last in the game (epoch ms). */
  lastSeenAt: (username: string) => number;
  isBeingSuspended: (username: string) => boolean;
  now?: () => number;
}

interface Outgoing {
  session: PlayerSession;
  /** No room under their limits. */
  without: readonly NotificationChannel[];
}

/** Sends each player last week's totals, once. See docs/architecture/notifications.md → Weekly summary. */
export class WeeklyStatsSender {
  private lastPassAt = -Infinity;
  private pass?: Promise<void>;
  private stopped = false;
  private readonly now: () => number;

  constructor(private readonly deps: WeeklyStatsSenderDeps) {
    this.now = deps.now ?? Date.now;
  }

  tick(): Promise<void> {
    if (this.pass) return this.pass;
    if (this.stopped) return Promise.resolve();
    const now = this.now();
    if (Math.abs(now - this.lastPassAt) < PASS_EVERY_MS) return Promise.resolve();
    this.lastPassAt = now;
    this.pass = this.run(now).finally(() => { this.pass = undefined; });
    return this.pass;
  }

  /** Lets a pass in flight finish, so that the last save has what it told players or put back, and starts no more. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.pass?.catch(() => {});
  }

  /** On disk first: a crash from here on loses a summary rather than sending it twice. */
  private async run(now: number): Promise<void> {
    const outgoing = this.choose(now);
    if (outgoing.length === 0) return;
    for (const { session } of outgoing) session.weekStats.take();
    try {
      await this.deps.save();
    } catch (err) {
      for (const { session } of outgoing) session.weekStats.putBack(this.now());
      throw err;
    }
    for (const next of outgoing) this.send(next);
    const cut = outgoing.filter(({ without }) => without.length > 0).length;
    if (cut > 0) console.warn(`[WeeklyStatsSender] ${cut} weekly summaries go out without an email or Discord message, because there was no room under the limits for days. See NOTIFICATION_EMAILS_PER_DAY and DISCORD_MESSAGES_PER_DAY.`);
  }

  private choose(now: number): Outgoing[] {
    const outgoing: Outgoing[] = [];
    const planned: Record<MeteredChannel, number> = { email: 0, discord: 0 };
    for (const session of this.deps.sessions.values()) {
      const { username, weekStats } = session;
      weekStats.roll(now);
      const week = weekStats.readyWeek;
      if (!week || outgoing.length >= WEEKLY_PER_PASS || this.deps.isBeingSuspended(username)) continue;
      const { state, sendsOn = [], noRoomOn = [] } = this.deps.notify.readiness(username, WEEKLY_EVENT, { share: WEEKLY_SEND_SHARE, planned });
      if (state === 'off' || now - this.deps.lastSeenAt(username) > WEEKLY_AWAY_DAYS * DAY_MS) {
        weekStats.dropReady();
        continue;
      }
      const isLate = now - guildWeekEnd(week.weekStart) > LATE_AFTER_MS;
      if (state === 'wait' && !isLate) continue;
      for (const channel of sendsOn) planned[channel]++;
      outgoing.push({ session, without: noRoomOn });
    }
    return outgoing;
  }

  private send({ session, without }: Outgoing): void {
    const week = session.weekStats.takeForSending();
    const body = week && weekSummaryText(week);
    const { username } = session;
    if (!body || this.deps.sessions.get(username) !== session || this.deps.isBeingSuspended(username)) return;
    this.deps.notify.notify(username, WEEKLY_EVENT, { title: 'Your week', body, onlyChannels: ALL_NOTIFICATION_CHANNELS.filter(channel => !without.includes(channel)) });
  }
}
