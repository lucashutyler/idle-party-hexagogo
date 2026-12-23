import { hasKey, isFields, isOneEmoji, isTextUpTo, isWhole, listProblems, unknownFields } from './FieldChecks.js';
import type { Fields } from './FieldChecks.js';
import type { CosmeticDefinition } from './CosmeticTypes.js';
import { textProblems } from './CosmeticTypes.js';
import { ARENA_SEASON_MATCHES, ARENA_SEASON_OPPONENTS, ARENA_START_RATING } from './ArenaTypes.js';
import { zonedTime } from './WorldEventTypes.js';
import type { EventOccurrence } from './WorldEventTypes.js';

export type SeasonSchedule =
  /** From each 1 January, April, July and October to the next, 00:00 UTC. */
  | { kind: 'quarterly' }
  /** ISO times that name their time zone. */
  | { kind: 'once'; startsAt: string; endsAt: string };

/** What a ladder counts. */
export type SeasonBoard =
  /** For players whose first counted XP of the season came at `minLevel` to `maxLevel`. */
  | { kind: 'player_xp'; minLevel: number; maxLevel: number }
  | { kind: 'guild_xp' }
  | { kind: 'guild_clears' }
  /** The ratings of an arena's teams. They start again when a season with this ladder starts, and when it ends. */
  | { kind: 'arena'; arenaId: string };

/** For places down to `toRank` that no tier before it covers. */
export interface SeasonReward {
  toRank: number;
  /** Titles and badges. */
  cosmeticIds: string[];
}

export interface SeasonLadder {
  /** Once live it keeps this id, or its scores are lost to a later edit. */
  id: string;
  name: string;
  board: SeasonBoard;
  rewards: SeasonReward[];
}

/** Ladders that start at zero, run for a while and pay their top places. See docs/architecture/content.md → Seasons. */
export interface SeasonDefinition {
  id: string;
  name: string;
  description: string;
  /** One emoji. */
  icon?: string;
  schedule: SeasonSchedule;
  ladders: SeasonLadder[];
}

export interface SeasonBoardInfo {
  label: string;
  /** For whoever makes a season. */
  description: string;
  /** Who stands on it. */
  of: 'player' | 'guild' | 'team';
}

export const SEASON_BOARD_INFO: Readonly<Record<SeasonBoard['kind'], SeasonBoardInfo>> = {
  player_xp: { label: 'Player XP', of: 'player', description: 'XP each player earns. A player stays in the first level range they earn XP in.' },
  guild_xp: { label: 'Guild XP', of: 'guild', description: 'XP a guild\'s members earn while in it.' },
  guild_clears: { label: 'Guild dungeon clears', of: 'guild', description: 'Dungeons a guild\'s members clear. One run counts once, however many members were in it.' },
  arena: { label: 'Arena rating', of: 'team', description: `The ratings of the teams in one arena (arenaId), which start again at ${ARENA_START_RATING}. A team needs ${ARENA_SEASON_MATCHES} matches against ${ARENA_SEASON_OPPONENTS} different teams to place, and every player in it wins the prize.` },
};

export const MAX_SEASONS = 50;
export const MAX_SEASON_NAME = 60;
export const MAX_SEASON_TEXT = 280;
export const MAX_SEASON_LADDERS = 10;
export const MAX_SEASON_LADDER_NAME = 40;
export const MAX_SEASON_REWARDS = 10;
export const MAX_SEASON_REWARD_COSMETICS = 4;
export const MAX_SEASON_RANK = 100;
export const MAX_SEASON_LEVEL = 999;
export const MIN_SEASON_DAYS = 7;
export const MAX_SEASON_DAYS = 120;
/** Places sent for each ladder, besides the player's own. */
export const SEASON_ROWS = 50;
export const PAST_SEASONS_KEPT = 4;
/** How long a member must have been in a guild when the season ends to share in what it won. */
export const SEASON_GUILD_MEMBER_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _.,:-]{0,59}$/;

/** The run under way at `now`, or null. */
export function currentSeasonRun(schedule: SeasonSchedule, now: number): EventOccurrence | null {
  if (schedule.kind === 'quarterly') {
    const date = new Date(now);
    const [year, month] = [date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3];
    return { startsAt: Date.UTC(year, month), endsAt: Date.UTC(year, month + 3) };
  }
  const run = { startsAt: Date.parse(schedule.startsAt), endsAt: Date.parse(schedule.endsAt) };
  return run.startsAt <= now && now < run.endsAt ? run : null;
}

