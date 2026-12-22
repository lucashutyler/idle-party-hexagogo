export const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole UTC days since 1970. */
export function dayNumber(at: number): number {
  return Math.floor(at / DAY_MS);
}

/** `YYYY-MM-DD`, UTC. */
export function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** The Monday on or before a day number. 1970-01-01 was a Thursday. */
export function mondayOf(day: number): number {
  return day - ((day + 3) % 7);
}
