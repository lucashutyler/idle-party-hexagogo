// ── Social System Types ─────────────────────────────────────

import type { GoldGain } from './OutcomeTypes.js';
import type { ClientReportPlayerMessage } from './ReportTypes.js';
import type { NotificationEntry, NotificationPreferences } from './NotificationTypes.js';
// Must stay `import type`: erases the HenchmanTypes <-> SocialTypes cycle at compile time.
import type { HiredHenchman } from './HenchmanTypes.js';
import type { PartyAutoRetreatInfo } from './ForecastTypes.js';
import type { ChatLineReactions, ChatReaction, ClientReactChatMessage } from './ChatReactions.js';
import type { ClientPrivacyMessage, PrivacySettings } from './PrivacyTypes.js';
import type { ClientFriendInviteMessage, FriendInviteWait } from './FriendInviteTypes.js';
import type { ClientDungeonFinderMessage } from './DungeonFinderTypes.js';
import type { ClientInnMessage } from './InnTypes.js';
import type { ClientHomeMessage } from './HomeTypes.js';
import type { ClientMentoring, ClientSetMentorMessage } from './Mentoring.js';
import type { ClientGuildMessage, GuildApplicationInfo, GuildInfo, GuildInviteInfo, GuildMemberEntry, GuildMuteInfo, OwnGuildApplicationInfo } from './GuildTypes.js';

// --- Friend System ---
export interface FriendRequest {
  fromUsername: string;
  toUsername: string;
  timestamp: number;
}

export interface FriendEntry {
  username: string;
  addedAt: number;
}

// --- Party System ---
export type PartyRole = 'owner' | 'leader' | 'member';
export type PartyGridPosition = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const MAX_PARTY_SIZE = 5;
/** Henchmen one party may hold at once, each a different henchman. Henchmen also count toward MAX_PARTY_SIZE. */
export const MAX_HENCHMEN_PER_PARTY = MAX_PARTY_SIZE - 1;

export interface GamePartyMember {
  username: string;
  role: PartyRole;
  gridPosition: PartyGridPosition;
  /** Resolved at send time, never persisted. */
  level?: number;
  className?: string;
}

export interface GamePartyInfo {
  id: string;
  members: GamePartyMember[];
  /** Never merge into `members` — member call sites all resolve an account. Grid slots are shared. */
  henchmen?: HiredHenchman[];
  /** Auto-retreat policy in effect: the party owner's setting. */
  autoRetreat?: PartyAutoRetreatInfo;
  /** While on and with a route to walk, the party spends `AUTO_RUN_ROOM_MS` on each room, leaving its fight early. */
  autoRun?: boolean;
  /** Digest of the party's forecast inputs; a forecast whose `partyKey` differs is stale. */
  forecastKey?: string;
}

/** How long a party invite stays open. */
export const PARTY_INVITE_TTL_MS = 24 * 60 * 60 * 1000;

/** A party may have this many invites out for each player in it; henchmen don't count. */
export const PARTY_INVITES_PER_MEMBER = 1;

export interface PartyInvite {
  partyId: string;
  inviterUsername: string;
  targetUsername: string;
  timestamp: number;
  /** Absent → `timestamp + PARTY_INVITE_TTL_MS`. */
  expiresAt?: number;
  /** It answers the target's own request to join, so they set off as soon as nothing would be lost. */
  requested?: boolean;
  /** Sent for a friend who came by an invite link; doesn't count toward `PARTY_INVITES_PER_MEMBER`. */
  byLink?: boolean;
  /** Sent by the dungeon finder; doesn't count toward `PARTY_INVITES_PER_MEMBER` either. */
  finder?: boolean;
  /** The target accepted and is travelling to the party; they join when they reach its room. */
  accepted?: boolean;
  /** Where the inviting party is, filled per viewer at send time and never stored. Absent when unknown. */
  roomName?: string;
  zoneName?: string;
  sameMap?: boolean;
  sameRoom?: boolean;
  /** Why the target can't travel to the party from where they stand; filled per viewer at send time, never stored. */
  tripBlocked?: string;
  /** For the party's owner and leaders: the target would join when the party reaches them, so Pick up is offered. Never stored. */
  canPickUp?: true;
  /** With `canPickUp`: why the party can't go there from where it stands. Never stored. */
  pickUpBlocked?: string;
  /** For the target: the inviting party is on its way to pick them up. Never stored. */
  comingForYou?: true;
}

