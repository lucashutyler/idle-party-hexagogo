import path from 'path';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

/** Cosmetics given to players whose save isn't loaded. */
export interface WaitingCosmetics {
  username: string;
  ids: string[];
}

export interface CosmeticGrantStore {
  load(): Promise<WaitingCosmetics[]>;
  save(waiting: WaitingCosmetics[]): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const GRANTS_FILE = path.resolve('data', 'cosmetic-grants', 'waiting.json');

export class JsonCosmeticGrantStore implements CosmeticGrantStore {
  constructor(private readonly file: string = GRANTS_FILE) {}

  /** A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<WaitingCosmetics[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value) || !value.every(isWaiting)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than waiting cosmetics'));
      }
      return value;
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[CosmeticGrantStore] Moved an unreadable file to ${aside}; no cosmetics are waiting:`, err.cause);
      return [];
    }
  }

  async save(waiting: WaitingCosmetics[]): Promise<void> {
    await writeJsonFileAtomic(this.file, waiting, { fsync: true });
  }
}

function isWaiting(row: unknown): row is WaitingCosmetics {
  return isJsonObject(row) && typeof row.username === 'string' && Array.isArray(row.ids) && row.ids.every(id => typeof id === 'string');
}
