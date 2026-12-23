import { renameFields } from '../game/UsernameKeyed.js';
import type { GiftCodeUse, GiftCodeUseStore } from './GiftCodeUseStore.js';

interface SetUses {
  byEmail: Map<string, GiftCodeUse>;
  countByCode: Map<string, number>;
}

/** Who used which code, in memory and on disk. */
export class GiftCodeUses {
  private readonly bySet = new Map<string, SetUses>();

  constructor(private readonly store: GiftCodeUseStore) {}

  /** Drops each `pending` use whose gift never arrived. */
  async load(hasArrived: (use: GiftCodeUse) => boolean): Promise<void> {
    const saved = await this.store.load();
    const kept = saved.filter(use => !use.pending || hasArrived(use)).map(settled);
    if (saved.some(use => use.pending)) await this.store.save(kept);
    for (const use of kept) this.count(use);
  }

  /** Oldest first. */
  of(setId: string): GiftCodeUse[] {
    return [...this.bySet.get(setId)?.byEmail.values() ?? []];
  }

  by(setId: string, email: string): GiftCodeUse | undefined {
    return this.bySet.get(setId)?.byEmail.get(email);
  }

  countOf(setId: string): number {
    return this.bySet.get(setId)?.byEmail.size ?? 0;
  }

  countOfCode(setId: string, code: string): number {
    return this.bySet.get(setId)?.countByCode.get(code) ?? 0;
  }

  /** Counts a use before it is saved, so the next one checked sees it. */
  count(use: GiftCodeUse): void {
    const set = this.bySet.get(use.setId) ?? { byEmail: new Map(), countByCode: new Map() };
    this.bySet.set(use.setId, set);
    set.byEmail.set(use.email, use);
    set.countByCode.set(use.code, (set.countByCode.get(use.code) ?? 0) + 1);
  }

  /** Saves uses that are already counted, or uncounts them all. */
  async save(uses: readonly GiftCodeUse[]): Promise<void> {
    try {
      await this.store.append(uses);
    } catch (err) {
      for (const use of uses) this.uncount(use);
      throw err;
    }
  }

  async settle(uses: readonly GiftCodeUse[]): Promise<void> {
    const done = uses.map(settled);
    await this.store.append(done);
    for (const use of done) this.bySet.get(use.setId)!.byEmail.set(use.email, use);
  }

  /** Returns what `rewrite` has to save. In place, because a gift on its way reads the name from here. */
  rename(oldUsername: string, newUsername: string): GiftCodeUse[] {
    const uses = [...this.bySet.values()].flatMap(set => [...set.byEmail.values()]).filter(use => use.username === oldUsername);
    for (const use of uses) renameFields(use, ['username'], oldUsername, newUsername);
    return uses;
  }

  /** Saves uses again as they are by now: one may have been settled or taken back since. */
  async rewrite(uses: readonly GiftCodeUse[]): Promise<void> {
    await this.store.append(uses.flatMap(({ setId, email }) => this.by(setId, email) ?? []));
  }

  private uncount({ setId, email, code }: GiftCodeUse): void {
    const { byEmail, countByCode } = this.bySet.get(setId)!;
    byEmail.delete(email);
    countByCode.set(code, countByCode.get(code)! - 1);
  }
}

function settled({ pending: _pending, ...use }: GiftCodeUse): GiftCodeUse {
  return use;
}
