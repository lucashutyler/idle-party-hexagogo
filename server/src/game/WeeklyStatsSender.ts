import { WEEKLY_AWAY_DAYS, guildWeekEnd, weekSummaryText } from '@idle-party-rpg/shared';
import type { PlayerSession } from './PlayerSession.js';
import type { NotificationService } from './social/NotificationService.js';

const WEEKLY_EVENT = 'weekly_stats';
const DAY_MS = 24 * 60 * 60_000;
const PASS_EVERY_MS = 60_000;
/** After this long a summary goes out without what holds it back: to the bell in quiet hours, and without email when there is no room. */
const LATE_AFTER_MS = 3 * DAY_MS;

export const WEEKLY_PER_PASS = 20;
/** Of the day's notification emails, how many may have gone out before weekly ones wait. */
export const WEEKLY_EMAIL_SHARE = 0.5;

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
  withoutEmail: boolean;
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
    const unmailed = outgoing.filter(({ withoutEmail }) => withoutEmail).length;
    if (unmailed > 0) console.warn(`[WeeklyStatsSender] ${unmailed} weekly summaries go out without an email, because there was no room under the email limits for days. See NOTIFICATION_EMAILS_PER_DAY.`);
  }

  private choose(now: number): Outgoing[] {
    const outgoing: Outgoing[] = [];
    let emailsPlanned = 0;
    for (const session of this.deps.sessions.values()) {
      const { username, weekStats } = session;
      weekStats.roll(now);
      const week = weekStats.readyWeek;
      if (!week || outgoing.length >= WEEKLY_PER_PASS || this.deps.isBeingSuspended(username)) continue;
      const { state, heldBy, sendsEmail } = this.deps.notify.readiness(username, WEEKLY_EVENT, { emailShare: WEEKLY_EMAIL_SHARE, emailsPlanned });
      if (state === 'off' || now - this.deps.lastSeenAt(username) > WEEKLY_AWAY_DAYS * DAY_MS) {
        weekStats.dropReady();
        continue;
      }
      const isLate = now - guildWeekEnd(week.weekStart) > LATE_AFTER_MS;
      if (state === 'wait' && !isLate) continue;
      if (sendsEmail) emailsPlanned++;
      outgoing.push({ session, withoutEmail: heldBy === 'email_limit' });
    }
    return outgoing;
  }

  private send({ session, withoutEmail }: Outgoing): void {
    const week = session.weekStats.takeForSending();
    const body = week && weekSummaryText(week);
    const { username } = session;
    if (!body || this.deps.sessions.get(username) !== session || this.deps.isBeingSuspended(username)) return;
    this.deps.notify.notify(username, WEEKLY_EVENT, { title: 'Your week', body, ...(withoutEmail ? { onlyChannels: ['in_app', 'browser_push'] } : {}) });
  }
}
