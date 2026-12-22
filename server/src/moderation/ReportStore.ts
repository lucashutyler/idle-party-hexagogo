import path from 'path';
import type { PlayerReport } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';

export interface ReportStore {
  load(): Promise<PlayerReport[]>;
  save(reports: readonly PlayerReport[]): Promise<void>;
}

const REPORT_FILE = path.resolve('data', 'moderation', 'reports.json');

export class JsonReportStore implements ReportStore {
  constructor(private readonly file: string = REPORT_FILE) {}

  /** A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<PlayerReport[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value) || !value.every(isJsonObject)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than a list of reports'));
      }
      return value as unknown as PlayerReport[];
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[ReportStore] Moved an unreadable file to ${aside}; starting with no reports:`, err.cause);
      return [];
    }
  }

  async save(reports: readonly PlayerReport[]): Promise<void> {
    await writeJsonFileAtomic(this.file, reports, { space: 2 });
  }
}
