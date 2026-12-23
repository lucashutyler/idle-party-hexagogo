import { readdir, rm } from 'fs/promises';
import path from 'path';
import { arenaProblems } from '@idle-party-rpg/shared';
import type { ArenaDefinition, ArenaMatchLog, ArenaTournament, PartyGridPosition } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

export interface ArenaMember {
  username: string;
  gridPosition: PartyGridPosition;
}

/** A fixed set of players. It keeps its id and rating when the same players sign up again. */
export interface ArenaTeam {
  id: string;
  arenaId: string;
  members: ArenaMember[];
  captain: string;
  status: 'proposed' | 'active' | 'withdrawn';
  accepted: string[];
  /** When its status last changed. */
  since: number;
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  /** Newest first. */
  recentOpponents: string[];
  /** Different ones since the ratings last started again, as far as a season asks. */
  opponents: string[];
  /** When it last had no opponent. */
  satOutAt: number;
}

export interface SavedArenaMatch {
  id: string;
  arenaId: string;
  at: number;
  /** Team ids. */
  a: string;
  b: string;
  winner: 'a' | 'b' | null;
  /** What `a` gained and `b` lost. */
  ratingChange: number;
  tournament?: { name: string; round: number };
  hasLog?: true;
}

export interface ArenaPairing {
  /** The match gets this id. */
  id: string;
  a: string;
  b: string;
  /** Never leaves the server: whoever has it can work out the result. */
  seed: string;
}

export interface ArenaRound {
  /** Epoch time in rounds of `roundMinutes`. */
  index: number;
  roundMinutes: number;
  /** Matches of this round still to be fought. */
  pending: ArenaPairing[];
}

export interface BracketMatch {
  /** Null when nobody came through either match before it. */
  a: string | null;
  /** Null when `a` has no opponent. */
  b: string | null;
  seed: string;
  winner?: 'a' | 'b';
  /** Over without a winner, because no team in it could fight. */
  neither?: true;
  score?: [number, number];
  walkover?: true;
}

/** What one player is still to be told and given. */
export interface ArenaResult {
  username: string;
  /** 3 for both who lost a semi-final. Null for a team that wasn't in the bracket. */
  place: number | null;
  cosmeticIds: string[];
}

export interface ArenaTournamentRun {
  /** Names this one run. */
  id: string;
  arena: Omit<ArenaDefinition, 'tournaments'>;
  /** Copies, so a deploy can't change a tournament that teams have entered. */
  tournament: ArenaTournament;
  closesAt: number;
  /** Team ids. */
  entrants: string[];
  rounds: BracketMatch[][];
  nextRoundAt: number;
  state: 'open' | 'running' | 'over' | 'called_off';
  /** Absent once everyone has what they won. */
  owed?: ArenaResult[];
}

export interface SavedArenas {
  teams: ArenaTeam[];
  /** Oldest first. */
  matches: SavedArenaMatch[];
  /** By arena id. */
  rounds: Record<string, ArenaRound>;
  tournaments: ArenaTournamentRun[];
  /** By arena id: the season run that the ratings last started again for. */
  resets: Record<string, string>;
}

export interface ArenaStore {
  /** Undefined when nothing has been saved. */
  load(): Promise<SavedArenas | undefined>;
  save(arenas: SavedArenas): Promise<void>;
  saveLog(match: ArenaMatchLog): Promise<void>;
  loadLog(matchId: string): Promise<ArenaMatchLog | undefined>;
  /** Deletes every log but these. */
  keepLogs(matchIds: ReadonlySet<string>): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const ARENA_DIR = path.resolve('data', 'arena');
const MATCH_ID = /^[a-f0-9]{1,40}$/;

export class JsonArenaStore implements ArenaStore {
  private readonly file: string;
  private readonly logDir: string;

  constructor(dir: string = ARENA_DIR) {
    this.file = path.join(dir, 'arena.json');
    this.logDir = path.join(dir, 'matches');
  }

