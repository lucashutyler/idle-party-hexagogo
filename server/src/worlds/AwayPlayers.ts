import type { FriendRequest, NotificationEntry } from '@idle-party-rpg/shared';
import type { PlayerSaveData } from '../game/GameStateStore.js';

/** What goes on at home without the player. */
export interface HomeNews {
  inbox(username: string): NotificationEntry[];
  friends(username: string): string[];
  friendRequests(username: string): FriendRequest[];
}

/** The frozen saves of players who are in another world, or on their way. See docs/architecture/worlds.md → Home while a player is away. */
export class AwayPlayers {
  private readonly saves = new Map<string, PlayerSaveData>();

  constructor(private readonly news: HomeNews) {}

  has(username: string): boolean {
    return this.saves.has(username);
  }

  get(username: string): Readonly<PlayerSaveData> | undefined {
    return this.saves.get(username);
  }

  all(): Readonly<PlayerSaveData>[] {
    return [...this.saves.values()];
  }

  set(save: PlayerSaveData): void {
    this.saves.set(save.username, save);
  }

  /** Changes the save, which goes to disk with the next pass. */
  patch(username: string, patch: Partial<PlayerSaveData>): PlayerSaveData | undefined {
    const save = this.saves.get(username);
    if (!save) return undefined;
    const patched = { ...save, ...patch };
    this.saves.set(username, patched);
    return patched;
  }

  /** Brings the save up to date with what happened at home. Returns it when that changed anything. */
  refresh(username: string): PlayerSaveData | undefined {
    const save = this.saves.get(username);
    if (!save) return undefined;
    const now = {
      notifications: this.news.inbox(username),
      friends: this.news.friends(username),
      outgoingFriendRequests: this.news.friendRequests(username),
    };
    const had = { notifications: save.notifications ?? [], friends: save.friends ?? [], outgoingFriendRequests: save.outgoingFriendRequests ?? [] };
    return JSON.stringify(now) === JSON.stringify(had) ? undefined : this.patch(username, structuredClone(now));
  }

  /** Lets go of the player, with their save up to date. */
  release(username: string): PlayerSaveData | undefined {
    this.refresh(username);
    const save = this.saves.get(username);
    this.saves.delete(username);
    return save;
  }
}