/** The invites that count toward how many a party may have out. */
export function cappedInvites<T extends Pick<PartyInvite, 'byLink' | 'finder'>>(invites: readonly T[]): T[] {
  return invites.filter(invite => !invite.byLink && !invite.finder);
}

/** Where a party is heading: another player's room, following them until it gets there. */
export interface PartyHeadingInfo {
  username: string;
  /** Joining them on arrival: they hold an invite from the party. */
  pickUp?: true;
}

export function partyInviteExpiresAt(invite: Pick<PartyInvite, 'timestamp' | 'expiresAt'>): number {
  return invite.expiresAt ?? invite.timestamp + PARTY_INVITE_TTL_MS;
}

/** How long a request to join a party stays open. */
export const PARTY_JOIN_REQUEST_TTL_MS = PARTY_INVITE_TTL_MS;

/** A player asking a party for an invite. A player has at most one open. */
export interface PartyJoinRequest {
  partyId: string;
  requesterUsername: string;
  /** The member they asked. */
  targetUsername: string;
  timestamp: number;
  expiresAt: number;
  /** Filled per viewer at send time: where the party is for the requester, where the requester is for the party. */
  roomName?: string;
  zoneName?: string;
  sameMap?: boolean;
  /** For the party's owner and leaders: the requester stands in the party's room. */
  sameRoom?: boolean;
  /** For the party's owner and leaders: told yes, the requester would join when the party reaches them, so Pick up is offered. */
  canPickUp?: true;
  /** With `canPickUp`: why the party can't go there from where it stands. */
  pickUpBlocked?: string;
}

/** Whose invites, or requests to join, a player accepts without being asked. */
export interface AutoAcceptRule {
  everyone?: boolean;
  friends?: boolean;
  guild?: boolean;
  users?: string[];
}

export interface PartyAutoAccept {
  invites: AutoAcceptRule;
  requests: AutoAcceptRule;
}

export type AutoAcceptKind = keyof PartyAutoAccept;

export const MAX_AUTO_ACCEPT_USERS = 50;
const MAX_USERNAME_CHARS = 40;

function sanitizeRule(value: unknown): AutoAcceptRule {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const users = Array.isArray(v.users)
    ? [...new Set(v.users.filter((u): u is string => typeof u === 'string' && u.length > 0 && u.length <= MAX_USERNAME_CHARS))].slice(0, MAX_AUTO_ACCEPT_USERS)
    : [];
  return {
    ...(v.everyone === true ? { everyone: true } : {}),
    ...(v.friends === true ? { friends: true } : {}),
    ...(v.guild === true ? { guild: true } : {}),
    ...(users.length > 0 ? { users } : {}),
  };
}

/** Anything unreadable means "ask me". */
export function sanitizePartyAutoAccept(value: unknown): PartyAutoAccept {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return { invites: sanitizeRule(v.invites), requests: sanitizeRule(v.requests) };
}

export interface AutoAcceptFacts {
  isFriend: boolean;
  isGuildmate: boolean;
}

export function autoAcceptMatches(rule: AutoAcceptRule, username: string, facts: AutoAcceptFacts): boolean {
  if (rule.everyone) return true;
  if (rule.friends && facts.isFriend) return true;
  if (rule.guild && facts.isGuildmate) return true;
  return (rule.users ?? []).includes(username);
}

