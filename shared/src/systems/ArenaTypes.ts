import type { CombatLineKind } from './BattleTypes.js';
import type { CosmeticDefinition } from './CosmeticTypes.js';
import { textProblems } from './CosmeticTypes.js';
import type { ClassName } from './CharacterStats.js';
import { hasKey, isFields, isOneEmoji, isTextUpTo, isWhole, listProblems, unknownFields } from './FieldChecks.js';
import type { Fields } from './FieldChecks.js';
import { GUILD_WAR_SETTING_INFO, guildWarProblems, resolveGuildWarSettings } from './GuildWarSettings.js';
import type { GuildWarSettingInfo } from './GuildWarSettings.js';
import type { PartyGridPosition } from './SocialTypes.js';
import { DEFAULT_DUEL_RULES } from './combat/Duel.js';
import type { DuelRules } from './combat/Duel.js';
import { scheduleProblems } from './WorldEventTypes.js';
import type { WorldEventSchedule } from './WorldEventTypes.js';

/** Neither side of an arena fight gets a head start. */
export type ArenaRules = Omit<DuelRules, 'headStartSeconds'>;

/** For places down to `toPlace` that no tier before it covers. */
export interface ArenaReward {
  toPlace: 1 | 2 | 4;
  /** Titles and badges. */
  cosmeticIds: string[];
}

/** A knockout on a schedule, seeded by rating. It changes no rating. */
export interface ArenaTournament {
  /** Once live it keeps this id. */
  id: string;
  name: string;
  /** How long teams can enter. The first round is fought when that ends. */
  schedule: WorldEventSchedule;
  maxTeams: 4 | 8 | 16 | 32;
  /** From one round to the next. */
  roundMinutes: number;
  rewards?: ArenaReward[];
}

/** Where teams of players sign up once and the server fights their matches. See docs/architecture/arena.md. */
export interface ArenaDefinition {
  /** Once live it keeps this id, or its teams and ratings are lost. */
  id: string;
  name: string;
  description: string;
  /** One emoji. */
  icon?: string;
  /** Exact. */
  teamSize: number;
  /** How many of one class a team may have. Any number when absent. */
  maxSameClass?: number;
  minLevel?: number;
  maxLevel?: number;
  /** From one round of matches to the next. */
  roundMinutes: number;
  /** The guild war's own defaults for whatever is absent. */
  rules?: Partial<ArenaRules>;
  tournaments?: ArenaTournament[];
  /** Keeps the teams and ratings, and stops rounds, sign-ups and new tournaments. */
  closed?: boolean;
}

export const MAX_ARENAS = 10;
export const MAX_ARENA_NAME = 40;
export const MAX_ARENA_TEXT = 280;
export const MIN_ARENA_TEAM = 2;
export const MAX_ARENA_TEAM = 5;
export const MAX_ARENA_LEVEL = 999;
export const MIN_ARENA_ROUND_MINUTES = 30;
export const MAX_ARENA_ROUND_MINUTES = 24 * 60;
export const MAX_ARENA_TOURNAMENTS = 5;
export const ARENA_TOURNAMENT_SIZES = [4, 8, 16, 32] as const;
export const MIN_TOURNAMENT_ROUND_MINUTES = 5;
export const MAX_TOURNAMENT_ROUND_MINUTES = 60;
export const ARENA_REWARD_PLACES = [1, 2, 4] as const;
export const MAX_ARENA_REWARD_COSMETICS = 4;
/** With fewer teams a tournament is called off. */
export const MIN_TOURNAMENT_TEAMS = 4;
/** A tournament match is won by the first to win this many games, or whoever has more after the last one. */
export const TOURNAMENT_WINS = 2;
export const TOURNAMENT_GAMES = 3;
export const ARENA_START_RATING = 1000;
export const ARENA_RATING_K = 32;
/** How many of a team's last opponents it only meets again when nobody else is left. */
export const ARENA_RECENT_OPPONENTS = 5;
/** Places sent for each arena, besides the player's own. */
export const ARENA_LADDER_ROWS = 50;
export const ARENA_MATCHES_KEPT = 20;
export const ARENA_LOGS_KEPT = 5;
export const MAX_ARENA_LOG_LINES = 400;
export const ARENA_PROPOSAL_HOURS = 24;
/** A team sits out while one of its players has been away longer than this. */
export const ARENA_AWAY_DAYS = 7;
/** What a team needs to win a prize of a season. */
export const ARENA_SEASON_MATCHES = 10;
export const ARENA_SEASON_OPPONENTS = 5;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _.,:-]{0,59}$/;

