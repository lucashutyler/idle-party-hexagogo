import { MAX_GOLD } from './CharacterStats.js';
import type { DungeonReward } from './DungeonTypes.js';
import type { EncounterDefinition } from './EncounterTypes.js';
import { hashString } from './Forecast.js';
import { PARTY_GRID, gridCells, monsterGridOf } from './GridShape.js';
import { lootProblems } from './HarvestTypes.js';
import type { MonsterDefinition } from './MonsterTypes.js';
import { currentOccurrence, nextStart, occurrenceId, occurrencesBetween, scheduleProblems } from './WorldEventTypes.js';
import type { EventOccurrence, WorldEventSchedule } from './WorldEventTypes.js';

/** A boss that takes over one room's fights for a while. See docs/architecture/content.md → Timed bosses. */
export interface BossSchedule {
  id: string;
  name: string;
  description: string;
  /** One emoji. */
  icon?: string;
  tileId: string;
  /** Needs a boss or raid monster. */
  encounterId: string;
  schedule: WorldEventSchedule;
  /** Minutes before the start that players hear of it. Absent: DEFAULT_BOSS_ANNOUNCE_MINUTES. 0 says nothing. */
  announceMinutes?: number;
  /** Paid once per player per appearance, on top of the fight's own pay. */
  rewardXp?: number;
  rewardGold?: number;
  rewards?: DungeonReward[];
}

/** One appearance as one player gets it, from its announcement to its end. Only for a room that player has found. */
export interface ClientBoss extends EventOccurrence {
  id: string;
  name: string;
  icon?: string;
  description: string;
  tileId: string;
  roomName: string;
  /** When it rises again, for a weekly one. */
  nextAt?: number;
  /** This player has had their reward for this appearance. */
  paid?: true;
  /** The player's party lost to it or ran, and fights it again only when its owner or a leader says so. */
  stoodDown?: true;
  /** The player's party is fighting it now. */
  fighting?: true;
}

export const MAX_BOSS_SCHEDULES = 200;
export const MAX_BOSS_NAME = 60;
export const MAX_BOSS_TEXT = 280;
export const MAX_BOSS_ICON = 16;
export const MAX_BOSS_ANNOUNCE_MINUTES = 60;
export const DEFAULT_BOSS_ANNOUNCE_MINUTES = 10;
export const MAX_BOSS_REWARDS = 12;
export const MAX_BOSS_REWARD_XP = 1_000_000_000;

