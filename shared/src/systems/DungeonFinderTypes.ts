import type { ClassName } from './CharacterStats.js';

export const MAX_FINDER_DUNGEONS = 3;
export const MIN_FINDER_PARTY_SIZE = 2;
/** How many players to wait for when neither the player nor the dungeon says. */
export const DEFAULT_FINDER_PARTY_SIZE = 3;

export interface DungeonFinderSeat {
  className: ClassName;
  level: number;
}

export interface DungeonFinderMember {
  username: string;
  /** Standing in the entrance room. */
  here: boolean;
  /** Pressed Ready and has the game open. */
  ready: boolean;
  /** Wasn't ready the last time the group was asked. */
  missed?: true;
}

export interface DungeonFinderQueued {
  step: 'queued';
  dungeonIds: string[];
  /** Absent when each dungeon's own default applies. */
  minSize?: number;
  since: number;
  /** Time in line when this was sent, in whole minutes, for a player whose clock is wrong. */
  waitedMs?: number;
}

/** Nobody is named until everyone has said yes. */
export interface DungeonFinderOffer {
  step: 'offer';
  groupId: string;
  dungeonId: string;
  expiresAt: number;
  /** Time left when this was sent, for a player whose clock is wrong. */
  leftMs?: number;
  seats: DungeonFinderSeat[];
  accepted: number;
  answered?: true;
}

export interface DungeonFinderGroup {
  step: 'gathering' | 'ready';
  groupId: string;
  dungeonId: string;
  /** The entrance the group meets at. */
  roomId: string;
  expiresAt: number;
  /** As in an offer; in whole minutes while gathering. */
  leftMs?: number;
  members: DungeonFinderMember[];
  /** Why the dungeon won't take the group, though everyone is there. */
  problem?: string;
}

/** Where a player is with the dungeon finder. See docs/architecture/social.md → Dungeon finder. */
export type DungeonFinderState = DungeonFinderQueued | DungeonFinderOffer | DungeonFinderGroup;

// --- Client -> Server messages ---

/** Look for a group, alone or for the whole party. Sent again, it changes what is looked for. */
export interface ClientJoinDungeonFinderMessage {
  type: 'join_dungeon_finder';
  dungeonIds: string[];
  /** The fewest players to go with, 2 to 5. */
  minSize?: number;
}

/** Stop looking, turn an offer down, or leave the group. */
export interface ClientLeaveDungeonFinderMessage {
  type: 'leave_dungeon_finder';
}

export interface ClientAnswerDungeonOfferMessage {
  type: 'answer_dungeon_offer';
  groupId: string;
  accept: boolean;
}

/** From an owner or leader while nobody is being asked, `ready: true` asks everyone again. */
export interface ClientReadyDungeonGroupMessage {
  type: 'ready_dungeon_group';
  groupId: string;
  ready: boolean;
}

export type ClientDungeonFinderMessage =
  | ClientJoinDungeonFinderMessage
  | ClientLeaveDungeonFinderMessage
  | ClientAnswerDungeonOfferMessage
  | ClientReadyDungeonGroupMessage;
