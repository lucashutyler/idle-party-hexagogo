import path from 'path';
import type { Commission } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

export interface CommissionStore {
  load(): Promise<Commission[]>;
  save(commissions: Commission[]): Promise<void>;
}

const COMMISSION_FILE = path.resolve('data', 'commissions.json');

/** Open commissions in data/commissions.json, so escrowed items survive a restart. */
export class JsonCommissionStore implements CommissionStore {
  private readonly file: string;

  constructor(file: string = COMMISSION_FILE) {
    this.file = file;
  }

  /** A damaged file is moved aside and nothing is restored, so the next save can't write over it. */
  async load(): Promise<Commission[]> {
    try {
      return await readCommissions(this.file) ?? [];
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[CommissionStore] Moved an unreadable file to ${aside}; starting with no commissions:`, err.cause);
      return [];
    }
  }

  async save(commissions: Commission[]): Promise<void> {
    await writeJsonFileAtomic(this.file, commissions, { space: 2 });
  }
}

async function readCommissions(file: string): Promise<Commission[] | undefined> {
  const value = await readJsonFile<unknown>(file);
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(isJsonObject)) {
    throw new UnreadableDataFileError(file, new Error('it holds something other than a list of commissions'));
  }
  return value as unknown as Commission[];
}