const MINUTE_MS = 60_000;
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _.,:-]{0,127}$/;
const FIELDS: ReadonlySet<string> = new Set<keyof BossSchedule>([
  'id', 'name', 'description', 'icon', 'tileId', 'encounterId', 'schedule', 'announceMinutes', 'rewardXp', 'rewardGold', 'rewards',
]);
const SCHEDULE_FIELDS: Record<WorldEventSchedule['kind'], ReadonlySet<string>> = {
  once: new Set(['kind', 'startsAt', 'endsAt']),
  weekly: new Set(['kind', 'days', 'time', 'durationMinutes']),
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isWhole = (value: unknown, min: number, max: number): boolean => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isText = (value: unknown, max: number): boolean => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

/** What is wrong with a schedule by itself. Empty when it can be saved. The room, encounter and items are checked against content elsewhere. */
export function bossScheduleProblems(raw: unknown): string[] {
  if (!isRecord(raw)) return ['must be an object.'];
  const problems = Object.keys(raw).filter(key => !FIELDS.has(key)).map(key => `has an unknown field '${key}'.`);
  const { id, name, description, icon, tileId, encounterId, schedule, announceMinutes, rewardXp, rewardGold, rewards } = raw;
  if (typeof id !== 'string' || !ID_PATTERN.test(id) || id in Object.prototype) {
    problems.push('id must start with a letter or digit and hold only letters, digits, spaces and _ . , : - (at most 128).');
  }
  if (!isText(name, MAX_BOSS_NAME)) problems.push(`name must be 1 to ${MAX_BOSS_NAME} characters.`);
  if (!isText(description, MAX_BOSS_TEXT)) problems.push(`description must be 1 to ${MAX_BOSS_TEXT} characters.`);
  if (icon !== undefined && !isText(icon, MAX_BOSS_ICON)) problems.push('icon must be one emoji.');
  if (typeof tileId !== 'string' || !tileId) problems.push('needs a tileId, the id of a room.');
  if (typeof encounterId !== 'string' || !encounterId) problems.push('needs an encounterId.');
  const wrongTimes = scheduleProblems(schedule);
  problems.push(...wrongTimes);
  if (wrongTimes.length === 0) {
    const known = SCHEDULE_FIELDS[(schedule as WorldEventSchedule).kind];
    problems.push(...Object.keys(schedule as object).filter(key => !known.has(key)).map(key => `schedule has an unknown field '${key}'.`));
  }
  if (announceMinutes !== undefined && !isWhole(announceMinutes, 0, MAX_BOSS_ANNOUNCE_MINUTES)) {
    problems.push(`announceMinutes must be a whole number from 0 to ${MAX_BOSS_ANNOUNCE_MINUTES}.`);
  }
  if (rewardXp !== undefined && !isWhole(rewardXp, 0, MAX_BOSS_REWARD_XP)) problems.push(`rewardXp must be a whole number from 0 to ${MAX_BOSS_REWARD_XP}.`);
  if (rewardGold !== undefined && !isWhole(rewardGold, 0, MAX_GOLD)) problems.push(`rewardGold must be a whole number from 0 to ${MAX_GOLD}.`);
  if (rewards !== undefined) {
    if (!Array.isArray(rewards) || rewards.length > MAX_BOSS_REWARDS) problems.push(`rewards must list at most ${MAX_BOSS_REWARDS} items.`);
    else rewards.forEach((entry, index) => problems.push(...lootProblems(entry).map(problem => `reward ${index + 1} ${problem}`)));
  }
  return problems;
}

export function bossCountProblem(count: number): string | null {
  return count > MAX_BOSS_SCHEDULES ? `There are ${count} timed bosses, and the most is ${MAX_BOSS_SCHEDULES}.` : null;
}

/** Whether two sound schedules are ever up at the same time. */
export function schedulesOverlap(a: WorldEventSchedule, b: WorldEventSchedule): boolean {
  const once = [a, b].flatMap(schedule => (schedule.kind === 'once' ? [schedule] : []));
  const from = once.length > 0 ? Math.max(...once.map(({ startsAt }) => Date.parse(startsAt))) : 0;
  const to = once.length > 0 ? Math.min(...once.map(({ endsAt }) => Date.parse(endsAt))) : WEEK_MS;
  const others = occurrencesBetween(b, from, to);
  return occurrencesBetween(a, from, to).some(run => others.some(other => run.startsAt < other.endsAt && other.startsAt < run.endsAt));
}

/** Whether a fight against this encounter always has a boss or raid monster in it. */
export function isBossEncounter(encounter: EncounterDefinition, monsters: Readonly<Record<string, Pick<MonsterDefinition, 'tier'>>>): boolean {
  const isBoss = ({ monsterId }: { monsterId: string }) => {
    const tier = Object.prototype.hasOwnProperty.call(monsters, monsterId) ? monsters[monsterId].tier : undefined;
    return tier === 'boss' || tier === 'raid';
  };
  const cells = gridCells(PARTY_GRID);
  if (encounter.type === 'explicit') {
    const placements = encounter.placements ?? [];
    const allSeated = encounter.gridShape === undefined || placements.length <= gridCells(monsterGridOf(encounter.gridShape) ?? PARTY_GRID);
    return placements.some(isBoss) && (allSeated || placements.every(isBoss));
  }
  const pool = (encounter.monsterPool ?? []).filter(entry => entry.max > 0);
  const room = Math.floor(Math.min(encounter.roomMax ?? cells, cells));
  // resolveEncounter trims the largest counts first, so a kind is lost only when there are more kinds than places.
  return room > 0 && pool.some(entry => isBoss(entry) && entry.min > 0) && (pool.length <= room || pool.every(isBoss));
}

export function announceMinutesOf({ announceMinutes = DEFAULT_BOSS_ANNOUNCE_MINUTES }: Pick<BossSchedule, 'announceMinutes'>): number {
  return announceMinutes;
}

/** The appearance under way at `now`, or the next one once its announcement is due. */
export function shownAppearance(boss: Pick<BossSchedule, 'schedule' | 'announceMinutes'>, now: number): EventOccurrence | null {
  const running = currentOccurrence(boss.schedule, now);
  if (running) return running;
  const startsAt = nextStart(boss.schedule, now);
  return startsAt !== null && now >= startsAt - announceMinutesOf(boss) * MINUTE_MS ? currentOccurrence(boss.schedule, startsAt) : null;
}

/** The id of the one notification about this appearance. A tapped push holds nothing else, and allows no more than 64 letters, digits, _ and -. */
export function bossNoticeId(boss: { id: string; startsAt: number }): string {
  return `boss-${hashString(occurrenceId(boss))}`;
}

/** "The Tide Warden, at Gull Point from 1 Jan, 12:00 UTC.", for a summary, which can go out after the boss rose. */
export function bossTimeInSummary(name: string, roomName: string, startsAt: number): string {
  const time = new Date(startsAt).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `${name}, at ${roomName} from ${time} UTC.`;
}

/** "The Tide Warden rises at Gull Point in 10 minutes." Without a room, for players who haven't found it. */
export function bossRisesText(name: string, roomName: string | null, minutes: number): string {
  const time = `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  return roomName === null ? `${name} rises ${time}, in a room you haven't found.` : `${name} rises at ${roomName} ${time}.`;
}
