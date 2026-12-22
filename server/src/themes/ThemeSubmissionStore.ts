import path from 'path';
import type { ThemeSubmission } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';

export interface ThemeSubmissionStore {
  load(): Promise<ThemeSubmission[]>;
  save(submissions: readonly ThemeSubmission[]): Promise<void>;
}

const SUBMISSIONS_FILE = path.resolve('data', 'theme-submissions', 'submissions.json');

export class JsonThemeSubmissionStore implements ThemeSubmissionStore {
  constructor(private readonly file: string = SUBMISSIONS_FILE) {}

  /** A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<ThemeSubmission[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value) || !value.every(isJsonObject)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than a list of submissions'));
      }
      return value as unknown as ThemeSubmission[];
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[ThemeSubmissionStore] Moved an unreadable file to ${aside}; starting with no submissions:`, err.cause);
      return [];
    }
  }

  async save(submissions: readonly ThemeSubmission[]): Promise<void> {
    await writeJsonFileAtomic(this.file, submissions, { space: 2 });
  }
}