export function isAutoAcceptOn(rule: AutoAcceptRule): boolean {
  return !!(rule.everyone || rule.friends || rule.guild || rule.users?.length);
}

// --- Trade System ---
export type TradeStatus = 'pending' | 'countered' | 'confirmed' | 'cancelled';

export interface TradeOfferItem {
  itemId: string;
  quantity: number;
}

export interface TradeOffer {
  username: string;
  items: TradeOfferItem[];
  /** Already out of the player's purse: the trade holds it until it is done or called off. */
  gold?: number;
}

/**
 * Trades are asynchronous: they persist server-side until both parties confirm or
 * either cancels. Each player can have multiple proposed trades — listed in
 * ClientSocialState.proposedTrades. `lastUpdatedBy` indicates who needs to act next:
 * the OTHER player. (If `lastUpdatedBy === self`, you are waiting on the partner.)
 */
export interface TradeState {
  id: string;
  status: TradeStatus;
  initiator: TradeOffer;
  target: TradeOffer | null;
  timestamp: number;
  /** Username of the player who last took action on this trade (proposed/countered). */
  lastUpdatedBy: string;
  /**
   * Confirmation token, rotated on every offer change. A `confirm_trade` must echo
   * the nonce of the exact offer the player saw, so a captured confirm frame
   * cannot be replayed and an offer cannot be swapped out from under a
   * confirmation already in flight.
   */
  nonce: string;
  cancelReason?: string;
}

// --- Mailbox / Gift System ---
/** How long a player's gift waits before it goes back to its sender. */
export const GIFT_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
/** Gifts with gold one player can have waiting in another's mailbox. */
export const MAX_GOLD_GIFTS_WAITING = 10;

/** What one mailbox entry holds: an item stack, gold, or both. The same shape for gifts from staff and from players. */
export interface MailboxContents {
  itemId?: string;
  /** Set whenever `itemId` is. */
  quantity?: number;
  gold?: number;
  message?: string;
}

export interface MailboxEntry extends MailboxContents {
  id: string;
  fromUsername: string;
  sentAt: number;
  /** When it goes back to its sender. Only player gifts on their way out have one. */
  expiresAt?: number;
  /** From the game's staff, with the send it belongs to: it can be taken or thrown away, never sent back. */
  staffGiftId?: string;
  /** A share of a guild room's reward: it can be taken or thrown away, and never expires or goes back. */
  war?: true;
  /** True if this entry is a returned (denied) gift back to the original sender. */
  returned?: boolean;
  /** An item coming back from a commission: it can only be taken, never sent back. */
  commission?: boolean;
  /** From the Market: gold for a sale, or a lot that didn't sell. It can only be taken, and is `returned` too. */
  market?: 'sold' | 'unsold';
  /** What its gold counts as in the game totals once taken, when the flags above don't say. */
  goldReason?: GoldGain;
}

// --- Chat System ---
export type ChatChannelType = 'tile' | 'zone' | 'party' | 'guild' | 'alliance' | 'dm' | 'global' | 'server';

/** Set by the server for a chat command or a guild's message of the day, so a typed line can't pass for one. */
export type ChatMessageKind = 'roll' | 'action' | 'motd';

export interface ChatMessage {
  id: string;
  channelType: ChatChannelType;
  channelId: string;
  senderUsername: string;
  text: string;
  timestamp: number;
  kind?: ChatMessageKind;
  /** The sender's guild tag when they sent it. */
  senderTag?: string;
  /** On alliance lines: the guild the sender was in when they sent it, whose officers may remove it. */
  senderGuildId?: string;
  /** The emote this line came from. It plays only when the line arrives live, never from history. */
  emoteId?: string;
  /** Who took the line down; `text` is then the notice in its place. */
  removed?: ChatRemover;
  reactions?: ChatReaction[];
  /** When its reactions last changed, kept once none are left. */
  reactedAt?: number;
}

export type ChatRemover = 'officer' | 'staff';

