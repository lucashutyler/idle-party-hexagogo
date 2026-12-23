import { ALL_NOTIFICATION_CHANNELS, bossNoticeId, bossRisesText, bossTimeInSummary } from '@idle-party-rpg/shared';
import type { BossNotice } from './BossSchedules.js';
import type { PlayerSession } from './PlayerSession.js';
import { WORLD_EVENTS_PER_DAY } from './social/NotificationService.js';
import type { NotificationService } from './social/NotificationService.js';

const BOSS_EVENT = 'boss_rising';
const WORLD_EVENT_NEWS = 'world_announcement';

interface BossNoticeDeps {
  sessions: ReadonlyMap<string, PlayerSession>;
  notify: Pick<NotificationService, 'notify' | 'reaches'>;
  /** Puts every session's save on disk. */
  save: () => Promise<void>;
}

/** Notifications that a timed boss is about to rise. See docs/architecture/notifications.md → Timed bosses. */
export class BossNotices {
  /** World event news sent in the last 24 hours, which shares its limit with these. */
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
    await this.deps.save();
    for (const { notice, session } of outgoing) {
      if (this.deps.sessions.get(session.username) === session) this.tell(session.username, notice);
    }
  }

  private recipientsOf({ schedule, startsAt }: BossNotice): PlayerSession[] {
    const id = bossNoticeId({ id: schedule.id, startsAt });
    const news = this.worldEventNews();
    return [...this.deps.sessions.values()].filter(session =>
      session.isTileIdUnlocked(schedule.tileId)
      && this.wants(session.username, BOSS_EVENT)
      && session.takeBossNotice(id, WORLD_EVENTS_PER_DAY - (this.wants(session.username, WORLD_EVENT_NEWS) ? news : 0)));
  }

  private wants(username: string, eventKey: string): boolean {
    return ALL_NOTIFICATION_CHANNELS.some(channel => this.deps.notify.reaches(username, eventKey, channel));
  }

  private tell(username: string, { schedule, startsAt, roomName, minutes }: BossNotice): void {
    this.deps.notify.notify(username, BOSS_EVENT, {
      title: 'Timed boss',
      body: bossRisesText(schedule.name, roomName, minutes),
      summaryBody: bossTimeInSummary(schedule.name, roomName, startsAt),
      entryId: bossNoticeId({ id: schedule.id, startsAt }),
      expiresAt: startsAt,
      payload: { roomId: schedule.tileId },
    });
  }
}
