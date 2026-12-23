import { ALL_NOTIFICATION_CHANNELS, bossNoticeId, bossRisesText, bossTimeInSummary } from '@idle-party-rpg/shared';
import type { BossNotice } from './BossSchedules.js';
import type { PlayerSession } from './PlayerSession.js';
import { WORLD_EVENTS_PER_DAY } from './social/NotificationService.js';
import type { NotificationService } from './social/NotificationService.js';

const BOSS_EVENT = 'boss_rising';
const WORLD_EVENT_NEWS = 'world_announcement';
const MINUTE_MS = 60_000;

const noticeIdOf = ({ schedule, startsAt }: BossNotice): string => bossNoticeId({ id: schedule.id, startsAt });

interface BossNoticeDeps {
  sessions: ReadonlyMap<string, PlayerSession>;
  notify: Pick<NotificationService, 'notify' | 'reaches' | 'isHeldForQuiet'>;
  /** Puts every session's save on disk. */
  save: () => Promise<void>;
}

/** Notifications that a timed boss is about to rise. See docs/architecture/notifications.md → Timed bosses. */
export class BossNotices {
  /** World event news sent to everyone in the last 24 hours, which shares its limit with these. */
  worldEventNews: () => number = () => 0;
  private due: BossNotice[] = [];

  constructor(private readonly deps: BossNoticeDeps) {}

  add(notice: BossNotice): void {
    this.due.push(notice);
  }

  /** Sends what is due. On disk first: a crash from here on loses a notice rather than sending it twice. */
  async send(): Promise<void> {
    const due = this.due;
    this.due = [];
    const outgoing = due.flatMap(notice => this.recipientsOf(notice).map(session => ({ notice, session })));
    if (outgoing.length === 0) return;
    try {
      await this.deps.save();
    } catch (err) {
      for (const { notice, session } of outgoing) session.forgetBossNotice(noticeIdOf(notice));
      throw err;
    }
    for (const { notice, session } of outgoing) {
      if (this.deps.sessions.get(session.username) === session) this.tell(session.username, notice);
    }
  }

  private recipientsOf(notice: BossNotice): PlayerSession[] {
    const { schedule, startsAt, minutes } = notice;
    const id = noticeIdOf(notice);
    // When it was due, not when this tick ran: a daily boss is then always a whole day after its last notice.
    const at = startsAt - minutes * MINUTE_MS;
    const news = this.worldEventNews();
    return [...this.deps.sessions.values()].filter(session =>
      session.isTileIdUnlocked(schedule.tileId)
      && this.wants(session.username, BOSS_EVENT)
      && session.takeBossNotice(id, { at, ...(this.deps.notify.isHeldForQuiet(session.username, BOSS_EVENT) ? { held: true } : {}) }, WORLD_EVENTS_PER_DAY - (this.wants(session.username, WORLD_EVENT_NEWS) ? news : 0)));
  }

  private wants(username: string, eventKey: string): boolean {
    return ALL_NOTIFICATION_CHANNELS.some(channel => this.deps.notify.reaches(username, eventKey, channel));
  }

  private tell(username: string, notice: BossNotice): void {
    const { schedule, startsAt, roomName, minutes } = notice;
    this.deps.notify.notify(username, BOSS_EVENT, {
      title: 'Timed boss',
      body: bossRisesText(schedule.name, roomName, minutes),
      summaryBody: bossTimeInSummary(schedule.name, roomName, startsAt),
      entryId: noticeIdOf(notice),
      expiresAt: startsAt,
      payload: { roomId: schedule.tileId },
    });
  }
}