export const ARENA_RULE_KEYS = (Object.keys(DEFAULT_DUEL_RULES) as (keyof DuelRules)[]).filter((key): key is keyof ArenaRules => key !== 'headStartSeconds');
export const ARENA_RULE_INFO = Object.fromEntries(ARENA_RULE_KEYS.map(key => [key, GUILD_WAR_SETTING_INFO[key]])) as Readonly<Record<keyof ArenaRules, GuildWarSettingInfo>>;

export function resolveArenaRules(rules: Partial<ArenaRules> | undefined): DuelRules {
  const settings = resolveGuildWarSettings(rules);
  return { ...DEFAULT_DUEL_RULES, ...Object.fromEntries(ARENA_RULE_KEYS.map(key => [key, settings[key]])), headStartSeconds: 0 };
}

function isId(id: unknown): id is string {
  return typeof id === 'string' && ID_PATTERN.test(id) && !(id in Object.prototype);
}

function rewardProblems(reward: Fields, label: string): string[] {
  const { toPlace, cosmeticIds } = reward;
  const isList = Array.isArray(cosmeticIds) && cosmeticIds.length >= 1 && cosmeticIds.length <= MAX_ARENA_REWARD_COSMETICS
    && cosmeticIds.every(id => isTextUpTo(id, 128)) && new Set(cosmeticIds).size === cosmeticIds.length;
  return [
    ...unknownFields(reward, ['toPlace', 'cosmeticIds'], label),
    ...(ARENA_REWARD_PLACES.some(place => place === toPlace) ? [] : [`${label}: toPlace must be 1, 2 or 4.`]),
    ...(isList ? [] : [`${label}: cosmeticIds must list 1 to ${MAX_ARENA_REWARD_COSMETICS} different titles or badges.`]),
  ];
}

function tournamentProblems(tournament: Fields, index: number): string[] {
  const label = `tournament ${index + 1}`;
  const { id, name, schedule, maxTeams, roundMinutes, rewards } = tournament;
  const wrongRewards = rewards === undefined ? [] : listProblems(rewards, `${label}'s rewards`, 0, ARENA_REWARD_PLACES.length, (reward, i) => rewardProblems(reward, `${label}, reward ${i + 1}`));
  const isRising = wrongRewards.length > 0 || ((rewards ?? []) as ArenaReward[]).every(({ toPlace }, i, all) => i === 0 || toPlace > all[i - 1].toPlace);
  return [
    ...unknownFields(tournament, ['id', 'name', 'schedule', 'maxTeams', 'roundMinutes', 'rewards'], label),
    ...(isId(id) ? [] : [`${label} needs an id of letters, digits, spaces and _ . , : - (at most 60).`]),
    ...textProblems(name, `${label}'s name`, MAX_ARENA_NAME),
    ...scheduleProblems(schedule).map(problem => `${label}: ${problem}`),
    ...(ARENA_TOURNAMENT_SIZES.some(size => size === maxTeams) ? [] : [`${label}: maxTeams must be 4, 8, 16 or 32.`]),
    ...(isWhole(roundMinutes, MIN_TOURNAMENT_ROUND_MINUTES, MAX_TOURNAMENT_ROUND_MINUTES) ? []
      : [`${label}: roundMinutes must be a whole number from ${MIN_TOURNAMENT_ROUND_MINUTES} to ${MAX_TOURNAMENT_ROUND_MINUTES}.`]),
    ...wrongRewards,
    ...(isRising ? [] : [`${label}: each reward's toPlace must be higher than the one before.`]),
  ];
}

function ruleProblems(rules: unknown): string[] {
  if (rules === undefined) return [];
  if (!isFields(rules)) return ['rules must be an object.'];
  const unknown = Object.keys(rules).filter(key => !hasKey(ARENA_RULE_INFO, key));
  return unknown.length > 0 ? [`rules has unknown field(s): ${unknown.join(', ')}.`] : guildWarProblems(rules).map(problem => `rules: ${problem}`);
}