export const CHAT_REMOVED_TEXT: Readonly<Record<ChatRemover, string>> = {
  officer: 'Message removed by an officer',
  staff: 'Message removed by the game staff',
};

export interface RemovedChatLine {
  id: string;
  by: ChatRemover;
}

/** The line with a notice where its text was. */
export function removedChatMessage(message: ChatMessage, by: ChatRemover): ChatMessage {
  const { kind: _kind, emoteId: _emoteId, reactions: _reactions, reactedAt: _reactedAt, ...rest } = message;
  return { ...rest, text: CHAT_REMOVED_TEXT[by], removed: by };
}

export interface ChatChannel {
  type: ChatChannelType;
  id: string;
  name: string;
  unreadCount: number;
}

/** Chat history is capped per bucket. See docs/architecture/social.md → Chat history. */
export type ChatBucket = 'dm' | 'group' | 'public';
export type ChatCaps = Readonly<Record<ChatBucket, number>>;

export const CHAT_BUCKETS: readonly ChatBucket[] = ['dm', 'group', 'public'];
export const SERVER_CHAT_CAPS: ChatCaps = { dm: 300, group: 200, public: 500 };
export const CLIENT_CHAT_CAPS: ChatCaps = { dm: 150, group: 100, public: 250 };

/** Anything unknown counts as public: saved history can hold channel types no longer sent. */
export function chatBucket(channelType: ChatChannelType): ChatBucket {
  switch (channelType) {
    case 'dm':
      return 'dm';
    case 'party':
    case 'guild':
    case 'alliance':
      return 'group';
    default:
      return 'public';
  }
}

export function countChatBuckets(messages: readonly Pick<ChatMessage, 'channelType'>[]): Record<ChatBucket, number> {
  const counts: Record<ChatBucket, number> = { dm: 0, group: 0, public: 0 };
  for (const message of messages) counts[chatBucket(message.channelType)]++;
  return counts;
}

/** Drops the oldest messages of each bucket over its cap; the rest keep their order. */
export function trimChatHistory<T extends Pick<ChatMessage, 'channelType'>>(messages: readonly T[], caps: ChatCaps): T[] {
  const excess = countChatBuckets(messages);
  for (const bucket of CHAT_BUCKETS) excess[bucket] -= caps[bucket];
  if (CHAT_BUCKETS.every(bucket => excess[bucket] <= 0)) return [...messages];
  return messages.filter(message => {
    const bucket = chatBucket(message.channelType);
    if (excess[bucket] <= 0) return true;
    excess[bucket]--;
    return false;
  });
}

// --- Block System ---
export type BlockLevel = 'dm' | 'all';

/** Own keys only: an older account can be called `constructor` or `__proto__`. */
export function isBlockedUser(username: string, blocked: Readonly<Record<string, BlockLevel>>): boolean {
  return Object.prototype.hasOwnProperty.call(blocked, username);
}

// --- Social State (sent to client) ---
export interface PlayerListEntry {
  username: string;
  className?: string;
  level?: number;
  guildTag?: string;
  /** They join any party that invites them, and are free to go right now. */
  wantsParty?: true;
  /** They offer to help new players. */
  mentor?: true;
  /** In another world for now. */
  away?: true;
  look?: import('./CosmeticTypes.js').PlayerLook;
}