  /** A damaged file is moved aside and every arena starts empty, so the next save can't write over it. A failed read throws. */
  async load(): Promise<SavedArenas | undefined> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return undefined;
      if (!isSavedArenas(value)) throw new UnreadableDataFileError(this.file, new Error('it holds something other than arena teams'));
      return value;
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[ArenaStore] Moved an unreadable file to ${aside}; the arenas have no teams:`, err.cause);
      return undefined;
    }
  }

  async save(arenas: SavedArenas): Promise<void> {
    await writeJsonFileAtomic(this.file, arenas, { fsync: true });
  }

  async saveLog(match: ArenaMatchLog): Promise<void> {
    await writeJsonFileAtomic(this.logFile(match.id), match);
  }

  async loadLog(matchId: string): Promise<ArenaMatchLog | undefined> {
    if (!MATCH_ID.test(matchId)) return undefined;
    try {
      return await readJsonFile<ArenaMatchLog>(this.logFile(matchId));
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      console.error(`[ArenaStore] The log of match ${matchId} can't be read:`, err.cause);
      return undefined;
    }
  }

  async keepLogs(matchIds: ReadonlySet<string>): Promise<void> {
    const files = await readdir(this.logDir).catch(() => [] as string[]);
    for (const file of files) {
      if (!matchIds.has(path.basename(file, '.json'))) await rm(path.join(this.logDir, file), { force: true });
    }
  }

  private logFile(matchId: string): string {
    return path.join(this.logDir, `${matchId}.json`);
  }
}

const isText = (value: unknown): value is string => typeof value === 'string';
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const areNumbers = (...values: unknown[]): boolean => values.every(value => Number.isFinite(value));
const isWinner = (value: unknown): boolean => value === 'a' || value === 'b';
const isListOf = (value: unknown, check: (entry: unknown) => boolean): boolean => Array.isArray(value) && value.every(check);

function isSavedArenas(value: unknown): value is SavedArenas {
  return isJsonObject(value) && isListOf(value.teams, isTeam) && isListOf(value.matches, isMatch) && isListOf(value.tournaments, isRun)
    && isJsonObject(value.rounds) && Object.values(value.rounds).every(isRound) && isJsonObject(value.resets) && Object.values(value.resets).every(isText);
}

function isTeam(value: unknown): boolean {
  return isJsonObject(value) && isText(value.id) && isText(value.arenaId) && isText(value.captain) && isTexts(value.accepted) && isTexts(value.recentOpponents) && isTexts(value.opponents)
    && (value.status === 'proposed' || value.status === 'active' || value.status === 'withdrawn')
    && isListOf(value.members, member => isJsonObject(member) && isText(member.username) && areNumbers(member.gridPosition))
    && areNumbers(value.since, value.rating, value.wins, value.losses, value.draws, value.satOutAt);
}

function isMatch(value: unknown): boolean {
  return isJsonObject(value) && isText(value.id) && isText(value.arenaId) && isText(value.a) && isText(value.b)
    && (value.winner === null || isWinner(value.winner)) && areNumbers(value.at, value.ratingChange);
}

function isRound(value: unknown): boolean {
  return isJsonObject(value) && areNumbers(value.index, value.roundMinutes)
    && isListOf(value.pending, pairing => isJsonObject(pairing) && isText(pairing.id) && isText(pairing.a) && isText(pairing.b) && isText(pairing.seed));
}

function isBracketMatch(value: unknown): boolean {
  return isJsonObject(value) && (value.a === null || isText(value.a)) && (value.b === null || isText(value.b)) && isText(value.seed) && (value.winner === undefined || isWinner(value.winner));
}

function isRun(value: unknown): boolean {
  return isJsonObject(value) && isText(value.id) && isJsonObject(value.arena) && arenaProblems({ ...value.arena, tournaments: [value.tournament] }).length === 0
    && areNumbers(value.closesAt, value.nextRoundAt) && isTexts(value.entrants)
    && (value.state === 'open' || value.state === 'running' || value.state === 'over' || value.state === 'called_off')
    && isListOf(value.rounds, round => isListOf(round, isBracketMatch))
    && (value.owed === undefined || isListOf(value.owed, owed => isJsonObject(owed) && isText(owed.username) && isTexts(owed.cosmeticIds)));
}
