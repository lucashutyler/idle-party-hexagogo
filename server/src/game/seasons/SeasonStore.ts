import path from 'path';
import { SEASON_BOARD_INFO, seasonProblems } from '@idle-party-rpg/shared';
import type { SeasonBoard, SeasonDefinition } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

export interface PlayerSeasonScore {
  xp: number;
  /** Decides their ladder: their level at the first XP that a ladder of players counted. */
  level: number;
}

export interface GuildSeasonScore {
  xp: number;
  clears: number;
}

export interface SavedSeason {
  /** `<season id>@<start>`, one run of a season. */
  occurrence: string;
  startsAt: number;
  endsAt: number;
  /** A copy, so a deploy can't move the end or drop the season. */
  definition: SeasonDefinition;
  players: Record<string, PlayerSeasonScore>;
  guilds: Record<string, GuildSeasonScore>;
}

/** A guild keeps its name and a team its players here, because either can be gone by the time this is read. */
export type PastSeasonRow = { rank: number; score: number } & ({ username: string } | { guildId: string; guildName: string } | { members: string[] });

/** Everything one player won. */
export interface SeasonWinner {
  username: string;
  cosmeticIds: string[];
  places: { ladder: string; rank: number; guildName?: string; isTeam?: true }[];
}

export interface PastSeason {
  occurrence: string;
  name: string;
  icon?: string;
  startsAt: number;
  endsAt: number;
  /** When it would have ended if nobody had ended it early. */
  plannedEnd: number;
  /** The top places, and every one that won a prize. */
  ladders: { id: string; name: string; board: SeasonBoard; rows: PastSeasonRow[] }[];
  /** Winners who may not have their prizes yet. Absent once all do. */
  owed?: SeasonWinner[];
}

export interface SavedSeasons {
  current?: SavedSeason;
  /** Newest first. */
  past: PastSeason[];
}

export interface SeasonStore {
  /** Undefined when nothing has been saved. */
  load(): Promise<SavedSeasons | undefined>;
  save(seasons: SavedSeasons): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const STANDINGS_FILE = path.resolve('data', 'season-standings', 'standings.json');

export class JsonSeasonStore implements SeasonStore {
  constructor(private readonly file: string = STANDINGS_FILE) {}

  /** A damaged file is moved aside and the ladders start again, so the next save can't write over it. A failed read throws. */
  async load(): Promise<SavedSeasons | undefined> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return undefined;
      if (!isJsonObject(value) || !Array.isArray(value.past) || !value.past.every(isPast) || (value.current !== undefined && !isSeason(value.current))) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than season standings'));
      }
      return value as unknown as SavedSeasons;
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[SeasonStore] Moved an unreadable file to ${aside}; the season starts again from zero:`, err.cause);
      return undefined;
    }
  }

  async save(seasons: SavedSeasons): Promise<void> {
    await writeJsonFileAtomic(this.file, seasons, { fsync: true });
  }
}

const isText = (value: unknown): value is string => typeof value === 'string';
const areNumbers = (...values: unknown[]): boolean => values.every(value => Number.isFinite(value));
const isScores = (value: unknown, ...fields: string[]): boolean =>
  isJsonObject(value) && Object.values(value).every(score => isJsonObject(score) && areNumbers(...fields.map(field => score[field])));

function isSeason(value: unknown): boolean {
  return isJsonObject(value) && isText(value.occurrence) && areNumbers(value.startsAt, value.endsAt) && seasonProblems(value.definition).length === 0
    && isScores(value.players, 'xp', 'level') && isScores(value.guilds, 'xp', 'clears');
}

function isPast(value: unknown): boolean {
  return isJsonObject(value) && isText(value.occurrence) && isText(value.name) && areNumbers(value.startsAt, value.endsAt, value.plannedEnd)
    && Array.isArray(value.ladders) && value.ladders.every(isPastLadder)
    && (value.owed === undefined || (Array.isArray(value.owed) && value.owed.every(isWinner)));
}

function isPastLadder(value: unknown): boolean {
  return isJsonObject(value) && isText(value.id) && isText(value.name) && isJsonObject(value.board) && isText(value.board.kind) && value.board.kind in SEASON_BOARD_INFO
    && Array.isArray(value.rows) && value.rows.every(row => isJsonObject(row) && areNumbers(row.rank, row.score)
      && (isText(row.username) || (isText(row.guildId) && isText(row.guildName)) || (Array.isArray(row.members) && row.members.every(isText))));
}

function isWinner(value: unknown): boolean {
  return isJsonObject(value) && isText(value.username) && Array.isArray(value.cosmeticIds) && value.cosmeticIds.every(isText)
    && Array.isArray(value.places) && value.places.every(place => isJsonObject(place) && isText(place.ladder) && areNumbers(place.rank));
}