export interface ClientSocialState {
  friends: string[];
  incomingFriendRequests: FriendRequest[];
  outgoingFriendRequests: FriendRequest[];
  guild: GuildInfo | null;
  guildMembers: GuildMemberEntry[];
  /** Open invites to join a guild; only sent while this player is in none. */
  guildInvites?: GuildInviteInfo[];
  /** Players with an open invite to this player's guild. */
  outgoingGuildInvites?: string[];
  /** Applications waiting on this player's guild; only sent to members who may answer them. */
  guildApplications?: GuildApplicationInfo[];
  /** The player's own open applications; only sent while they are in no guild. */
  ownGuildApplications?: OwnGuildApplicationInfo[];
  /** Guild chat mutes: every one for members who may lift them, else only the player's own. */
  guildMutes?: GuildMuteInfo[];
  /** The guild's alliance, if it is in one. */
  guildAlliance?: import('./GuildAllianceTypes.js').GuildAllianceInfo;
  /** Alliances offered to this player's guild; only sent to its leader. */
  guildAllianceOffers?: import('./GuildAllianceTypes.js').GuildAllianceOfferInfo[];
  /** Alliances this player's guild has offered; only sent to its leader. */
  ownGuildAllianceOffers?: import('./GuildAllianceTypes.js').GuildAllianceOfferInfo[];
  /** Changes whenever the guild's bank does; absent while the bank has never been used. */
  guildBankRev?: number;
  /** Differs from the last one whenever `guild_war` would. Absent in a world with no guild rooms. */
  guildWarRev?: string;
  /** The guild's level; absent in a world without guild levels. Its XP changes with every fight, so only `guild_progress` has it. */
  guildLevel?: number;
  /** The looks the guild can give its hall; absent in a world that has none. */
  guildHallStyles?: import('./GuildHallTypes.js').GuildHallStyles;
  /** Some guild hall of this world has a floor to lay. */
  guildHallFloors?: true;
  /** The guild laid a floor in its hall and the player may furnish it. */
  guildHallFurnish?: true;
  /** The guild's planned events, soonest first. */
  guildEvents?: import('./GuildEventTypes.js').GuildEventInfo[];
  party: GamePartyInfo | null;
  /** Invites to this player, including the one they are travelling to answer (`accepted`). */
  pendingInvites: PartyInvite[];
  /** Players this player has invited. */
  outgoingPartyInvites: string[];
  /** Every open invite from this player's party, whoever sent it. */
  partyOutgoingInvites?: PartyInvite[];
  /** Requests to join this player's party; only sent to its owner and leaders. */
  joinRequests?: PartyJoinRequest[];
  /** This player's own open request to join a party. */
  outgoingJoinRequest?: PartyJoinRequest | null;
  /** The player the party is on its way to, if any. */
  partyHeadingTo?: PartyHeadingInfo | null;
  partyAutoAccept?: PartyAutoAccept;
  mentoring?: ClientMentoring;
  /** Set while a player who came by an invite link still waits to join the inviter's party. */
  friendInviteWait?: FriendInviteWait;
  privacy?: PrivacySettings;
  /** Players this one was in a party with, latest first. */
  recentPartyMembers?: string[];
  onlinePlayers: string[];
  allPlayers: PlayerListEntry[];
  blockedUsers: Record<string, BlockLevel>;
  chatPreferences?: ChatPreferences;
  /** All async trades involving this player (initiated by or targeted at). */
  proposedTrades?: TradeState[];
  /** Pending gift entries in this player's mailbox. */
  mailbox?: MailboxEntry[];
  /** Commissions this player sent or was asked to do. */
  commissions?: import('./CommissionTypes.js').ClientCommission[];
  /** Party members, friends and guildmates this player could ask for work. */
  commissionCrafters?: import('./CommissionTypes.js').CommissionCrafter[];
  /** This player's notification inbox (capped, most recent last). */
  notifications?: NotificationEntry[];
  notificationPreferences?: NotificationPreferences;
}

export interface ChatPreferences {
  sendChannel: ChatChannelType;
  dmTarget: string;
}

// --- Client -> Server messages ---
export interface ClientSendFriendRequestMessage {
  type: 'send_friend_request';
  username: string;
}

export interface ClientAcceptFriendRequestMessage {
  type: 'accept_friend_request';
  username: string;
}

export interface ClientDeclineFriendRequestMessage {
  type: 'decline_friend_request';
  username: string;
}

export interface ClientRevokeFriendRequestMessage {
  type: 'revoke_friend_request';
  username: string;
}

