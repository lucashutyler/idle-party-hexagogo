import { guildWeekStart, isEmptyWeek } from '@idle-party-rpg/shared';
import type { SavedWeekStats, WeekTotals } from '@idle-party-rpg/shared';

/** One player's totals for this week, and last week's until they are sent. See docs/architecture/notifications.md → Weekly summary. */
export class WeekStats {
  private current: WeekTotals;
  private ready?: WeekTotals;
  /** Taken to be sent, but not written down yet. */
  private taken?: WeekTotals;

  constructor(now: number = Date.now()) {
    this.current = emptyWeek(guildWeekStart(now));
  }

  static fromSave(raw: unknown, now: number = Date.now()): WeekStats {
    const stats = new WeekStats(now);
    if (typeof raw !== 'object' || raw === null) return stats;
    const saved = raw as Partial<Record<keyof SavedWeekStats, unknown>>;
    const thisWeek = guildWeekStart(now);
    const current = readWeek(saved.current);
    const ready = readWeek(saved.ready);
    if (ready?.weekStart === weekBefore(thisWeek)) stats.ready = ready;
    if (current && current.weekStart <= thisWeek) {
      stats.current = current;
      stats.roll(now);
    }
    return stats;
  }

  add(part: Partial<Pick<WeekTotals, 'monsters' | 'xp' | 'items'>>, now: number = Date.now()): void {
    this.roll(now);
    this.current.monsters += part.monsters ?? 0;
    this.current.xp += part.xp ?? 0;
    this.current.items += part.items ?? 0;
  }

  /** Starts a new week when one has begun. Only the week just before it can still be sent. */
  roll(now: number = Date.now()): void {
    const weekStart = guildWeekStart(now);
    if (weekStart <= this.current.weekStart) return;
    this.ready = this.current.weekStart === weekBefore(weekStart) && !isEmptyWeek(this.current) ? this.current : undefined;
    this.current = emptyWeek(weekStart);
  }

  get readyWeek(): WeekTotals | undefined {
    return this.ready;
  }

  dropReady(): void {
    this.ready = undefined;
  }

  /** Takes last week out of the save. Follow with `takeForSending` once that is on disk, or `putBack`. */
  take(): void {
    this.taken = this.ready;
    this.ready = undefined;
  }

  takeForSending(): WeekTotals | undefined {
    const { taken } = this;
    this.taken = undefined;
    return taken;
  }

  putBack(now: number = Date.now()): void {
    const week = this.takeForSending();
    if (week && !this.ready && week.weekStart === weekBefore(guildWeekStart(now))) this.ready = week;
  }

  clear(now: number = Date.now()): void {
    this.current = emptyWeek(guildWeekStart(now));
    this.ready = undefined;
    this.taken = undefined;
  }

  toSave(): SavedWeekStats | undefined {
    if (isEmptyWeek(this.current) && !this.ready) return undefined;
    return { current: { ...this.current }, ...(this.ready ? { ready: { ...this.ready } } : {}) };
  }
}

function emptyWeek(weekStart: number): WeekTotals {
  return { weekStart, monsters: 0, xp: 0, items: 0 };
}

function weekBefore(weekStart: number): number {
  return guildWeekStart(weekStart - 1);
}

function readWeek(raw: unknown): WeekTotals | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { weekStart, monsters, xp, items } = raw as Partial<Record<keyof WeekTotals, unknown>>;
  if (![weekStart, monsters, xp, items].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) return undefined;
  const week = { weekStart, monsters, xp, items } as WeekTotals;
  return week.weekStart === guildWeekStart(week.weekStart) ? week : undefined;
}
