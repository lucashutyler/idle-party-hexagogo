import { DEFAULT_WORLD_SETTINGS, worldSettingsProblem } from '@idle-party-rpg/shared';
import type { WorldPlacesCount, WorldSettings } from '@idle-party-rpg/shared';
import type { FriendInvites } from '../game/social/FriendInvites.js';
import type { AccountStore } from './AccountStore.js';
import { grantedAdminRole } from './AdminRoles.js';
import type { InviteListStore } from './InviteListStore.js';
import type { WorldSettingsStore } from './WorldSettingsStore.js';

const DAY_MS = 24 * 60 * 60_000;
const RECENT_MS = 10_000;

interface WorldPlacesDeps {
  store: WorldSettingsStore;
  accounts: AccountStore;
  inviteList: Pick<InviteListStore, 'has'>;
  friendInvites: Pick<FriendInvites, 'usedBy'>;
  isOnline(username: string): boolean;
  now?: () => number;
}

/** Who holds a place in this world, and who may still come in. See docs/architecture/auth.md → When the world is full. */
export class WorldPlaces {
  private current: WorldSettings = { ...DEFAULT_WORLD_SETTINGS };
  private recent: { full: boolean; at: number } | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly deps: WorldPlacesDeps) {
    this.now = deps.now ?? Date.now;
  }

  get settings(): Readonly<WorldSettings> {
    return this.current;
  }

  async load(): Promise<void> {
    this.current = await this.deps.store.load();
    this.recent = null;
  }

  /** Applies once saved. Returns why it was refused, or null. */
  change(patch: Partial<WorldSettings>): Promise<string | null> {
    const change = this.writes.then(async () => {
      const next = { ...this.current, ...patch };
      const problem = worldSettingsProblem(next);
      if (problem) return problem;
      await this.deps.store.save(next);
      this.current = next;
      this.recent = null;
      return null;
    });
    this.writes = change.catch(() => {});
    return change;
  }

  count(): WorldPlacesCount {
    const { playerCap: cap, activeDays } = this.current;
    const since = this.now() - activeDays * DAY_MS;
    let taken = 0;
    let characters = 0;
    for (const { username, deactivated, lastActiveAt, createdAt } of this.deps.accounts.getAllAccounts()) {
      if (!username || deactivated) continue;
      characters++;
      // lastActiveAt is only written on connecting and leaving, so someone who never leaves needs the check for being online.
      if (Date.parse(lastActiveAt ?? createdAt) >= since || this.deps.isOnline(username)) taken++;
    }
    return { taken, characters, cap, full: cap !== null && taken >= cap };
  }

  /** At most 10 seconds old, for what anyone may ask as often as they like. */
  isFullLately(): boolean {
    const now = this.now();
    if (!this.recent || now - this.recent.at >= RECENT_MS || now < this.recent.at) this.recent = { full: this.count().full, at: now };
    return this.recent.full;
  }

  /** Whether this address may play here: everyone who has a character, and anyone new while there is room or who was invited. */
  admits(email: string): boolean {
    const { accounts, inviteList, friendInvites } = this.deps;
    return accounts.getOldUsername(email) !== null
      || grantedAdminRole(email, accounts) !== null
      || inviteList.has(email)
      || friendInvites.usedBy(email) !== undefined
      || !this.count().full;
  }
}