export interface ClientRemoveFriendMessage {
  type: 'remove_friend';
  username: string;
}

export interface ClientCreatePartyMessage {
  type: 'create_party';
}

export interface ClientInvitePartyMessage {
  type: 'invite_party';
  username: string;
}

export interface ClientLeavePartyMessage {
  type: 'leave_party';
}

export interface ClientKickPartyMemberMessage {
  type: 'kick_party_member';
  username: string;
}

export interface ClientSetPartyGridPositionMessage {
  type: 'set_party_grid_position';
  position: PartyGridPosition;
  /** Move this henchman rather than the sender; authorized on party role, not identity. */
  henchmanInstanceId?: string;
}

export interface ClientHireHenchmanMessage {
  type: 'hire_henchman';
  henchmanId: string;
  /** Hired henchman (its `instanceId`) to swap out for this one. */
  replaceInstanceId?: string;
}

export interface ClientDismissHenchmanMessage {
  type: 'dismiss_henchman';
  instanceId: string;
}

export interface ClientPromotePartyLeaderMessage {
  type: 'promote_party_leader';
  username: string;
}

export interface ClientDemotePartyMemberMessage {
  type: 'demote_party_member';
  username: string;
}

export interface ClientTransferPartyOwnershipMessage {
  type: 'transfer_party_ownership';
  username: string;
}

export interface ClientAcceptPartyInviteMessage {
  type: 'accept_party_invite';
  partyId: string;
}

export interface ClientDeclinePartyInviteMessage {
  type: 'decline_party_invite';
  partyId: string;
}

export interface ClientRevokePartyInviteMessage {
  type: 'revoke_party_invite';
  username: string;
}

/** Stop travelling to the party whose invite this player accepted; the invite stays open. */
export interface ClientStopPartyTripMessage {
  type: 'stop_party_trip';
}

export interface ClientRequestPartyJoinMessage {
  type: 'request_party_join';
  username: string;
}

export interface ClientWithdrawPartyJoinRequestMessage {
  type: 'withdraw_party_join_request';
}

export interface ClientAcceptPartyJoinRequestMessage {
  type: 'accept_party_join_request';
  username: string;
  /** Send the party to the requester as well, to pick them up. */
  pickUp?: boolean;
}

export interface ClientDeclinePartyJoinRequestMessage {
  type: 'decline_party_join_request';
  username: string;
}

export interface ClientSetPartyAutoAcceptMessage {
  type: 'set_party_auto_accept';
  autoAccept: PartyAutoAccept;
}

export interface ClientSendChatMessage {
  type: 'send_chat';
  channelType: ChatChannelType;
  channelId: string;
  text: string;
}

export interface ClientSyncChatMessage {
  type: 'sync_chat';
  sinceId?: string;
}

export interface ClientBlockUserMessage {
  type: 'block_user';
  username: string;
  level: BlockLevel;
}

export interface ClientUnblockUserMessage {
  type: 'unblock_user';
  username: string;
}

export interface ClientSetChatPreferencesMessage {
  type: 'set_chat_preferences';
  sendChannel: ChatChannelType;
  dmTarget: string;
}

/** The newest chat line this device has shown the player. The server keeps the newest it has been told. */
export interface ClientSetChatSeenMessage {
  type: 'set_chat_seen';
  seenAt: number;
}

export interface ClientProposeTradeMessage {
  type: 'propose_trade';
  targetUsername: string;
  items: TradeOfferItem[];
  gold?: number;
}

export interface ClientCounterTradeMessage {
  type: 'counter_trade';
  tradeId: string;
  items: TradeOfferItem[];
  /** Required, 0 included, once either side of the trade holds gold: a page that can't show gold never sends it. */
  gold?: number;
}

export interface ClientConfirmTradeMessage {
  type: 'confirm_trade';
  tradeId: string;
  /** Must match the current `TradeState.nonce` — see TradeState.nonce. */
  nonce: string;
  /** The gold on screen, going out and coming in. Required once either side of the trade holds gold. */
  gold?: { give: number; get: number };
}

