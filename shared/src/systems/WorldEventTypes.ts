import {
  MAX_EVENT_MONSTER_PERCENT,
  MAX_EVENT_REWARD_PERCENT,
  combineEventModifiers,
  describeRewards,
  rewardPercentProblems,
  signedPercent,
} from './FightModifiers.js';
import type { EventModifiers, FightConditions } from './FightModifiers.js';

export type WorldEventSchedule =
  /** ISO times that name their time zone. */
  | { kind: 'once'; startsAt: string; endsAt: string }
  /** Each chosen UTC weekday (0 is Sunday) at `time` ("HH:MM", UTC). */
  | { kind: 'weekly'; days: number[]; time: string; durationMinutes: number };

/** A scheduled change to every fight in the world. See docs/architecture/content.md → World events. */
export interface WorldEventDefinition {
  id: string;
  name: string;
  description: string;
  icon?: string;
  schedule: WorldEventSchedule;
  modifiers: EventModifiers;
  /** False sends no notice when it starts, and shows no toasts. The event bar shows either way. */
  announce?: boolean;
}

/** One run of an event, in epoch ms. */
export interface EventOccurrence {
  startsAt: number;
  endsAt: number;
}

/** A running event as clients get it. */
export interface ActiveWorldEvent extends EventOccurrence {
  id: string;
  name: string;
  description: string;
  icon?: string;
  modifiers: EventModifiers;
  /** Staff chose not to announce it. */
  quiet?: true;
}

export const MAX_WORLD_EVENT_NAME = 60;
export const MAX_WORLD_EVENT_TEXT = 280;
export const MAX_WORLD_EVENT_MINUTES = 31 * 24 * 60;
export const WORLD_EVENT_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WEEK_MINUTES = 7 * 24 * 60;
const ZONED_TIME_PATTERN = /T.*(Z|[+-]\d\d:\d\d)$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minuteOfDay(time: string): number | null {
  const match = TIME_PATTERN.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Weekly start times from `fromDay` days before `now` to `toDay` days after, in order. */
function weeklyStarts(schedule: Extract<WorldEventSchedule, { kind: 'weekly' }>, now: number, fromDay: number, toDay: number): number[] {
  const minute = minuteOfDay(schedule.time);
  if (minute === null) return [];
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const starts: number[] = [];
  for (let day = fromDay; day <= toDay; day++) {
    const midnight = today + day * DAY_MS;
    if (schedule.days.includes(new Date(midnight).getUTCDay())) starts.push(midnight + minute * MINUTE_MS);
  }
  return starts;
}

/** The run of this event under way at `now`, or null. */
export function currentOccurrence(schedule: WorldEventSchedule, now: number): EventOccurrence | null {
  if (schedule.kind === 'once') {
    const startsAt = Date.parse(schedule.startsAt);
    const endsAt = Date.parse(schedule.endsAt);
    return startsAt <= now && now < endsAt ? { startsAt, endsAt } : null;
  }
  const lengthMs = schedule.durationMinutes * MINUTE_MS;
  const startsAt = weeklyStarts(schedule, now, -7, 0).filter(start => start <= now).pop();
  return startsAt !== undefined && now < startsAt + lengthMs ? { startsAt, endsAt: startsAt + lengthMs } : null;
}

/** When this event next starts after `now`, or null when it never does. */
export function nextStart(schedule: WorldEventSchedule, now: number): number | null {
  if (schedule.kind === 'once') {
    const startsAt = Date.parse(schedule.startsAt);
    return startsAt > now ? startsAt : null;
  }
  return weeklyStarts(schedule, now, 0, 7).find(start => start > now) ?? null;
}

/** Every run that is under way at some moment from `from` up to `to`, in order. */
export function occurrencesBetween(schedule: WorldEventSchedule, from: number, to: number): EventOccurrence[] {
  const runs = schedule.kind === 'once'
    ? [{ startsAt: Date.parse(schedule.startsAt), endsAt: Date.parse(schedule.endsAt) }]
    : weeklyStarts(schedule, from, -7, Math.ceil((to - from) / DAY_MS)).map(startsAt => ({ startsAt, endsAt: startsAt + schedule.durationMinutes * MINUTE_MS }));
  return runs.filter(run => run.startsAt < to && run.endsAt > from);
}

/** The events under way at `now`, oldest start first. One that fails its checks never runs. */
export function activeWorldEvents(events: readonly WorldEventDefinition[], now: number): ActiveWorldEvent[] {
  const active: ActiveWorldEvent[] = [];
  for (const event of events) {
    if (worldEventProblems(event).length > 0) continue;
    const run = currentOccurrence(event.schedule, now);
    if (!run) continue;
    active.push({
      id: event.id, name: event.name, description: event.description, ...(event.icon ? { icon: event.icon } : {}),
      modifiers: event.modifiers, ...(event.announce === false ? { quiet: true as const } : {}), ...run,
    });
  }
  return active.sort((a, b) => a.startsAt - b.startsAt || (a.id < b.id ? -1 : 1));
}

/** One run of one event, the same after a restart. */
export function occurrenceId(event: Pick<ActiveWorldEvent, 'id' | 'startsAt'>): string {
  return `${event.id}@${event.startsAt}`;
}

const NOTICE_PREFIX = 'world-event:';

/** The id of the one notice sent when this run starts. */
export function worldEventNoticeId(event: Pick<ActiveWorldEvent, 'id' | 'startsAt'>): string {
  return `${NOTICE_PREFIX}${occurrenceId(event)}`;
}

export function isWorldEventNotice(id: string): boolean {
  return id.startsWith(NOTICE_PREFIX);
}

/**
 * What the world does to fights at `now`. `timed` says whether any room effect has a window: only then does the
 * hour belong in the key. See docs/architecture/combat.md → Fight modifiers.
 */
export function fightConditions(active: readonly ActiveWorldEvent[], now: number, timed: boolean): FightConditions {
  const events = combineEventModifiers(active.map(event => event.modifiers));
  const utcHour = new Date(now).getUTCHours();
  const parts = (Object.keys(events) as (keyof EventModifiers)[]).sort().map(field => `${field}${events[field]}`);
  if (timed) parts.push(`h${utcHour}`);
  return { key: parts.join(','), events, utcHour };
}

/** Without a time zone, each machine would read the time in its own. */
export function zonedTime(value: unknown): number {
  return typeof value === 'string' && ZONED_TIME_PATTERN.test(value) ? Date.parse(value) : NaN;
}

/** What is wrong with a schedule. Empty when it can be saved. */
export function scheduleProblems(raw: unknown): string[] {
  const schedule = raw as WorldEventSchedule | null | undefined;
  if (schedule?.kind === 'once') {
    const startsAt = zonedTime(schedule.startsAt);
    const endsAt = zonedTime(schedule.endsAt);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return ['needs a start and an end time, such as 2027-01-01T18:00:00Z.'];
    if (endsAt <= startsAt) return ['must end after it starts.'];
    return endsAt - startsAt > MAX_WORLD_EVENT_MINUTES * MINUTE_MS ? [`can last at most ${MAX_WORLD_EVENT_MINUTES / 1440} days.`] : [];
  }
  if (schedule?.kind !== 'weekly') return ['schedule must be once or weekly.'];
  const { days, time, durationMinutes } = schedule;
  if (!Array.isArray(days) || days.length === 0 || new Set(days).size !== days.length || !days.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) {
    return ['needs at least one weekday, from 0 (Sunday) to 6, each once.'];
  }
  if (typeof time !== 'string' || minuteOfDay(time) === null) return ['time must be HH:MM, in UTC.'];
  const sorted = [...days].sort((a, b) => a - b);
  const gaps = sorted.map((day, i) => ((sorted[(i + 1) % sorted.length] - day + 7) % 7 || 7) * 24 * 60);
  const longest = Math.min(WEEK_MINUTES, ...gaps);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > longest) {
    return [`durationMinutes must be a whole number from 1 to ${longest}, so one run ends before the next starts.`];
  }
  return [];
}