/** When it next starts after `now`, or null when it never does. */
export function nextSeasonStart(schedule: SeasonSchedule, now: number): number | null {
  if (schedule.kind === 'quarterly') return currentSeasonRun(schedule, now)!.endsAt;
  const startsAt = Date.parse(schedule.startsAt);
  return startsAt > now ? startsAt : null;
}

function scheduleProblems(schedule: unknown): string[] {
  if (!isFields(schedule) || (schedule.kind !== 'quarterly' && schedule.kind !== 'once')) return ['schedule must be quarterly or once.'];
  if (schedule.kind === 'quarterly') return unknownFields(schedule, ['kind'], 'the schedule');
  const unknown = unknownFields(schedule, ['kind', 'startsAt', 'endsAt'], 'the schedule');
  const [startsAt, endsAt] = [zonedTime(schedule.startsAt), zonedTime(schedule.endsAt)];
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return [...unknown, 'needs a start and an end time, such as 2027-01-01T00:00:00Z.'];
  const days = (endsAt - startsAt) / DAY_MS;
  return days >= MIN_SEASON_DAYS && days <= MAX_SEASON_DAYS ? unknown : [...unknown, `must last ${MIN_SEASON_DAYS} to ${MAX_SEASON_DAYS} days.`];
}

function boardProblems(board: unknown, label: string): string[] {
  if (!isFields(board) || !hasKey(SEASON_BOARD_INFO, board.kind)) return [`${label}: board kind must be one of ${Object.keys(SEASON_BOARD_INFO).join(', ')}.`];
  if (board.kind === 'arena') {
    return [...unknownFields(board, ['kind', 'arenaId'], `${label}'s board`), ...(isId(board.arenaId) ? [] : [`${label}: arenaId must be the id of an arena.`])];
  }
  if (board.kind !== 'player_xp') return unknownFields(board, ['kind'], `${label}'s board`);
  const { minLevel, maxLevel } = board;
  const fine = isWhole(minLevel, 1, MAX_SEASON_LEVEL) && isWhole(maxLevel, minLevel, MAX_SEASON_LEVEL);
  return [
    ...unknownFields(board, ['kind', 'minLevel', 'maxLevel'], `${label}'s board`),
    ...(fine ? [] : [`${label}: minLevel and maxLevel must be whole numbers from 1 to ${MAX_SEASON_LEVEL}, the lower one first.`]),
  ];
}

function rewardProblems(reward: Fields, label: string): string[] {
  const { toRank, cosmeticIds } = reward;
  const isList = Array.isArray(cosmeticIds) && cosmeticIds.length >= 1 && cosmeticIds.length <= MAX_SEASON_REWARD_COSMETICS
    && cosmeticIds.every(id => isTextUpTo(id, 128)) && new Set(cosmeticIds).size === cosmeticIds.length;
  return [
    ...unknownFields(reward, ['toRank', 'cosmeticIds'], label),
    ...(isWhole(toRank, 1, MAX_SEASON_RANK) ? [] : [`${label}: toRank must be a whole number from 1 to ${MAX_SEASON_RANK}.`]),
    ...(isList ? [] : [`${label}: cosmeticIds must list 1 to ${MAX_SEASON_REWARD_COSMETICS} different titles or badges.`]),
  ];
}

function ladderProblems(ladder: Fields, index: number): string[] {
  const label = `ladder ${index + 1}`;
  const { id, name, board, rewards } = ladder;
  const wrongRewards = listProblems(rewards, `${label}'s rewards`, 0, MAX_SEASON_REWARDS, (reward, i) => rewardProblems(reward, `${label}, reward ${i + 1}`));
  const isRising = wrongRewards.length > 0 || (rewards as SeasonReward[]).every(({ toRank }, i, all) => i === 0 || toRank > all[i - 1].toRank);
  return [
    ...unknownFields(ladder, ['id', 'name', 'board', 'rewards'], label),
    ...(isId(id) ? [] : [`${label} needs an id of letters, digits, spaces and _ . , : - (at most 60).`]),
    ...textProblems(name, `${label}'s name`, MAX_SEASON_LADDER_NAME),
    ...boardProblems(board, label),
    ...wrongRewards,
    ...(isRising ? [] : [`${label}: each reward's toRank must be higher than the one before.`]),
  ];
}

function isId(id: unknown): id is string {
  return typeof id === 'string' && ID_PATTERN.test(id) && !(id in Object.prototype);
}