export interface ClientCancelTradeMessage {
  type: 'cancel_trade';
  tradeId: string;
}

export interface ClientSendGiftMessage {
  type: 'send_gift';
  targetUsername: string;
  /** With `quantity`; a gift of gold alone has neither. */
  itemId?: string;
  quantity?: number;
  gold?: number;
}

export interface ClientAcceptGiftMessage {
  type: 'accept_gift';
  entryId: string;
}

export interface ClientDenyGiftMessage {
  type: 'deny_gift';
  entryId: string;
  /** The player agreed to lose a gift that already came back to them. */
  discard?: boolean;
}

export type ClientSocialMessage =
  | ClientSendFriendRequestMessage
  | ClientAcceptFriendRequestMessage
  | ClientDeclineFriendRequestMessage
  | ClientRevokeFriendRequestMessage
  | ClientRemoveFriendMessage
  | ClientGuildMessage
  | ClientCreatePartyMessage
  | ClientInvitePartyMessage
  | ClientLeavePartyMessage
  | ClientKickPartyMemberMessage
  | ClientSetPartyGridPositionMessage
  | ClientHireHenchmanMessage
  | ClientDismissHenchmanMessage
  | ClientPromotePartyLeaderMessage
  | ClientDemotePartyMemberMessage
  | ClientTransferPartyOwnershipMessage
  | ClientAcceptPartyInviteMessage
  | ClientDeclinePartyInviteMessage
  | ClientRevokePartyInviteMessage
  | ClientStopPartyTripMessage
  | ClientDungeonFinderMessage
  | ClientInnMessage
  | ClientHomeMessage
  | ClientRequestPartyJoinMessage
  | ClientWithdrawPartyJoinRequestMessage
  | ClientAcceptPartyJoinRequestMessage
  | ClientDeclinePartyJoinRequestMessage
  | ClientSetPartyAutoAcceptMessage
  | ClientSetMentorMessage
  | ClientSendChatMessage
  | ClientSyncChatMessage
  | ClientBlockUserMessage
  | ClientReportPlayerMessage
  | ClientUnblockUserMessage
  | ClientSetChatPreferencesMessage
  | ClientSetChatSeenMessage
  | ClientReactChatMessage
  | ClientPrivacyMessage
  | ClientFriendInviteMessage
  | ClientProposeTradeMessage
  | ClientCounterTradeMessage
  | ClientConfirmTradeMessage
  | ClientCancelTradeMessage
  | ClientSendGiftMessage
  | ClientAcceptGiftMessage
  | ClientDenyGiftMessage;

// --- Server -> Client messages ---
export interface ServerSocialStateMessage {
  type: 'social_state';
  social: ClientSocialState;
}

export interface ServerChatMessageMessage {
  type: 'chat_message';
  message: ChatMessage;
}

export interface ServerSyncChatMessage {
  type: 'sync_chat';
  messages: ChatMessage[];
  full: boolean;
  /** Lines taken down in the player's history, which this device may still hold as they were. */
  removed?: RemovedChatLine[];
  /** Lines this device may already hold whose reactions changed since; an empty list means none are left. */
  reactions?: ChatLineReactions[];
}

export interface ServerChatRemovedMessage {
  type: 'chat_removed';
  lines: RemovedChatLine[];
}

/** Sent to the player's other connections when one of them has read further. */
export interface ServerChatSeenMessage {
  type: 'chat_seen';
  seenAt: number;
}

export interface ServerTradeProposedMessage {
  type: 'trade_proposed';
  trade: TradeState;
}

export interface ServerTradeCancelledMessage {
  type: 'trade_cancelled';
  tradeId: string;
  reason: string;
}

export interface ServerTradeCompletedMessage {
  type: 'trade_completed';
  trade: TradeState;
  receivedItemId: string;
}
