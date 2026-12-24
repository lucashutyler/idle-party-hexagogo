import type { ChatMessage } from './SocialTypes.js';

/**
 * Who can send a player direct messages. `requests`: people they know, and a request from anyone else.
 * `known`: friends, guildmates and party members. See docs/architecture/social.md → Who can reach a player.
 */
export const DIRECT_MESSAGE_POLICIES = ['everyone', 'requests', 'known', 'nobody'] as const;
export type DirectMessagePolicy = typeof DIRECT_MESSAGE_POLICIES[number];

export const FRIEND_REQUEST_POLICIES = ['everyone', 'nobody'] as const;
export type FriendRequestPolicy = typeof FRIEND_REQUEST_POLICIES[number];

export interface PrivacySettings {
  directMessages: DirectMessagePolicy;
  friendRequests: FriendRequestPolicy;
  /** Friends and guildmates can see where the player is, and other players can follow them. */
  shareLocation: boolean;
}

export const DEFAULT_PRIVACY: Readonly<PrivacySettings> = { directMessages: 'requests', friendRequests: 'everyone', shareLocation: true };

/** Reads settings from a save or a message; anything missing or unknown stays as in `base`. */
export function sanitizePrivacy(raw: unknown, base: Readonly<PrivacySettings> = DEFAULT_PRIVACY): PrivacySettings {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof PrivacySettings, unknown>>;
  return {
    directMessages: DIRECT_MESSAGE_POLICIES.find(p => p === value.directMessages) ?? base.directMessages,
    friendRequests: FRIEND_REQUEST_POLICIES.find(p => p === value.friendRequests) ?? base.friendRequests,
    shareLocation: typeof value.shareLocation === 'boolean' ? value.shareLocation : base.shareLocation,
  };
}

/** Direct messages from someone the player doesn't know, waiting for an answer. */
export interface MessageRequest {
  username: string;
  messages: ChatMessage[];
}

/** Where a player is, as the viewer may know it. With no names, they are somewhere the viewer hasn't found. */
export interface PlayerPlace {
  zoneName?: string;
  mapName?: string;
  roomName?: string;
  inDungeon?: true;
  dungeonName?: string;
  /** They are in another world, and nothing else here is set. */
  visitingWorld?: string;
}

export interface ClientSetPrivacyMessage {
  type: 'set_privacy';
  /** Only the settings that change, so two quick changes can't undo each other. */
  privacy: Partial<PrivacySettings>;
}

export interface ClientAnswerMessageRequestMessage {
  type: 'answer_message_request';
  username: string;
  accept: boolean;
}

export interface ClientRequestPlayerLocationsMessage {
  type: 'request_player_locations';
}

export type ClientPrivacyMessage =
  | ClientSetPrivacyMessage
  | ClientAnswerMessageRequestMessage
  | ClientRequestPlayerLocationsMessage;

/** With `full`, every open request; otherwise only the ones that changed, and one without messages has gone. */
export interface ServerMessageRequestsMessage {
  type: 'message_requests';
  requests: MessageRequest[];
  full: boolean;
}

/** Friends and guildmates whose place the viewer may see. Anyone left out carries no reason. */
export interface ServerPlayerLocationsMessage {
  type: 'player_locations';
  places: (PlayerPlace & { username: string })[];
}
