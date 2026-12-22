import path from 'path';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';

/** What staff did, oldest first. */
export interface StaffLogStore<T> {
  load(): Promise<T[]>;
  save(entries: readonly T[]): Promise<void>;
}

/** Their own folder, so a player can still be called `gifts`. */
const STAFF_DIR = path.resolve('data', 'staff');
export const GIFT_LOG_FILE = path.join(STAFF_DIR, 'gifts.json');
export const GIFT_CODE_FILE = path.join(STAFF_DIR, 'gift-codes.json');
export const BROADCAST_LOG_FILE = path.join(STAFF_DIR, 'broadcasts.json');
export const VIEW_LOG_FILE = path.join(STAFF_DIR, 'views.json');

export class JsonStaffLogStore<T> implements StaffLogStore<T> {
  constructor(private readonly file: string) {}

  /** A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<T[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value) || !value.every(isJsonObject)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than a list'));
      }
      return value as T[];
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[StaffLogStore] Moved an unreadable file to ${aside}; starting with an empty log:`, err.cause);
      return [];
    }
  }

  async save(entries: readonly T[]): Promise<void> {
    await writeJsonFileAtomic(this.file, entries, { space: 2, fsync: true });
  }
}

/** A staff log in memory. A change counts only once it is on disk, and changes run one at a time. */
export class StaffLog<T extends { id: string }> {
  private entries: readonly T[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: StaffLogStore<T>) {}

  async load(): Promise<void> {
    this.entries = await this.store.load();
  }

  all(): readonly T[] {
    return this.entries;
  }

  find(id: string): T | undefined {
    return this.entries.find(entry => entry.id === id);
  }

  add(entry: T): Promise<void> {
    return this.change(entries => [...entries, entry]);
  }

  replace(entry: T): Promise<void> {
    return this.change(entries => entries.map(old => (old.id === entry.id ? entry : old)));
  }

  private change(edit: (entries: readonly T[]) => readonly T[]): Promise<void> {
    const done = this.queue.then(async () => {
      const next = edit(this.entries);
      await this.store.save(next);
      this.entries = next;
    });
    this.queue = done.catch(() => {});
    return done;
  }
}