/** What is wrong with an arena by itself. Empty when it can be saved. Its prizes are checked against content elsewhere. */
export function arenaProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  const { id, name, description, icon, teamSize, maxSameClass, minLevel, maxLevel, roundMinutes, rules, tournaments, closed } = raw;
  const isSized = isWhole(teamSize, MIN_ARENA_TEAM, MAX_ARENA_TEAM);
  const isRange = (minLevel === undefined || isWhole(minLevel, 1, MAX_ARENA_LEVEL)) && (maxLevel === undefined || isWhole(maxLevel, minLevel ?? 1, MAX_ARENA_LEVEL));
  const wrongTournaments = tournaments === undefined ? [] : listProblems(tournaments, 'tournaments', 0, MAX_ARENA_TOURNAMENTS, tournamentProblems);
  const ids = wrongTournaments.length > 0 ? [] : ((tournaments ?? []) as ArenaTournament[]).map(tournament => tournament.id);
  return [
    ...unknownFields(raw, ['id', 'name', 'description', 'icon', 'teamSize', 'maxSameClass', 'minLevel', 'maxLevel', 'roundMinutes', 'rules', 'tournaments', 'closed'], 'the arena'),
    ...(isId(id) ? [] : ['id must start with a letter or digit and hold only letters, digits, spaces and _ . , : - (at most 60).']),
    ...textProblems(name, 'name', MAX_ARENA_NAME),
    ...textProblems(description, 'description', MAX_ARENA_TEXT),
    ...(icon === undefined || isOneEmoji(icon) ? [] : ['icon must be one emoji.']),
    ...(isSized ? [] : [`teamSize must be a whole number from ${MIN_ARENA_TEAM} to ${MAX_ARENA_TEAM}.`]),
    ...(maxSameClass === undefined || isWhole(maxSameClass, 1, MAX_ARENA_TEAM) ? [] : [`maxSameClass must be a whole number from 1 to ${MAX_ARENA_TEAM}.`]),
    ...(isRange ? [] : [`minLevel and maxLevel must be whole numbers from 1 to ${MAX_ARENA_LEVEL}, the lower one first.`]),
    ...(isWhole(roundMinutes, MIN_ARENA_ROUND_MINUTES, MAX_ARENA_ROUND_MINUTES) ? []
      : [`roundMinutes must be a whole number from ${MIN_ARENA_ROUND_MINUTES} to ${MAX_ARENA_ROUND_MINUTES}.`]),
    ...ruleProblems(rules),
    ...wrongTournaments,
    ...(new Set(ids).size === ids.length ? [] : ['two tournaments have the same id.']),
    ...(closed === undefined || typeof closed === 'boolean' ? [] : ['closed must be true or false.']),
  ];
}

export function arenaCountProblem(count: number): string | null {
  return count > MAX_ARENAS ? `There can be at most ${MAX_ARENAS} arenas; this would make ${count}.` : null;
}

/** What `a` gains and `b` loses. `score` is a's: 1 for a win, 0.5 for a draw, 0 for a loss. */
export function ratingChange(a: number, b: number, score: number): number {
  const expected = 1 / (1 + 10 ** ((b - a) / 400));
  return Math.round(ARENA_RATING_K * (score - expected)) || 0;
}

export interface PairableTeam {
  id: string;
  rating: number;
  members: readonly string[];
  /** Newest first. */
  recentOpponents: readonly string[];
  /** When it last had no opponent, in epoch ms. */
  satOutAt: number;
}

/**
 * Teams of similar rating against each other. Two that share a player never meet, and recent opponents only when there is
 * nobody else. With an odd number, the team that has gone longest without sitting out has no match.
 */
export function pairTeams(teams: readonly PairableTeam[]): [string, string][] {
  const sorted = [...teams].sort((x, y) => y.rating - x.rating || (x.id < y.id ? -1 : 1));
  const resting = sorted.length % 2 === 1
    ? sorted.reduce((rest, team) => (team.satOutAt < rest.satOutAt || (team.satOutAt === rest.satOutAt && team.rating <= rest.rating) ? team : rest))
    : undefined;
  const pairs: [PairableTeam, PairableTeam][] = [];
  let left = sorted.filter(team => team !== resting);

  const pairUp = (choose: (team: PairableTeam, others: readonly PairableTeam[]) => PairableTeam | undefined): void => {
    const unmatched: PairableTeam[] = [];
    while (left.length > 0) {
      const [team, ...others] = left;
      const rival = choose(team, others);
      if (rival) pairs.push([team, rival]);
      else unmatched.push(team);
      left = others.filter(other => other !== rival);
    }
    left = unmatched;
  };

  pairUp((team, others) => others.find(other => canMeet(team, other) && meetings(team, other) === 0));
  const leastRecent = (team: PairableTeam, others: readonly PairableTeam[]): PairableTeam | undefined => others
    .filter(other => canMeet(team, other))
    .reduce<PairableTeam | undefined>((best, other) => (best && meetings(team, best) <= meetings(team, other) ? best : other), undefined);
  pairUp(leastRecent);
  if (resting) {
    left = [...left, resting];
    pairUp(leastRecent);
  }
  swapIn(pairs, left);
  return pairs.map(([a, b]) => [a.id, b.id]);
}

