/** Links a player may have out or used up. See docs/architecture/social.md → Invite a friend. */
export const FRIEND_INVITE_SLOTS = 5;
export const FRIEND_INVITE_TTL_MS = 14 * 24 * 60 * 60_000;
/** Query parameter of an invite link. */
export const FRIEND_INVITE_PARAM = 'invite';
export const FRIEND_INVITE_CODE = /^[A-Za-z0-9_-]{22}$/;

export interface FriendInviteLink {
  id: string;
  url: string;
  createdAt: number;
  expiresAt: number;
}

export interface FriendInviteUse {
  /** Absent until the new player picks one. */
  username?: string;
  usedAt: number;
}

export interface ServerFriendInvitesMessage {
  type: 'friend_invites';
  links: FriendInviteLink[];
  used: FriendInviteUse[];
  /** Links the player can still make. */
  left: number;
  /** Why the player can't make links yet. */
  blocked?: string;
  /** The world takes in invited players only. */
  worldFull?: true;
}

export type FriendInviteWaitReason = 'tutorial' | 'inviter_online' | 'seat' | 'free' | 'answer';

/** What a player who came by an invite link waits for before they join the inviter's party. */
export interface FriendInviteWait {
  username: string;
  waitingFor: FriendInviteWaitReason;
  /** While waiting for `tutorial`: the quest that ends it, when one is marked. */
  quest?: string;
}

/** What `POST /auth/invite` answers. One answer for a code that is unknown, used, expired or from a suspended player. */
export type FriendInviteLookup =
  | { valid: true; inviter: string; inviteOnly: boolean }
  | { valid: false; inviteOnly: boolean };

export interface ClientRequestFriendInvitesMessage {
  type: 'request_friend_invites';
}

export interface ClientCreateFriendInviteMessage {
  type: 'create_friend_invite';
}

export interface ClientRevokeFriendInviteMessage {
  type: 'revoke_friend_invite';
  id: string;
}

export type ClientFriendInviteMessage =
  | ClientRequestFriendInvitesMessage
  | ClientCreateFriendInviteMessage
  | ClientRevokeFriendInviteMessage;
