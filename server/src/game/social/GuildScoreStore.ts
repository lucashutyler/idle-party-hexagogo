import path from 'path';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

export interface GuildScore {
  guildId: string;
  xp: number;
  clears: number;
}

/** A finished week keeps names, because a guild can be gone by the time it is read. */
export interface PastGuildScore extends GuildScore {
  name: string;
}

export interface SavedGuildScores {
  weekStart: number;
  scores: GuildScore[];
  last?: { weekStart: number; scores: PastGuildScore[] };
}

export interface GuildScoreStore {
  /** Undefined when nothing has been saved. */
  load(): Promise<SavedGuildScores | undefined>;
  save(scores: SavedGuildScores): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const SCORE_FILE = path.resolve('data', 'guild-scores', 'scores.json');

function isGuildScore(value: unknown): value is GuildScore {
  return isJsonObject(value)
    && typeof value.guildId === 'string'
    && Number.isFinite(value.xp)
    && Number.isFinite(value.clears);
}

function isPastGuildScore(value: unknown): value is PastGuildScore {
  return isGuildScore(value) && typeof (value as { name?: unknown }).name === 'string';
}

export class JsonGuildScoreStore implements GuildScoreStore {
  constructor(private readonly file: string = SCORE_FILE) {}

  /** A damaged file is moved aside and the scores start again, so the next save can't write over it. A failed read throws. */
  async load(): Promise<SavedGuildScores | undefined> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return undefined;
      if (!isJsonObject(value) || !Number.isFinite(value.weekStart) || !Array.isArray(value.scores)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than guild scores'));
      }
      const { last } = value;
      return {
        weekStart: value.weekStart as number,
        scores: value.scores.filter(isGuildScore),
        ...(isJsonObject(last) && Number.isFinite(last.weekStart) && Array.isArray(last.scores)
          ? { last: { weekStart: last.weekStart as number, scores: last.scores.filter(isPastGuildScore) } }
          : {}),
      };
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[GuildScoreStore] Moved an unreadable file to ${aside}; starting with no scores:`, err.cause);
      return undefined;
    }
  }

  async save(scores: SavedGuildScores): Promise<void> {
    await writeJsonFileAtomic(this.file, scores, { space: 2 });
  }
}