/** What is wrong with an event. Empty when it can be saved. */
export function worldEventProblems(event: WorldEventDefinition): string[] {
  const problems: string[] = [];
  if (typeof event.name !== 'string' || !event.name.trim() || event.name.length > MAX_WORLD_EVENT_NAME) {
    problems.push(`name must be 1 to ${MAX_WORLD_EVENT_NAME} characters.`);
  }
  if (typeof event.description !== 'string' || !event.description.trim() || event.description.length > MAX_WORLD_EVENT_TEXT) {
    problems.push(`description must be 1 to ${MAX_WORLD_EVENT_TEXT} characters.`);
  }
  if (event.icon !== undefined && (typeof event.icon !== 'string' || event.icon.length > 16)) problems.push('icon must be one emoji.');
  if (event.announce !== undefined && typeof event.announce !== 'boolean') problems.push('announce must be true or false.');
  problems.push(...scheduleProblems(event.schedule));
  const modifiers = event.modifiers;
  if (!modifiers || typeof modifiers !== 'object') return [...problems, 'needs modifiers.'];
  problems.push(...rewardPercentProblems(modifiers, MAX_EVENT_REWARD_PERCENT));
  for (const field of ['monsterHpPercent', 'monsterDamagePercent'] as const) {
    const value = modifiers[field];
    if (value !== undefined && !(Number.isInteger(value) && value >= 0 && value <= MAX_EVENT_MONSTER_PERCENT)) {
      problems.push(`${field} must be a whole number from 0 to ${MAX_EVENT_MONSTER_PERCENT}.`);
    }
  }
  return problems;
}

/** "+50% XP, monsters +25% HP". */
export function describeEventModifiers(modifiers: EventModifiers): string {
  const monsters = [
    modifiers.monsterHpPercent ? `${signedPercent(modifiers.monsterHpPercent)} HP` : '',
    modifiers.monsterDamagePercent ? `${signedPercent(modifiers.monsterDamagePercent)} damage` : '',
  ].filter(Boolean).join(', ');
  return [describeRewards(modifiers), monsters ? `Monsters ${monsters}` : ''].filter(Boolean).join(' · ');
}
