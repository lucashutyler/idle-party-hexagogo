import path from 'path';
import { DUNGEON_RECORD_METRICS } from '@idle-party-rpg/shared';
import type { DungeonRecordHolder, DungeonRecordMetric } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from './JsonFiles.js';

export interface DungeonRecord {
  dungeonId: string;
  metric: DungeonRecordMetric;
  value: number;
  at: number;
  holders: DungeonRecordHolder[];
}

export interface DungeonRecordStore {
  load(): Promise<DungeonRecord[]>;
  save(records: readonly DungeonRecord[]): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const RECORD_FILE = path.resolve('data', 'dungeon-records', 'records.json');

function isHolder(value: unknown): value is DungeonRecordHolder {
  return isJsonObject(value) && typeof value.username === 'string' && Number.isFinite(value.level)
    && (value.className === undefined || typeof value.className === 'string');
}

function isRecord(value: unknown): value is DungeonRecord {
  return isJsonObject(value)
    && typeof value.dungeonId === 'string'
    && (DUNGEON_RECORD_METRICS as readonly unknown[]).includes(value.metric)
    && Number.isFinite(value.value)
    && Number.isFinite(value.at)
    && Array.isArray(value.holders) && value.holders.length > 0 && value.holders.every(isHolder);
}

export class JsonDungeonRecordStore implements DungeonRecordStore {
  constructor(private readonly file: string = RECORD_FILE) {}

  /** A damaged file is moved aside and the records start again, so the next save can't write over it. A failed read throws. */
  async load(): Promise<DungeonRecord[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value)) throw new UnreadableDataFileError(this.file, new Error('it holds something other than dungeon records'));
      return value.filter(isRecord);
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[DungeonRecordStore] Moved an unreadable file to ${aside}; starting with no records:`, err.cause);
      return [];
    }
  }

  async save(records: readonly DungeonRecord[]): Promise<void> {
    await writeJsonFileAtomic(this.file, records);
  }
}
