import { renameMapKey } from '../UsernameKeyed.js';
import type { UsernameKeyed } from '../UsernameKeyed.js';
import type { CosmeticGrantStore, WaitingCosmetics } from './CosmeticGrantStore.js';

type IdsByPlayer = Map<string, Set<string>>;

/** Cosmetics given to players with no session, kept until they are in that player's own save. */
export class CosmeticGrants implements UsernameKeyed {
  private store?: CosmeticGrantStore;
  private readonly waiting: IdsByPlayer = new Map();
  /** In the player's session, but maybe not yet in their save file. */
  private readonly taken: IdsByPlayer = new Map();
  private isDirty = false;
  private writes: Promise<void> = Promise.resolve();

  async open(store: CosmeticGrantStore): Promise<void> {
    for (const { username, ids } of await store.load()) addAll(this.waiting, username, ids);
    this.store = store;
  }

  add(username: string, id: string): void {
    addAll(this.waiting, username, [id]);
    this.changed();
  }

  /** For the player's new session, again for each one until `settle`. They stay on file until then. */
  take(username: string): string[] {
    const ids = this.waiting.get(username);
    this.waiting.delete(username);
    if (ids) addAll(this.taken, username, [...ids]);
    return [...this.taken.get(username) ?? []];
  }

  takenNow(): WaitingCosmetics[] {
    return rowsOf(this.taken);
  }

  /** These are in the player's save file now. */
  settle(rows: readonly WaitingCosmetics[]): void {
    for (const { username, ids } of rows) {
      const left = this.taken.get(username);
      for (const id of ids) left?.delete(id);
      if (left?.size === 0) this.taken.delete(username);
    }
    if (rows.length > 0) this.changed();
  }

  rename(oldUsername: string, newUsername: string): void {
    const isNamed = this.waiting.has(oldUsername) || this.taken.has(oldUsername);
    renameMapKey(this.waiting, oldUsername, newUsername);
    renameMapKey(this.taken, oldUsername, newUsername);
    if (isNamed) this.changed();
  }

  /** Rejects when they can't be written; the next flush tries again. */
  flush(): Promise<void> {
    const write = async (): Promise<void> => {
      if (!this.isDirty || !this.store) return;
      this.isDirty = false;
      try {
        await this.store.save(rowsOf(this.waiting, this.taken));
      } catch (err) {
        this.isDirty = true;
        throw err;
      }
    };
    this.writes = this.writes.then(write, write);
    return this.writes;
  }

  private changed(): void {
    this.isDirty = true;
    this.flush().catch(err => console.error('[CosmeticGrants] Failed to save waiting cosmetics; trying again with the next save:', err));
  }
}

function addAll(map: IdsByPlayer, username: string, ids: readonly string[]): void {
  const held = map.get(username) ?? new Set<string>();
  for (const id of ids) held.add(id);
  map.set(username, held);
}

function rowsOf(...maps: readonly IdsByPlayer[]): WaitingCosmetics[] {
  const all: IdsByPlayer = new Map();
  for (const map of maps) for (const [username, ids] of map) addAll(all, username, [...ids]);
  return Array.from(all, ([username, ids]) => ({ username, ids: [...ids] }));
}
