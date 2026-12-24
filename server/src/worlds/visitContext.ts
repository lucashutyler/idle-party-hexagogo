import type { MailboxSystem } from '../game/social/MailboxSystem.js';
import type { NotifyVars } from '../game/social/NotificationService.js';
import type { ContentStore } from '../game/ContentStore.js';
import type { PlayerSaveData } from '../game/GameStateStore.js';
import type { TakeOutRefusal } from '../game/PlayerManager.js';
import type { AwayPlayers } from './AwayPlayers.js';
import type { SectionHashes } from './contentHashes.js';
import type { NameLock } from './NameLock.js';
import type { RoomAddress } from './traveller.js';
import { RoomPlaces } from './traveller.js';
import type { VisitRecords } from './VisitRecords.js';
import type { VisitStore } from './VisitStore.js';
import type { WorldLinks } from './WorldLinks.js';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** What visits need from the game. `PlayerManager` is one. */
export interface VisitGame {
  readonly away: AwayPlayers;
  readonly mailboxes: Pick<MailboxSystem, 'getMailbox' | 'mergeEntries' | 'discard' | 'getAllUsernames'>;
  readonly notify: { notify(username: string, eventKey: string, vars: NotifyVars): void };
  takeOut(username: string, options?: { now?: number; force?: boolean }): { save: PlayerSaveData } | { refusal: TakeOutRefusal };
  whyNotTakeOut(username: string): TakeOutRefusal | null;
  commissionOwnerOf(username: string): string | undefined;
  saveLeaver(username: string): Promise<void>;
  layAside(save: PlayerSaveData): void;
  bringIn(save: PlayerSaveData): unknown;
  /** For a player who comes back suspended. */
  keepOut(save: PlayerSaveData): void;
  forget(username: string): Promise<void>;
  readSaveData(username: string): Promise<{ data: PlayerSaveData; live: boolean } | null>;
  placeInWorld(username: string): RoomAddress | undefined;
  isAtWorldGate(username: string): boolean;
  isInDungeon(username: string): boolean;
  isOnline(username: string): boolean;
  getOnlinePlayers(): string[];
  arriveAsGuest(username: string): void;
  sendStateToPlayer(username: string): void;
  /** Tells every tab of theirs where to go on, if known, and closes it. */
  sendAway(username: string, url?: string): void;
}

export interface VisitContext {
  game: VisitGame;
  links: WorldLinks;
  store: VisitStore;
  records: VisitRecords;
  locks: NameLock;
  content: Pick<ContentStore, 'getWorld' | 'getStartTile' | 'getTileById' | 'getTileType' | 'getItem' | 'getAllBossSchedules'>;
  hashes: { readonly current: SectionHashes | null };
  /** Out of the game with a record that doesn't say so yet. */
  moving: Set<string>;
  /** While set, nothing new starts and no call is answered: the server is stopping or being reset. */
  paused: boolean;
  isSuspended(username: string): boolean;
  now(): number;
}

export const SHUTTING_DOWN = 'The server is restarting. Try again in a minute.';
export const UNDER_WAY = 'Your trip is already under way.';
export const NOT_NOW = 'That didn\'t work. You\'re still here.';
export const IN_DUNGEON = 'Leave the dungeon first.';

/** Why a guest is still here. */
export type StayReason = 'paused' | 'under_way' | 'silent' | 'updating' | 'in_dungeon' | 'failed';

export function placesOf({ content }: Pick<VisitContext, 'content'>): RoomPlaces {
  return new RoomPlaces(content.getWorld().tiles);
}
