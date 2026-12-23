import { announceMinutesOf, bossScheduleProblems, currentOccurrence, nextStart, shownAppearance } from '@idle-party-rpg/shared';
import type { BossSchedule, ClientBoss, EventOccurrence } from '@idle-party-rpg/shared';
import { bossPlaceProblems, bossWorldOf } from './BossContent.js';
import type { ContentStore } from './ContentStore.js';

type BossContent = Pick<ContentStore, 'contentEpoch' | 'getAllBossSchedules' | 'getWorld' | 'getTileById' | 'getTileType' | 'getEncounter' | 'getAllMonsters' | 'getItem'>;

/** One appearance that is up, with what it was scheduled as. */
export interface BossAppearance extends EventOccurrence {
  schedule: BossSchedule;
}

/** A boss whose rising is told now. */
export interface BossNotice {
  schedule: BossSchedule;
  startsAt: number;
  roomName: string;
  minutes: number;
}

interface PlacedBoss {
  schedule: BossSchedule;
  roomName: string;
}

interface Moment {
  epoch: number;
  second: number;
  active: BossAppearance[];
  shown: ClientBoss[];
}

const MINUTE_MS = 60_000;

/** Which timed bosses are up and which are about to be. See docs/architecture/content.md → Timed bosses. */
export class BossSchedules {
  /** Told once per appearance, when its announcement falls due while the server runs. */
  onAnnounce?: (notice: BossNotice) => void;
  private placed: { epoch: number; bosses: PlacedBoss[] } | null = null;
  private moment: Moment | null = null;
  private seen = '';
  private tickedAt: number | null = null;

  constructor(private readonly content: BossContent, private readonly now: () => number = Date.now) {}

  at(tileId: string): BossAppearance | null {
    return this.current().active.find(({ schedule }) => schedule.tileId === tileId) ?? null;
  }

  /** The ones up or announced, as players hear of them. */
  shown(): readonly ClientBoss[] {
    return this.current().shown;
  }

  /** True when players should hear of a change to `shown`. */
  tick(): boolean {
    this.announceDue();
    const { shown } = this.current();
    const seen = shown.length > 0 ? JSON.stringify(shown) : '';
    if (seen === this.seen) return false;
    this.seen = seen;
    return true;
  }

  private announceDue(): void {
    const now = this.now();
    const last = this.tickedAt;
    this.tickedAt = now;
    if (last === null) return;
    for (const { schedule, roomName } of this.fightable()) {
      const minutes = announceMinutesOf(schedule);
      const startsAt = minutes > 0 ? nextStart(schedule.schedule, now) : null;
      if (startsAt === null) continue;
      const dueAt = startsAt - minutes * MINUTE_MS;
      if (last < dueAt && dueAt <= now) this.onAnnounce?.({ schedule, startsAt, roomName, minutes });
    }
  }

  /** A deploy of an old version can leave a boss with no room or encounter. That one never rises. */
  private fightable(): PlacedBoss[] {
    const epoch = this.content.contentEpoch;
    if (!this.placed || this.placed.epoch !== epoch) {
      const all = Object.values(this.content.getAllBossSchedules()).filter(boss => bossScheduleProblems(boss).length === 0);
      const world = all.length > 0 ? bossWorldOf(this.content) : null;
      const bosses = all.flatMap(schedule => (bossPlaceProblems(schedule, world!).length === 0
        ? [{ schedule, roomName: this.content.getTileById(schedule.tileId)!.name }]
        : []));
      this.placed = { epoch, bosses };
    }
    return this.placed.bosses;
  }

  private current(): Moment {
    const now = this.now();
    const second = Math.floor(now / 1000);
    const epoch = this.content.contentEpoch;
    if (this.moment?.second !== second || this.moment.epoch !== epoch) {
      const active: BossAppearance[] = [];
      const shown: ClientBoss[] = [];
      for (const { schedule, roomName } of this.fightable()) {
        const running = currentOccurrence(schedule.schedule, now);
        if (running) active.push({ schedule, ...running });
        const appearance = running ?? shownAppearance(schedule, now);
        if (!appearance) continue;
        const { id, name, icon, description, tileId } = schedule;
        const nextAt = nextStart(schedule.schedule, appearance.startsAt);
        shown.push({ id, name, ...(icon ? { icon } : {}), description, tileId, roomName, ...appearance, ...(nextAt !== null ? { nextAt } : {}) });
      }
      active.sort((a, b) => a.startsAt - b.startsAt || (a.schedule.id < b.schedule.id ? -1 : 1));
      shown.sort((a, b) => a.startsAt - b.startsAt || (a.id < b.id ? -1 : 1));
      this.moment = { epoch, second, active, shown };
    }
    return this.moment;
  }
}
