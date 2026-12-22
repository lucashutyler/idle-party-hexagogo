const DAY_MS = 24 * 60 * 60_000;

/** The UTC day of a time, `YYYY-MM-DD`. */
export function warDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** Whole days since 1970. */
export function warDayNumber(day: string): number {
  return Math.floor(Date.parse(day) / DAY_MS);
}

/** `battleTime` is `HH:MM`, UTC. */
function lastTimeBy(battleTime: string, now: number): number {
  const [hours, minutes] = battleTime.split(':').map(Number);
  const today = Math.floor(now / DAY_MS) * DAY_MS + (hours * 60 + minutes) * 60_000;
  return today <= now ? today : today - DAY_MS;
}

/** The first battle time after `now` on a day later than `lastDay`. */
export function nextBattleAt(battleTime: string, now: number, lastDay: string | null): number {
  let at = lastTimeBy(battleTime, now) + DAY_MS;
  while (lastDay !== null && warDay(at) <= lastDay) at += DAY_MS;
  return at;
}

/** The day a due battle counts for: that of the latest battle time by now, or of the pending one if its time was moved since. */
export function dueDay(battleTime: string, nextAt: number, now: number): string {
  return warDay(Math.max(nextAt, lastTimeBy(battleTime, now)));
}
