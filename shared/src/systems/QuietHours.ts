/** Hours in which pushes, emails and Discord messages are held back. See docs/architecture/notifications.md → Quiet hours. */
export interface QuietHours {
  enabled: boolean;
  /** Minutes after local midnight, 0 to 1439. An end before the start runs past midnight; the same as the start means all day. */
  startMinute: number;
  endMinute: number;
  /** IANA name, as the player's browser reports it. */
  timeZone: string;
}

export const DEFAULT_QUIET_START_MINUTE = 22 * 60;
export const DEFAULT_QUIET_END_MINUTE = 8 * 60;

const MINUTES_PER_DAY = 24 * 60;
const MAX_TIME_ZONE_LENGTH = 64;
const MAX_CACHED_ZONES = 1000;

const clocks = new Map<string, Intl.DateTimeFormat | null>();

function clockFor(timeZone: string): Intl.DateTimeFormat | null {
  const cached = clocks.get(timeZone);
  if (cached !== undefined) return cached;
  let clock: Intl.DateTimeFormat | null = null;
  try {
    clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  } catch {
    // An unknown zone.
  }
  if (clocks.size >= MAX_CACHED_ZONES) clocks.clear();
  clocks.set(timeZone, clock);
  return clock;
}

export function isTimeZone(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TIME_ZONE_LENGTH && clockFor(value) !== null;
}

function isMinuteOfDay(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < MINUTES_PER_DAY;
}

/** Quiet hours from a message or a save, or undefined when any part of them makes no sense. */
export function parseQuietHours(raw: unknown): QuietHours | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { enabled, startMinute, endMinute, timeZone } = raw as Record<string, unknown>;
  if (typeof enabled !== 'boolean' || !isMinuteOfDay(startMinute) || !isMinuteOfDay(endMinute) || !isTimeZone(timeZone)) return undefined;
  return { enabled, startMinute, endMinute, timeZone };
}

/** Never throws: a time zone this runtime doesn't know counts as not quiet. */
export function isQuietAt(quiet: QuietHours | undefined, at: number): boolean {
  if (!quiet?.enabled || !isTimeZone(quiet.timeZone)) return false;
  const parts = clockFor(quiet.timeZone)!.formatToParts(at);
  const part = (type: 'hour' | 'minute'): number => Number(parts.find(p => p.type === type)?.value);
  const minute = part('hour') * 60 + part('minute');
  const { startMinute, endMinute } = quiet;
  if (startMinute === endMinute) return true;
  return startMinute < endMinute
    ? minute >= startMinute && minute < endMinute
    : minute >= startMinute || minute < endMinute;
}