/** What only shows once every ladder is sound by itself. */
function ladderClashes(ladders: readonly SeasonLadder[]): string[] {
  return ladders.flatMap((ladder, index) => ladders.slice(0, index).flatMap((other) => {
    const pair = `ladders '${other.name}' and '${ladder.name}'`;
    const same = other.id === ladder.id ? [`${pair} have the same id.`] : [];
    const [a, b] = [other.board, ladder.board];
    if (a.kind === 'player_xp' && b.kind === 'player_xp') {
      return a.minLevel <= b.maxLevel && b.minLevel <= a.maxLevel ? [...same, `${pair} share levels.`] : same;
    }
    if (a.kind === 'arena' && b.kind === 'arena' && a.arenaId !== b.arenaId) return same;
    return a.kind === b.kind ? [...same, `${pair} count the same thing.`] : same;
  }));
}

/** What is wrong with a season by itself. Empty when it can be saved. Its rewards and other seasons are checked against content elsewhere. */
export function seasonProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  const { id, name, description, icon, schedule, ladders } = raw;
  const wrongLadders = listProblems(ladders, 'ladders', 1, MAX_SEASON_LADDERS, ladderProblems);
  return [
    ...unknownFields(raw, ['id', 'name', 'description', 'icon', 'schedule', 'ladders'], 'the season'),
    ...(isId(id) ? [] : ['id must start with a letter or digit and hold only letters, digits, spaces and _ . , : - (at most 60).']),
    ...textProblems(name, 'name', MAX_SEASON_NAME),
    ...textProblems(description, 'description', MAX_SEASON_TEXT),
    ...(icon === undefined || isOneEmoji(icon) ? [] : ['icon must be one emoji.']),
    ...scheduleProblems(schedule),
    ...(wrongLadders.length > 0 ? wrongLadders : ladderClashes(ladders as SeasonLadder[])),
  ];
}

export function seasonCountProblem(count: number): string | null {
  return count > MAX_SEASONS ? `There can be at most ${MAX_SEASONS} seasons; this would make ${count}.` : null;
}

/** Whether two sound schedules are ever on at the same time. A quarterly one is always on. */
export function seasonsOverlap(a: SeasonSchedule, b: SeasonSchedule): boolean {
  if (a.kind === 'quarterly' || b.kind === 'quarterly') return true;
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}

/** The ladder a player's XP counts on, by the level they are held to. */
export function seasonBracketOf(ladders: readonly SeasonLadder[], level: number): SeasonLadder | undefined {
  return ladders.find(({ board }) => board.kind === 'player_xp' && level >= board.minLevel && level <= board.maxLevel);
}

/** What a place earns: the first tier that reaches it. */
export function seasonRewardAt(rewards: readonly SeasonReward[], rank: number): SeasonReward | undefined {
  return rewards.find(({ toRank }) => rank <= toRank);
}

/** A title or badge to be won, as players see it before anyone has it. */
export type SeasonPrize = Pick<CosmeticDefinition, 'id' | 'kind' | 'name' | 'emoji'>;

/** Equal scores share a rank, and the next one skips ahead: 1, 2, 2, 4. */
export interface SeasonRow {
  rank: number;
  /** The player's or guild's name, or a team's names in a row; null for a player who is gone. */
  name: string | null;
  tag?: string;
  score: number;
  /** The reader, or their guild or team. */
  own?: true;
}

export interface SeasonLadderView {
  id: string;
  name: string;
  board: SeasonBoard;
  rewards: { toRank: number; prizes: SeasonPrize[] }[];
  rows: SeasonRow[];
  /** The reader's own place, wherever it is. Absent without a score. */
  own?: SeasonRow;
  /** How many have a score. */
  entrants: number;
  /** The reader's scores count here: their level range, any guild ladder while in a guild, or their arena team. */
  counts?: true;
}

export interface SeasonView {
  name: string;
  description: string;
  icon?: string;
  startsAt: number;
  endsAt: number;
  ladders: SeasonLadderView[];
}

export interface PastSeasonView {
  /** Names this one run. */
  occurrence: string;
  name: string;
  icon?: string;
  startsAt: number;
  endsAt: number;
  /** `rows` ends with the reader's own place when it is further down and won a prize. */
  ladders: { id: string; name: string; board: SeasonBoard; rows: SeasonRow[] }[];
}

export interface ClientRequestSeasonMessage {
  type: 'request_season';
}

/** Holds start and end times, never time left. Without any season in content it has neither `current` nor `next`. */
export interface ServerSeasonMessage {
  type: 'season';
  current?: SeasonView;
  next?: { name: string; icon?: string; startsAt: number };
  /** Newest first. */
  past: PastSeasonView[];
}

/** The season on this server, for staff. */
export interface SeasonAdminStatus {
  /** `occurrence` names this one run, so a late click can't end the next. */
  current?: SeasonView & { occurrence: string };
  next?: ServerSeasonMessage['next'];
  past: (PastSeasonView & { /** Prizes that still have to be handed out. */ owed?: number })[];
}