function canMeet(a: PairableTeam, b: PairableTeam): boolean {
  return !a.members.some(name => b.members.includes(name));
}

/** 0 when they haven't met lately; higher the more recently they did. */
function meetings(a: PairableTeam, b: PairableTeam): number {
  const at = a.recentOpponents.indexOf(b.id);
  return at < 0 ? 0 : ARENA_RECENT_OPPONENTS - at;
}

/** Teams left over because they share players each take one side of a pair that suits both. */
function swapIn(pairs: [PairableTeam, PairableTeam][], left: PairableTeam[]): void {
  while (left.length > 1) {
    const [x, y] = left;
    const at = pairs.findIndex(([a, b]) => (canMeet(x, a) && canMeet(y, b)) || (canMeet(x, b) && canMeet(y, a)));
    if (at < 0) return;
    const [a, b] = pairs[at];
    const straight = canMeet(x, a) && canMeet(y, b);
    pairs.splice(at, 1, straight ? [x, a] : [x, b], straight ? [y, b] : [y, a]);
    left.splice(0, 2);
  }
}

/** The first round for teams in seed order, best first: the best meet last, and the best have no opponent where there are too few teams. */
export function seedBracket(teamIds: readonly string[]): [string, string | null][] {
  let order = [0];
  while (order.length < teamIds.length) order = order.flatMap(seed => [seed, order.length * 2 - 1 - seed]);
  const pairs: [string, string | null][] = [];
  for (let i = 0; i < order.length; i += 2) pairs.push([teamIds[order[i]], teamIds[order[i + 1]] ?? null]);
  return pairs;
}

/** What a place earns: the first tier that reaches it. */
export function arenaRewardAt(rewards: readonly ArenaReward[], place: number): ArenaReward | undefined {
  return rewards.find(({ toPlace }) => place <= toPlace);
}

export type ArenaPrize = Pick<CosmeticDefinition, 'id' | 'kind' | 'name' | 'emoji'>;

/** Usernames in line-up order; null is a player who is gone. */
export type ArenaNames = (string | null)[];

/** Equal ratings share a rank, and the next one skips ahead: 1, 2, 2, 4. */
export interface ArenaLadderRow {
  rank: number;
  names: ArenaNames;
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  own?: true;
}

export type ArenaOutcome = 'won' | 'lost' | 'draw';

/** One match as a member of a team that fought it sees it. */
export interface ArenaMatchSummary {
  id: string;
  at: number;
  foe: ArenaNames;
  outcome: ArenaOutcome;
  /** What it did to the reader's team. 0 in a tournament. */
  ratingChange: number;
  /** Its name and the round, from 1. */
  tournament?: { name: string; round: number };
  /** `request_arena_match` still has its log. */
  hasLog?: true;
}

export interface ArenaMemberView {
  username: string;
  gridPosition: PartyGridPosition;
  accepted: boolean;
  /** Absent for someone who isn't in the game right now. */
  className?: ClassName;
  level?: number;
}

/** A team as its members see it. */
export interface ArenaTeamView {
  id: string;
  captain: string;
  members: ArenaMemberView[];
  /** 'proposed' until every member has accepted. */
  status: 'proposed' | 'active';
  /** When a proposal lapses. */
  lapsesAt?: number;
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  /** Why it isn't fighting at the moment, one line for each reason. */
  sitsOut?: string[];
  /** Newest first. */
  matches: ArenaMatchSummary[];
}

export interface ArenaBracketMatchView {
  /** Null while it isn't known; absent when there is no opponent and the other goes through. */
  a: ArenaNames | null;
  b?: ArenaNames | null;
  winner?: 'a' | 'b';
  /** Nobody goes through, because no team in it could fight. With `a` null, no team even came this far. */
  neither?: true;
  /** Games won. */
  score?: [number, number];
  /** The loser couldn't field its team. */
  walkover?: true;
  /** The reader's team is in it. */
  own?: true;
}

