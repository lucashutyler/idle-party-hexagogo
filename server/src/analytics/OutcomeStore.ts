import { readdir, unlink } from 'fs/promises';
import path from 'path';
import { displayPath, isDamagedDataFileError, isMissingFileError, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';
import { fromDayData, toDayData } from './OutcomeTables.js';
import type { OutcomeTables } from './OutcomeTables.js';

/** One set of game totals per UTC day (`YYYY-MM-DD`). Names no player. */
export interface OutcomeStore {
  /** Days with a record, oldest first. */
  days(): Promise<string[]>;
  /** Undefined when the day has no record, or a damaged one. */
  loadDay(day: string): Promise<OutcomeTables | undefined>;
  saveDay(day: string, tables: OutcomeTables): Promise<void>;
  deleteDaysBefore(day: string): Promise<void>;
}

const DAY_FILE = /^outcomes-(\d{4}-\d{2}-\d{2})\.json$/;

export class JsonOutcomeStore implements OutcomeStore {
  constructor(private readonly dir: string = path.resolve('data', 'analytics')) {}

  async days(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).flatMap(name => DAY_FILE.exec(name)?.[1] ?? []).sort();
    } catch (err) {
      if (isMissingFileError(err)) return [];
      throw err;
    }
  }

  async loadDay(day: string): Promise<OutcomeTables | undefined> {
    try {
      const saved = await readJsonFile<unknown>(this.fileOf(day));
      return saved === undefined ? undefined : fromDayData(saved);
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.fileOf(day));
      console.error(`[Outcomes] ${displayPath(this.fileOf(day))} is damaged; moved it to ${displayPath(aside)}`);
      return undefined;
    }
  }

  async saveDay(day: string, tables: OutcomeTables): Promise<void> {
    await writeJsonFileAtomic(this.fileOf(day), toDayData(day, tables));
  }

  async deleteDaysBefore(day: string): Promise<void> {
    for (const saved of await this.days()) {
      if (saved < day) await unlink(this.fileOf(saved));
    }
  }

  private fileOf(day: string): string {
    return path.join(this.dir, `outcomes-${day}.json`);
  }
}