export interface ArenaTournamentView {
  id: string;
  name: string;
  maxTeams: number;
  roundMinutes: number;
  rewards: { toPlace: number; prizes: ArenaPrize[] }[];
  /** Until the first round is fought: when that is, and entries end. */
  closesAt?: number;
  /** Teams that are in stay in, but no more can enter, because the arena or the tournament has changed. */
  entriesClosed?: true;
  /** When teams can next enter, if they can't now. */
  opensAt?: number;
  entrants: number;
  /** The reader's team is in it. */
  entered?: true;
  /** When the next round is fought. */
  nextRoundAt?: number;
  /** The one under way, or the last one. */
  rounds?: ArenaBracketMatchView[][];
  champion?: ArenaNames;
  /** It is over, and no team in the final could fight. */
  noChampion?: true;
  /** Too few teams entered the last one. */
  calledOff?: true;
}

export interface ArenaView extends Omit<ArenaDefinition, 'tournaments' | 'rules'> {
  /** Every rule in force. */
  rules: ArenaRules;
  /** Absent while the arena is closed. */
  nextRoundAt?: number;
  /** The reader's active team. */
  myTeam?: ArenaTeamView;
  /** Teams the reader is asked to join, or has proposed. */
  proposals: ArenaTeamView[];
  /** Active teams. */
  teams: number;
  ladder: ArenaLadderRow[];
  /** The reader's own place, wherever it is. */
  own?: ArenaLadderRow;
  tournaments: ArenaTournamentView[];
}

export interface ArenaFighter {
  username: string;
  className: ClassName;
  level: number;
  gridPosition: PartyGridPosition;
}

/** A whole match, for the players who were in it. */
export interface ArenaMatchLog {
  id: string;
  arenaId: string;
  at: number;
  a: ArenaFighter[];
  b: ArenaFighter[];
  winner: 'a' | 'b' | null;
  /** 'time' when the clock ran out. */
  reason: 'wipe' | 'time' | 'draw';
  durationMs: number;
  /** The last lines of a long match, with `cut` set. */
  log: { text: string; kind: CombatLineKind }[];
  cut?: true;
}

export interface ClientRequestArenasMessage { type: 'request_arenas' }
/** Asks the sender's party to sign up as a team. */
export interface ClientArenaProposeMessage { type: 'arena_propose'; arenaId: string }
export interface ClientArenaAnswerMessage { type: 'arena_answer'; teamId: string; accept: boolean }
export interface ClientArenaWithdrawMessage { type: 'arena_withdraw'; teamId: string }
/** The captain's: takes the places of the team in the party's grid. */
export interface ClientArenaUsePositionsMessage { type: 'arena_use_positions'; teamId: string }
export interface ClientArenaEnterTournamentMessage { type: 'arena_enter_tournament'; arenaId: string; tournamentId: string; teamId: string }
export interface ClientRequestArenaMatchMessage { type: 'request_arena_match'; matchId: string }

export type ClientArenaMessage =
  | ClientRequestArenasMessage | ClientArenaProposeMessage | ClientArenaAnswerMessage | ClientArenaWithdrawMessage
  | ClientArenaUsePositionsMessage | ClientArenaEnterTournamentMessage | ClientRequestArenaMatchMessage;

/** Holds times, never time left. `arenas` is empty in a world without any. */
export interface ServerArenasMessage {
  type: 'arenas';
  arenas: ArenaView[];
}

export interface ServerArenaMatchMessage {
  type: 'arena_match';
  match: ArenaMatchLog;
  /** The reader's side. The log has the names of its day, so theirs may not be in it. */
  own: 'a' | 'b';
}

/** The arenas on this server, for staff. */
export interface ArenaAdminStatus {
  arenas: {
    id: string;
    /** Null once the arena has left the content. */
    name: string | null;
    active: number;
    proposed: number;
    /** Active teams that aren't fighting at the moment. */
    sittingOut: number;
    nextRoundAt?: number;
    /** Matches of the round under way that are still to be fought. */
    matchesLeft: number;
    tournaments: { name: string; state: 'open' | 'running' | 'over' | 'called_off'; entrants: number; owed?: number }[];
  }[];
}
