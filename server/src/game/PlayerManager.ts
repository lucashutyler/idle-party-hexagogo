import { createHash, randomUUID } from 'crypto';
import { COMBAT_SCROLL_REFUSAL_TEXT, bossRisesText, canUseEmote, occurrenceId } from '@idle-party-rpg/shared';
import type { NotificationPreferences } from '@idle-party-rpg/shared';
import type { ClientBoss, ClientGuildHall } from '@idle-party-rpg/shared';
import { WebSocket } from 'ws';
import { COMMISSION_EXPIRY_MS, ENQUEUE_ERROR_TEXT, MAX_COMMISSIONS_IN, MAX_COMMISSIONS_OUT, MAX_COMMISSION_TIP, buildJob, canQueueRecipe, commissionJob, craftSuccessChance, crafterBlock, stationBlock, emptyCraftQueue } from '@idle-party-rpg/shared';
import type { ClientSetCosmeticsMessage, MailboxContents, MailboxEntry } from '@idle-party-rpg/shared';
import type { ClientCommission, Commission, CommissionCrafter, CraftJob, EnhanceChoice, ItemStack } from '@idle-party-rpg/shared';
import { parseNotificationPreferences, areasLeadInto, areasReachedFrom, offsetToCube, getZone, hireLevelLimitText, isBlockedUser, isChatMention, isHireWithinLevelLimit, isWholeItemCount, partyInviteExpiresAt, PARTY_INVITE_TTL_MS, ROUTE_WARNING_KINDS, townNameOf, autoAcceptMatches } from '@idle-party-rpg/shared';
import type { AutoAcceptFacts, PartyHeadingInfo, PartyJoinRequest, RouteWarning, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { HexGrid, HexTile, OtherPlayerState, PlayerListEntry, ClientSocialState, ChatChannelType, ChatRefusalCount, ChatMessage, PartyGridPosition, PartyRole, ClassName, HiredHenchman, NotificationEntry, RoomEntryFailure, RoomEntryGuild, GamePartyMember, AutoRetreatPct, ServerBestiaryMessage, ServerChatSeenMessage, ServerCodexMessage, ServerCutsceneMessage, ServerLorePageMessage, ServerCutsceneWatchedMessage, PartyAutoRetreatInfo, ForecastRequestTarget, ServerForecastMessage, ServerErrorMessage, ServerStateMessage, ClientUseCombatScrollMessage, TradeOffer, TradeState, PartyInvite, RouteWarningKind, LockTarget, RoomLockInfo, ServerLockInfoMessage } from '@idle-party-rpg/shared';
import { PlayerSession, withoutCommissionJobs } from './PlayerSession.js';
import type { WorldGrids } from './WorldGrids.js';
import type { GameStateStore, PlayerSaveData, SavedPartyHeading, SavedPartyInvite, SavedPartyJoinRequest } from './GameStateStore.js';
import { FriendsSystem } from './social/FriendsSystem.js';
import { GuildScores } from './social/GuildScores.js';
import { DungeonRecords } from './DungeonRecords.js';
import { findGuilds } from './social/guildFinder.js';
import type { GuildMemberFacts } from './social/guildFinder.js';
import type { GameOutcomeSink } from './GameOutcomes.js';
import { GuildSystem, GUILD_APPLICATION_NOT_FOUND, GUILD_INVITE_NOT_FOUND, GUILD_INVITE_REFUSED, GUILD_MESSAGE_NOT_FOUND, NOT_IN_A_GUILD } from './social/GuildSystem.js';
import type { GuildData, GuildStore } from './social/GuildStore.js';
import { ChatSystem } from './social/ChatSystem.js';
import { parseChatLine } from './social/chatCommands.js';
import type { ChatLine } from './social/chatCommands.js';
import { PartySystem, INVITE_NO_LONGER_VALID, INVITE_NOT_FOUND, JOIN_REQUEST_NOT_FOUND, canMove } from './social/PartySystem.js';
import { TradeSystem, INVALID_TRADE_ITEMS, TRADE_NONCE_MISMATCH, TRADE_NO_LONGER_VALID, hasTradeGold, parseOffer, swapTradeItems } from './social/TradeSystem.js';
import type { ParsedOffer } from './social/TradeSystem.js';
import type { TradeStore } from './social/TradeStore.js';
import type { CommissionStore } from './social/CommissionStore.js';
import { CosmeticGrants } from './cosmetics/CosmeticGrants.js';
import { Seasons } from './seasons/Seasons.js';
import { DuelQueue } from './DuelQueue.js';
import { Arenas, NO_ARENA_MATCH } from './arena/Arenas.js';
import type { ArenaParty } from './arena/Arenas.js';
import type { ArenaTeamNews } from './arena/ArenaBook.js';
import type { ArenaMatchReport } from './arena/ArenaRounds.js';
import type { ArenaResult, ArenaTournamentRun } from './arena/ArenaStore.js';
import { ARENA_LIMIT, ARENA_LIMIT_REFUSAL } from './social/ChatRateLimiter.js';
import type { PastSeason, SeasonWinner } from './seasons/SeasonStore.js';
import type { InnAim, InnNotice, ServerInnBoardMessage, ServerSeasonMessage } from '@idle-party-rpg/shared';
import { recordAwayArena } from '@idle-party-rpg/shared';
import type { ClientArenaMessage, ClientRequestArenaMatchMessage, ClientRequestArenasMessage, ServerArenaMatchMessage, ServerArenasMessage } from '@idle-party-rpg/shared';
import { MailboxSystem, mailboxesAfterRename, mailboxesWithEntriesFrom } from './social/MailboxSystem.js';
import { CommissionSystem } from './social/CommissionSystem.js';
import { Market } from './social/Market.js';
import type { MarketStore } from './social/MarketStore.js';
import type { MailboxStore, Mailboxes } from './social/MailboxStore.js';
import { NotificationSystem } from './social/NotificationSystem.js';
import { NotificationService, GUILD_APPLICATION_NOTICE_WINDOW_MS, GUILD_INVITE_NOTICE_WINDOW_MS, MENTION_NOTICE_WINDOW_MS, PARTY_INVITE_NOTICE_WINDOW_MS, TRADE_NOTICE_WINDOW_MS } from './social/NotificationService.js';
import { InAppNotificationDriver } from './social/InAppNotificationDriver.js';
import { BrowserPushNotificationDriver } from './social/BrowserPushNotificationDriver.js';
import { EmailNotificationDriver } from './social/EmailNotificationDriver.js';
import { DiscordNotificationDriver } from './social/DiscordNotificationDriver.js';
import { discordMessagesPerDay } from '../discord/DiscordApi.js';
import { DiscordService } from '../discord/DiscordService.js';
import { NotificationOutbox } from './social/NotificationOutbox.js';
import { notificationEmailsPerDay } from '../auth/EmailService.js';
import { withoutEmail } from '../email/unsubscribe.js';
import type { UnsubscribeScope } from '../email/unsubscribe.js';
import { PartyBattleManager } from './PartyBattleManager.js';
import type { CombatSendOptions, PartyJump, PortalResult, RoomMoveResult, TripFailure } from './PartyBattleManager.js';
import { LEADERS_ONLY, moveRefusalText } from './MoveRefusals.js';
import { routeIndexOf } from './RouteIndexCache.js';
import { waypointsOf } from './Waypoints.js';
import type { ContentStore } from './ContentStore.js';
import type { AccountStore } from '../auth/AccountStore.js';
import { prepareStatePush, encodeStatePush } from './StatePush.js';
import type { SentStateFields } from './StatePush.js';
import { SharedRosters } from './SharedRosters.js';
import type { RosterSnapshot } from './SharedRosters.js';
import { CHAT_REMOVED_TEXT, GUILD_HALL_ACHIEVEMENTS, GUILD_RANK_LABELS, MAX_GUILD_MEMBERS, activeGuildLevels, chatBucket, dungeonRecordMetrics, parseGuildListQuery, removedChatMessage } from '@idle-party-rpg/shared';
import type { ChatRemover, GuildApplicationInfo, PlayerProfileMessage, RemovedChatLine, ReportedGuildEvent, ServerChatRemovedMessage, ServerDungeonRecordsMessage, ServerGuildLeaderboardMessage, ServerGuildListMessage, ServerGuildLogMessage, StaffClearableGuildField } from '@idle-party-rpg/shared';
import { ChatRateLimiter, CHAT_SEND_LIMIT_REFUSAL, GUILD_APPLY_LIMIT, GUILD_APPLY_LIMIT_REFUSAL, GUILD_EDIT_LIMIT, GUILD_EDIT_LIMIT_REFUSAL, GUILD_INVITE_LIMIT, GUILD_INVITE_LIMIT_REFUSAL, GUILD_MEMBER_RANK_LIMIT, GUILD_MEMBER_RANK_LIMIT_REFUSAL, GUILD_MODERATION_LIMIT_REFUSAL, GUILD_MUTE_LIMIT, GUILD_RANK_LIMIT, GUILD_REMOVE_MESSAGE_LIMIT, JOIN_REQUEST_LIMIT, JOIN_REQUEST_LIMIT_REFUSAL, RequestLimiter } from './social/ChatRateLimiter.js';
import {
  GUILD_BANK_LIMIT, GUILD_BANK_LIMIT_REFUSAL, GUILD_EVENT_ANSWER_LIMIT, GUILD_EVENT_ANSWER_LIMIT_REFUSAL, GUILD_EVENT_LIMIT, GUILD_EVENT_LIMIT_REFUSAL,
} from './social/ChatRateLimiter.js';
import { GIFT_EXPIRY_MS, MARKET_SENDER, MAX_GOLD, MAX_GOLD_GIFTS_WAITING, MAX_STACK, RECALL_COOLDOWN_MS, outranks } from '@idle-party-rpg/shared';
import type { GuildAchievementDefinition, ItemDefinition, MonsterTier, ServerGuildAchievementsMessage, ServerGuildBankMessage, ServerGuildProgressMessage } from '@idle-party-rpg/shared';
import { BossSchedules } from './BossSchedules.js';
import type { BossNotice } from './BossSchedules.js';
import { BossNotices } from './BossNotices.js';
import { WeeklyStatsSender } from './WeeklyStatsSender.js';
import { WorldEvents } from './WorldEvents.js';
import { GuildAchievements } from './social/GuildAchievements.js';
import { ANOTHER_GUILD, GuildLevels, NO_GUILD_LEVELS } from './social/GuildLevels.js';
import { GuildBanks } from './social/GuildBank.js';
import type { GuildBankMove } from './social/GuildBank.js';
import { GuildEvents } from './social/GuildEvents.js';
import { GuildWar } from './GuildWar.js';
import type { WarGuildOutcome } from './GuildWar.js';
import { GuildWarViews } from './GuildWarViews.js';
import type { GuildWarStore } from './GuildWarStore.js';
import type { ClientVoteBoonMessage, DungeonRunState, RunPot } from '@idle-party-rpg/shared';
import { GUILD_WAR_SENDER } from '@idle-party-rpg/shared';
import type { GuildWarBattleLog, GuildWarRoomMark, ServerGuildWarHistoryMessage, ServerGuildWarMessage, WarFighterSlot } from '@idle-party-rpg/shared';
import { deleteRenamedSaves } from './SaveJournal.js';
import type { PlayerRename, SaveJournalEntry, SaveJournalStore } from './SaveJournal.js';
import { renameFields, renameInSet, renameMapKey, renamed } from './UsernameKeyed.js';
import type { RenameOutcome, UsernameKeyed } from './UsernameKeyed.js';
import { GUILD_WAR_LIMIT, GUILD_WAR_LIMIT_REFUSAL, NEW_CONTACT_LIMIT, NEW_CONTACT_LIMIT_REFUSAL, REACTION_LIMITS, REACTION_LIMIT_REFUSAL } from './social/ChatRateLimiter.js';
import { applyChatReaction, canReactTo, hasChatReaction, isChatReaction } from '@idle-party-rpg/shared';
import type { BlockLevel, ChatLineReactions, ChatReactionChange, MessageRequest, PlayerPlace, ServerChatReactionMessage, ServerMessageRequestsMessage, ServerPlayerLocationsMessage } from '@idle-party-rpg/shared';
import { isStaffAccount } from '../auth/AdminRoles.js';
import { MAX_PARTY_SIZE, questTitle } from '@idle-party-rpg/shared';
import type { FriendInviteWait, FriendInviteWaitReason, ServerFriendInvitesMessage } from '@idle-party-rpg/shared';
import { EMOTE_LIMIT, EMOTE_LIMIT_REFUSAL, FRIEND_INVITE_LIMIT, FRIEND_INVITE_LIMIT_REFUSAL } from './social/ChatRateLimiter.js';
import type { FriendInvites } from './social/FriendInvites.js';
import type { FriendInvite } from './social/FriendInviteStore.js';
import { ChatSpamGuard } from './social/ChatSpamGuard.js';
import { DungeonFinder } from './social/DungeonFinder.js';
import { isGuildHall } from './GuildHalls.js';
import { innRoomIds } from './Inns.js';
import { innBoard } from './social/InnBoard.js';
import { homeRooms } from './HomeContent.js';
import { GuildHallFloors } from './social/GuildHallFloors.js';
import { Homes } from './social/Homes.js';
import type { InnWorld } from './social/InnBoard.js';
import type { FinderGathering, FinderWorld } from './social/DungeonFinder.js';
import { GUILD_ALLIANCE_LIMIT, GUILD_ALLIANCE_LIMIT_REFUSAL } from './social/ChatRateLimiter.js';
import { GUILD_ALLIANCE_NOTICE_WINDOW_MS } from './social/NotificationService.js';
import { GuildAlliances } from './social/GuildAlliances.js';
import type { AllianceChange } from './social/GuildAlliances.js';
import type { ServerGuildHallFloorMessage, ServerHomeInvitedMessage, ServerHomeViewMessage, ServerHomesMessage, ClientGuildAllianceMessage } from '@idle-party-rpg/shared';
import { withoutResetFields } from '../worlds/traveller.js';
import type { RoomAddress } from '../worlds/traveller.js';
import { AwayPlayers } from '../worlds/AwayPlayers.js';
import { WS_CLOSE_AWAY, isGuestName, sanitizePrivacy } from '@idle-party-rpg/shared';
import type { ServerWorldTravelMessage, VisitingState } from '@idle-party-rpg/shared';
import { DUNGEON_FINDER_LIMIT, DUNGEON_FINDER_LIMIT_REFUSAL, DUNGEON_GROUP_LIMIT, DUNGEON_GROUP_LIMIT_REFUSAL } from './social/ChatRateLimiter.js';

/** A socket buffering more than this skips droppable combat messages. */
export const COMBAT_BACKPRESSURE_BYTES = 256 * 1024;
/** A socket buffering more than this skips state pushes, which it can catch up on with a single later push. */
export const STATE_BACKPRESSURE_BYTES = 64 * 1024;
/** How soon a player whose state push was skipped is tried again. */
export const STATE_RETRY_MS = 500;
/** How long a new socket's visibility stays unknown before it counts as visible without a `presence` message. */
export const PRESENCE_GRACE_MS = 5000;
/** The least time between two moves by room id from one player; each one plans a route. */
export const ROUTE_MOVE_GAP_MS = 200;
/** Once a player's burst is spent, one more lock inspection every this long; each one may plan a route and walk quest chains. */
export const LOCK_INSPECT_GAP_MS = 200;
/** Lock inspections one player may send at once: a phone's network can deliver a few together. */
export const LOCK_INSPECT_BURST = 3;
/** Codex replies one player may ask for at once. */
export const CODEX_REQUEST_BURST = 2;
/** Once the burst is spent, one more Codex reply every this long; each one walks every room the player has found. */
export const CODEX_REQUEST_GAP_MS = 15_000;

/** Guild logs one player may ask for at once, and the wait for one more after that. */
export const GUILD_LOG_REQUEST_BURST = 5;
export const GUILD_LOG_REQUEST_GAP_MS = 2_000;
const GUILD_LOG_BUSY = 'Wait a few seconds before you open the guild log again.';
/** Searches of the guild finder one player may send at once, and the wait for one more after that. */
export const GUILD_LIST_REQUEST_BURST = 10;
export const GUILD_LIST_REQUEST_GAP_MS = 1_000;
export const GUILD_LEADERBOARD_REQUEST_BURST = 5;
export const GUILD_LEADERBOARD_REQUEST_GAP_MS = 2_000;
const GUILD_LOOKUP_BUSY = 'Wait a few seconds, then try again.';
export const DUNGEON_RECORDS_REQUEST_BURST = 10;
export const DUNGEON_RECORDS_REQUEST_GAP_MS = 1_000;
export const GUILD_WAR_REQUEST_BURST = 10;
export const GUILD_WAR_REQUEST_GAP_MS = 1_000;
export const GUILD_BANK_REQUEST_BURST = 10;
export const GUILD_BANK_REQUEST_GAP_MS = 1_000;
const GUILD_CHECK_MS = 60_000;
const CHAT_ENTRY_LAG_MS = 1_000;
/** Location replies one player may ask for at once, and the wait for one more after that. */
export const LOCATIONS_REQUEST_BURST = 3;
export const LOCATIONS_REQUEST_GAP_MS = 5_000;
/** Changed reactions one chat sync carries. */
const SYNC_REACTIONS_LIMIT = 200;
export const REACTION_REFUSED = 'You can\'t react to that message.';

interface TokenBucket {
  tokens: number;
  at: number;
}

type PlayerChatChannel = Exclude<ChatChannelType, 'server'>;

const PLAYER_CHAT_CHANNELS: readonly unknown[] = ['tile', 'zone', 'party', 'guild', 'alliance', 'dm', 'global'] satisfies PlayerChatChannel[];
const FRIEND_REQUEST_REFUSED = 'That player can\'t be added.';
const WEEKLY_CHECK_MS = 60_000;
const CHAT_EXCERPT_LENGTH = 140;
const TRADE_NOTICE = {
  proposed: ['Trade offer', '{partner} wants to trade with you.'],
  countered: ['Trade offer changed', '{partner} changed their side of your trade.'],
  completed: ['Trade complete', 'Your trade with {partner} went through.'],
  cancelled: ['Trade cancelled', '{partner} cancelled your trade.'],
} as const;
const INVALID_CHANNEL = 'Invalid channel';
export const NOT_IN_THAT_ALLIANCE = 'Your guild isn\'t in that alliance';
export const OTHER_GUILDS_MESSAGE = 'In alliance chat you can only remove messages sent by your own guild.';

function isPlayerChatChannel(value: unknown): value is PlayerChatChannel {
  return PLAYER_CHAT_CHANNELS.includes(value);
}

function isSavedPartyInvite(value: unknown): value is SavedPartyInvite {
  const v = value as Partial<SavedPartyInvite> | null;
  return typeof v?.inviterUsername === 'string'
    && Number.isFinite(v.timestamp)
    && Number.isFinite(v.expiresAt);
}

function isSavedJoinRequest(value: unknown): value is SavedPartyJoinRequest {
  const v = value as Partial<SavedPartyJoinRequest> | null;
  return typeof v?.targetUsername === 'string'
    && Number.isFinite(v.timestamp)
    && Number.isFinite(v.expiresAt);
}

function isSavedPartyHeading(value: unknown): value is SavedPartyHeading {
  const v = value as Partial<SavedPartyHeading> | null;
  return typeof v?.target === 'string' && typeof v.orderedBy === 'string' && (v.accept === undefined || Array.isArray(v.accept));
}

/** Has spaces, so no player can be called this. */
const CRAFT_QUEUE_SENDER = 'your craft queue';
/** What a double tap gets once the first tap has gone through. */
export const GIFT_NOT_FOUND = 'Gift not found';
const GIFT_SWEEP_MS = 60_000;
/** The code is one that pages from before trades had gold already show as a toast. */
const UNSEEN_GOLD_REFUSAL: ServerErrorMessage = {
  type: 'error',
  message: 'This trade has gold in it that this page can\'t show. Reload the page, then decide.',
  code: 'gift_refused',
};
const TRADE_NOT_FOUND = 'Trade not found';
const TRADE_PLAYER_AWAY = 'That player can\'t trade right now.';
const NO_GUEST_TRADE = 'they can\'t trade or get gifts.';
export const LONE_LEAVE_REFUSAL = 'You can\'t leave: you\'re the only player in your party.';
/** One message for a block and a missing character, so a refusal doesn't reveal a block. */
export const INVITE_REFUSED = 'That player can\'t be invited.';
/** One message for a block and a missing character, as with INVITE_REFUSED. */
export const JOIN_REQUEST_REFUSED = 'You can\'t ask that player.';

/** A player on their way to the party whose invite they accepted. `targetTileId` is the room they were last sent to. */
interface PartyTrip {
  partyId: string;
  inviter: string;
  targetTileId: string;
}

const NOT_AT_INN = 'You have to be at an inn to use the board.';
const IN_GUILD_HALL = 'Their party is in its guild hall.';
const TRIP_NO_WAY = 'There is no way from here to their room.';
/** One message for a block and a missing character, as with INVITE_REFUSED. */
export const GO_TO_REFUSED = 'You can\'t go to that player.';
export function invitesAfterTutorial(quest: string | undefined): string {
  return quest ? `Finish the quest "${quest}" to invite friends.` : 'Finish the tutorial to invite friends.';
}
/** How long after a link is used the game keeps trying to bring the two together. */
export const FRIEND_INVITE_JOIN_WINDOW_MS = 14 * 24 * 60 * 60_000;
export const PICK_UP_NOT_YET = 'They won\'t join when your party gets there.';
/** Profiles viewed whose route checks a player keeps before starting over. */
const GO_TO_CHECKS_KEPT = 20;

/**
 * A party on its way to another player's room, following them until it gets there. `targetTileId` is the room it was
 * last sent to. See docs/architecture/social.md → Going to a player.
 */
interface PartyHeading {
  target: string;
  orderedBy: string;
  pickUp: boolean;
  accept: RouteWarningKind[];
  targetTileId: string;
}

export type GoToPlayerResult =
  | { ok: true }
  | { ok: false; refusal: string }
  | { ok: false; confirm: RouteWarning[]; tileId: string };

function tripBlockedText(failure: TripFailure): string {
  if (failure === 'guild_hall') return IN_GUILD_HALL;
  return failure === 'unreachable' ? TRIP_NO_WAY : `You can't travel there yet. ${failure.reason}`;
}

/** A remote invite's trip check, kept until the rooms, content or the player's level, quests or gear change. */
interface TripCheck {
  key: string;
  blocked?: string;
}

export interface PartyDeparture {
  partyId: string;
  others: string[];
  wasOwner: boolean;
}

const RUNE_JUMP: PartyJump = {
  notFound: "Someone in your party hasn't found that room yet.",
  arrived: name => `A teleport rune took your party to ${name}.`,
};

/** Why a player can't be taken out of the game now. */
export type TakeOutRefusal = 'not_in_game' | 'no_character' | 'in_dungeon' | 'has_commission' | 'in_party';

/** What the game asks about players who are between worlds. */
export interface WorldVisitors {
  /** Nobody by this name may be in the game now. */
  isBarred(username: string): boolean;
  /** For a guest from another world. */
  visitingState(username: string): VisitingState | undefined;
  /** The world one of this world's players is in. */
  worldOf(username: string): string | undefined;
}

export class PlayerBarredError extends Error {}

/** For a guest as the target of something only this world's players take part in. */
export function guestTargetRefusal(guest: string, why: string): string {
  return `${guest} is a guest here, so ${why}`;
}

/** Everyone may read who is away, so a blocked player gets these words too: other ones would tell them of the block. */
export function awayRefusal(username: string): string {
  return `${username} is away. Try again when they're back.`;
}

export class PlayerManager {
  private sessions = new Map<string, PlayerSession>();
  private weeklyCheckedAt = Date.now();
  private lastRouteMoveAt = new WeakMap<PlayerSession, number>();
  private lockInspectBudget = new WeakMap<PlayerSession, TokenBucket>();
  private codexBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildLogBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildListBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildLeaderboardBudget = new WeakMap<PlayerSession, TokenBucket>();
  private seasonBudget = new WeakMap<PlayerSession, TokenBucket>();
  private arenasBudget = new WeakMap<PlayerSession, TokenBucket>();
  private arenaMatchBudget = new WeakMap<PlayerSession, TokenBucket>();
  private dungeonRecordsBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildBankBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildAchievementsBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildProgressBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildWarBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildWarHistoryBudget = new WeakMap<PlayerSession, TokenBucket>();
  private locationsBudget = new WeakMap<PlayerSession, TokenBucket>();
  private guildsCheckedAt = 0;
  private tripChecks = new WeakMap<PlayerSession, Map<string, TripCheck>>();
  /** Per viewer, by target player: whether their party could go and pick them up, rebuilt on every state push. */
  private pickUpChecks = new WeakMap<PlayerSession, Map<string, TripCheck>>();
  /** Per viewer, by target player: whether their party could go to them, for the profile. */
  private goToChecks = new WeakMap<PlayerSession, Map<string, TripCheck>>();
  private connections = new Map<WebSocket, string>();
  private playerConnections = new Map<string, Set<WebSocket>>();
  private combatViewHidden = new WeakSet<WebSocket>();
  /** Sockets whose page reported itself hidden. */
  private pageHidden = new WeakSet<WebSocket>();
  /** New sockets that have not sent `presence` yet: they neither start nor end an absence until the grace runs out. */
  private presencePending = new WeakSet<WebSocket>();
  private sentStateFields = new WeakMap<WebSocket, SentStateFields>();
  private stateRetryPending = new WeakSet<WebSocket>();
  private wholeStateSockets = new WeakSet<WebSocket>();
  private rosters = new SharedRosters(() => this.rosterSnapshot());
  private readonly chatLimits = new ChatRateLimiter();
  private readonly chatSpam = new ChatSpamGuard();
  private readonly guildInviteLimits = new RequestLimiter(GUILD_INVITE_LIMIT);
  private readonly guildApplyLimits = new RequestLimiter(GUILD_APPLY_LIMIT);
  private readonly guildAllianceLimits = new RequestLimiter(GUILD_ALLIANCE_LIMIT);
  private readonly guildMuteLimits = new RequestLimiter(GUILD_MUTE_LIMIT);
  private readonly guildRemoveMessageLimits = new RequestLimiter(GUILD_REMOVE_MESSAGE_LIMIT);
  private readonly guildEditLimits = new RequestLimiter(GUILD_EDIT_LIMIT);
  private readonly guildRankLimits = new RequestLimiter(GUILD_RANK_LIMIT);
  private readonly guildMemberRankLimits = new RequestLimiter(GUILD_MEMBER_RANK_LIMIT);
  private readonly guildBankLimits = new RequestLimiter(GUILD_BANK_LIMIT);
  private readonly guildEventLimits = new RequestLimiter(GUILD_EVENT_LIMIT);
  private readonly guildEventAnswerLimits = new RequestLimiter(GUILD_EVENT_ANSWER_LIMIT);
  private readonly guildWarReadyLimits = new RequestLimiter(GUILD_WAR_LIMIT);
  private readonly guildWarTeamLimits = new RequestLimiter(GUILD_WAR_LIMIT);
  private readonly arenaLimits = new RequestLimiter(ARENA_LIMIT);
  private readonly joinRequestLimits = new RequestLimiter(JOIN_REQUEST_LIMIT);
  private readonly dungeonFinderLimits = new RequestLimiter(DUNGEON_FINDER_LIMIT);
  private readonly dungeonGroupLimits = new RequestLimiter(DUNGEON_GROUP_LIMIT);
  private readonly newContactLimits = new RequestLimiter(NEW_CONTACT_LIMIT);
  private readonly emoteLimits = new RequestLimiter(EMOTE_LIMIT);
  private readonly reactionLimits = REACTION_LIMITS.map(limit => new RequestLimiter(limit));
  private trips = new Map<string, PartyTrip>();
  /** By party id. */
  private headings = new Map<string, PartyHeading>();
  private grids: WorldGrids;
  private content: ContentStore;
  private accountStore: AccountStore;
  private store: GameStateStore;
  private mailboxStore?: MailboxStore;
  private saveQueue: Promise<void> = Promise.resolve();
  /** What the mailbox file holds, as far as this process knows. */
  private savedMailboxes: Mailboxes = new Map();
  /** Players whose next save must land together with the guilds'. See docs/architecture/persistence.md → Save journal. */
  private savedTogether = new Set<string>();
  private journalOnDisk = false;
  /** Days of guild room battles settled in memory only, by what to tell players once a journal holds them. */
  private unsavedWarDays: (() => void)[] = [];
  /** `GuildWar.snapshot().changes` as last written to its own file. */
  private savedWarChanges = 0;
  /** `market.system.changes` as last written to its own file. */
  private savedMarketChanges = 0;
  /** Being suspended: their save is already being taken, so nothing may move into or out of their session. */
  private readonly suspending = new Set<string>();
  /** Out of the game with a save that isn't written yet: it goes with the next pass that works. */
  private readonly unsavedLeavers = new Map<string, PlayerSaveData>();
  /** Taken out by `takeOut` and not back yet, each trip with an object of its own. */
  private readonly out = new Map<string, object>();
  /** How many sessions have ended, so a save read before one did isn't mistaken for the latest. */
  private endedSessions = 0;
  private nextGiftSweepAt = 0;
  /** Every system that stores usernames. See docs/architecture/social.md → Renames. */
  private readonly usernameKeyed: UsernameKeyed[];
  /** All of them since the start, so work that began under an old name can finish under the new one. */
  private readonly renames: PlayerRename[] = [];
  /** Players whose save under the old name is still on disk. */
  private staleSaves: readonly PlayerRename[] = [];
  readonly friends: FriendsSystem;
  readonly guilds: GuildSystem;
  readonly guildScores: GuildScores;
  readonly dungeonRecords = new DungeonRecords();
  readonly guildBanks: GuildBanks;
  readonly guildEvents: GuildEvents;
  readonly guildAlliances: GuildAlliances;
  readonly guildWar: GuildWar;
  private readonly guildWarViews: GuildWarViews;
  readonly worldEvents: WorldEvents;
  readonly bosses: BossSchedules;
  readonly bossNotices: BossNotices;
  private readonly weeklyStats: WeeklyStatsSender;
  readonly guildAchievements: GuildAchievements;
  readonly guildLevels: GuildLevels;
  readonly chat: ChatSystem;
  readonly parties: PartySystem;
  readonly trades: TradeSystem;
  readonly mailboxes: MailboxSystem;
  readonly commissions = new CommissionSystem();
  readonly cosmeticGrants = new CosmeticGrants();
  readonly seasons: Seasons;
  readonly arenas: Arenas;
  readonly market: Market;
  readonly homes: Homes;
  readonly hallFloors: GuildHallFloors;
  readonly notifications: NotificationSystem;
  readonly notify: NotificationService;
  readonly outbox: NotificationOutbox;
  readonly discord: DiscordService;
  readonly partyBattles: PartyBattleManager;
  readonly dungeonFinder: DungeonFinder;
  private friendInvites?: FriendInvites;
  private readonly friendInviteLimits = new RequestLimiter(FRIEND_INVITE_LIMIT);
  /** By new player: what they wait for before they join the player who invited them. */
  private friendInviteWaits = new Map<string, FriendInviteWait>();
  private readonly invitesWaitingForSeat = new Set<string>();
  private getAllUsernames: () => string[];
  private outcomes?: GameOutcomeSink;
  readonly away: AwayPlayers;
  private visitors?: WorldVisitors;
  private readonly serverVersion = Date.now().toString();

  constructor(grids: WorldGrids, content: ContentStore, private readonly guildStore: GuildStore, accountStore: AccountStore, store: GameStateStore, mailboxStore?: MailboxStore, private readonly saveJournal?: SaveJournalStore, private readonly tradeStore?: Pick<TradeStore, 'save'>, private readonly commissionStore?: Pick<CommissionStore, 'save'>, private readonly guildWarStore?: GuildWarStore, private readonly marketStore?: Pick<MarketStore, 'save'>) {
    this.mailboxStore = mailboxStore;
    this.grids = grids;
    this.content = content;
    this.worldEvents = new WorldEvents(content);
    this.bosses = new BossSchedules(content);
    this.bosses.onAnnounce = notice => this.announceBoss(notice);
    this.accountStore = accountStore;
    this.store = store;
    this.friends = new FriendsSystem();
    this.chat = new ChatSystem();
    this.guilds = new GuildSystem(guildStore);
    this.guildScores = new GuildScores(guildId => guildStore.get(guildId)?.info);
    const prize = (id: string) => {
      const cosmetic = content.getCosmetic(id);
      return cosmetic && { id, kind: cosmetic.kind, name: cosmetic.name, ...(cosmetic.emoji ? { emoji: cosmetic.emoji } : {}) };
    };
    const isPlayer = (username: string): boolean => {
      const account = accountStore.findByUsername(username);
      return account !== null && !account.deactivated;
    };
    const fighter = (username: string) => (this.suspending.has(username) ? undefined : this.sessions.get(username));
    const duelQueue = new DuelQueue();
    this.arenas = new Arenas({
      definitions: () => content.arenaList(),
      prize,
      isPlayer,
      hasAccount: username => accountStore.findByUsername(username) !== null,
      isStaff: username => this.isStaff(username),
      isBlocked: (a, b) => this.isTradeBlocked(a, b),
      fighter: (username) => {
        const session = fighter(username);
        const profile = session?.getPublicProfile();
        return session && profile ? { className: profile.className as ClassName, level: profile.level, fight: position => session.getDuelInfo(position) } : undefined;
      },
      lastSeenAt: username => (this.playerConnections.has(username) ? Date.now() : Date.parse(accountStore.findByUsername(username)?.lastActiveAt ?? '') || 0),
      tellTeam: news => this.tellArenaTeam(news),
      proposalOver: (teamId, members) => { for (const name of members) this.clearArenaInvite(name, teamId); },
    }, duelQueue, matches => this.tellArenaMatches(matches));
    this.seasons = new Seasons({
      definitions: () => content.seasonList(),
      prize,
      isPlayer,
      arenaStandings: arenaId => this.arenas.standings(arenaId),
      arenaTeamOf: (arenaId, username) => this.arenas.activeTeamOf(arenaId, username),
      isArenaMidRound: arenaId => this.arenas.isMidRound(arenaId),
      isStaff: username => this.isStaff(username),
      guild: (guildId) => {
        const guild = guildStore.get(guildId);
        return guild && { name: guild.info.name, ...(guild.info.tag ? { tag: guild.info.tag } : {}), members: guild.members };
      },
    });
    this.guildBanks = new GuildBanks(this.guilds);
    this.guildEvents = new GuildEvents(this.guilds);
    this.guildAlliances = new GuildAlliances(this.guilds, {
      blocked: (a, b) => this.isTradeBlocked(a, b),
      isInGame: username => !!this.sessions.get(username)?.hasCharacter(),
    });
    this.guildAchievements = new GuildAchievements(this.guilds, () => Object.keys(content.getAllDungeons()));
    this.guildLevels = new GuildLevels(this.guilds, () => activeGuildLevels(content.getGameRules()));
    this.guilds.limitsOf = guild => this.guildLevels.limitsOf(guild);
    this.parties = new PartySystem();
    this.trades = new TradeSystem();
    this.mailboxes = new MailboxSystem();
    this.guildWar = new GuildWar({
      queue: duelQueue,
      content,
      guilds: this.guilds,
      banks: this.guildBanks,
      mailboxes: this.mailboxes,
      session: fighter,
      isAway: username => this.away.has(username),
      store: guildWarStore,
      saveThen: announce => this.unsavedWarDays.push(announce),
      announce: outcomes => this.announceGuildWar(outcomes),
      bankPaid: (guild, gold) => this.outcomes?.guildEvent(guild.members.map(m => m.username), 'gold_guild_room_banks', gold),
      warnUntended: (guild, rooms, minutes) => this.sayInGuildChat(guild, rooms === 1
        ? `One of your guild rooms has no team. Teams lock in ${minutes} min.`
        : `${rooms} of your guild rooms have no team. Teams lock in ${minutes} min.`),
      locked: () => this.sendStateToEveryoneOnline(),
    });
    this.market = new Market({
      content,
      session: fighter,
      isSuspended: username => accountStore.findByUsername(username)?.deactivated === true,
      giveItem: (username, itemId, quantity) => {
        if (fighter(username)?.takeFromBank(itemId, quantity)) return true;
        this.mailboxes.addEntry(username, MARKET_SENDER, itemId, quantity, { returned: true, market: 'unsold' });
        return false;
      },
      giveGold: (username, gold) => this.giveBackGold(username, MARKET_SENDER, gold, 'gold_market_earned', 'sold'),
      saveTogether: (...usernames) => this.saveTogether(...usernames),
      notify: (username, eventKey, vars) => this.notify.notify(username, eventKey, vars),
      refresh: username => this.sendStateToPlayer(username),
      outcomes: () => this.outcomes,
    });
    this.guildWarViews = new GuildWarViews({ war: this.guildWar, guilds: this.guilds, content, session: username => this.sessions.get(username), store: guildWarStore });
    this.notifications = new NotificationSystem();
    this.away = new AwayPlayers({
      inbox: username => this.notifications.getInbox(username),
      friends: username => this.friends.getFriends(username),
      friendRequests: username => this.friends.getOutgoingRequests(username),
    });
    this.outbox = new NotificationOutbox(Date.now, { email: notificationEmailsPerDay, discord: discordMessagesPerDay });
    this.notifications.onSettled = (username, ids) => this.outbox.forget(username, ids);
    this.discord = new DiscordService({ accounts: accountStore, takeSend: username => this.outbox.takeSend('discord', username) });
    this.notify = new NotificationService(
      (username) => this.sessions.get(username)?.getNotificationPreferences() ?? this.awayNotificationPreferences(username),
      [
        new InAppNotificationDriver(this.notifications, (username, ctx) => this.sendNotificationToPlayer(username, ctx.entry)),
        new BrowserPushNotificationDriver(
          (username) => this.sessions.get(username)?.getPushSubscriptions() ?? this.away.get(username)?.pushSubscriptions ?? [],
          (username, endpoint) => this.removePushSubscription(username, endpoint),
        ),
        new EmailNotificationDriver(accountStore),
        new DiscordNotificationDriver(accountStore, this.discord),
      ],
      Date.now,
      { outbox: this.outbox, isRead: (username, entry) => this.hasSeen(username, entry) },
    );
    this.bossNotices = new BossNotices({ sessions: this.sessions, notify: this.notify, save: () => this.saveAll(this.store) });
    this.weeklyStats = new WeeklyStatsSender({
      sessions: this.sessions,
      notify: this.notify,
      save: () => this.saveAll(this.store),
      lastSeenAt: username => this.lastSeenAt(username),
      isBeingSuspended: username => this.suspending.has(username) || isGuestName(username),
    });
    this.getAllUsernames = () => accountStore.getAllUsernames();
    this.partyBattles = new PartyBattleManager(
      grids,
      content,
      (username) => this.sessions.get(username),
      (username) => this.sendStateToPlayer(username),
      (members) => this.onPartyMoved(members),
    );
    this.partyBattles.setFightConditions(() => this.worldEvents.conditions());
    this.partyBattles.setBossLookup(tileId => this.bosses.at(tileId));
    this.partyBattles.setHenchmenCallbacks(
      (partyId) => this.parties.getHenchmen(partyId),
      (partyId, mapId) => this.parties.dismissHenchmenOffMap(partyId, mapId),
    );
    this.partyBattles.setCombatDelivery({
      isWatching: (username) => this.hasCombatViewer(username),
      sendRaw: (username, payload, opts) => this.sendCombatRaw(username, payload, opts),
    });
    this.partyBattles.setGridPositionLookup(
      (partyId, username) => this.parties.getParty(partyId)?.members.find(m => m.username === username)?.gridPosition,
    );
    this.partyBattles.setGuildLookups(username => this.roomGuildOf(username), username => this.isPartyOwner(username));
    this.partyBattles.setAutoRetreatPolicy((partyId) => this.autoRetreatPolicy(partyId));
    this.partyBattles.setAutoRunPolicy((partyId) => this.parties.isAutoRun(partyId));
    this.partyBattles.setDungeonClearListener((members, dungeonId) => this.creditDungeonClear(members, dungeonId));
    this.partyBattles.setRoguelikeWorld({
      isOnline: username => this.playerConnections.has(username),
      ownerOf: username => this.parties.getParty(this.sessions.get(username)?.getPartyId() ?? '')?.members.find(member => member.role === 'owner')?.username,
      mail: (username, from, contents) => this.mailPot(username, from, contents),
      paid: usernames => this.saveTogether(...usernames),
    });
    this.partyBattles.setFullClearListener((dungeon, clear) => this.dungeonRecords.recordClear(dungeon, clear));
    this.partyBattles.setKillListener((members, tiers) => this.creditKills(members, tiers));
    this.partyBattles.setNotifier((username, eventKey, vars) => this.notify.notify(username, eventKey, vars));
    this.homes = new Homes({
      content,
      session: username => this.sessions.get(username),
      awaySave: username => this.away.get(username),
      roomOf: username => this.overworldRoomOf(username),
      isOnline: username => this.playerConnections.has(username),
      friendsAndGuildmates: username => [...this.friends.getFriends(username), ...this.guilds.getPlayerGuild(username)?.members.map(m => m.username) ?? []],
      ties: (a, b) => this.autoAcceptFacts(a, b),
      isBlocked: (a, b) => this.isTradeBlocked(a, b),
      isAway: username => this.away.has(username),
      hasUnreadInvite: (username, from) =>
        this.notifications.getInbox(username).some(n => n.eventKey === 'home_invite' && n.readAt === null && n.payload?.fromUsername === from),
      invite: (username, from, room) => this.notify.notify(username, 'home_invite', {
        title: 'A home to visit',
        body: room ? `${from} invited you to see their home in ${room.name}.` : `${from} invited you to see their home. You haven't found the room it is in yet.`,
        payload: { fromUsername: from, ...(room ? { roomId: room.id } : {}) },
      }),
      push: (username, message) => this.pushToPlayer(username, message),
      refresh: username => this.sendStateToPlayer(username),
    });
    this.hallFloors = new GuildHallFloors({
      content,
      guilds: this.guilds,
      banks: this.guildBanks,
      levelOf: guild => this.guildLevels.levelOf(guild) ?? 1,
      styleOf: guild => this.guildLevels.hallStyleOf(guild)?.id,
      hallOf: username => this.roomInstanceOf(username),
      roomOf: username => this.overworldRoomOf(username),
      spent: (guild, gold) => this.outcomes?.guildEvent(guild.members.map(m => m.username), 'gold_guild_halls', gold),
      push: (username, message) => this.pushToPlayer(username, message),
      refresh: guild => this.sendStateToHall(guild),
    });
    this.dungeonFinder = new DungeonFinder(this.finderWorld());
    this.usernameKeyed = [
      this.dungeonFinder, this.dungeonFinderLimits, this.dungeonGroupLimits,
      this.parties, this.friends, this.guilds, this.guildWar, this.mailboxes, this.trades, this.commissions, this.market, this.homes, this.hallFloors, this.dungeonRecords, this.cosmeticGrants, this.seasons, this.arenas,
      this.notifications, this.notify, this.outbox, this.chatLimits, this.chatSpam,
      this.guildInviteLimits, this.guildApplyLimits, this.guildAllianceLimits, this.guildMuteLimits, this.guildRemoveMessageLimits, this.guildEditLimits, this.guildRankLimits,
      this.guildMemberRankLimits, this.guildBankLimits, this.guildEventLimits, this.guildEventAnswerLimits, this.guildWarReadyLimits, this.guildWarTeamLimits,
      this.arenaLimits, this.joinRequestLimits, this.newContactLimits, this.friendInviteLimits, this.emoteLimits, ...this.reactionLimits,
    ];
  }

  /** For systems made elsewhere: they hear of every rename, in the same step as the ones made here. */
  followRenames(...systems: readonly UsernameKeyed[]): void {
    this.usernameKeyed.push(...systems);
  }

  /** Who hears what happens in the game from now on. */
  setOutcomeSink(outcomes: GameOutcomeSink): void {
    this.outcomes = outcomes;
    this.partyBattles.setOutcomeSink(outcomes);
    for (const session of this.sessions.values()) session.outcomes = outcomes;
  }

  /** Set before anyone is restored: it decides who may be in the game. */
  setVisitors(visitors: WorldVisitors): void {
    this.visitors = visitors;
  }

  isBarred(username: string): boolean {
    return this.visitors?.isBarred(username) ?? false;
  }

  setFriendInvites(friendInvites: FriendInvites): void {
    this.friendInvites = friendInvites;
  }

  /** The party's auto-retreat setting: its owner's, read at use time. */
  autoRetreatPolicy(partyId: string): PartyAutoRetreatInfo | null {
    const members = this.parties.getParty(partyId)?.members;
    const owner = members?.find(m => m.role === 'owner') ?? members?.[0];
    const session = owner ? this.sessions.get(owner.username) : undefined;
    if (!owner || !session) return null;
    return { belowPct: session.getCombatPrefs().autoRetreatBelowPct, setBy: owner.username };
  }

  /** The world's default (spawn) map grid. */
  private defaultGrid(): HexGrid {
    return this.grids.getOrThrow(this.content.getWorld().defaultMapId);
  }

  /** Rejects with `PlayerBarredError` for a player who is in another world. */
  async login(ws: WebSocket, username: string): Promise<PlayerSession> {
    if (this.isBarred(username)) throw new PlayerBarredError(`"${username}" is not in this world now`);
    // Associate this connection with the username
    this.connections.set(ws, username);
    this.presencePending.add(ws);
    setTimeout(() => this.endPresenceGrace(ws), PRESENCE_GRACE_MS);

    let wsSet = this.playerConnections.get(username);
    if (!wsSet) {
      wsSet = new Set();
      this.playerConnections.set(username, wsSet);
    }
    wsSet.add(ws);
    this.rosters.invalidate();

    // Record last activity timestamp
    this.accountStore.updateLastActive(username).catch(() => {});

    // Try to load saved data from disk (e.g. unbanned player returning)
    let saveData: PlayerSaveData | null;
    let endedBefore: number;
    do {
      endedBefore = this.endedSessions;
      saveData = this.sessions.has(username) ? null : await this.loadSaveData(username);
    } while (this.endedSessions !== endedBefore && !this.sessions.has(username));
    if (this.isBarred(username)) {
      this.removeConnection(ws);
      throw new PlayerBarredError(`"${username}" is not in this world now`);
    }
    // Looked up after the wait: another connection of theirs may have made the session meanwhile.
    let session = this.sessions.get(username);
    if (!session) {
      if (saveData) {
        // Skipped at the start or taken out since, by a suspension: back at the start room, without the party and its hires.
        this.moveToStart(saveData);
        // Kept as it is: a suspended player isn't shown the notifications they missed.
        if (saveData.notifications?.length) this.notifications.setInbox(username, []);
        session = this.bringIn({ ...saveData, partyGridPosition: undefined, partyHenchmen: undefined, partyAutoRun: undefined });
      } else {
        session = new PlayerSession(username, this.grids, this.content);
        this.addSession(session);
        this.dropEndedFriendships(session);
      }
      console.log(`[PlayerManager] New session for "${username}" (${this.sessions.size} total sessions)`);
    } else {
      console.log(`[PlayerManager] "${username}" connected (${wsSet.size} connections, ${this.sessions.size} sessions)`);
    }

    // The caller pushes state right after login, which carries any recap this produces.
    this.refreshPresence(username);
    return session;
  }

  /**
   * Puts a player who is out of the game back in it, alone in a party in their saved room. It never loads and never waits.
   * Call it only once whatever allows it is on disk. See docs/architecture/persistence.md → Leaving and coming back.
   */
  bringIn(save: PlayerSaveData): PlayerSession {
    const { username } = save;
    if (this.sessions.has(username)) throw new Error(`"${username}" is already in the game`);
    const data = structuredClone(save);
    if (this.isRoomGone(data)) this.moveToStart(data);
    const session = PlayerSession.fromSaveData(data, this.grids, this.content);
    session.removeChatLines(this.removedGuildLines());
    // Nobody out of the game has a commission in work: it went back to its owner.
    session.dropCommissionJobs();
    session.setGuildId(this.guilds.getPlayerGuild(username)?.info.id ?? null);
    if (this.friends.isLoaded(username)) {
      session.setFriends(this.friends.getFriends(username));
      session.setOutgoingFriendRequests(this.friends.getOutgoingRequests(username));
    }

    const missed = this.notifications.getInbox(username);
    this.addSession(session, data.claimedGiftIds);
    const inbox = this.notifications.getInbox(username);
    this.notifications.setInbox(username, [...inbox, ...missed.filter(entry => !inbox.some(({ id }) => id === entry.id))]);
    this.dropEndedFriendships(session);
    if (session.hasCharacter()) {
      this.restoreSoloParty({ ...data, dungeonRun: undefined });
      this.settleGuildHalls();
      this.relocateDisplaced([session.getPartyId()!], this.grids, this.content);
    }
    this.rosters.invalidate();
    this.refreshPresence(username);
    return session;
  }

  /**
   * Takes a player out of the game in one step without waits, so nothing can move into or out of what is returned.
   * Their connections stay open and their friend requests stay up. It is on disk once `saveLeaver` settles.
   * With `force`, a dungeon run is no reason to stay: they leave it like a member who walks out, and its pot is lost.
   */
  takeOut(username: string, { now = Date.now(), force = false }: { now?: number; force?: boolean } = {}): { save: PlayerSaveData } | { refusal: TakeOutRefusal } {
    const refusal = this.takeOutRefusal(username, force);
    if (refusal) return { refusal };
    try {
      return this.takeOutNow(username, now, force);
    } catch (err) {
      this.undoTakeOut(username);
      throw err;
    }
  }

  private takeOutNow(username: string, now: number, force: boolean): { save: PlayerSaveData } | { refusal: TakeOutRefusal } {
    const session = this.sessions.get(username)!;
    this.settleFightOf(username);
    const settledInto = this.takeOutRefusal(username, force);
    if (settledInto) return { refusal: settledInto };

    this.dungeonFinder.leave(username);
    // Before the save is taken, because every member's save mirrors the party's hires.
    if (this.partyDeparture(username)) this.leaveParty(username);
    if (this.partyDeparture(username)) return { refusal: 'in_party' };
    this.endDeals(username, 'Player left this world');
    session.endAway(now);
    const save = structuredClone(withoutResetFields(this.saveDataFor(session)));
    this.unsavedLeavers.set(username, save);
    this.out.set(username, {});
    this.saveTogether(username);

    const partyId = session.getPartyId();
    this.removeSession(username);
    if (partyId) this.headings.delete(partyId);
    // Not `gone`: their visitors stay if the player is only away, and the next tick ends the visits if not.
    this.homes.leave(username);
    this.hallFloors.leave(username);
    this.rosters.invalidate();
    return { save: structuredClone(save) };
  }

  /** A step failed. Until their save was taken the player never left; after that they come back from it. */
  private undoTakeOut(username: string): void {
    const save = this.out.has(username) ? this.unsavedLeavers.get(username) : undefined;
    if (!save) return;
    try {
      if (this.sessions.delete(username)) this.endedSessions++;
      this.bringIn(save);
    } catch (err) {
      console.error(`[PlayerManager] "${username}" could not be brought back into the game:`, err);
    }
  }

  whyNotTakeOut(username: string): TakeOutRefusal | null {
    return this.takeOutRefusal(username, false);
  }

  /** Writes what `takeOut` left. Rejects unless it is on disk for certain and the player stayed out all along. */
  async saveLeaver(username: string): Promise<void> {
    const trip = this.out.get(username);
    const checkStillOut = () => {
      if (!trip || this.out.get(username) !== trip) throw new Error(`"${username}" is not out of the game`);
    };
    checkStillOut();
    await this.saveAll(this.store);
    checkStillOut();
    if (this.unsavedLeavers.has(username)) throw new Error(`The save of "${username}" could not be written`);
    await this.store.flush(username);
    checkStillOut();
  }

  private takeOutRefusal(username: string, force: boolean): TakeOutRefusal | null {
    const session = this.suspending.has(username) ? undefined : this.sessions.get(username);
    if (!session) return 'not_in_game';
    if (!session.hasCharacter()) return 'no_character';
    const partyId = session.getPartyId();
    if (force) return null;
    if (partyId && this.partyBattles.isInDungeonRun(partyId)) return 'in_dungeon';
    return session.hasCommissionJobs() ? 'has_commission' : null;
  }

  /** Whose order the player has in work. */
  commissionOwnerOf(username: string): string | undefined {
    return this.commissions.involving(username).find(c => c.crafter === username && c.acceptedAt !== undefined)?.owner;
  }

  /** The save of a player who is out of the game, as it goes to disk with the next pass. `saveLeaver` proves it. */
  layAside(save: PlayerSaveData): void {
    const { username } = save;
    if (this.sessions.has(username)) throw new Error(`"${username}" is in the game`);
    this.unsavedLeavers.set(username, structuredClone(save));
    if (!this.out.has(username)) this.out.set(username, {});
    this.saveTogether(username);
  }

  /** Back from another world, but suspended: from now on like every suspended player. */
  keepOut(save: PlayerSaveData): void {
    this.layAside(save);
    this.out.delete(save.username);
    this.friends.unloadPlayer(save.username);
  }

  /** Deletes a guest's save for good. */
  forget(username: string): Promise<void> {
    if (!isGuestName(username) || this.sessions.has(username)) return Promise.reject(new Error(`The save of "${username}" is still needed`));
    return this.inSaveOrder(async () => {
      this.unsavedLeavers.delete(username);
      this.out.delete(username);
      this.savedTogether.delete(username);
      await this.store.delete(username);
      this.friends.unloadPlayer(username);
      this.notifications.setInbox(username, []);
    });
  }

  /** Undefined in a dungeon. */
  placeInWorld(username: string): RoomAddress | undefined {
    const room = this.content.getTileById(this.overworldRoomOf(username) ?? '');
    return room && { mapId: room.mapId, col: room.col, row: room.row };
  }

  isAtWorldGate(username: string): boolean {
    return this.content.getTileById(this.overworldRoomOf(username) ?? '')?.worldGate === true;
  }

  isInDungeon(username: string): boolean {
    const partyId = this.partyIdOf(username);
    return !!partyId && this.partyBattles.isInDungeonRun(partyId);
  }

  /** A guest hasn't walked into the room they start in, so it is found for them. */
  arriveAsGuest(username: string): void {
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    const tile = partyId ? this.partyBattles.getTile(partyId) : null;
    if (tile) session?.forceUnlockTileArea(tile);
  }

  /** Tells every tab of the player where they are now and closes it. */
  sendAway(username: string, url?: string): void {
    const sockets = this.playerConnections.get(username);
    if (!sockets) return;
    const message: ServerWorldTravelMessage | undefined = url ? { type: 'world_travel', url } : undefined;
    for (const ws of [...sockets]) {
      if (message && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
      this.removeConnection(ws);
      ws.close(WS_CLOSE_AWAY, 'You are in another world');
    }
  }

  /** The player's session, or for one in another world their frozen character, only to read. */
  characterOf(username: string): PlayerSession | undefined {
    const session = this.sessions.get(username);
    if (session) return session;
    const save = this.away.get(username);
    return save && PlayerSession.fromSaveData(structuredClone(save), this.grids, this.content);
  }

  /** Changes something in the frozen save of a player in another world. */
  private patchAway(username: string, patch: Partial<PlayerSaveData>): void {
    const save = this.away.patch(username, patch);
    if (save) this.unsavedLeavers.set(username, save);
  }

  private awayNotificationPreferences(username: string): NotificationPreferences | undefined {
    const save = this.away.get(username);
    return save && parseNotificationPreferences(save.notificationPreferences);
  }

  private removePushSubscription(username: string, endpoint: string): void {
    this.sessions.get(username)?.removePushSubscription(endpoint);
    const kept = this.away.get(username)?.pushSubscriptions;
    if (kept) this.patchAway(username, { pushSubscriptions: kept.filter(subscription => subscription.endpoint !== endpoint) });
  }

  private blocksOf(username: string): Readonly<Record<string, BlockLevel>> {
    return this.sessions.get(username)?.getBlockedUsers() ?? this.away.get(username)?.blockedUsers ?? {};
  }

  /** A player of this world, under their own spelling, or a guest who is here. */
  findPlayer(name: string): string | undefined {
    return this.accountStore.findByUsername(name)?.username ?? (isGuestName(name) && this.sessions.has(name) ? name : undefined);
  }

  /** At the start, for a player in another world: what happens at home goes on without them. */
  private restoreAway(data: PlayerSaveData): void {
    const { username } = data;
    this.mailboxes.dropClaimed(username, data.claimedGiftIds ?? []);
    if (data.notifications?.length) this.notifications.setInbox(username, data.notifications);
    this.friends.initPlayer(username, data.friends ?? [], data.outgoingFriendRequests ?? []);
    this.away.set(structuredClone(data));
  }

  /** Pays a fight already won and takes the potions drunk in one under way, so neither is missing from the save. */
  private settleFightOf(username: string): void {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (partyId) this.partyBattles.settleFight(partyId);
  }

  private endDeals(username: string, reason: string): void {
    for (const trade of this.trades.cancelAllForPlayer(username, reason)) {
      this.returnTradeGold(trade);
      const partner = trade.initiator.username === username ? trade.target?.username : trade.initiator.username;
      if (partner) this.sendStateToPlayer(partner);
    }
    this.sessions.get(username)?.cancelCommissionJobs();
    this.market.takeDownAll(username);
  }

  /** Something `endDeals` would end. */
  hasOpenDeals(username: string): boolean {
    return this.trades.getPlayerTrades(username).length > 0 || this.market.system.listedBy(username).length > 0;
  }

  /** What every new session needs, wherever it comes from. */
  private addSession(session: PlayerSession, claimedGiftIds: readonly string[] = []): void {
    const { username } = session;
    this.sessions.set(username, session);
    this.giveWaitingCosmetics(session);
    this.unsavedLeavers.delete(username);
    this.out.delete(username);
    this.friends.initPlayer(username, session.getFriends(), session.getOutgoingFriendRequests());
    this.mailboxes.mergeEntries(username, session.consumeInitialMailbox());
    this.mailboxes.dropClaimed(username, claimedGiftIds);
    const initialNotifications = session.consumeInitialNotifications();
    if (initialNotifications.length > 0) this.notifications.setInbox(username, initialNotifications);
    this.wireCallbacks(session);
  }

  private removeSession(username: string): void {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (partyId) {
      // leaveParty handles both solo (deletes party) and multi-player (transfers ownership)
      this.parties.leaveParty(
        username,
        (u) => this.sessions.get(u)?.getPartyId() ?? null,
        (u, id) => this.sessions.get(u)?.setPartyId(id),
      );
      this.partyBattles.removeMember(partyId, username);
    }

    for (const affected of this.parties.cancelInvitesInvolving(new Set([username]))) {
      if (affected !== username) this.sendStateToPlayer(affected);
    }
    const request = this.parties.getJoinRequestBy(username);
    if (request) this.closeJoinRequest(request);
    this.trips.delete(username);
    this.sessions.delete(username);
    this.endedSessions++;
  }

  removeConnection(ws: WebSocket): void {
    const username = this.connections.get(ws);
    if (!username) return;

    this.connections.delete(ws);

    const wsSet = this.playerConnections.get(username);
    if (wsSet) {
      wsSet.delete(ws);
      if (wsSet.size === 0) {
        this.playerConnections.delete(username);
        this.rosters.invalidate();
        this.accountStore.updateLastActive(username).catch(() => {});
        this.homes.gone(username);
        this.hallFloors.leave(username);
        // Trades are async — they persist across disconnect. Nothing to cancel here.
      }
    }
    this.refreshPresence(username);
    const partyId = this.sessions.get(username)?.getPartyId();
    if (partyId) this.partyBattles.noteMemberOffline(partyId);

    console.log(`[PlayerManager] "${username}" disconnected (session preserved, ${this.connectionCount} connections)`);
  }

  /** Kick a player: close all WebSocket connections with suspension code. */
  kickPlayer(username: string): void {
    const wsSet = this.playerConnections.get(username);
    if (wsSet) {
      for (const ws of wsSet) {
        ws.close(4001, 'Account suspended');
        this.connections.delete(ws);
      }
      this.playerConnections.delete(username);
      this.rosters.invalidate();
    }
    console.log(`[PlayerManager] Kicked "${username}"`);
  }

  /**
   * Ban a player: save state, remove from party/combat/map, close connections, delete session.
   * The player's save data is preserved on disk (frozen at ban time).
   * Called by admin deactivation — fully vanishes the player from the game.
   */
  async banPlayer(username: string, store?: GameStateStore): Promise<void> {
    this.settleFightOf(username);
    this.endDeals(username, 'Player suspended');
    this.suspending.add(username);
    this.guilds.dropFromWar(username);
    try {
      await this.removeFromGame(username, store);
    } finally {
      this.suspending.delete(username);
    }
  }

  /** Someone who removed this player while they were out of the game stays removed. */
  private dropFormerFriends(session: PlayerSession): void {
    if (this.friends.dropFormerFriends(session.username)) session.setFriends(this.friends.getFriends(session.username));
  }

  /** Whoever is no longer a friend on one side stops being one on the other. */
  private dropEndedFriendships(session: PlayerSession): void {
    this.dropFormerFriends(session);
    for (const other of this.friends.dropFromFormerFriends(session.username)) this.sessions.get(other)?.setFriends(this.friends.getFriends(other));
  }

  /** An old save of a suspended crafter may hold jobs whose commissions go back to their owners at this start. */
  private dropSuspendedJobs(data: PlayerSaveData): void {
    if (!data.craftQueue?.jobs?.some(job => job.commission)) return;
    data.craftQueue = withoutCommissionJobs(data.craftQueue);
    this.inSaveOrder(() => this.store.save(data))
      .catch(err => console.error(`[PlayerManager] Failed to save "${data.username}" without commission jobs:`, err));
  }

  private async removeFromGame(username: string, store?: GameStateStore): Promise<void> {
    const saveStore = store ?? this.store;
    const session = this.sessions.get(username);

    // Save current state before removal (freezes XP/inventory at ban time)
    if (session) {
      try {
        await this.saveAll(saveStore);
      } catch (err) {
        console.error(`[PlayerManager] Failed to save "${username}" before their suspension; trying again with the next save:`, err);
        // The fight went on during that save.
        this.settleFightOf(username);
        this.unsavedLeavers.set(username, structuredClone(this.saveDataFor(session)));
      }
    }

    const departure = this.partyDeparture(username);
    this.removeSession(username);
    if (!this.away.has(username)) this.friends.unloadPlayer(username);

    // Close all WebSocket connections
    this.kickPlayer(username);

    if (departure) this.announcePartyDeparture(username, departure);

    // The others' files still hold the run this just ended, which a crash would restore.
    const fault = session ? await faultOf(this.saveAll(saveStore)) : undefined;
    if (fault !== undefined) console.error(`[PlayerManager] Failed to save after the suspension of "${username}"; trying again with the next save:`, fault);

    console.log(`[PlayerManager] Banned "${username}" — session removed`);
  }

  getSession(ws: WebSocket): PlayerSession | undefined {
    const username = this.connections.get(ws);
    if (!username) return undefined;
    return this.sessions.get(username);
  }

  getSessionByUsername(username: string): PlayerSession | undefined {
    return this.sessions.get(username);
  }

  /** All in-memory sessions — online and offline (idle sessions keep running). */
  getAllSessions(): PlayerSession[] {
    return Array.from(this.sessions.values());
  }

  getUsernameForWs(ws: WebSocket): string | undefined {
    return this.connections.get(ws);
  }

  /** Moves a player, and everything that names them, to a new name in one synchronous step. See docs/architecture/social.md → Renames. */
  renamePlayer(oldUsername: string, newUsername: string): RenameOutcome {
    const session = this.sessions.get(oldUsername);
    const isBetweenStates = isGuestName(oldUsername) || this.isBarred(oldUsername) || this.away.has(oldUsername) || this.suspending.has(oldUsername) || this.out.has(oldUsername) || (!session && this.playerConnections.has(oldUsername));
    const isTaken = this.sessions.has(newUsername) || this.out.has(newUsername) || this.playerConnections.has(newUsername);
    if (oldUsername === newUsername || isTaken || isBetweenStates) return 'refused';

    const partyId = session?.getPartyId();
    if (partyId) this.partyBattles.settleFight(partyId);
    if (session) this.rekeySession(session, oldUsername, newUsername);
    for (const system of this.usernameKeyed) system.rename(oldUsername, newUsername);
    this.renameOwnState(oldUsername, newUsername);
    for (const [username, other] of this.sessions) {
      other.renameUser(oldUsername, newUsername);
      other.setFriends(this.friends.getFriends(username));
      other.setOutgoingFriendRequests(this.friends.getOutgoingRequests(username));
    }
    for (const { username } of this.away.all()) this.patchAway(username, this.awayFieldsAfterRename(username, oldUsername, newUsername));
    if (partyId) this.partyBattles.renameMember(partyId, oldUsername, newUsername);

    this.rosters.invalidate();
    this.saveTogether(...this.sessions.keys());
    this.sendStateToEveryoneOnline();
    // The account already has the new name, so a crash before the next periodic save would leave the two apart.
    this.saveAll(this.store).catch(err => console.error(`[PlayerManager] Failed to save after the rename to "${newUsername}"; trying again with the next save:`, err));
    return session ? 'moved' : 'moved_without_session';
  }

  /** What the frozen save of an away player holds about others. Friends and notices follow from their own systems. */
  private awayFieldsAfterRename(username: string, oldUsername: string, newUsername: string): Partial<PlayerSaveData> {
    const reader = this.characterOf(username);
    if (!reader) return {};
    reader.renameUser(oldUsername, newUsername);
    const { contacts, blockedUsers, chatHistory, chatDmTarget, partyAutoAccept } = reader.toSaveData();
    return { contacts, blockedUsers, chatHistory, chatDmTarget, partyAutoAccept };
  }

  private renameOwnState(oldUsername: string, newUsername: string): void {
    renameMapKey(this.trips, oldUsername, newUsername);
    for (const trip of this.trips.values()) renameFields(trip, ['inviter'], oldUsername, newUsername);
    for (const heading of this.headings.values()) renameFields(heading, ['target', 'orderedBy'], oldUsername, newUsername);
    renameMapKey(this.friendInviteWaits, oldUsername, newUsername);
    for (const wait of this.friendInviteWaits.values()) renameFields(wait, ['username'], oldUsername, newUsername);
    this.tripChecks = new WeakMap();
    this.pickUpChecks = new WeakMap();
    this.goToChecks = new WeakMap();

    const leaver = this.unsavedLeavers.get(oldUsername);
    if (leaver) {
      this.unsavedLeavers.delete(oldUsername);
      this.unsavedLeavers.set(newUsername, { ...leaver, username: newUsername });
    }
    renameInSet(this.savedTogether, oldUsername, newUsername);
    this.savedMailboxes = mailboxesAfterRename(this.savedMailboxes, oldUsername, newUsername);
    const rename = { from: oldUsername, to: newUsername };
    this.renames.push(rename);
    if (!leaver && !this.sessions.has(newUsername)) return;
    this.staleSaves = [...this.staleSaves, rename];
    this.saveTogether(newUsername);
  }

  /** What a name read when `since` renames had been made is by now. */
  private nameNow(username: string, since: number): string {
    return this.renames.slice(since).reduce((name, { from, to }) => renamed(name, from, to), username);
  }

  private mailboxesNow(boxes: Mailboxes, since: number): Mailboxes {
    return this.renames.slice(since).reduce((moved, { from, to }) => mailboxesAfterRename(moved, from, to), boxes);
  }

  private rekeySession(session: PlayerSession, oldUsername: string, newUsername: string): void {
    this.sessions.delete(oldUsername);
    session.username = newUsername;
    this.sessions.set(newUsername, session);

    // Re-key connection maps
    const wsSet = this.playerConnections.get(oldUsername);
    if (wsSet) {
      this.playerConnections.delete(oldUsername);
      this.playerConnections.set(newUsername, wsSet);
      for (const ws of wsSet) {
        this.connections.set(ws, newUsername);
      }
    }

    console.log(`[PlayerManager] Renamed "${oldUsername}" → "${newUsername}"`);
  }

  /** Send a chat_message to a specific player (all connections) and store in their history. */
  sendChatToPlayer(username: string, message: ChatMessage): void {
    // Store in player's personal chat history (persists with save data)
    const session = this.sessions.get(username);
    if (session) {
      session.addChatMessage(message);
    }

    const wsSet = this.playerConnections.get(username);
    if (!wsSet || wsSet.size === 0) return;
    const payload = JSON.stringify({ type: 'chat_message', message });
    for (const ws of wsSet) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }

  /** Sends a player's message and returns null, or returns why it was refused. See docs/architecture/social.md → Chat. */
  sendPlayerChat(username: string, channelType: unknown, channelId: unknown, text: string): string | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    if (!isPlayerChatChannel(channelType)) return 'Invalid channel type';
    if (typeof channelId !== 'string') return INVALID_CHANNEL;

    const route = this.routeChat(session, channelType, channelId);
    if (typeof route === 'string') return route;
    const line = parseChatLine(text);
    if (typeof line === 'string') return line;
    const spam = this.chatSpam.refusalFor(username, channelType, line);
    if (spam) return spam;
    if (channelType === 'dm' && this.away.has(route.channelId)) return this.awayChatRefusal(username, route.channelId);
    const newContact = channelType === 'dm' && this.isNewContact(session, route.channelId);
    if (newContact && !this.newContactLimits.allows(username)) return NEW_CONTACT_LIMIT_REFUSAL;
    if (!this.chatLimits.tryTake(username, channelType)) {
      this.chatSpam.noteTooFast(username);
      return CHAT_SEND_LIMIT_REFUSAL;
    }

    if (newContact) this.newContactLimits.take(username);
    const dmFate = channelType === 'dm' ? this.dmFate(route.channelId, username) : 'deliver';
    if (channelType === 'dm') {
      if (route.channelId !== username) session.contacts.accept(route.channelId);
      this.releaseRequest(username, route.channelId);
      if (dmFate === 'deliver') this.releaseRequest(route.channelId, username);
    }
    const sent = this.deliverLine(username, channelType, dmFate === 'deliver' ? route : { ...route, recipients: [] }, line);
    if (!sent) return null;
    const { message, reached } = sent;

    this.chatSpam.noteSent(username, channelType, line);
    if (dmFate === 'request') this.holdRequest(route.channelId, message);
    else if (channelType === 'dm' && dmFate === 'deliver') this.notifyDmReceived(route.channelId, username, message.text);
    else this.notifyMentions(message, reached);
    return null;
  }

  /** Sends a line to the sender and everyone on its way who hasn't blocked them. */
  private deliverLine(
    username: string, channelType: PlayerChatChannel, route: { channelId: string; recipients: string[] }, line: ChatLine & Pick<ChatMessage, 'emoteId'>,
  ): { message: ChatMessage; reached: string[] } | null {
    const reached = route.recipients.filter(u => !this.isChatBlocked(u, username, channelType));
    const recipients = reached.map(u => ({ username: u, send: (m: ChatMessage) => this.sendChatToPlayer(u, m) }));
    const message = this.chat.sendMessage(username, channelType, route.channelId, line.text, recipients, {
      kind: line.kind,
      emoteId: line.emoteId,
      senderTag: this.guilds.getTag(username),
      ...(channelType === 'alliance' ? { senderGuildId: this.guilds.getPlayerGuild(username)?.info.id } : {}),
    });
    if (!message) return null;
    this.sendChatToPlayer(username, message);
    return { message, reached };
  }

  /** Does an emote for everyone in the room, or says why not. See docs/architecture/social.md → Emotes. */
  useEmote(username: string, emoteId: string): string | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    const emote = this.content.getEmote(emoteId);
    if (!session.hasCharacter() || !canUseEmote(emote, 'emote') || !emote.line) return 'You can\'t do that emote.';
    const route = this.routeChat(session, 'tile', '');
    if (typeof route === 'string') return route;
    const wait = this.chatSpam.waitRefusal(username);
    if (wait) return wait;
    if (!this.emoteLimits.allows(username)) return EMOTE_LIMIT_REFUSAL;
    if (!this.chatLimits.tryTake(username, 'tile')) {
      this.chatSpam.noteTooFast(username);
      return CHAT_SEND_LIMIT_REFUSAL;
    }
    this.emoteLimits.take(username);
    this.deliverLine(username, 'tile', route, { text: emote.line, kind: 'action', emoteId: emote.id });
    return null;
  }

  /** A friend, guildmate or party member. */
  private knowsPlayer(username: string, other: string): boolean {
    const { isFriend, isGuildmate } = this.autoAcceptFacts(username, other);
    if (isFriend || isGuildmate) return true;
    const partyId = this.partyIdOf(username);
    return !!partyId && this.partyIdOf(other) === partyId;
  }

  /** Judged only by what the sender can see, so its refusal tells nothing about the recipient. */
  private isNewContact(sender: PlayerSession, recipient: string): boolean {
    const { username, contacts } = sender;
    if (recipient === username || contacts.isAccepted(recipient) || this.knowsPlayer(username, recipient)) return false;
    if (isStaffAccount(this.accountStore.findByUsername(username))) return false;
    return !sender.getChatHistory().some(m => m.channelType === 'dm' && m.senderUsername === recipient);
  }

  /** What becomes of a direct message under the recipient's blocks and privacy settings. The sender is never told. */
  private dmFate(recipient: string, sender: string): 'deliver' | 'request' | 'drop' {
    if (this.isChatBlocked(recipient, sender, 'dm')) return 'drop';
    const contacts = this.sessions.get(recipient)?.contacts;
    if (!contacts || recipient === sender || isStaffAccount(this.accountStore.findByUsername(sender))) return 'deliver';
    const policy = contacts.getPrivacy().directMessages;
    if (policy === 'everyone') return 'deliver';
    if (policy === 'nobody') return 'drop';
    if (this.knowsPlayer(recipient, sender)) return 'deliver';
    if (policy === 'known') return 'drop';
    if (contacts.isAccepted(sender)) return 'deliver';
    return contacts.isDeclined(sender) ? 'drop' : 'request';
  }

  private awayChatRefusal(sender: string, recipient: string): string {
    const worldName = this.canSeePlaceOf(sender, recipient) ? this.visitors?.worldOf(recipient) : undefined;
    return worldName ? `${recipient} is visiting ${worldName} and can't get messages there.` : `${recipient} can't get messages right now.`;
  }

  private holdRequest(recipient: string, message: ChatMessage): void {
    const changed = this.sessions.get(recipient)?.contacts.holdRequest(message);
    if (changed) this.pushToPlayer(recipient, this.requestsMessage([changed], false));
  }

  /** Moves a request's lines into the player's chat, ahead of whatever comes next. */
  private releaseRequest(username: string, from: string): void {
    const lines = this.sessions.get(username)?.contacts.takeRequest(from) ?? [];
    if (lines.length === 0) return;
    for (const line of lines) this.sendChatToPlayer(username, line);
    this.pushToPlayer(username, this.requestsMessage([{ username: from, messages: [] }], false));
  }

  private requestsMessage(requests: MessageRequest[], full: boolean): ServerMessageRequestsMessage {
    return { type: 'message_requests', requests, full };
  }

  /** Every message request waiting for the player's answer, oldest first. */
  messageRequestsFor(username: string): ServerMessageRequestsMessage {
    const session = this.sessions.get(username);
    const blocked = session?.getBlockedUsers() ?? {};
    const open = (session?.contacts.getRequests() ?? []).filter(r => this.sessions.has(r.username) && !isBlockedUser(r.username, blocked));
    return this.requestsMessage(open, true);
  }

  /** Declining is silent: the sender's later messages just stop arriving. */
  answerMessageRequest(username: string, from: string, accept: boolean): void {
    const contacts = this.sessions.get(username)?.contacts;
    if (!contacts) return;
    if (contacts.getRequests().some(r => r.username === from)) {
      if (accept) {
        contacts.accept(from);
        this.releaseRequest(username, from);
      } else {
        contacts.decline(from);
      }
    }
    this.pushToPlayer(username, this.messageRequestsFor(username));
  }

  setPrivacy(username: string, value: unknown): void {
    const session = this.sessions.get(username);
    if (!session) return;
    session.contacts.setPrivacy(value);
    for (const [partyId, heading] of [...this.headings]) {
      if (heading.target === username) this.checkHeading(partyId);
    }
    this.sendStateToPlayer(username);
  }

  blockPlayer(username: string, target: string, level: BlockLevel): void {
    const session = this.sessions.get(username);
    if (!session) return;
    session.blockUser(target, level);
    this.homes.checkVisits();
    if (session.contacts.takeRequest(target).length > 0) this.pushToPlayer(username, this.requestsMessage([{ username: target, messages: [] }], false));
    this.sendStateToPlayer(username);
  }

  /** Adds or takes back a reaction for everyone who has the line and could read this player there. Returns why not, or null. */
  reactToChat(username: string, messageId: string, emoji: unknown, on: boolean): string | null {
    const session = this.sessions.get(username);
    const message = session?.getChatHistory().find(m => m.id === messageId);
    if (!session || !message || !canReactTo(message) || !isChatReaction(emoji)) return REACTION_REFUSED;
    if (hasChatReaction(message.reactions, emoji, username) === on) return null;
    const change: ChatReactionChange = { messageId, emoji, username, on };
    if (!applyChatReaction(message.reactions, change)) return 'That message has as many reactions as it can hold.';
    const audience = on ? this.reactionAudience(session, message) : [...this.sessions.keys()];
    if (typeof audience === 'string') return audience;
    if (!this.reactionLimits.every(limit => limit.allows(username))) return REACTION_LIMIT_REFUSAL;
    for (const limit of this.reactionLimits) limit.take(username);

    const update: ServerChatReactionMessage = { type: 'chat_reaction', change };
    for (const reader of new Set([username, ...audience])) {
      if (this.sessions.get(reader)?.applyChatReaction(change)) this.pushToPlayer(reader, update);
    }
    return null;
  }

  private reactionAudience(session: PlayerSession, message: ChatMessage): string[] | string {
    const { username } = session;
    const { channelType, channelId, senderUsername } = message;
    if (channelType === 'server') return REACTION_REFUSED;
    let readers: string[];
    if (channelType === 'dm') {
      readers = [senderUsername, channelId].filter(u => u !== username && this.dmFate(u, username) === 'deliver');
    } else if (channelType === 'guild') {
      const guild = this.guilds.getGuild(channelId);
      if (!guild?.members.some(m => m.username === username)) return 'You aren\'t in that guild';
      const muted = this.guilds.muteRefusal(guild, username);
      if (muted) return muted;
      readers = guild.members.map(m => m.username);
    } else if (channelType === 'alliance') {
      const members = this.allianceMembers(username, channelId);
      if (typeof members === 'string') return members;
      readers = members;
    } else if (channelType === 'party') {
      const partyId = session.getPartyId();
      readers = (partyId ? this.parties.getParty(partyId)?.members ?? [] : []).map(m => m.username);
    } else if (channelType === 'tile') {
      const instance = this.roomInstanceOf(username);
      readers = [...this.sessions.keys()].filter(u => this.roomInstanceOf(u) === instance);
    } else {
      readers = [...this.sessions.keys()];
    }
    return readers.filter(u => !this.isChatBlocked(u, username, channelType));
  }

  private pushToPlayer(username: string, message: ServerMessageRequestsMessage | ServerChatReactionMessage | ServerCutsceneWatchedMessage | ServerHomesMessage | ServerHomeViewMessage | ServerHomeInvitedMessage | ServerGuildHallFloorMessage): void {
    const payload = JSON.stringify(message);
    for (const ws of this.playerConnections.get(username) ?? []) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }

  /** For staff: chat lines of this player refused lately, or null. */
  chatRefusalsOf(username: string): ChatRefusalCount | null {
    return this.chatSpam.refusalsOf(username);
  }

  private notifyMentions(message: ChatMessage, readers: readonly string[]): void {
    for (const reader of readers) {
      if (!isChatMention(message, reader)) continue;
      if (isBlockedUser(message.senderUsername, this.blocksOf(reader))) continue;
      this.notify.notify(reader, 'chat_mention', {
        title: `${message.senderUsername} mentioned you`,
        body: chatExcerpt(message.text),
        payload: { fromUsername: message.senderUsername, channelType: message.channelType, messageId: message.id },
      }, { dedupeKey: message.senderUsername, withinMs: MENTION_NOTICE_WINDOW_MS });
    }
  }

  private routeChat(
    session: PlayerSession,
    channelType: PlayerChatChannel,
    channelId: string,
  ): { channelId: string; recipients: string[] } | string {
    const username = session.username;
    const othersWhere = (matches: (other: PlayerSession) => boolean): string[] =>
      Array.from(this.sessions.entries()).filter(([u, s]) => u !== username && matches(s)).map(([u]) => u);

    switch (channelType) {
      case 'dm': {
        // Accounts match a name in any case but sessions need the exact spelling.
        const recipient = this.findPlayer(channelId);
        return recipient ? { channelId: recipient, recipients: [recipient] } : 'User not found';
      }
      case 'zone':
        if (channelId !== session.getZone()) return 'You aren\'t in that zone';
        return { channelId, recipients: othersWhere(s => s.getZone() === channelId) };
      case 'guild': {
        const guild = this.guilds.getGuild(channelId);
        const members = guild?.members.map(m => m.username);
        if (!guild || !members?.includes(username)) return 'You aren\'t in that guild';
        const muted = this.guilds.muteRefusal(guild, username);
        if (muted) return muted;
        return { channelId, recipients: members.filter(u => u !== username) };
      }
      case 'alliance': {
        const members = this.allianceMembers(username, channelId);
        return typeof members === 'string' ? members : { channelId, recipients: members.filter(u => u !== username) };
      }
      case 'party': {
        if (channelId !== '') return INVALID_CHANNEL;
        const partyId = session.getPartyId();
        const members = partyId ? this.parties.getParty(partyId)?.members ?? [] : [];
        return { channelId, recipients: members.map(m => m.username).filter(u => u !== username) };
      }
      case 'tile': {
        if (channelId !== '') return INVALID_CHANNEL;
        const mapId = session.getMapId();
        const { col, row } = session.getPosition();
        const instance = this.roomInstanceOf(username);
        return {
          channelId,
          recipients: othersWhere(s => {
            const position = s.getPosition();
            return s.getMapId() === mapId && position.col === col && position.row === row && this.roomInstanceOf(s.username) === instance;
          }),
        };
      }
      case 'global':
        if (channelId !== '') return INVALID_CHANNEL;
        return { channelId, recipients: othersWhere(() => true) };
    }
  }

  /** Everyone in both guilds, or why this player can't post to that alliance. A mute in guild chat counts here too. */
  private allianceMembers(username: string, allianceId: string): string[] | string {
    const guild = this.guilds.getPlayerGuild(username);
    const other = guild && this.guildAlliances.partnerOf(guild);
    if (!other || guild.alliance?.id !== allianceId) return NOT_IN_THAT_ALLIANCE;
    return this.guilds.muteRefusal(guild, username) ?? [...guild.members, ...other.members].map(m => m.username);
  }

  /** A `dm` block stops direct messages; an `all` block stops every channel. */
  private isChatBlocked(recipient: string, sender: string, channelType: PlayerChatChannel): boolean {
    const blocked = this.blocksOf(recipient);
    return isBlockedUser(sender, blocked) && (channelType === 'dm' || blocked[sender] === 'all');
  }

  private notifyDmReceived(recipient: string, sender: string, text: string): void {
    const session = this.sessions.get(recipient);
    if (session && isBlockedUser(sender, session.getBlockedUsers())) return;

    const focus = session?.getChatFocus();
    if (focus?.channelType === 'dm' && focus.channelId === sender) return;

    this.notify.notify(recipient, 'dm_received', {
      title: `Message from ${sender}`,
      body: chatExcerpt(text),
      payload: { fromUsername: sender },
    });
  }

  /** Push a live notification toast over any open WebSocket connections (in_app channel). */
  sendNotificationToPlayer(username: string, notification: NotificationEntry): void {
    const wsSet = this.playerConnections.get(username);
    if (!wsSet || wsSet.size === 0) return;
    const payload = JSON.stringify({ type: 'notification', notification });
    for (const ws of wsSet) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }

  /** Read in the bell, or for chat, on screen since. The read point is a line's own time, just before its entry's. */
  private hasSeen(username: string, { id, eventKey, createdAt }: NotificationEntry): boolean {
    if (this.notifications.getInbox(username).some(entry => entry.id === id && entry.readAt !== null)) return true;
    if (eventKey !== 'dm_received' && eventKey !== 'chat_mention') return false;
    return createdAt - CHAT_ENTRY_LAG_MS <= (this.sessions.get(username)?.getChatSeenAt() ?? this.away.get(username)?.chatSeenAt ?? 0);
  }

  /** Turns email off, for good and on disk, for a player who may be offline or suspended. Never turns anything on. */
  async turnOffEmail(username: string, scope: UnsubscribeScope): Promise<void> {
    const session = this.sessions.get(username);
    const away = this.away.get(username);
    if (!session && away) {
      this.patchAway(username, { notificationPreferences: withoutEmail(parseNotificationPreferences(away.notificationPreferences), scope) });
      await this.saveAll(this.store);
      return;
    }
    if (!session) {
      await this.inSaveOrder(async () => {
        const saved = await this.loadOwnFile(username);
        for (const data of [this.unsavedLeavers.get(username), saved]) {
          if (data) data.notificationPreferences = withoutEmail(parseNotificationPreferences(data.notificationPreferences), scope);
        }
        if (saved) await this.store.save(saved);
      });
      return;
    }
    const before = session.getNotificationPreferences();
    const after = withoutEmail(before, scope);
    if (after === before) return;
    session.setNotificationPreferences(after);
    this.sendStateToPlayer(username);
    await this.saveAll(this.store);
  }

  /** Moves the player's chat read point and tells their other connections. See docs/architecture/social.md → Chat. */
  markChatSeen(username: string, seenAt: number, from: WebSocket): void {
    const session = this.sessions.get(username);
    if (!session?.markChatSeen(seenAt)) return;
    const message: ServerChatSeenMessage = { type: 'chat_seen', seenAt: session.getChatSeenAt() };
    const payload = JSON.stringify(message);
    for (const ws of this.playerConnections.get(username) ?? []) {
      if (ws !== from && ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }

  /** Broadcast a global welcome message when a new player picks their class. */
  broadcastWelcome(username: string, className: ClassName): void {
    const text = `Welcome our new ${className}, ${username}, to the world!`;
    const recipients = Array.from(this.sessions.entries())
      .filter(([, s]) => s.hasCharacter())
      .map(([u]) => ({ username: u, send: (m: ChatMessage) => this.sendChatToPlayer(u, m) }));
    this.chat.sendMessage('Server', 'server', 'server', text, recipients);
  }

  /** Get chat messages for a player since a given message ID (for incremental sync). */
  syncChatForPlayer(username: string, sinceId?: string): { messages: ChatMessage[]; full: boolean; removed?: RemovedChatLine[]; reactions?: ChatLineReactions[] } {
    const session = this.sessions.get(username);
    const removed = session?.getRemovedChatLines() ?? [];
    const since = sinceId ? session?.getChatHistory().find(m => m.id === sinceId) : undefined;
    const reactions = since && session ? session.getReactionsSince(since.timestamp).slice(-SYNC_REACTIONS_LIMIT) : [];
    return {
      ...this.chatSince(username, sinceId),
      ...(removed.length > 0 ? { removed } : {}),
      ...(reactions.length > 0 ? { reactions } : {}),
    };
  }

  private chatSince(username: string, sinceId?: string): { messages: ChatMessage[]; full: boolean } {
    const session = this.sessions.get(username);
    if (!session) return { messages: [], full: true };

    if (!sinceId) {
      // No sinceId — return the latest batch
      return {
        messages: latestChatBatch(session.getChatHistory()),
        full: true,
      };
    }

    const result = session.getMessagesSince(sinceId);
    if (result.found) {
      return { messages: result.messages, full: true };
    }

    // sinceId not found — client cache is stale, return latest batch
    return {
      messages: latestChatBatch(session.getChatHistory()),
      full: false,
    };
  }

  /** Invites `target` to the player's guild. Returns why it was refused, or null. See docs/architecture/social.md → Guild. */
  inviteToGuild(username: string, target: string): string | null {
    if (isGuestName(target)) return guestTargetRefusal(target, 'they can\'t join a guild.');
    if (this.away.has(target)) return awayRefusal(target);
    if (!this.sessions.get(target)?.hasCharacter()) return GUILD_INVITE_REFUSED;
    if (!this.guildInviteLimits.allows(username)) return GUILD_INVITE_LIMIT_REFUSAL;
    const guild = this.guilds.inviteToGuild(username, target, this.isTradeBlocked(username, target));
    if (typeof guild === 'string') return guild;
    this.guildInviteLimits.take(username);

    this.sendStateToPlayer(username);
    this.sendStateToPlayer(target);
    this.notify.notify(target, 'guild_invite_received', {
      title: 'Guild invite',
      body: `${username} invited you to join ${guild.info.name}.`,
      payload: { guildId: guild.info.id, inviterUsername: username },
    }, { dedupeKey: guild.info.id, withinMs: GUILD_INVITE_NOTICE_WINDOW_MS });
    return null;
  }

  /** A refusal also re-sends state, so an invite that has closed leaves the list. */
  acceptGuildInvite(username: string, guildId: string): string | null {
    const invite = this.guilds.findInvite(username, guildId);
    const result = invite && this.isTradeBlocked(username, invite.inviterUsername)
      ? GUILD_INVITE_NOT_FOUND
      : this.guilds.acceptInvite(username, guildId);
    if (typeof result === 'string') {
      this.sendStateToPlayer(username);
      return result;
    }

    this.welcomeToGuild(username, result);
    return null;
  }

  private welcomeToGuild(username: string, guild: GuildData): void {
    this.sessions.get(username)?.setGuildId(guild.info.id);
    this.outcomes?.event([username], 'guild_joined');
    this.sendStateToGuild(guild);
    this.showGuildMotd(username);
    for (const member of guild.members) {
      if (member.username === username) continue;
      this.notify.notify(member.username, 'guild_member_joined', {
        title: 'New guild member',
        body: `${username} joined ${guild.info.name}.`,
        payload: { guildId: guild.info.id },
      });
    }
  }

  /** Members with a block between them and the applicant aren't told, and the applicant isn't told that. */
  applyToGuild(username: string, guildId: string): string | null {
    if (!this.sessions.get(username)?.hasCharacter()) return GUILD_APPLICATION_NOT_FOUND;
    if (!this.guildApplyLimits.allows(username)) return GUILD_APPLY_LIMIT_REFUSAL;
    const guild = this.guilds.apply(username, guildId);
    if (typeof guild === 'string') return guild;
    this.guildApplyLimits.take(username);

    this.sendStateToPlayer(username);
    for (const reader of this.applicationReaders(guild, username)) {
      this.sendStateToPlayer(reader);
      this.notify.notify(reader, 'guild_application_received', {
        title: 'Guild application',
        body: `${username} applied to join ${guild.info.name}.`,
        payload: { guildId, applicant: username },
      }, { dedupeKey: username, withinMs: GUILD_APPLICATION_NOTICE_WINDOW_MS });
    }
    return null;
  }

  withdrawGuildApplication(username: string, guildId: string): string | null {
    const guild = this.guilds.withdrawApplication(username, guildId);
    this.sendStateToPlayer(username);
    if (typeof guild === 'string') return guild;
    for (const reader of this.applicationReaders(guild, username)) this.sendStateToPlayer(reader);
    return null;
  }

  /** A refusal also re-sends state, so an application that has closed leaves the list. */
  answerGuildApplication(username: string, applicant: string, accept: boolean): string | null {
    const guild = this.guilds.answerApplication(username, applicant, accept, !this.canSeeApplicant(username, applicant));
    if (typeof guild === 'string') {
      this.sendStateToPlayer(username);
      return guild;
    }
    if (accept) {
      this.welcomeToGuild(applicant, guild);
    } else {
      this.sendStateToPlayer(applicant);
      for (const reader of this.applicationReaders(guild, applicant)) this.sendStateToPlayer(reader);
    }
    this.notify.notify(applicant, 'guild_application_answered', {
      title: accept ? 'You\'re in' : 'Guild application',
      body: accept ? `${guild.info.name} accepted your application.` : `${guild.info.name} turned down your application.`,
      payload: { guildId: guild.info.id },
    });
    return null;
  }

  private canSeeApplicant(username: string, applicant: string): boolean {
    return !!this.sessions.get(applicant)?.hasCharacter() && !this.isTradeBlocked(username, applicant);
  }

  private applicationReaders(guild: GuildData, applicant: string): string[] {
    return this.guilds.membersWho(guild, 'applications').filter(reader => this.canSeeApplicant(reader, applicant));
  }

  private applicationsFor(username: string, guild: GuildData): GuildApplicationInfo[] {
    if (!this.guilds.membersWho(guild, 'applications').includes(username)) return [];
    return this.guilds.getApplications(guild).filter(a => this.canSeeApplicant(username, a.username));
  }

  setGuildListing(username: string, listed: boolean, focus: unknown): string | null {
    return this.editGuild(username, () => this.guilds.setListing(username, listed, focus));
  }

  /** One page of the guild finder. */
  buildGuildList(username: string, asked: unknown, now = Date.now()): ServerGuildListMessage | string {
    const session = this.sessions.get(username);
    if (!session || !takeToken(this.guildListBudget, session, now, GUILD_LIST_REQUEST_BURST, GUILD_LIST_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    const query = parseGuildListQuery(asked);
    const factsOf = (member: string): GuildMemberFacts => {
      const lastActive = this.accountStore.findByUsername(member)?.lastActiveAt;
      const away = this.away.get(member);
      return {
        online: this.playerConnections.has(member),
        level: this.sessions.get(member)?.getLevel() ?? away?.character?.level,
        lastActiveAt: away ? now : lastActive ? Date.parse(lastActive) : 0,
      };
    };
    return { type: 'guild_list', query, ...findGuilds(this.guilds.getAll(), factsOf, query, now, guild => this.guildLevels.levelOf(guild)) };
  }

  buildGuildLeaderboard(username: string, now = Date.now()): ServerGuildLeaderboardMessage | string {
    const session = this.sessions.get(username);
    if (!session || !takeToken(this.guildLeaderboardBudget, session, now, GUILD_LEADERBOARD_REQUEST_BURST, GUILD_LEADERBOARD_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return { type: 'guild_leaderboard', ...this.guildScores.tables(this.guilds.getPlayerGuild(username)?.info.id ?? null) };
  }

  /** `watching` is a super admin's view of the player, which mustn't use up the player's own requests. */
  buildSeason(username: string, { watching = false } = {}, now = Date.now()): ServerSeasonMessage | string {
    const session = this.sessions.get(username);
    if (!session) return GUILD_LOOKUP_BUSY;
    if (!watching && !takeToken(this.seasonBudget, session, now, GUILD_LEADERBOARD_REQUEST_BURST, GUILD_LEADERBOARD_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return { type: 'season', ...this.seasons.view({ username, level: session.getLevel(), guildId: this.guilds.getPlayerGuild(username)?.info.id ?? null }) };
  }

  /** `answering` is a reply to the player's own change, which its own limit covers; `watching` is a super admin's view of the player. */
  buildArenas(username: string, { answering = false, watching = false } = {}, now = Date.now()): ServerArenasMessage | string {
    const session = this.sessions.get(username);
    if (!session) return GUILD_LOOKUP_BUSY;
    if (!answering && !watching && !takeToken(this.arenasBudget, session, now, GUILD_LEADERBOARD_REQUEST_BURST, GUILD_LEADERBOARD_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return this.arenas.view(username);
  }

  async readArenaMatch(username: string, matchId: string, { watching = false } = {}, now = Date.now()): Promise<ServerArenaMatchMessage | string> {
    const session = this.sessions.get(username);
    if (!session) return GUILD_LOOKUP_BUSY;
    if (!watching && !takeToken(this.arenaMatchBudget, session, now, GUILD_WAR_REQUEST_BURST, GUILD_WAR_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    const read = await this.arenas.readMatch(username, matchId);
    return read ? { type: 'arena_match', ...read } : NO_ARENA_MATCH;
  }

  /** Why the change can't be made, or null once it has been. */
  changeArenaTeam(username: string, msg: Exclude<ClientArenaMessage, ClientRequestArenasMessage | ClientRequestArenaMatchMessage>): string | null {
    if (this.suspending.has(username) || !this.sessions.get(username)?.hasCharacter()) return GUILD_LOOKUP_BUSY;
    if (!this.arenaLimits.allows(username)) return ARENA_LIMIT_REFUSAL;
    const { arenas } = this;
    const guest = this.arenaPartyOf(username)?.members.find(member => isGuestName(member.username));
    if (msg.type === 'arena_propose' && guest) return guestTargetRefusal(guest.username, 'they can\'t enter arenas.');
    const changed = msg.type === 'arena_propose' ? arenas.propose(username, msg.arenaId, this.arenaPartyOf(username))
      : msg.type === 'arena_answer' ? arenas.answer(username, msg.teamId, msg.accept)
        : msg.type === 'arena_withdraw' ? arenas.withdraw(username, msg.teamId)
          : msg.type === 'arena_use_positions' ? arenas.usePositions(username, msg.teamId, this.arenaPartyOf(username))
            : arenas.enterTournament(username, msg.arenaId, msg.tournamentId, msg.teamId);
    if (typeof changed === 'string') return changed;
    this.arenaLimits.take(username);
    this.clearArenaInvite(username, changed.id);
    if (msg.type !== 'arena_propose' || changed.status !== 'proposed' || changed.captain !== username) return null;
    const arena = this.content.getArena(msg.arenaId);
    for (const member of changed.members) {
      if (member.username === username) continue;
      this.notify.notify(member.username, 'arena_team_invite', {
        title: 'Arena team',
        body: `${username} wants to sign your party up for ${arena?.name ?? 'an arena'}. Open Arena to answer.`,
        summaryBody: `${username} wanted to sign your party up for ${arena?.name ?? 'an arena'}.`,
        payload: { arenaId: msg.arenaId, teamId: changed.id },
      }, { dedupeKey: `${changed.id}:${changed.since}`, withinMs: PARTY_INVITE_NOTICE_WINDOW_MS });
    }
    return null;
  }

  private clearArenaInvite(username: string, teamId: string): void {
    const isInvite = (n: NotificationEntry): boolean => n.eventKey === 'arena_team_invite' && n.payload?.teamId === teamId;
    if (!this.notifications.getInbox(username).some(isInvite)) return;
    this.removeNotices(username, isInvite);
    this.sendStateToPlayer(username);
  }

  private tellArenaTeam({ kind, arenaId, teamId, to, by }: ArenaTeamNews): void {
    const name = this.content.getArena(arenaId)?.name ?? 'an arena';
    const isOff = `so your team isn't signed up for ${name}.`;
    const body = {
      started: `Everyone has agreed. Your team is signed up for ${name}.`,
      declined: `${by} said no, ${isOff}`,
      taken_back: `${by} took back the sign-up for ${name}.`,
      joined_another: `${by} joined another team, ${isOff}`,
      lapsed: `Not everyone answered in time, ${isOff}`,
      withdrawn: `${by} withdrew your team from ${name}.`,
      ended: `A player has left the game, so your team for ${name} has ended.`,
    }[kind];
    for (const username of to) {
      this.notify.notify(username, 'arena_team_news', { title: 'Arena team', body, payload: { arenaId } }, { dedupeKey: `${teamId}:${kind}`, withinMs: PARTY_INVITE_NOTICE_WINDOW_MS });
    }
  }

  private arenaPartyOf(username: string): ArenaParty | null {
    const partyId = this.partyIdOf(username);
    const party = partyId ? this.parties.getParty(partyId) : undefined;
    const self = party?.members.find(member => member.username === username);
    return party && self ? { canLead: canMove(self.role), members: party.members } : null;
  }

  /** The records of one dungeon the player has found, or the refusal. A dungeon they haven't found is never named. */
  buildDungeonRecords(username: string, dungeonId?: string, now = Date.now()): ServerDungeonRecordsMessage | string {
    const session = this.sessions.get(username);
    if (!session || !takeToken(this.dungeonRecordsBudget, session, now, DUNGEON_RECORDS_REQUEST_BURST, DUNGEON_RECORDS_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    const found = this.partyBattles.foundDungeons(session)
      .filter(dungeon => dungeonRecordMetrics(dungeon).length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
    const isShown = (name: string): boolean => {
      const account = this.accountStore.findByUsername(name);
      return account !== null && !account.deactivated;
    };
    const chosen = found.find(dungeon => dungeon.id === dungeonId) ?? found[0];
    return {
      type: 'dungeon_records',
      dungeons: found.map(({ id, name }) => ({ id, name })),
      board: chosen ? this.dungeonRecords.board(chosen, isShown) : null,
    };
  }

  /** Whether `viewer` could apply to the guild of a player whose profile they are looking at. */
  guildApplyView(viewer: string, guild: GuildData | null | undefined): PlayerProfileMessage['guildApply'] {
    if (!guild || guild.info.listed === false || this.guilds.getPlayerGuild(viewer)) return undefined;
    return { guildId: guild.info.id, ...(guild.members.length >= MAX_GUILD_MEMBERS ? { full: true as const } : {}) };
  }

  muteGuildMember(username: string, target: string, minutes: unknown): string | null {
    const refusal = this.changeGuildMute(username, target, () => this.guilds.muteMember(username, target, minutes));
    if (refusal) return refusal;
    const guild = this.guilds.getPlayerGuild(target);
    const text = guild && this.guilds.muteRefusal(guild, target);
    if (guild && text) this.notify.notify(target, 'guild_muted', { title: 'Muted in guild chat', body: text, payload: { guildId: guild.info.id } });
    return null;
  }

  unmuteGuildMember(username: string, target: string): string | null {
    return this.changeGuildMute(username, target, () => this.guilds.unmuteMember(username, target));
  }

  private changeGuildMute(username: string, target: string, change: () => GuildData | string): string | null {
    if (!this.guildMuteLimits.allows(username)) return GUILD_MODERATION_LIMIT_REFUSAL;
    const guild = change();
    if (typeof guild === 'string') return guild;
    this.guildMuteLimits.take(username);
    for (const reader of new Set([target, ...this.guilds.membersWho(guild, 'moderate_chat')])) this.sendStateToPlayer(reader);
    return null;
  }

  /** Takes a line out of guild or alliance chat for everyone who has it. A message of the day is changed on the guild page instead. */
  deleteGuildMessage(username: string, messageId: string): string | null {
    if (!this.guildRemoveMessageLimits.allows(username)) return GUILD_MODERATION_LIMIT_REFUSAL;
    const ownGuild = this.guilds.getPlayerGuild(username);
    if (!ownGuild) return NOT_IN_A_GUILD;
    const message = this.sessions.get(username)?.getChatHistory().find(m => m.id === messageId);
    const inGuildChat = message?.channelType === 'guild' && message.channelId === ownGuild.info.id;
    const inAllianceChat = message?.channelType === 'alliance' && message.channelId === ownGuild.alliance?.id;
    if (!message || message.removed || message.kind === 'motd' || !(inGuildChat || inAllianceChat)) return GUILD_MESSAGE_NOT_FOUND;
    if (inAllianceChat && message.senderGuildId !== ownGuild.info.id) return OTHER_GUILDS_MESSAGE;
    const guild = this.guilds.removeMessage(username, message);
    if (typeof guild === 'string') return guild;
    this.guildRemoveMessageLimits.take(username);
    this.takeDownChatLines(new Map([[messageId, 'officer']]));
    return null;
  }

  private takeDownChatLines(lines: ReadonlyMap<string, ChatRemover>): void {
    for (const [reader, session] of this.sessions) {
      const changed = session.removeChatLines(lines);
      if (changed.length > 0) {
        const message: ServerChatRemovedMessage = { type: 'chat_removed', lines: changed };
        const payload = JSON.stringify(message);
        for (const ws of this.playerConnections.get(reader) ?? []) {
          if (ws.readyState === WebSocket.OPEN) ws.send(payload);
        }
      }
      // An inbox can still quote a line that has dropped out of the history.
      const quoted = [...lines].filter(([id, by]) => this.notifications.replaceQuotedMessage(reader, id, CHAT_REMOVED_TEXT[by]));
      if (quoted.length > 0) this.sendStateToPlayer(reader);
    }
    for (const { username, chatHistory = [] } of this.away.all()) {
      if (chatHistory.some(({ id, removed }) => lines.has(id) && !removed)) {
        this.patchAway(username, { chatHistory: chatHistory.map(line => (lines.has(line.id) && !line.removed ? removedChatMessage(line, lines.get(line.id)!) : line)) });
      }
      for (const [id, by] of lines) this.notifications.replaceQuotedMessage(username, id, CHAT_REMOVED_TEXT[by]);
    }
  }

  private removedGuildLines(): Map<string, ChatRemover> {
    return new Map([...this.guilds.removedMessages().keys()].map(id => [id, 'officer']));
  }

  /** What a report may copy: the player's chat history, with the text of guild lines taken down since, and their message requests. */
  reportableHistory(username: string): ChatMessage[] {
    const session = this.sessions.get(username);
    const requested = session?.contacts.getRequests().flatMap(r => r.messages) ?? [];
    const history = [...(session?.getChatHistory() ?? []), ...requested];
    if (!history.some(m => m.removed)) return history;
    const originals = this.guilds.removedMessages();
    return history.map((message) => {
      const text = message.removed ? originals.get(message.id)?.text : undefined;
      return text === undefined ? message : { ...message, text };
    });
  }

  /** Clears a guild's tag, message or description for the staff, and the message's lines in chat. False when it has changed since. */
  clearGuildText(guild: GuildData, field: StaffClearableGuildField, expected: string): boolean {
    if (!this.guilds.clearText(guild, field, expected)) return false;
    if (field === 'motd') {
      const lines = new Map<string, ChatRemover>();
      const histories = [...[...this.sessions.values()].map(session => session.getChatHistory()), ...this.away.all().map(({ chatHistory }) => chatHistory ?? [])];
      for (const history of histories) {
        for (const m of history) {
          if (m.kind === 'motd' && m.channelId === guild.info.id && m.text === expected) lines.set(m.id, 'staff');
        }
      }
      this.takeDownChatLines(lines);
    }
    this.sendStateToGuild(guild);
    return true;
  }

  /** Removes a guild's event for the staff, with its name in the log and in reminders. False when there is nothing to remove. */
  removeGuildEvent(guild: GuildData, id: string, reported?: readonly ReportedGuildEvent[]): boolean {
    if (!this.guildEvents.removeForStaff(guild, id, reported)) return false;
    for (const username of [...this.sessions.keys(), ...this.away.all().map(save => save.username)]) {
      const reminders = this.notifications.getInbox(username).filter(entry => entry.payload?.eventId === id);
      for (const reminder of reminders) this.notifications.removeEntry(username, reminder.id);
      if (reminders.length > 0) this.sendStateToPlayer(username);
    }
    this.sendStateToGuild(guild);
    return true;
  }

  /** Ends the guild leaderboard's week on time and drops what has run out. */
  tickGuilds(now: number = Date.now()): void {
    if (now - this.guildsCheckedAt < GUILD_CHECK_MS) return;
    this.guildsCheckedAt = now;
    this.guildScores.rollOver();
    this.guilds.prune();
    this.guildAlliances.prune();
    this.guildBanks.prune();
    for (const guild of this.guildEvents.prune()) this.sendStateToGuild(guild);
    // Also runs at boot before anyone is restored, when a notice would be lost.
    if (this.sessions.size === 0) return;
    this.sendEventReminders(now);
    for (const guild of this.guilds.getAll()) {
      if (this.guildBanks.takeInHeld(guild, GUILD_WAR_SENDER, id => this.itemName(id))) this.sendStateToGuild(guild);
    }
    for (const guild of this.guilds.getAll()) this.announceAchievements(guild, this.guildAchievements.award(guild));
  }

  /** Ends and starts seasons on time and hands out prizes. Runs once everyone is restored, or notices would be lost. */
  async tickSeasons(): Promise<void> {
    if (this.seasons.tick()) this.announceSeason();
    await this.restartArenaRatings();
    await this.seasons.settle(winners => this.givePrizes(winners), (season, winners) => this.tellSeasonWinners(season, winners));
  }

  /** Fights the arena rounds and tournaments that are due, then hands out what the tournaments owe. */
  async tickArenas(): Promise<void> {
    await this.arenas.tick(id => this.arenas.awaitingReset(this.seasons.arenaRuns()).includes(id) || this.seasons.arenasToHold().includes(id));
    await this.arenas.settle(winners => this.givePrizes(winners), (run, results) => this.tellArenaResults(run, results));
  }

  /** What a season made of the ratings is on disk before they start again. */
  private async restartArenaRatings(): Promise<void> {
    const due = (): string[] => this.arenas.awaitingReset(this.seasons.arenaRuns()).filter(id => !this.arenas.isMidRound(id));
    if (due().length === 0) return;
    await this.seasons.flush();
    const runs = this.seasons.arenaRuns();
    for (const id of due()) this.arenas.resetRatings(id, runs.get(id)!);
    await this.arenas.flush();
  }

  private tellArenaMatches(matches: readonly ArenaMatchReport[]): void {
    for (const { arena, matchId, teamId, foeId, outcome, ratingChange } of matches) {
      const foes = this.arenas.namesOf(foeId).map(name => name ?? 'a former player').join(', ');
      const what = outcome === 'draw' ? `Your team and ${foes} fought to a draw` : `Your team ${outcome === 'won' ? 'beat' : 'lost to'} ${foes}`;
      const change = ratingChange < 0 ? `\u2212${-ratingChange}` : `+${ratingChange}`;
      for (const username of this.arenas.namesOf(teamId)) {
        const session = username === null ? undefined : this.sessions.get(username);
        if (!session) continue;
        session.addLogEntry(`${arena.name}: ${what}. Rating ${change}.`, outcome === 'won' ? 'victory' : 'battle');
        session.recordAway(ledger => recordAwayArena(ledger, { wins: outcome === 'won' ? 1 : 0, losses: outcome === 'lost' ? 1 : 0, draws: outcome === 'draw' ? 1 : 0, change: ratingChange }));
        this.notify.notify(session.username, 'arena_round_result', { title: arena.name, body: `${what}. Rating ${change}.`, entryId: `arena-${matchId}`, payload: { arenaId: arena.id, matchId } });
      }
    }
  }

  private tellArenaResults({ id, arena, tournament, state }: ArenaTournamentRun, results: readonly ArenaResult[]): void {
    const entryId = seasonNoticeId('arena-cup', id);
    for (const { username, place, cosmeticIds } of results) {
      if (this.notifications.getInbox(username).some(entry => entry.id === entryId)) continue;
      const placed = state === 'called_off' ? 'Too few teams entered, so it was called off.'
        : place === null ? 'Your team didn\'t make the bracket this time.'
          : place === 1 ? 'Your team won!' : place === 2 ? 'Your team came second.' : place === 3 ? 'Your team reached the semi-finals.' : `Your team reached the last ${2 * (place - 1)}.`;
      const prizes = cosmeticIds.flatMap(cosmeticId => this.content.getCosmetic(cosmeticId)?.name ?? []).join(', ');
      this.notify.notify(username, 'arena_tournament_result', { title: tournament.name, body: prizes ? `${placed} You won: ${prizes}.` : placed, entryId, payload: { arenaId: arena.id } });
    }
  }

  /** Every prize goes through the list on disk, which keeps it until it is in that player's own save. */
  private async givePrizes(winners: readonly { username: string; cosmeticIds: string[] }[]): Promise<void> {
    for (const { username, cosmeticIds } of winners) for (const id of cosmeticIds) this.cosmeticGrants.add(username, id);
    await this.cosmeticGrants.flush();
    for (const { username } of winners) {
      const session = this.suspending.has(username) ? undefined : this.sessions.get(username);
      if (!session) continue;
      this.giveWaitingCosmetics(session);
      this.sendStateToPlayer(username);
    }
  }

  private tellSeasonWinners(season: PastSeason, winners: readonly SeasonWinner[]): void {
    for (const { username, cosmeticIds, places } of winners) {
      const entryId = seasonNoticeId('season', season.occurrence);
      if (this.notifications.getInbox(username).some(entry => entry.id === entryId)) continue;
      const placed = places.map(({ ladder, rank, guildName, isTeam }) => `${guildName ?? (isTeam ? 'Your team' : 'You')} came #${rank} on ${ladder}.`).join(' ');
      const prizes = cosmeticIds.flatMap(id => this.content.getCosmetic(id)?.name ?? []).join(', ');
      this.notify.notify(username, 'season_ended', { title: `${season.name} is over`, body: prizes ? `${placed} You won: ${prizes}.` : placed, entryId, payload: { occurrence: season.occurrence } });
    }
  }

  private announceSeason(): void {
    const season = this.seasons.status().current;
    if (!season) return;
    for (const username of this.sessions.keys()) {
      if (isGuestName(username)) continue;
      this.notify.notify(username, 'season_started', { title: `${season.name} has started`, body: season.description, entryId: seasonNoticeId('season-start', season.occurrence) });
    }
  }

  private isStaff(username: string): boolean {
    return isStaffAccount(this.accountStore.findByUsername(username));
  }

  private sendEventReminders(now: number): void {
    for (const { guild, event, usernames } of this.guildEvents.takeDueReminders()) {
      const minutes = Math.max(1, Math.round((event.startsAt - now) / 60_000));
      for (const username of usernames) {
        this.notify.notify(username, 'guild_event_reminder', {
          title: 'Guild event soon',
          body: `${event.title} starts in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
          payload: { guildId: guild.info.id, eventId: event.id },
        });
      }
    }
  }

  private announceAchievements(guild: GuildData, earned: readonly GuildAchievementDefinition[]): void {
    for (const { id, name } of earned) {
      this.sayInGuildChat(guild, `Your guild earned an achievement: ${name}!`);
      for (const { username } of guild.members) {
        this.notify.notify(username, 'guild_achievement', {
          title: 'Guild achievement',
          body: `${guild.info.name} earned ${name}.`,
          payload: { guildId: guild.info.id, achievementId: id },
        });
      }
    }
  }

  private announceGuildLevel(guild: GuildData, reached: number | null): void {
    if (reached === null) return;
    this.sayInGuildChat(guild, `Your guild reached level ${reached}!`);
    const points = this.guildLevels.spendablePoints(guild);
    const toSpend = points > 0 ? ` You have ${points} ${points === 1 ? 'point' : 'points'} to spend on perks.` : '';
    for (const { username } of guild.members) {
      this.notify.notify(username, 'guild_level', {
        title: 'Guild level up',
        body: `${guild.info.name} is now level ${reached}.${username === guild.info.leaderUsername ? toSpend : ''}`,
        payload: { guildId: guild.info.id, level: reached },
      });
    }
    // Called while a victory is still being settled, so the push waits for it.
    queueMicrotask(() => this.sendStateToGuild(guild));
  }

  private sayInGuildChat(guild: GuildData, text: string): void {
    const recipients = guild.members.map(({ username }) => ({ username, send: (m: ChatMessage) => this.sendChatToPlayer(username, m) }));
    this.chat.sendMessage('Server', 'guild', guild.info.id, text, recipients);
  }

  private sendStateToEveryoneOnline(): void {
    for (const username of [...this.playerConnections.keys()]) this.sendStateToPlayer(username);
  }

  /** Room names only reach players who have found the room. */
  private announceGuildWar(outcomes: readonly WarGuildOutcome[]): void {
    for (const { guildId, won, kept, lost, beaten, fighters } of outcomes) {
      const guild = this.guilds.getGuild(guildId);
      if (!guild) continue;
      const counts = [[won, 'won'], [kept, 'defended'], [lost, 'lost'], [beaten, 'failed to take']] as const;
      const summary = counts.filter(([rooms]) => rooms.length > 0).map(([rooms, what]) => `${what} ${rooms.length}`).join(', ');
      this.sayInGuildChat(guild, `The battles for guild rooms are over: ${summary}.`);
      for (const { username } of guild.members) {
        for (const roomId of won) this.noticeGuildWar(username, 'guild_war_won', 'Guild room won', roomId, room => `${guild.info.name} now holds ${room}.`);
        for (const roomId of kept) this.noticeGuildWar(username, 'guild_war_won', 'Guild room defended', roomId, room => `${guild.info.name} kept ${room}.`);
        for (const roomId of lost) this.noticeGuildWar(username, 'guild_war_lost', 'Guild room lost', roomId, room => `${guild.info.name} no longer holds ${room}.`);
        for (const roomId of beaten) this.noticeGuildWar(username, 'guild_war_lost', 'Attack failed', roomId, room => `${guild.info.name} didn't take ${room}.`);
      }
      for (const { username, roomId, fought, won: matches } of fighters) {
        this.noticeGuildWar(username, 'guild_war_match', 'Your team fought', roomId, room => `Your team won ${matches} of ${fought} ${fought === 1 ? 'match' : 'matches'} for ${room}.`);
      }
    }
    this.sendStateToEveryoneOnline();
  }

  private noticeGuildWar(username: string, eventKey: string, title: string, roomId: string, body: (room: string) => string): void {
    const room = this.guildWar.roomNameFor(username, roomId);
    this.notify.notify(username, eventKey, { title, body: body(room ?? 'a room you haven\'t found'), payload: room ? { roomId } : {} });
  }

  private creditXp(session: PlayerSession, xp: number, levelBefore: number): void {
    const guildId = this.memberGuildId(session);
    if (guildId) this.guildScores.addXp(guildId, xp);
    const { username } = session;
    if (this.seasons.isRunning && !this.isStaff(username) && !isGuestName(username)) this.seasons.addXp({ username, level: levelBefore, guildId }, xp);
  }

  private creditDungeonClear(members: readonly string[], dungeonId: string): void {
    if (this.seasons.isRunning) {
      for (const guild of this.guildsAmong(members.filter(name => !this.isStaff(name)))) this.seasons.addClear(guild.info.id);
    }
    for (const guild of this.guildsAmong(members)) {
      this.guildScores.addClear(guild.info.id);
      this.announceAchievements(guild, this.guildAchievements.addClear(guild, dungeonId));
      this.announceGuildLevel(guild, this.guildLevels.addClear(guild, members));
    }
  }

  private creditKills(members: readonly string[], tiers: readonly MonsterTier[]): void {
    for (const guild of this.guildsAmong(members)) {
      this.announceAchievements(guild, this.guildAchievements.addKills(guild, tiers));
      this.announceGuildLevel(guild, this.guildLevels.addKills(guild, members, tiers));
    }
  }

  /** Each guild with a member among these players, once. */
  private guildsAmong(members: readonly string[]): GuildData[] {
    const ids = new Set(members.map(name => this.memberGuildId(this.sessions.get(name))));
    return [...ids].flatMap(id => (id && this.guilds.getGuild(id)) || []);
  }

  /** Called for every XP gain, so it starts from the session instead of searching every guild. */
  private memberGuildId(session: PlayerSession | undefined): string | null {
    const guildId = session?.getGuildId();
    if (!session || !guildId) return null;
    return this.guilds.getGuild(guildId)?.members.some(m => m.username === session.username) ? guildId : null;
  }

  /** Whoever inherits the guild from a leaving leader is told. */
  leaveGuild(username: string): string | null {
    const before = this.guilds.getPlayerGuild(username);
    const wasLeader = before?.info.leaderUsername === username;
    const ally = before && this.guildAlliances.partnerOf(before);
    const result = this.guilds.leaveGuild(username);
    if (typeof result === 'string') return result;

    this.sessions.get(username)?.setGuildId(null);
    this.outcomes?.event([username], 'guild_left');
    this.sendStateToPlayer(username);
    const guild = before && this.guilds.getGuild(before.info.id);
    this.settleGuildHalls();
    if (guild) this.sendStateToGuild(guild);
    if (!guild && before && ally) this.announceAllianceEnd(ally, before, username);
    if (guild && wasLeader) {
      this.notify.notify(guild.info.leaderUsername, 'guild_became_leader', {
        title: 'You lead the guild',
        body: `${username} left, so you now lead ${guild.info.name}.`,
        payload: { guildId: guild.info.id },
      });
    }
    return null;
  }

  handleGuildAlliance(username: string, msg: ClientGuildAllianceMessage): string | null {
    switch (msg.type) {
      case 'offer_guild_alliance': return this.offerGuildAlliance(username, msg.target);
      case 'answer_guild_alliance': return this.changeGuildAlliance(username, () => this.guildAlliances.answer(username, msg.guildId, msg.accept));
      case 'withdraw_guild_alliance': return this.changeGuildAlliance(username, () => this.guildAlliances.withdraw(username, msg.guildId));
      case 'end_guild_alliance': return this.endGuildAlliance(username, msg.allianceId);
    }
  }

  private offerGuildAlliance(username: string, target: string): string | null {
    if (!this.guildAllianceLimits.allows(username)) return GUILD_ALLIANCE_LIMIT_REFUSAL;
    const change = this.guildAlliances.offer(username, target);
    if (typeof change === 'string') return change;
    this.guildAllianceLimits.take(username);
    this.showAllianceChange(username, change);
    if (change.allied) return null;
    const { guild, other } = change;
    this.notify.notify(other.info.leaderUsername, 'guild_alliance_offered', {
      title: 'Alliance offer',
      body: `${guild.info.name} offered your guild an alliance.`,
      payload: { guildId: guild.info.id },
    }, { dedupeKey: guild.info.id, withinMs: GUILD_ALLIANCE_NOTICE_WINDOW_MS });
    return null;
  }

  private changeGuildAlliance(username: string, change: () => AllianceChange | string): string | null {
    if (!this.guildEditLimits.allows(username)) return GUILD_EDIT_LIMIT_REFUSAL;
    const result = change();
    if (typeof result === 'string') {
      this.sendStateToPlayer(username);
      return result;
    }
    this.guildEditLimits.take(username);
    this.showAllianceChange(username, result);
    return null;
  }

  /** No limit: nobody can be held in an alliance, and each one takes an offer to begin. */
  private endGuildAlliance(username: string, allianceId: string): string | null {
    const change = this.guildAlliances.end(username, allianceId);
    if (typeof change === 'string') {
      this.sendStateToPlayer(username);
      return change;
    }
    this.announceAllianceEnd(change.guild, change.other, username);
    this.announceAllianceEnd(change.other, change.guild, username);
    this.settleGuildHalls();
    return null;
  }

  private showAllianceChange(actor: string, { guild, other, allied }: AllianceChange): void {
    if (!allied) {
      this.sendStateToPlayer(guild.info.leaderUsername);
      this.sendStateToPlayer(other.info.leaderUsername);
      return;
    }
    this.announceAlliance(guild, other, 'New alliance', `Your guild is now allied with ${other.info.name}.`, actor);
    this.announceAlliance(other, guild, 'New alliance', `Your guild is now allied with ${guild.info.name}.`, actor);
  }

  private announceAllianceEnd(guild: GuildData, other: GuildData, actor: string): void {
    this.announceAlliance(guild, other, 'Alliance ended', `Your guild is no longer allied with ${other.info.name}.`, actor);
  }

  private announceAlliance(guild: GuildData, other: GuildData, title: string, body: string, actor: string): void {
    this.sendStateToGuild(guild);
    for (const { username } of guild.members) {
      if (username === actor) continue;
      this.notify.notify(username, 'guild_alliance_changed', { title, body, payload: { guildId: other.info.id } });
    }
  }

  declineGuildInvite(username: string, guildId: string): string | null {
    const invite = this.guilds.findInvite(username, guildId);
    const result = this.guilds.declineInvite(username, guildId);
    this.sendStateToPlayer(username);
    if (result !== true) return result;
    if (invite) this.sendStateToPlayer(invite.inviterUsername);
    return null;
  }

  /** The removed player is told, online or not. */
  kickGuildMember(username: string, target: string): string | null {
    const guild = this.guilds.kickMember(username, target);
    if (typeof guild === 'string') return guild;

    this.sessions.get(target)?.setGuildId(null);
    this.outcomes?.event([target], 'guild_left');
    this.settleGuildHalls();
    this.sendStateToGuild(guild);
    this.sendStateToPlayer(target);
    this.notify.notify(target, 'guild_kicked', {
      title: 'Removed from guild',
      body: `You were removed from ${guild.info.name}.`,
      payload: { guildId: guild.info.id },
    });
    return null;
  }

  setGuildRank(username: string, target: string, rank: unknown): string | null {
    if (!this.guildRankLimits.allows(username)) return GUILD_EDIT_LIMIT_REFUSAL;
    const sharesGuild = this.guilds.getPlayerGuild(username)?.members.some(m => m.username === target);
    if (sharesGuild && !this.guildMemberRankLimits.allows(target)) return GUILD_MEMBER_RANK_LIMIT_REFUSAL;
    const before = this.guilds.getPlayerGuild(target);
    const oldRank = before && this.guilds.rankOf(before, target);
    const guild = this.guilds.setRank(username, target, rank);
    if (typeof guild === 'string') return guild;
    this.guildRankLimits.take(username);
    this.guildMemberRankLimits.take(target);

    this.sendStateToGuild(guild);
    const newRank = this.guilds.rankOf(guild, target);
    const promoted = !!oldRank && outranks(newRank, oldRank);
    this.notify.notify(target, promoted ? 'guild_promoted' : 'guild_demoted', {
      title: promoted ? 'Promoted in your guild' : 'Guild rank lowered',
      body: `Your rank in ${guild.info.name} is now ${GUILD_RANK_LABELS[newRank]}.`,
      payload: { guildId: guild.info.id },
    });
    return null;
  }

  transferGuildLeadership(username: string, target: string): string | null {
    const guild = this.guilds.transferLeadership(username, target);
    if (typeof guild === 'string') return guild;

    this.sendStateToGuild(guild);
    this.notify.notify(target, 'guild_became_leader', {
      title: 'You lead the guild',
      body: `${username} made you the leader of ${guild.info.name}.`,
      payload: { guildId: guild.info.id },
    });
    return null;
  }

  /** A new message of the day goes to every member who is on now; the rest get it when they next log in. */
  setGuildInfo(username: string, changes: { motd?: string; description?: string }): string | null {
    if (!this.guildEditLimits.allows(username)) return GUILD_EDIT_LIMIT_REFUSAL;
    const result = this.guilds.setInfo(username, changes);
    if (typeof result === 'string') return result;
    this.guildEditLimits.take(username);

    this.sendStateToGuild(result.guild);
    if (!result.motdChanged) return null;
    for (const member of result.guild.members) {
      if (this.playerConnections.has(member.username)) this.showGuildMotd(member.username);
    }
    return null;
  }

  setGuildTag(username: string, tag: string): string | null {
    return this.editGuild(username, () => this.guilds.setTag(username, tag));
  }

  setGuildPermissions(username: string, permissions: unknown, joinRank: unknown): string | null {
    return this.editGuild(username, () => this.guilds.setPermissions(username, permissions, joinRank));
  }

  private editGuild(username: string, edit: () => GuildData | string): string | null {
    if (!this.guildEditLimits.allows(username)) return GUILD_EDIT_LIMIT_REFUSAL;
    const guild = edit();
    if (typeof guild === 'string') return guild;
    this.guildEditLimits.take(username);
    this.sendStateToGuild(guild);
    return null;
  }

  /** Moves an item, or gold when `itemId` is null, between the player's bags and their guild's bank. All of it moves or none does. */
  moveGuildBank(username: string, kind: 'deposit' | 'withdraw', guildId: string, itemId: string | null, amount: unknown): string | ServerErrorMessage | null {
    const session = this.sessions.get(username);
    if (!session?.hasCharacter()) return 'Pick a class first.';
    const guild = this.guilds.getPlayerGuild(username);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.id !== guildId || this.suspending.has(username)) return ANOTHER_GUILD;
    if (!isWholeItemCount(amount)) return 'Pick a whole number.';
    if (!this.guildBankLimits.allows(username)) return GUILD_BANK_LIMIT_REFUSAL;

    const move: GuildBankMove = { itemId, amount, ...(itemId === null ? {} : { itemName: this.itemName(itemId) }) };
    const refusal = kind === 'deposit' ? this.depositToBank(session, guild, move) : this.withdrawFromBank(session, guild, move);
    if (refusal) return refusal;

    this.guildBankLimits.take(username);
    this.saveTogether(username);
    const what = itemId === null ? `${amount.toLocaleString('en-US')} gold` : this.giftLabel(itemId, amount);
    session.addLogEntry(kind === 'deposit' ? `Put ${what} in the guild bank.` : `Took ${what} from the guild bank.`, 'notice');
    this.sendStateToGuild(guild);
    return null;
  }

  private depositToBank(session: PlayerSession, guild: GuildData, move: GuildBankMove): string | ServerErrorMessage | null {
    const { itemId, amount } = move;
    if (itemId === null && session.getGold() < amount) return 'You don\'t have that much gold.';
    const kept = itemId === null ? null : session.bankDepositRefusal(itemId, amount);
    const refusal = kept ?? this.guildBanks.depositRefusal(guild, move);
    if (refusal) return refusal;
    if (!(itemId === null ? session.deductGold(amount, 'gold_banked') : session.removeFromInventory(itemId, amount))) return 'You don\'t have that any more.';
    this.guildBanks.deposit(guild, session.username, move);
    return null;
  }

  private withdrawFromBank(session: PlayerSession, guild: GuildData, move: GuildBankMove): string | null {
    const { itemId, amount } = move;
    const refusal = this.guildBanks.withdrawRefusal(guild, session.username, move);
    if (refusal) return refusal;
    if (itemId === null) {
      if (session.getGold() + amount > MAX_GOLD) return 'You can\'t carry that much gold.';
      session.grantGold(amount, 'gold_unbanked');
    } else if (!session.takeFromBank(itemId, amount)) {
      return `Your bags have no room for that. You can carry ${MAX_STACK} of one item.`;
    }
    this.guildBanks.withdraw(guild, session.username, move);
    return null;
  }

  /** Has these players' next save land in one step with the guilds'. */
  saveTogether(...usernames: string[]): void {
    for (const username of usernames) this.savedTogether.add(username);
  }

  /** `answering` is a reply to the player's own move, which its own limit covers. */
  buildGuildBank(username: string, guildId: string, { log = false, answering = false } = {}, now = Date.now()): ServerGuildBankMessage | string {
    const session = this.sessions.get(username);
    const guild = this.guilds.getPlayerGuild(username);
    if (!session || !guild) return NOT_IN_A_GUILD;
    if (guild.info.id !== guildId) return ANOTHER_GUILD;
    if (!answering && !takeToken(this.guildBankBudget, session, now, GUILD_BANK_REQUEST_BURST, GUILD_BANK_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    const items = guild.bank?.items ?? [];
    const itemDefinitions: Record<string, ItemDefinition> = {};
    for (const { itemId } of items) {
      const def = this.content.getItem(itemId);
      if (def) itemDefinitions[itemId] = def;
    }
    return {
      type: 'guild_bank',
      guildId,
      rev: guild.bank?.rev ?? 0,
      gold: guild.bank?.gold ?? 0,
      items,
      itemDefinitions,
      slots: this.guilds.limitsOf(guild).bankSlots,
      left: this.guildBanks.leftToday(guild, username),
      ...(log ? { log: this.guildBanks.log(guild) } : {}),
    };
  }

  setGuildBankLimits(username: string, limits: unknown): string | null {
    return this.editGuild(username, () => this.guildBanks.setLimits(username, limits));
  }

  createGuildEvent(username: string, title: string, startsAt: number, dungeonId?: string): string | null {
    if (dungeonId !== undefined && !this.content.getDungeon(dungeonId)) return 'That dungeon is gone. Pick another.';
    return this.changeGuildEvents(username, () => this.guildEvents.create(username, title, startsAt, dungeonId));
  }

  cancelGuildEvent(username: string, id: string): string | null {
    return this.changeGuildEvents(username, () => this.guildEvents.cancel(username, id));
  }

  private changeGuildEvents(username: string, change: () => GuildData | string): string | null {
    if (!this.guildEventLimits.allows(username)) return GUILD_EVENT_LIMIT_REFUSAL;
    const guild = change();
    if (typeof guild === 'string') return guild;
    this.guildEventLimits.take(username);
    this.sendStateToGuild(guild);
    return null;
  }

  answerGuildEvent(username: string, id: string, answer: unknown): string | null {
    if (!this.guildEventAnswerLimits.allows(username)) return GUILD_EVENT_ANSWER_LIMIT_REFUSAL;
    const guild = this.guildEvents.answer(username, id, answer);
    if (typeof guild === 'string') return guild;
    this.guildEventAnswerLimits.take(username);
    this.sendStateToGuild(guild);
    return null;
  }

  setGuildWarReady(username: string, ready: boolean): string | null {
    if (!this.guildWar.enabled) return 'There are no guild rooms in this world.';
    if (!this.guildWarReadyLimits.allows(username)) return GUILD_WAR_LIMIT_REFUSAL;
    if (this.suspending.has(username)) return NOT_IN_A_GUILD;
    const guild = this.guilds.setWarReady(username, ready);
    if (typeof guild === 'string') return guild;
    this.guildWarReadyLimits.take(username);
    this.sendStateToGuild(guild);
    return null;
  }

  setGuildWarTeam(username: string, roomId: string, fighters: readonly WarFighterSlot[]): string | null {
    if (!this.guildWarTeamLimits.allows(username)) return GUILD_WAR_LIMIT_REFUSAL;
    const result = this.guildWar.setTeam(username, roomId, fighters);
    if (typeof result === 'string') return result;
    this.guildWarTeamLimits.take(username);
    this.sendStateToGuild(result.guild);
    for (const added of result.added) {
      if (added === username) continue;
      this.notify.notify(added, 'guild_war_assigned', {
        title: 'You\'re on a team',
        body: `${username} put you on the team for ${this.guildWar.roomNameFor(added, roomId) ?? 'a guild room'}.`,
        payload: { roomId },
      }, { dedupeKey: roomId, withinMs: GUILD_INVITE_NOTICE_WINDOW_MS });
    }
    return null;
  }

  /** `answering` is a reply to the player's own change, which its own limit covers; `watching` is a super admin's view of the player. */
  buildGuildWar(username: string, { answering = false, watching = false } = {}, now = Date.now()): ServerGuildWarMessage | string {
    const session = this.sessions.get(username);
    if (!session) return GUILD_LOOKUP_BUSY;
    if (!answering && !watching && !takeToken(this.guildWarBudget, session, now, GUILD_WAR_REQUEST_BURST, GUILD_WAR_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return this.guildWarViews.roomsFor(username);
  }

  /** `watching` is a super admin's view of the player, which mustn't use up the player's own requests. */
  buildGuildWarHistory(username: string, roomId?: string, before?: number, { watching = false } = {}, now = Date.now()): ServerGuildWarHistoryMessage | string {
    const session = this.sessions.get(username);
    if (!session) return GUILD_LOOKUP_BUSY;
    if (!watching && !takeToken(this.guildWarHistoryBudget, session, now, GUILD_WAR_REQUEST_BURST, GUILD_WAR_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return this.guildWarViews.historyFor(username, roomId, before);
  }

  readGuildWarBattle(username: string, battleId: string): Promise<GuildWarBattleLog | undefined> {
    return this.guildWarViews.battleFor(username, battleId);
  }

  buildGuildAchievements(username: string, now = Date.now()): ServerGuildAchievementsMessage | string {
    const session = this.sessions.get(username);
    const guild = this.guilds.getPlayerGuild(username);
    if (!session || !guild) return NOT_IN_A_GUILD;
    if (!takeToken(this.guildAchievementsBudget, session, now, GUILD_LEADERBOARD_REQUEST_BURST, GUILD_LEADERBOARD_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return { type: 'guild_achievements', guildId: guild.info.id, achievements: this.guildAchievements.view(guild) };
  }

  /** Only a purchase that went through counts as a guild edit, so the progress after a refusal has the limit of a request. */
  buyGuildPerk(username: string, guildId: string, perkId: string, cost: number): { refusal: string | null; progress: ServerGuildProgressMessage | null } {
    const refusal = this.editGuild(username, () => this.guildLevels.buy(username, guildId, perkId, cost));
    const progress = this.buildGuildProgress(username, guildId, { answering: refusal === null });
    return { refusal, progress: typeof progress === 'string' ? null : progress };
  }

  setGuildHallStyle(username: string, guildId: string, perkId: string | null): string | null {
    const refusal = this.editGuild(username, () => this.guildLevels.setHallStyle(username, guildId, perkId));
    if (refusal === null) {
      for (const visitor of this.playerConnections.keys()) {
        if (this.roomInstanceOf(visitor) === guildId && this.guilds.getPlayerGuild(visitor)?.info.id !== guildId) this.sendStateToPlayer(visitor);
      }
    }
    return refusal;
  }

  /** `answering` skips the request limit. */
  buildGuildProgress(username: string, guildId: string, { answering = false } = {}, now = Date.now()): ServerGuildProgressMessage | string {
    const session = this.sessions.get(username);
    const guild = this.guilds.getPlayerGuild(username);
    if (!session || !guild) return NOT_IN_A_GUILD;
    if (guild.info.id !== guildId) return ANOTHER_GUILD;
    if (!answering && !takeToken(this.guildProgressBudget, session, now, GUILD_LEADERBOARD_REQUEST_BURST, GUILD_LEADERBOARD_REQUEST_GAP_MS)) return GUILD_LOOKUP_BUSY;
    return this.guildLevels.view(guild, username) ?? NO_GUILD_LEVELS;
  }

  /** The guild's log for one of its members, or why not. */
  buildGuildLog(username: string, now = Date.now()): ServerGuildLogMessage | string {
    const session = this.sessions.get(username);
    if (!session) return NOT_IN_A_GUILD;
    if (!takeToken(this.guildLogBudget, session, now, GUILD_LOG_REQUEST_BURST, GUILD_LOG_REQUEST_GAP_MS)) return GUILD_LOG_BUSY;
    const log = this.guilds.getLog(username);
    if (typeof log === 'string') return log;
    const entries = log.entries.map(({ roomId, ...entry }) => {
      const room = roomId && this.guildWar.roomNameFor(username, roomId);
      return room ? { ...entry, detail: room } : entry;
    });
    return { type: 'guild_log', guildId: log.guildId, entries };
  }

  /** Puts the guild's message of the day in the player's chat, once for each wording. See docs/architecture/social.md → Guild. */
  showGuildMotd(username: string): void {
    const session = this.sessions.get(username);
    const info = this.guilds.getPlayerGuild(username)?.info;
    if (!session || !info?.motd || !info.motdBy || info.motdAt === undefined) return;
    if (this.isChatBlocked(username, info.motdBy, 'guild')) return;
    if (!session.markGuildMotdSeen(`${info.id}:${info.motdAt}`)) return;
    this.chat.sendMessage(info.motdBy, 'guild', info.id, info.motd, [{ username, send: m => this.sendChatToPlayer(username, m) }], { kind: 'motd' });
  }

  private sendStateToGuild(guild: GuildData): void {
    for (const member of guild.members) this.sendStateToPlayer(member.username);
  }

  /** Members, and whoever stands in the guild's hall. */
  private sendStateToHall(guild: GuildData): void {
    const visitors = [...this.playerConnections.keys()].filter(username => this.roomInstanceOf(username) === guild.info.id);
    for (const username of new Set([...guild.members.map(m => m.username), ...visitors])) this.sendStateToPlayer(username);
  }

  notifyTrade(username: string, kind: 'proposed' | 'countered' | 'completed' | 'cancelled', partner: string, tradeId: string): void {
    if (this.isTradeBlocked(username, partner)) return;
    const [title, body] = TRADE_NOTICE[kind];
    const dedupe = kind === 'completed' ? undefined : { dedupeKey: partner, withinMs: TRADE_NOTICE_WINDOW_MS };
    this.notify.notify(username, `trade_${kind}`, { title, body: body.replace('{partner}', () => partner), payload: { tradeId } }, dedupe);
  }

  sendStaffWarning(username: string, text: string): void {
    this.notify.notify(username, 'staff_warning', { title: 'Warning from the game staff', body: text });
  }

  notifyThemeDecided(username: string, title: string, body: string): void {
    this.notify.notify(username, 'theme_decided', { title, body });
  }

  tickWorldEvents(): void {
    if (!this.worldEvents.tick()) return;
    for (const username of this.playerConnections.keys()) this.sendStateToPlayer(username);
  }

  tickBosses(): void {
    const changed = this.bosses.tick();
    this.bossNotices.send().catch(err => console.error('[PlayerManager] Timed boss notifications failed:', err));
    if (!changed) return;
    for (const username of this.playerConnections.keys()) this.sendStateToPlayer(username);
  }

  tickWeeklyStats(): Promise<void> {
    return this.weeklyStats.tick();
  }

  stopWeeklyStats(): Promise<void> {
    return this.weeklyStats.stop();
  }

  /** An account that never came back counts from when it was made. */
  private lastSeenAt(username: string): number {
    if (this.playerConnections.has(username)) return Date.now();
    const account = this.accountStore.findByUsername(username);
    return Date.parse(account?.lastActiveAt ?? account?.createdAt ?? '') || 0;
  }

  private announceBoss(notice: BossNotice): void {
    this.bossNotices.add(notice);
    const { schedule, roomName, minutes } = notice;
    const found = new Set<string>();
    const others = new Set<string>();
    for (const [username, session] of this.sessions) (session.isTileIdUnlocked(schedule.tileId) ? found : others).add(username);
    if (found.size > 0) this.broadcastServerMessage(bossRisesText(schedule.name, roomName, minutes), found);
    if (others.size > 0) this.broadcastServerMessage(bossRisesText(schedule.name, null, minutes), others);
  }

  /** The boss list, marked where the player's own party fights one or waits it out. */
  private bossesFor(partyId: string | null): readonly ClientBoss[] {
    const bosses = this.bosses.shown();
    if (!partyId || bosses.length === 0) return bosses;
    const waitsOut = this.partyBattles.bossStoodDown(partyId);
    const fights = this.partyBattles.bossFought(partyId);
    if (!waitsOut && !fights) return bosses;
    return bosses.map((boss) => {
      const id = occurrenceId(boss);
      return { ...boss, ...(id === waitsOut ? { stoodDown: true as const } : {}), ...(id === fights ? { fighting: true as const } : {}) };
    });
  }

  handleChallengeBoss(username: string): ServerErrorMessage | null {
    const refusal = (message: string): ServerErrorMessage => ({ type: 'error', message, code: 'boss_refused' });
    const partyId = this.sessions.get(username)?.getPartyId();
    const member = partyId ? this.parties.getParty(partyId)?.members.find(m => m.username === username) : undefined;
    if (!partyId || !member) return refusal("You aren't in a party.");
    if (!canMove(member.role)) return refusal('Only owners and leaders can choose to fight a boss again.');
    const problem = this.partyBattles.challengeBoss(partyId);
    if (problem) return refusal(problem);
    this.sendStateToParty(username);
    return null;
  }

  /** Tells players about weekly quests that opened again since the last check. */
  tickWeeklyQuests(now: number = Date.now()): void {
    if (now - this.weeklyCheckedAt < WEEKLY_CHECK_MS) return;
    for (const [username, session] of this.sessions) {
      if (isGuestName(username)) continue;
      for (const quest of session.weekliesReopened(this.weeklyCheckedAt, now)) {
        this.notify.notify(username, 'quest_weekly_open', {
          title: 'Weekly quest open',
          body: `${quest.name} is available again.`,
          payload: { questId: quest.id },
        });
      }
    }
    this.weeklyCheckedAt = now;
  }

  /** Get the size of the player's current party (1 = solo). */
  getPartySize(username: string): number {
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    if (!partyId) return 1;
    const party = this.parties.getParty(partyId);
    return party?.members.length ?? 1;
  }

  sendStateToPlayer(username: string): void {
    const wsSet = this.playerConnections.get(username);
    if (wsSet) this.pushStateTo(username, wsSet);
  }

  /** This socket gets every field on every push. */
  requireWholeState(ws: WebSocket): void {
    this.wholeStateSockets.add(ws);
  }

  private pushStateTo(username: string, sockets: Iterable<WebSocket>): void {
    const session = this.sessions.get(username);
    if (!session) return;

    // A socket that is behind skips this push: nothing is recorded as sent, so its next push carries the difference.
    const ready: WebSocket[] = [];
    for (const ws of sockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.bufferedAmount > STATE_BACKPRESSURE_BYTES) this.retryStateSoon(ws);
      else ready.push(ws);
    }
    if (ready.length === 0) return;

    const partial = ready.filter(ws => !this.wholeStateSockets.has(ws));
    if (partial.length > 0) {
      const fields = prepareStatePush({ type: 'state', ...session.getState([]), ...this.visitingField(username), ...this.guildWarMarks(username), ...this.finderFields(username), guildHall: this.guildHallOf(username), serverVersion: this.serverVersion });
      const rosterKey = this.rosterKeyOf(session);
      for (const ws of partial) {
        ws.send(encodeStatePush(fields, this.sentStateFieldsOf(ws), this.rosters.encodeFor(ws, rosterKey)));
      }
    }
    if (partial.length < ready.length) {
      const fields = prepareStatePush(this.wholeStateOf(session));
      for (const ws of ready) {
        if (this.wholeStateSockets.has(ws)) ws.send(encodeStatePush(fields, new Map()));
      }
    }
  }

  buildWholeState(username: string): ServerStateMessage | null {
    const session = this.sessions.get(username);
    return session ? this.wholeStateOf(session) : null;
  }

  private wholeStateOf(session: PlayerSession): ServerStateMessage {
    return {
      type: 'state',
      ...session.getState(this.getOtherPlayers(session.username)),
      social: this.getSocialState(session.username),
      ...this.visitingField(session.username),
      ...this.guildWarMarks(session.username),
      ...this.finderFields(session.username),
      guildHall: this.guildHallOf(session.username),
      serverVersion: this.serverVersion,
    };
  }

  private visitingField(username: string): Pick<ServerStateMessage, 'visiting'> {
    const visiting = this.visitors?.visitingState(username);
    return visiting ? { visiting } : {};
  }

  private guildWarMarks(username: string): { guildWarRooms?: GuildWarRoomMark[] } {
    const guildWarRooms = this.guildWarViews.marksFor(username);
    return guildWarRooms ? { guildWarRooms } : {};
  }

  private guildHallOf(username: string): ClientGuildHall | undefined {
    const guild = this.guilds.getGuild(this.roomInstanceOf(username));
    if (!guild) return undefined;
    const { id, name, tag } = guild.info;
    const style = this.guildLevels.hallStyleOf(guild);
    return {
      guildId: id, name, ...(tag ? { tag } : {}), level: this.guildLevels.levelOf(guild), ...(style ? { style } : {}),
      achievements: (guild.achievements ?? []).slice(-GUILD_HALL_ACHIEVEMENTS).reverse().map(earned => earned.id),
      ...(this.hallFloors.hasFloorFor(username, guild) ? { floor: true } : {}),
    };
  }

  private finderFields(username: string): Pick<ServerStateMessage, 'dungeonFinder' | 'dungeonFinderNote'> {
    return { dungeonFinder: this.dungeonFinder.viewFor(username), dungeonFinderNote: this.dungeonFinder.noteFor(username) };
  }

  /** Players in a guild hall are on a roster of their own copy: nobody outside it, not even in the same room, gets their entries. */
  private rosterKeyOf(session: PlayerSession): string {
    const instance = this.roomInstanceOf(session.username);
    return instance ? `${session.getZone()}|hall|${instance}` : session.getZone();
  }

  private roomInstanceOf(username: string): string {
    const partyId = this.partyIdOf(username);
    return partyId ? this.partyBattles.roomInstance(partyId) : '';
  }

  /** The player's guild as room gates see it. A world without guild levels has every guild at level 1. */
  private roomGuildOf(username: string): RoomEntryGuild | undefined {
    const guild = this.guilds.getPlayerGuild(username);
    if (!guild) return undefined;
    const allyId = this.guildAlliances.partnerOf(guild)?.info.id;
    return { id: guild.info.id, level: this.guildLevels.levelOf(guild) ?? 1, ...(allyId ? { allyId } : {}) };
  }

  private isPartyOwner(username: string): boolean {
    const partyId = this.partyIdOf(username);
    return !!partyId && this.parties.getParty(partyId)?.members.find(m => m.username === username)?.role === 'owner';
  }

  /** Call after anything that can take a party's right to a guild hall away: it leaves at once, whole, for its owner's town. */
  settleGuildHalls(): void {
    for (const partyId of this.partyBattles.partiesShutOut()) this.leaveGuildHall(partyId);
  }

  private leaveGuildHall(partyId: string): void {
    const from = this.partyBattles.getTile(partyId);
    const fromMapId = this.partyBattles.getMapId(partyId);
    const owner = this.parties.getParty(partyId)?.members.find(m => m.role === 'owner')?.username;
    const townId = owner ? this.sessions.get(owner)?.getPortalRoomId() : undefined;
    const town = this.knownEnterableRoom(partyId, townId);
    const { defaultMapId } = this.content.getWorld();
    const to = town ?? { tile: this.defaultGrid().getTile(offsetToCube(this.content.getStartTile())), mapId: defaultMapId };
    if (!from || !fromMapId || !to.tile || to.tile.id === from.id) return;
    const room = this.content.getTileById(to.tile.id);
    this.relocatePartyTo(partyId, to.tile, to.mapId, fromMapId,
      `Your party can no longer stay in the guild hall, so it was taken to ${room ? townNameOf(room) : 'town'}.`,
      'guild_hall_left');
    this.rosters.invalidate();
  }

  private knownEnterableRoom(partyId: string, roomId: string | undefined): { tile: HexTile; mapId: string } | null {
    const mapId = roomId ? this.content.getTileById(roomId)?.mapId : undefined;
    const tile = roomId && mapId ? this.grids.get(mapId)?.getTileById(roomId) : undefined;
    if (!tile || !mapId || !this.partyBattles.hasPartyFound(partyId, tile.id)) return null;
    return this.partyBattles.checkPartyRoomEntry(partyId, tile) ? null : { tile, mapId };
  }

  private rosterSnapshot(): RosterSnapshot {
    const otherPlayersByZone: RosterSnapshot['otherPlayersByZone'] = new Map();
    for (const [username, session] of this.sessions) {
      if (!session.hasCharacter()) continue;
      const rosterKey = this.rosterKeyOf(session);
      let inZone = otherPlayersByZone.get(rosterKey);
      if (!inZone) {
        inZone = new Map();
        otherPlayersByZone.set(rosterKey, inZone);
      }
      inZone.set(username, JSON.stringify(this.otherPlayerEntry(username, session)));
    }
    return {
      otherPlayersByZone,
      allPlayers: new Map(this.listedPlayers().map(player => [player.username, JSON.stringify(player)])),
      onlinePlayers: new Map(this.getOnlinePlayers().map(username => [username, JSON.stringify(username)])),
    };
  }

  /** Mid-fight nothing else may push for minutes, so a skipped push can't wait for the next event. */
  private retryStateSoon(ws: WebSocket): void {
    if (this.stateRetryPending.has(ws)) return;
    this.stateRetryPending.add(ws);
    setTimeout(() => {
      this.stateRetryPending.delete(ws);
      const username = this.connections.get(ws);
      if (username) this.pushStateTo(username, [ws]);
    }, STATE_RETRY_MS).unref();
  }

  private sentStateFieldsOf(ws: WebSocket): SentStateFields {
    let sent = this.sentStateFields.get(ws);
    if (!sent) {
      sent = new Map();
      this.sentStateFields.set(ws, sent);
    }
    return sent;
  }

  /** Send a pre-serialised combat message to every open socket of `username` that shows combat. */
  sendCombatRaw(username: string, payload: string, opts: CombatSendOptions): void {
    const wsSet = this.playerConnections.get(username);
    if (!wsSet) return;
    for (const ws of wsSet) {
      if (!this.wantsCombat(ws)) continue;
      if (opts.droppable && ws.bufferedAmount > COMBAT_BACKPRESSURE_BYTES) continue;
      ws.send(payload);
    }
  }

  /** Whether any of this player's sockets would receive combat messages right now. */
  hasCombatViewer(username: string): boolean {
    const wsSet = this.playerConnections.get(username);
    if (!wsSet) return false;
    for (const ws of wsSet) {
      if (this.wantsCombat(ws)) return true;
    }
    return false;
  }

  /** Record whether a socket is showing the combat view; turning it on resyncs the live fight. */
  setCombatView(ws: WebSocket, visible: boolean): void {
    if (!this.connections.has(ws)) return;
    const wasHidden = this.combatViewHidden.has(ws);
    if (visible) {
      this.combatViewHidden.delete(ws);
      if (wasHidden) this.sendCombatResync(ws);
    } else {
      this.combatViewHidden.add(ws);
    }
  }

  /** Record a socket's page visibility (`presence`); becoming visible delivers any recap at once. */
  setPresence(ws: WebSocket, visible: boolean, now: number = Date.now()): void {
    const username = this.connections.get(ws);
    if (!username) return;
    this.presencePending.delete(ws);
    if (visible) this.pageHidden.delete(ws);
    else this.pageHidden.add(ws);
    if (this.refreshPresence(username, now)) this.sendStateToPlayer(username);
  }

  /** Whether any of this player's sockets shows the game (a socket that never sent `presence` counts once its grace is over). */
  hasVisibleSocket(username: string): boolean {
    const wsSet = this.playerConnections.get(username);
    if (!wsSet) return false;
    for (const ws of wsSet) {
      if (!this.pageHidden.has(ws) && !this.presencePending.has(ws)) return true;
    }
    return false;
  }

  private hasPresencePending(username: string): boolean {
    const wsSet = this.playerConnections.get(username);
    return !!wsSet && [...wsSet].some(ws => this.presencePending.has(ws));
  }

  private endPresenceGrace(ws: WebSocket): void {
    if (!this.presencePending.delete(ws)) return;
    const username = this.connections.get(ws);
    if (username && this.refreshPresence(username)) this.sendStateToPlayer(username);
  }

  /**
   * Away begins the moment no socket shows the game (all hidden or all closed) and ends when one does;
   * a socket whose visibility is still unknown changes neither. The session decides whether the
   * finished ledger is worth a recap. Returns whether the pending recap changed.
   */
  private refreshPresence(username: string, now: number = Date.now()): boolean {
    const session = this.sessions.get(username);
    if (!session) return false;
    if (this.hasVisibleSocket(username)) return session.endAway(now);
    if (this.hasPresencePending(username)) return false;
    session.beginAway(now);
    return false;
  }

  /** Clear the player's recap once the client has shown it; state goes to every socket. */
  handleAckRecap(username: string, id: string): boolean {
    const session = this.sessions.get(username);
    if (!session?.ackRecap(id)) return false;
    this.sendStateToPlayer(username);
    return true;
  }

  /** Clear the player's run result once the client has shown it; state goes to every socket. */
  handleAckDungeonResult(username: string, id: string): boolean {
    const session = this.sessions.get(username);
    if (!session?.ackDungeonResult(id)) return false;
    this.sendStateToPlayer(username);
    return true;
  }

  /** One lore page's text. Null without a session. */
  buildLorePage(username: string, id: string): ServerLorePageMessage | null {
    const session = this.sessions.get(username);
    return session ? { type: 'lore_page', loreId: id, page: session.lorePage(id) } : null;
  }

  /** One scene's script for the player to play. Null without a session. */
  buildCutscene(username: string, id: string): ServerCutsceneMessage | null {
    const session = this.sessions.get(username);
    return session ? { type: 'cutscene', cutsceneId: id, scene: session.cutsceneScript(id) } : null;
  }

  /**
   * The player watched or skipped a scene; every tab hears it, so one still showing it closes. An ack that changes nothing
   * is answered too, to `from` alone, or that tab would send it again on every connect.
   */
  handleAckCutscene(username: string, id: string, at: number, from?: WebSocket): boolean {
    const answer = { type: 'cutscene_watched', cutsceneId: id, at } as const;
    if (!this.sessions.get(username)?.ackCutscene(id, at)) {
      from?.send(JSON.stringify(answer));
      return false;
    }
    this.pushToPlayer(username, answer);
    this.sendStateToPlayer(username);
    return true;
  }

  /** Other tabs may go on showing it. */
  handleLeaveCutscene(username: string, id: string, at: number): boolean {
    if (!this.sessions.get(username)?.leaveCutscene(id, at)) return false;
    this.sendStateToPlayer(username);
    return true;
  }

  handleNpcTalked(username: string, npcId: string): boolean {
    if (!this.sessions.get(username)?.noteNpcTalk(npcId)) return false;
    this.sendStateToPlayer(username);
    return true;
  }

  handleSetCutsceneAutoplay(username: string, enabled: boolean): void {
    this.sessions.get(username)?.setCutsceneAutoplay(enabled);
    this.sendStateToPlayer(username);
  }

  /** Change the player's auto-retreat threshold. Party members see the owner's setting, so they all get state. */
  handleSetCombatPrefs(username: string, autoRetreatBelowPct: AutoRetreatPct): boolean {
    const session = this.sessions.get(username);
    if (!session) return false;
    const changed = session.setCombatPrefs({ autoRetreatBelowPct });
    const partyId = session.getPartyId();
    if (changed && partyId && this.autoRetreatPolicy(partyId)?.setBy === username) {
      this.partyBattles.clearRetreatHold(partyId);
    }
    this.sendStateToParty(username);
    return changed;
  }

  /** Turn the party's auto run on or off (the caller has checked the role). */
  handleSetAutoRun(username: string, enabled: boolean): boolean {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (!partyId) return false;
    const changed = this.parties.setAutoRun(partyId, enabled);
    if (changed) this.partyBattles.autoRunChanged(partyId);
    this.sendStateToParty(username);
    return changed;
  }

  /** State to every socket of the player and of their party members (whose forecast key follows the player's build). */
  sendStateToParty(username: string): void {
    const partyId = this.sessions.get(username)?.getPartyId();
    const members = partyId ? this.parties.getParty(partyId)?.members.map(m => m.username) : undefined;
    for (const member of members ?? [username]) this.sendStateToPlayer(member);
  }

  /** A player's forecast request for a room or dungeon; every reply goes through `reply`. */
  handleForecastRequest(username: string, target: ForecastRequestTarget, reply: (message: ServerForecastMessage) => void): void {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (!partyId) {
      reply({ type: 'forecast', target, key: '', result: null, status: 'unavailable' });
      return;
    }
    this.partyBattles.requestForecast(partyId, username, target, reply);
  }

  /** The player's full kill-mastery list for the bestiary. */
  buildBestiary(username: string): ServerBestiaryMessage | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    return { type: 'bestiary', version: session.getMasterySummary().version, entries: session.getBestiary() };
  }

  /** Everything this player has discovered: null without a character, or when the player ran past CODEX_REQUEST_BURST and the request was dropped. */
  buildCodex(username: string, now = Date.now()): ServerCodexMessage | null {
    const session = this.sessions.get(username);
    if (!session?.hasCharacter()) return null;
    if (!takeToken(this.codexBudget, session, now, CODEX_REQUEST_BURST, CODEX_REQUEST_GAP_MS)) return null;
    return session.buildCodex();
  }

  /** Send one socket the live fight as a full snapshot plus the recent log and live forecast. No-op between battles. */
  sendCombatResync(ws: WebSocket): void {
    if (!this.wantsCombat(ws)) return;
    const username = this.connections.get(ws);
    const partyId = username ? this.sessions.get(username)?.getPartyId() : null;
    if (!partyId) return;
    const message = this.partyBattles.buildCombatResync(partyId);
    if (message) ws.send(JSON.stringify(message));
    for (const forecast of this.partyBattles.liveForecastResync(partyId)) ws.send(JSON.stringify(forecast));
  }

  /** Send an error message to all connections for a specific player. */
  sendErrorToPlayer(username: string, message: string): void {
    const wsSet = this.playerConnections.get(username);
    if (!wsSet || wsSet.size === 0) return;
    const payload = JSON.stringify({ type: 'error', message });
    for (const ws of wsSet) {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    }
  }

  /** Broadcast a message to all connected clients. */
  broadcastToAll(message: Record<string, unknown>): void {
    const payload = JSON.stringify(message);
    for (const wsSet of this.playerConnections.values()) {
      for (const ws of wsSet) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
    }
  }

  isOnline(username: string): boolean {
    return this.playerConnections.has(username);
  }

  /** Get list of online (connected) usernames. */
  getOnlinePlayers(): string[] {
    return Array.from(this.playerConnections.keys());
  }

  private wantsCombat(ws: WebSocket): boolean {
    return ws.readyState === WebSocket.OPEN && !this.combatViewHidden.has(ws);
  }

  private validHenchmen(saved: HiredHenchman[], partyMapId: string): HiredHenchman[] {
    return saved.filter(h => h.mapId === partyMapId && this.content.getHenchman(h.henchmanId));
  }

  private resolveHenchmen(henchmen: HiredHenchman[] | undefined): HiredHenchman[] {
    if (!henchmen?.length) return [];
    return henchmen.map(h => {
      const def = this.content.getHenchman(h.henchmanId);
      return {
        ...h,
        name: def?.name ?? 'Unknown henchman',
        emoji: def?.emoji ?? '❓',
        artworkUrl: def?.artworkUrl,
        level: def?.level,
      };
    });
  }

  private resolvePartyMembers(members: GamePartyMember[]): GamePartyMember[] {
    return members.map(m => {
      const session = this.sessions.get(m.username);
      if (!session?.hasCharacter()) return { ...m };
      return { ...m, level: session.getLevel(), className: session.getClassName() ?? undefined };
    });
  }

  /** Build ClientSocialState for a player. Without rosters, `allPlayers` and `onlinePlayers` are empty: `SharedRosters` sends them. */
  getSocialState(username: string, withRosters = true): ClientSocialState {
    const session = this.sessions.get(username);
    const guildData = this.guilds.getPlayerGuild(username);
    const guildLed = guildData?.info.leaderUsername === username ? guildData : null;
    const partyData = this.parties.getPlayerParty(
      username,
      (u) => this.sessions.get(u)?.getPartyId() ?? null,
    );
    return {
      friends: this.friends.getFriends(username),
      incomingFriendRequests: this.friends.getIncomingRequests(username),
      outgoingFriendRequests: this.friends.getOutgoingRequests(username),
      guild: guildData?.info ?? null,
      guildMembers: guildData ? this.guilds.getMembers(guildData) : [],
      guildInvites: guildData ? [] : this.guilds.getInvitesFor(username)
        .filter(invite => !this.isTradeBlocked(username, invite.inviterUsername)),
      outgoingGuildInvites: guildData ? this.guilds.getInvitedUsernames(guildData.info.id) : [],
      guildApplications: guildData ? this.applicationsFor(username, guildData) : [],
      ownGuildApplications: guildData ? [] : this.guilds.getApplicationsBy(username),
      guildMutes: guildData ? this.guilds.mutesFor(username) : [],
      guildAlliance: guildData ? this.guildAlliances.view(guildData) : undefined,
      guildAllianceOffers: guildLed ? this.guildAlliances.offersTo(guildLed) : undefined,
      ownGuildAllianceOffers: guildLed ? this.guildAlliances.offersBy(guildLed) : undefined,
      guildBankRev: guildData?.bank?.rev,
      guildWarRev: this.guildWar.enabled ? this.guildWar.revFor(guildData) : undefined,
      guildLevel: guildData ? this.guildLevels.levelOf(guildData) : undefined,
      guildHallStyles: guildData ? this.guildLevels.hallStylesOf(guildData) : undefined,
      guildHallFloors: guildData && homeRooms(this.content).hallPlansIn.size > 0 ? true : undefined,
      guildHallFurnish: guildData && this.hallFloors.canFurnishFromAfar(username, guildData) ? true : undefined,
      guildEvents: guildData ? this.guildEvents.view(guildData) : [],
      party: partyData && {
        ...partyData,
        members: this.resolvePartyMembers(partyData.members),
        henchmen: this.resolveHenchmen(partyData.henchmen),
        autoRetreat: this.autoRetreatPolicy(partyData.id) ?? undefined,
        forecastKey: this.partyBattles.forecastKey(partyData.id),
      },
      pendingInvites: this.pendingInviteViews(username, session),
      outgoingPartyInvites: this.parties.getOutgoingInvites(username),
      ...this.partyPickUpViews(username, session, partyData?.id ?? null),
      outgoingJoinRequest: this.ownJoinRequest(username, session),
      partyHeadingTo: partyData ? this.headingInfo(partyData.id) : null,
      partyAutoAccept: session?.getPartyAutoAccept(),
      mentoring: session?.getMentoring(),
      friendInviteWait: this.friendInviteWaits.get(username),
      privacy: session?.contacts.getPrivacy(),
      recentPartyMembers: this.recentPartyMembers(session),
      onlinePlayers: withRosters ? this.getOnlinePlayers() : [],
      allPlayers: withRosters ? this.listedPlayers() : [],
      blockedUsers: session?.getBlockedUsers() ?? {},
      chatPreferences: {
        sendChannel: session?.getChatSendChannel() ?? 'zone',
        dmTarget: session?.getChatDmTarget() ?? '',
      },
      proposedTrades: this.trades.getPlayerTrades(username),
      mailbox: this.mailboxes.getMailbox(username),
      commissions: this.commissions.involving(username).map(c => this.commissionView(c)),
      commissionCrafters: this.commissionCrafters(username),
      notifications: this.notifications.getInbox(username),
      notificationPreferences: session?.getNotificationPreferences(),
    };
  }

  /** The player's invites as they see them: where each party is and, for one a trip would answer, what would stop the trip. */
  private pendingInviteViews(username: string, session: PlayerSession | undefined): PartyInvite[] {
    const previous = session ? this.tripChecks.get(session) : undefined;
    const checks = new Map<string, TripCheck>();
    const views = this.parties.getPendingInvites(username)
      .filter(invite => !this.isTradeBlocked(username, invite.inviterUsername))
      .map((invite): PartyInvite => {
        const heading = this.headings.get(invite.partyId);
        const view: PartyInvite = {
          ...invite,
          ...this.placeOfParty(invite.partyId, session),
          ...(heading?.pickUp && heading.target === username ? { comingForYou: true as const } : {}),
        };
        if (!session || view.sameRoom || view.accepted) return view;
        const check = this.tripCheck(session, invite.partyId, previous?.get(invite.partyId));
        if (!check) return view;
        checks.set(invite.partyId, check);
        return check.blocked ? { ...view, tripBlocked: check.blocked } : view;
      });
    if (session) this.tripChecks.set(session, checks);
    return views;
  }

  /** Every state push asks, so a check is reused until something it depends on changes. */
  private tripCheck(session: PlayerSession, toPartyId: string, cached: TripCheck | undefined): TripCheck | null {
    const fromPartyId = session.getPartyId();
    const from = fromPartyId ? this.partyBattles.getTile(fromPartyId) : null;
    const toRoomId = this.joiningRoom(session.username, toPartyId);
    if (!fromPartyId || !from || !toRoomId) return null;
    const key = [
      this.content.contentEpoch, from.id, toRoomId, session.getLevel(),
      session.quests.getCompletedQuestIds().size, [...session.getEquippedItemIds()].sort().join(','),
      JSON.stringify(this.roomGuildOf(session.username)), this.partyBattles.fitsInHallOf(session.username, toPartyId),
    ].join('|');
    if (cached?.key === key) return cached;
    const failure = this.joiningFailure(session.username, fromPartyId, toPartyId);
    return failure ? { key, blocked: tripBlockedText(failure) } : { key };
  }

  /**
   * The party's invites out and, for its owner and leaders, the requests to join it. Pick up is offered only for a
   * player who'd join when the party reaches them, with why the party can't go there from where it stands.
   */
  private partyPickUpViews(username: string, session: PlayerSession | undefined, partyId: string | null): Pick<ClientSocialState, 'partyOutgoingInvites' | 'joinRequests'> {
    if (!partyId) return { partyOutgoingInvites: [], joinRequests: [] };
    const answers = this.parties.canAnswerRequests(username, partyId);
    const previous = session ? this.pickUpChecks.get(session) : undefined;
    const checks = new Map<string, TripCheck>();
    const pickUp = (target: string, holdsInvite: boolean): Pick<PartyInvite, 'canPickUp' | 'pickUpBlocked'> => {
      const blocked = this.goToBlocked(username, target, holdsInvite, previous, checks);
      return blocked ? { canPickUp: true, pickUpBlocked: blocked } : { canPickUp: true };
    };
    const partyOutgoingInvites = this.parties.getPartyInvites(partyId).map((invite): PartyInvite => {
      if (invite.accepted) return { ...invite };
      const targetPartyId = this.partyIdOf(invite.targetUsername);
      if (targetPartyId && this.partyBattles.isSameRoom(partyId, targetPartyId)) return { ...invite, sameRoom: true };
      if (!answers || !this.joinsOnArrival(invite.targetUsername, partyId)) return { ...invite };
      return { ...invite, ...pickUp(invite.targetUsername, true) };
    });
    const joinRequests = answers
      ? this.parties.getJoinRequests(partyId)
        .filter(request => !this.isTradeBlocked(username, request.requesterUsername))
        .map((request): PartyJoinRequest => {
          const requesterPartyId = this.partyIdOf(request.requesterUsername);
          const place = requesterPartyId ? this.placeOfParty(requesterPartyId, session) : {};
          if (place.sameRoom || !this.wouldComeOnYes(request.requesterUsername)) return { ...request, ...place };
          return { ...request, ...place, ...pickUp(request.requesterUsername, false) };
        })
      : [];
    if (session) this.pickUpChecks.set(session, checks);
    return { partyOutgoingInvites, joinRequests };
  }

  private headingInfo(partyId: string): PartyHeadingInfo | null {
    const heading = this.headings.get(partyId);
    if (!heading) return null;
    return { username: heading.target, ...(heading.pickUp ? { pickUp: true as const } : {}) };
  }

  /**
   * Why the player can't send their party to `target` from where it stands, or null. The route part is planned once
   * and reused from `previous` until the rooms, content or any member's level, quests or gear change.
   */
  private goToBlocked(username: string, target: string, pickUp: boolean, previous: Map<string, TripCheck> | undefined, checks: Map<string, TripCheck>): string | undefined {
    const refusal = this.goToRefusal(username, target, pickUp);
    if (refusal) return refusal;
    const partyId = this.partyIdOf(username);
    const targetPartyId = this.partyIdOf(target);
    if (!partyId || !targetPartyId) return GO_TO_REFUSED;
    if (this.partyBattles.isSameRoom(partyId, targetPartyId)) return undefined;
    const key = this.partyRouteKey(partyId, targetPartyId);
    const cached = previous?.get(target);
    let check: TripCheck;
    if (cached?.key === key) {
      check = cached;
    } else {
      const failure = this.partyBattles.partyTripFailure(partyId, targetPartyId);
      check = failure ? { key, blocked: tripBlockedText(failure) } : { key };
    }
    checks.set(target, check);
    return check.blocked;
  }

  private partyRouteKey(partyId: string, toPartyId: string): string {
    const members = (this.parties.getParty(partyId)?.members ?? []).map(m => {
      const s = this.sessions.get(m.username);
      return s ? [m.username, s.getLevel(), s.quests.getCompletedQuestIds().size, [...s.getEquippedItemIds()].sort().join(','), JSON.stringify(this.roomGuildOf(m.username))].join(':') : m.username;
    }).sort();
    return [this.content.contentEpoch, this.partyBattles.getTile(partyId)?.id, this.partyBattles.getTile(toPartyId)?.id, this.partyBattles.reachesHallOf(partyId, toPartyId), ...members].join('|');
  }

  /** Why the player can't send their party to `target` at all, whatever the way there. Plans no route. */
  private goToRefusal(username: string, target: string, pickUp: boolean): string | null {
    if (username === target) return GO_TO_REFUSED;
    const partyId = this.partyIdOf(username);
    const targetPartyId = this.partyIdOf(target);
    if (!this.sessions.get(target)?.hasCharacter() || !targetPartyId || this.isTradeBlocked(username, target)) return GO_TO_REFUSED;
    if (!partyId) return moveRefusalText('no_party');
    if (targetPartyId === partyId) return 'They\'re already in your party.';
    if (!pickUp && this.hidesFromFollowers(target, partyId)) return GO_TO_REFUSED;
    const role = this.parties.getParty(partyId)?.members.find(m => m.username === username)?.role;
    if (!role || !canMove(role)) return LEADERS_ONLY.move;
    if (this.partyBattles.isInDungeonRun(partyId)) return moveRefusalText('in_dungeon');
    if (pickUp && !this.parties.getPartyInvites(partyId).some(i => i.targetUsername === target)) return 'Invite them first.';
    if (pickUp && !this.joinsOnArrival(target, partyId)) return PICK_UP_NOT_YET;
    return null;
  }

  /** Where a party is, as `viewer` would read it: room and zone on the viewer's map, else only that it is elsewhere. */
  private placeOfParty(partyId: string, viewer: PlayerSession | undefined): Pick<PartyInvite, 'roomName' | 'zoneName' | 'sameMap' | 'sameRoom'> {
    const tile = this.partyBattles.getTile(partyId);
    const mapId = this.partyBattles.getMapId(partyId);
    if (!tile || !mapId || !viewer) return {};
    if (mapId !== viewer.getMapId()) return { sameMap: false };
    const zoneName = getZone(tile.zone, this.content.getAllZones())?.displayName;
    const roomName = this.content.getTileById(tile.id)?.name;
    const viewerParty = viewer.getPartyId();
    return {
      sameMap: true,
      ...(viewerParty && this.partyBattles.isSameRoom(viewerParty, partyId) ? { sameRoom: true } : {}),
      ...(roomName ? { roomName } : {}),
      ...(zoneName ? { zoneName } : {}),
    };
  }

  /** A player who has gone or whom the player blocked is left out; one who blocked them is not, which would tell. */
  private recentPartyMembers(session: PlayerSession | undefined): string[] {
    const blocked = session?.getBlockedUsers() ?? {};
    return (session?.contacts.getRecentParty() ?? []).filter(name => this.sessions.has(name) && !isBlockedUser(name, blocked));
  }

  private notePartied(username: string, others: readonly string[]): void {
    for (const other of others) {
      if (other === username) continue;
      this.sessions.get(username)?.contacts.notePartied(other);
      this.sessions.get(other)?.contacts.notePartied(username);
    }
  }

  /** Where the viewer's friends and guildmates are; null when they ask too often. */
  playerLocations(username: string, now = Date.now()): ServerPlayerLocationsMessage | null {
    const session = this.sessions.get(username);
    if (!session || !takeToken(this.locationsBudget, session, now, LOCATIONS_REQUEST_BURST, LOCATIONS_REQUEST_GAP_MS)) return null;
    const guildmates = this.guilds.getPlayerGuild(username)?.members.map(m => m.username) ?? [];
    const found = this.foundAreas(session);
    const places = [...new Set([...this.friends.getFriends(username), ...guildmates])].flatMap((target) => {
      const place = this.placeOf(session, target, found);
      return place ? [{ username: target, ...place }] : [];
    });
    return { type: 'player_locations', places };
  }

  /** Where one friend or guildmate is, for their profile. */
  playerPlace(username: string, target: string): PlayerPlace | undefined {
    const session = this.sessions.get(username);
    return (session && this.placeOf(session, target, this.foundAreas(session))) ?? undefined;
  }

  private canSeePlaceOf(username: string, target: string): boolean {
    if (username === target || this.isTradeBlocked(username, target)) return false;
    const session = this.sessions.get(target);
    if ((!session?.hasCharacter() && !this.away.has(target)) || !this.sharesLocation(target)) return false;
    const { isFriend, isGuildmate } = this.autoAcceptFacts(username, target);
    return isFriend || isGuildmate;
  }

  /** The zones and maps the player has found a room in. */
  private foundAreas(session: PlayerSession): { zones: Set<string>; maps: Set<string> } {
    const rooms = this.content.getWorld().tiles.filter(t => session.isTileIdUnlocked(t.id));
    return { zones: new Set(rooms.map(t => t.zone)), maps: new Set(rooms.map(t => t.mapId)) };
  }

  /** Names nothing the viewer hasn't found: zones show on their own map, a room or dungeon only once they have been there. */
  private placeOf(viewer: PlayerSession, target: string, found: { zones: ReadonlySet<string>; maps: ReadonlySet<string> }): PlayerPlace | null {
    if (this.away.has(target)) {
      const visitingWorld = this.canSeePlaceOf(viewer.username, target) ? this.visitors?.worldOf(target) : undefined;
      return visitingWorld ? { visitingWorld } : null;
    }
    const partyId = this.partyIdOf(target);
    const tile = partyId ? this.partyBattles.getTile(partyId) : null;
    const mapId = partyId ? this.partyBattles.getMapId(partyId) : null;
    if (!partyId || !tile || !mapId || !this.canSeePlaceOf(viewer.username, target)) return null;
    const sameMap = mapId === viewer.getMapId();
    const roomFound = viewer.isTileIdUnlocked(tile.id);
    const zoneName = sameMap || found.zones.has(tile.zone) ? getZone(tile.zone, this.content.getAllZones())?.displayName : undefined;
    const mapName = !sameMap && found.maps.has(mapId) ? this.content.getWorld().maps.find(m => m.id === mapId)?.name : undefined;
    const roomName = roomFound ? this.content.getTileById(tile.id)?.name : undefined;
    const run = this.partyBattles.getDungeonRunInfo(partyId, target);
    return {
      ...(zoneName ? { zoneName } : {}),
      ...(mapName ? { mapName } : {}),
      ...(roomName ? { roomName } : {}),
      ...(run ? { inDungeon: true as const } : {}),
      ...(run && (roomFound || viewer.knowsDungeon(run.dungeonId)) ? { dungeonName: run.name } : {}),
    };
  }

  private sharesLocation(username: string): boolean {
    const privacy = this.sessions.get(username)?.contacts.getPrivacy() ?? sanitizePrivacy(this.away.get(username)?.contacts?.privacy);
    return privacy.shareLocation !== false;
  }

  /** Following a player shows where they are, so one who hides that can only be followed once they asked to join. */
  private hidesFromFollowers(target: string, partyId: string): boolean {
    if (this.sharesLocation(target)) return false;
    return !this.parties.getJoinRequests(partyId).some(r => r.requesterUsername === target);
  }

  private ownJoinRequest(username: string, session: PlayerSession | undefined): PartyJoinRequest | null {
    const request = this.parties.getJoinRequestBy(username);
    if (!request) return null;
    const { targetUsername: target } = request;
    if (this.isTradeBlocked(username, target) || !this.sharesLocation(target)) return { ...request };
    const { sameRoom: _sameRoom, ...place } = this.placeOfParty(request.partyId, session);
    return { ...request, ...place };
  }

  private listedPlayers(): PlayerListEntry[] {
    const tags = this.guilds.tagsByMember();
    const guests = [...this.sessions.keys()].filter(isGuestName);
    return [...this.getAllUsernames(), ...guests]
      .filter(u => {
        const acct = this.accountStore.findByUsername(u);
        if (acct?.deactivated) return false;
        const s = this.sessions.get(u);
        if (s && !s.hasCharacter()) return false;
        return true;
      })
      .map(u => ({
        username: u,
        className: this.sessions.get(u)?.getClassName() ?? this.away.get(u)?.character?.className,
        level: this.sessions.get(u)?.getLevel() ?? this.away.get(u)?.character?.level,
        ...(this.away.has(u) ? { away: true as const } : {}),
        guildTag: tags.get(u),
        ...(this.wantsParty(u) ? { wantsParty: true as const } : {}),
        ...(this.sessions.get(u)?.isMentor() ? { mentor: true as const } : {}),
        look: this.sessions.get(u)?.getLook(),
      }));
  }

  /** Any invite would bring them along at once. */
  private wantsParty(username: string): boolean {
    return !!this.sessions.get(username)?.joinsAnyParty() && !this.parties.getAcceptedInvite(username) && this.isFreeToGo(username);
  }

  /** Wire all callbacks onto a session (social state, battle state, position). */
  private wireCallbacks(session: PlayerSession): void {
    session.outcomes = this.outcomes;
    session.getRoomGuild = () => this.roomGuildOf(session.username);
    session.getSocialState = () => this.getSocialState(session.username, false);
    session.onXpGained = (xp, levelBefore) => this.creditXp(session, xp, levelBefore);
    session.onCommissionEnded = (job, items, outcome) => this.endCommission(session.username, job, items, outcome);
    session.onCraftOverflow = (items, gold) => this.mailCraftOverflow(session.username, items, gold);
    session.onQuestNotice = (eventKey, quest, text) => this.notify.notify(session.username, eventKey, {
      title: eventKey === 'quest_ready' ? 'Quest ready' : 'Quest updated',
      body: text,
      payload: { questId: quest.id },
    });
    session.getNotifications = () => this.notifications.getInbox(session.username);
    session.getBattleState = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getBattleState(partyId);
    };
    session.getPartyPositionState = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getPartyState(partyId);
    };
    session.getPartyZone = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getZone(partyId);
    };
    session.getPartyMapId = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getMapId(partyId);
    };
    session.getPartyPosition = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getPosition(partyId);
    };
    session.getCurrentTile = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getTile(partyId);
    };
    session.getPartyTopLevel = () => this.partyTopLevel(session.username);
    session.getCurrentPath = () => {
      const partyId = session.getPartyId();
      if (!partyId) return [];
      return this.partyBattles.getPath(partyId);
    };
    session.getDungeonState = () => {
      const partyId = session.getPartyId();
      if (!partyId) return null;
      return this.partyBattles.getDungeonRunInfo(partyId, session.username);
    };
    session.getXpGauge = () => {
      const partyId = session.getPartyId();
      return partyId ? this.partyBattles.getXpGauge(partyId, session.username) : null;
    };
    session.getWorldEvents = () => this.worldEvents.active();
    session.getBosses = () => this.bossesFor(session.getPartyId());
    session.getPartyFog = () => {
      const partyId = session.getPartyId();
      return partyId ? this.partyBattles.getPartyFog(partyId, session.username) : null;
    };
    session.getOwnHome = () => this.homes.ownHome(session.username);
    session.getWaypoints = () => {
      const partyId = session.getPartyId();
      return partyId ? this.partyBattles.getWaypoints(partyId, session.username) : null;
    };
  }

  /** Ensure a player is in a party. Auto-creates a solo party if needed. */
  ensureParty(username: string): void {
    const session = this.sessions.get(username);
    if (!session) return;
    if (session.getPartyId()) return; // already in a party

    const result = this.parties.createParty(
      username,
      (u) => this.sessions.get(u)?.getPartyId() ?? null,
      (u, id) => this.sessions.get(u)?.setPartyId(id),
    );

    if (typeof result !== 'string') {
      // Created a party — now create its battle entry on the default (spawn) map
      const startTile = session.getStartingTile();
      this.partyBattles.createEntry(result.id, username, startTile, this.content.getWorld().defaultMapId);
    }
  }

  /** After a class is set: a new character gets a party (its first fight already uses the class); an existing party restarts its fight. */
  applyClassChange(username: string): void {
    const session = this.sessions.get(username);
    if (!session) return;
    const existingPartyId = session.getPartyId();
    this.ensureParty(username);
    if (existingPartyId) this.partyBattles.restartBattle(existingPartyId);
  }

  /** Ensure a player is in a party, creating battle entry at a specific tile on `mapId`. */
  ensurePartyAtTile(username: string, tile: import('@idle-party-rpg/shared').HexTile, mapId: string): void {
    const session = this.sessions.get(username);
    if (!session) return;
    if (session.getPartyId()) return;

    const result = this.parties.createParty(
      username,
      (u) => this.sessions.get(u)?.getPartyId() ?? null,
      (u, id) => this.sessions.get(u)?.setPartyId(id),
    );

    if (typeof result !== 'string') {
      this.partyBattles.createEntry(result.id, username, tile, mapId);
    }
  }

  /** Hire into the player's party, or swap out `replaceInstanceId`. Returns the hire or an error string. */
  hireHenchman(username: string, henchmanId: string, mapId: string, replaceInstanceId?: string): HiredHenchman | string {
    this.settleBeforeRosterChange(username);
    if (!replaceInstanceId && !this.hasSeatBeyondGroup(username)) return 'The free places in your party are for your dungeon group.';
    const hireLevel = this.content.getHenchman(henchmanId)?.level ?? 0;
    const topLevel = this.partyTopLevel(username);
    if (!isHireWithinLevelLimit(hireLevel, topLevel)) return hireLevelLimitText(hireLevel, topLevel);
    const getPartyId = (u: string) => this.sessions.get(u)?.getPartyId() ?? null;
    return this.parties.hireHenchman(username, henchmanId, mapId, getPartyId, replaceInstanceId);
  }

  /** Dismiss a hire from the player's party. Returns the dismissed hire or an error string. */
  dismissHenchman(username: string, instanceId: string): HiredHenchman | string {
    this.settleBeforeRosterChange(username);
    return this.parties.dismissHenchman(username, instanceId, u => this.sessions.get(u)?.getPartyId() ?? null);
  }

  /** The highest human level in a player's party. */
  private partyTopLevel(username: string): number {
    const partyId = this.sessions.get(username)?.getPartyId();
    const members = partyId ? this.parties.getParty(partyId)?.members : undefined;
    const names = members?.map(m => m.username) ?? [username];
    return Math.max(0, ...names.map(name => this.sessions.get(name)?.getLevel() ?? 0));
  }

  /** A win still in its kill beat is shared among the roster that fought it. */
  private settleBeforeRosterChange(username: string): void {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (partyId) this.partyBattles.settlePendingResult(partyId);
  }

  /** Who a player's departure from their current party concerns. Read it before they leave. */
  partyDeparture(username: string): PartyDeparture | null {
    const partyId = this.sessions.get(username)?.getPartyId();
    const members = partyId ? this.parties.getParty(partyId)?.members : undefined;
    if (!partyId || !members) return null;
    const others = members.filter(m => m.username !== username).map(m => m.username);
    if (others.length === 0) return null;
    return { partyId, others, wasOwner: members.find(m => m.username === username)?.role === 'owner' };
  }

  /** Tell the members left behind that a player has gone, and who owns the party now if that changed. */
  announcePartyDeparture(username: string, { partyId, others, wasOwner }: PartyDeparture): void {
    this.notePartied(username, others);
    this.broadcastPartyEvent(partyId, username, 'You left your old party.', `${username} left the party.`);
    const newOwner = wasOwner ? this.parties.getParty(partyId)?.members.find(m => m.role === 'owner') : undefined;
    if (newOwner) {
      this.broadcastPartyEvent(partyId, newOwner.username, 'You became the new party owner.', `${newOwner.username} became the new party owner.`);
      this.notify.notify(newOwner.username, 'party_ownership_transferred', {
        title: 'Party ownership',
        body: 'You became the new party owner.',
        payload: {},
      });
    }
    for (const member of others) {
      this.sendStateToPlayer(member);
      this.notify.notify(member, 'party_member_left', {
        title: 'Party',
        body: `${username} left your party.`,
        payload: { leftUsername: username },
      });
    }
  }

  /** Invite `target` to the player's party, from anywhere. Returns why it was refused, or null. */
  inviteToParty(username: string, target: string, requested = false, byLink = false): string | null {
    if (!this.sessions.has(target) && !this.away.has(target)) return 'Player not found';
    const result = this.parties.inviteToParty(username, target, this.partyIdOf, (a, b) => this.invitePolicy(a, b), Date.now(), requested, byLink);
    if (result !== true) return result;
    const partyId = this.partyIdOf(username);
    if (partyId) this.afterInvite(username, target, partyId, requested, byLink);
    return null;
  }

  /** Never across a block, nor before the target has a character. */
  invitePolicy(inviter: string, target: string): true | string {
    if (this.away.has(target)) return awayRefusal(target);
    if (this.isTradeBlocked(inviter, target)) return INVITE_REFUSED;
    return this.sessions.get(target)?.hasCharacter() ? true : INVITE_REFUSED;
  }

  /** Joining happens in the party's room: a joiner from elsewhere travels there first. */
  joinPolicy(username: string, partyId: string): true | string {
    const from = this.partyIdOf(username);
    if (!this.partyBattles.fitsInHallOf(username, partyId)) return IN_GUILD_HALL;
    if (!from || !this.partyBattles.canJoinHere(username, from, partyId)) return 'You need to reach the party\'s room to join it.';
    return this.hasSeatFor(username, partyId) ? true : 'The free places in that party are for its dungeon group.';
  }

  /** Whether the party has a place that isn't kept for its dungeon group. Always true without such a group. */
  private hasSeatFor(username: string | undefined, partyId: string): boolean {
    const held = this.dungeonFinder.seatsHeld(partyId, username);
    const party = this.parties.getParty(partyId);
    return held === 0 || !party || party.members.length + (party.henchmen?.length ?? 0) + held < MAX_PARTY_SIZE;
  }

  private hasSeatBeyondGroup(username: string): boolean {
    const partyId = this.partyIdOf(username);
    return !partyId || this.hasSeatFor(undefined, partyId);
  }

  areMutualFriends(a: string, b: string): boolean {
    return this.friends.areMutualFriends(a, b) && this.friends.areMutualFriends(b, a);
  }

  /** Decline a party invite, stopping any trip to answer it. Returns why it was refused, or null. */
  declinePartyInvite(username: string, partyId: string): string | null {
    const invite = this.parties.getPendingInvites(username).find(i => i.partyId === partyId);
    if (invite?.accepted) this.endTrip(username, null, { keepInvite: true, stop: true });
    this.settleFriendInvite(username, partyId);
    const result = this.parties.declineInvite(username, partyId);
    this.sendStateToPlayer(username);
    if (result !== true) return result;
    this.sendStateToPartyMembers(partyId);
    this.checkHeading(partyId);
    return null;
  }

  /** An owner or leader takes back an invite. It leaves the target's notifications too, and a trip to answer it stops. */
  revokePartyInvite(username: string, target: string): string | null {
    const invite = this.parties.revokeInvite(username, target, this.partyIdOf);
    if (typeof invite === 'string') return invite;
    this.settleFriendInvite(target, invite.partyId);
    if (this.trips.has(target)) {
      this.endTrip(target, `${invite.inviterUsername}'s party called off its invite, so you stopped.`, { keepInvite: false, stop: true });
    }
    this.removeNotices(target, n => n.eventKey === 'party_invite_received'
      && (n.payload?.partyId === invite.partyId || n.payload?.inviterUsername === invite.inviterUsername));
    this.dungeonFinder.noteRemoved(username, target, invite.partyId);
    this.sendStateToPlayer(target);
    this.sendStateToPartyMembers(invite.partyId);
    this.checkHeading(invite.partyId);
    return null;
  }

  /** Drop expired party invites and requests, telling everyone whose lists changed. */
  pruneExpiredInvites(now: number = Date.now()): void {
    for (const username of this.parties.pruneExpired(now)) this.sendStateToPlayer(username);
  }

  /**
   * Accept a party invite. In the party's room the player joins at once; from anywhere else they set off to the party
   * and join when they reach its room. Returns why it was refused, or null. See docs/architecture/social.md → Travelling to join.
   */
  acceptPartyInvite(username: string, partyId: string): string | null {
    const fromPartyId = this.partyIdOf(username);
    if (fromPartyId === partyId) return null;
    const invite = this.parties.getPendingInvites(username).find(i => i.partyId === partyId);
    if (!invite) return INVITE_NOT_FOUND;
    if (!fromPartyId) return INVITE_NO_LONGER_VALID;
    if (this.isTradeBlocked(username, invite.inviterUsername)) return INVITE_NO_LONGER_VALID;
    if (this.partyBattles.canJoinHere(username, fromPartyId, partyId) && !this.partyBattles.isInDungeonRun(partyId)) {
      return this.joinParty(username, partyId);
    }
    return this.startTrip(username, invite);
  }

  /** Stop travelling to the party whose invite the player accepted; the invite stays open. */
  stopPartyTrip(username: string): string | null {
    const invite = this.parties.getAcceptedInvite(username);
    if (!invite) return 'You aren\'t on your way to a party.';
    this.noteFriendStopped(username, invite.partyId);
    this.endTrip(username, null, { keepInvite: true, stop: true });
    return null;
  }

  /** The player gave their party an order of their own, which ends a trip to join another party and the party's way to a player. */
  noteOwnTravelOrder(username: string): void {
    this.endOwnTrip(username);
    const partyId = this.partyIdOf(username);
    const heading = partyId ? this.headings.get(partyId) : undefined;
    if (partyId && heading) this.endHeading(partyId, `The party stopped heading to ${heading.target}.`, false);
  }

  /** Follow, re-route or finish every trip and every party's way to a player; the movement hook covers most of this, this catches the rest. */
  tickPartyTrips(): void {
    this.settleGuildHalls();
    for (const username of [...this.trips.keys()]) this.checkTrip(username);
    for (const partyId of [...this.headings.keys()]) this.checkHeading(partyId);
    this.dungeonFinder.tick();
  }

  // --- Dungeon finder. See docs/architecture/social.md → Dungeon finder ---

  joinDungeonFinder(username: string, dungeonIds: readonly string[], minSize?: number): string | null {
    if (!this.dungeonFinderLimits.allows(username)) return DUNGEON_FINDER_LIMIT_REFUSAL;
    const refused = this.dungeonFinder.join(username, dungeonIds, minSize);
    if (!refused) this.dungeonFinderLimits.take(username);
    return refused;
  }

  leaveDungeonFinder(username: string): string | null {
    return this.dungeonFinder.leave(username);
  }

  answerDungeonOffer(username: string, groupId: string, accept: boolean): string | null {
    return this.asDungeonGroup(username, () => this.dungeonFinder.answer(username, groupId, accept));
  }

  readyDungeonGroup(username: string, groupId: string, ready: boolean): string | null {
    return this.asDungeonGroup(username, () => this.dungeonFinder.setReady(username, groupId, ready));
  }

  private asDungeonGroup(username: string, act: () => string | null): string | null {
    if (!this.dungeonGroupLimits.allows(username)) return DUNGEON_GROUP_LIMIT_REFUSAL;
    this.dungeonGroupLimits.take(username);
    return act();
  }

  private finderWorld(): FinderWorld {
    const membersOf = (partyId: string): string[] => this.parties.getParty(partyId)?.members.map(m => m.username) ?? [];
    return {
      dungeon: dungeonId => this.content.getDungeon(dungeonId),
      partyOf: username => {
        const id = this.partyIdOf(username);
        return id ? { id, members: membersOf(id) } : null;
      },
      membersOf,
      player: username => {
        const session = this.sessions.get(username);
        const className = session?.getClassName();
        return session && className ? { username, className, level: session.getLevel() } : null;
      },
      isOnline: username => this.playerConnections.has(username),
      isPresent: username => this.hasVisibleSocket(username),
      isBlocked: (a, b) => this.isTradeBlocked(a, b),
      canLead: username => {
        const partyId = this.partyIdOf(username);
        return !!partyId && this.parties.canAnswerRequests(username, partyId);
      },
      isInDungeon: partyId => this.partyBattles.isInDungeonRun(partyId),
      isAtEntrance: (partyId, dungeonId) => this.partyBattles.isAtEntrance(partyId, dungeonId),
      isAtRoom: (username, roomId) => {
        const partyId = this.partyIdOf(username);
        return !!partyId && this.partyBattles.getTile(partyId)?.id === roomId;
      },
      hasFoundEntrance: (username, dungeonId) => this.foundEntrances(username, dungeonId).length > 0,
      entrancesFor: (username, dungeonId) => this.dungeonEntrancesFor(username, dungeonId),
      hasInvite: (username, partyId) => this.parties.getPendingInvites(username).some(invite => invite.partyId === partyId),
      gather: gathering => this.gatherDungeonGroup(gathering),
      withdrawInvite: (username, partyId) => this.withdrawFinderInvite(username, partyId),
      leaveParty: username => { this.leaveParty(username); },
      entryProblem: (partyId, dungeonId) => this.partyBattles.dungeonEntryProblem(partyId, dungeonId),
      enter: (partyId, dungeonId) => {
        const result = this.partyBattles.enterDungeon(partyId, dungeonId);
        return result.success ? null : result.error;
      },
      tell: (username, line) => this.sessions.get(username)?.addLogEntry(line, 'move'),
      notify: (username, eventKey, body, groupId, expiresAt) => {
        const title = eventKey === 'dungeon_group_found' ? 'Dungeon group found' : 'Are you ready?';
        this.notify.notify(username, eventKey, { title, body, payload: { groupId }, expiresAt });
      },
      clearNotices: (username, groupId) => this.removeNotices(username, n => n.payload?.groupId === groupId),
      changed: username => this.sendStateToPlayer(username),
    };
  }

  /** Returns why the player can't read the board, or what is on it. */
  buildInnBoard(username: string): ServerInnBoardMessage | string {
    return this.isAtInn(username) ? { type: 'inn_board', ...innBoard(this.innWorld(), username) } : NOT_AT_INN;
  }

  /** Returns why it was refused, or null. */
  postInnNotice(username: string, aims: readonly InnAim[]): string | null {
    const session = this.sessions.get(username);
    const partyId = this.partyIdOf(username);
    if (!session || !partyId || !this.isAtInn(username)) return NOT_AT_INN;
    if (!this.parties.canAnswerRequests(username, partyId)) return 'Only your party\'s owner or leaders can put up its notice.';
    session.postInnNotice(aims);
    this.sendStateToPlayer(username);
    return null;
  }

  removeInnNotice(username: string): void {
    this.sessions.get(username)?.clearInnNotice();
    this.sendStateToPlayer(username);
  }

  private isAtInn(username: string): boolean {
    const roomId = this.sessions.get(username)?.hasCharacter() ? this.overworldRoomOf(username) : undefined;
    return !!roomId && innRoomIds(this.content).has(roomId);
  }

  /** The room their party stands in. Undefined in a dungeon. */
  private overworldRoomOf(username: string): string | undefined {
    const partyId = this.partyIdOf(username);
    return partyId && !this.partyBattles.isInDungeonRun(partyId) ? this.partyBattles.getTile(partyId)?.id : undefined;
  }

  private innWorld(): InnWorld {
    const tags = this.guilds.tagsByMember();
    return {
      notices: () => [...this.sessions].flatMap(([name, session]): [string, InnNotice][] => {
        const notice = session.hasCharacter() ? session.getInnNotice() : undefined;
        return notice ? [[name, notice]] : [];
      }),
      partyOf: name => {
        const id = this.partyIdOf(name);
        const party = id ? this.parties.getParty(id) : undefined;
        return party ? {
          id: party.id,
          members: party.members.map(m => m.username),
          seatsTaken: (party.henchmen?.length ?? 0) + this.dungeonFinder.seatsHeld(party.id),
          inDungeon: this.partyBattles.isInDungeonRun(party.id),
          isCommitted: this.isPartyCommitted(party.id),
        } : null;
      },
      canInvite: name => {
        const partyId = this.partyIdOf(name);
        return !!partyId && this.parties.canAnswerRequests(name, partyId);
      },
      player: name => {
        const session = this.sessions.get(name);
        const className = session?.getClassName();
        const guildTag = tags.get(name);
        return { ...(className ? { className } : {}), level: session?.getLevel() ?? 1, ...(guildTag ? { guildTag } : {}) };
      },
      isBlocked: (a, b) => this.isTradeBlocked(a, b),
      takesAnyInvite: name => this.wantsParty(name),
      letsJoinAtOnce: (partyId, asker) => !this.isPartyCommitted(partyId) && this.requestAnswerers(partyId)
        .some(name => !!this.sessions.get(name)?.getPartyAutoAccept().requests.everyone && !this.isTradeBlocked(name, asker)),
    };
  }

  private foundEntrances(username: string, dungeonId: string): WorldTileDefinition[] {
    const session = this.sessions.get(username);
    if (!session || !this.content.getDungeon(dungeonId)) return [];
    return this.content.getWorld().tiles.filter(tile => tile.dungeonId === dungeonId && !isGuildHall(this.content, tile) && session.isTileIdUnlocked(tile.id));
  }

  private dungeonEntrancesFor(username: string, dungeonId: string): string[] | string {
    const partyId = this.partyIdOf(username);
    const found = this.foundEntrances(username, dungeonId);
    const dungeon = this.content.getDungeon(dungeonId);
    if (!partyId || !dungeon) return 'That dungeon isn\'t there any more.';

    const { minPartySize: _min, maxPartySize: _max, minDistinctClasses: _fewest, maxDistinctClasses: _most, ...ownRules } = dungeon.entryRequirements ?? {};
    const problem = this.partyBattles.dungeonRulesProblem({ ...dungeon, entryRequirements: ownRules }, [username]);
    if (problem) return problem;

    const failures = found.map(tile => this.partyBattles.roomTripFailure(username, partyId, tile.id));
    const reachable = found.filter((_, i) => failures[i] === null).map(tile => tile.id);
    if (reachable.length > 0) return reachable;
    const gate = failures.find(failure => failure !== 'unreachable');
    return `${username} can't get to the entrance of ${dungeon.name} from here.${gate ? ` ${gate.reason}` : ''}`;
  }

  /** The host party loses its hires and heads for the entrance; the guests set off to join it there. */
  private gatherDungeonGroup({ dungeon, hostPartyId, guests, roomId }: FinderGathering): void {
    const host = this.parties.getParty(hostPartyId)?.members.find(m => m.role === 'owner')?.username;
    if (!host) return;
    this.settleBeforeRosterChange(host);
    if (this.parties.dismissAllHenchmen(hostPartyId).length > 0) this.partyBattles.henchmenChanged(hostPartyId);
    this.noteOwnTravelOrder(host);
    if (this.partyBattles.getTile(hostPartyId)?.id !== roomId) this.partyBattles.handleMoveToRoom(hostPartyId, roomId, ROUTE_WARNING_KINDS, { throughFog: true });
    this.logToParty(hostPartyId, `Your dungeon group meets at the entrance to ${dungeon.name}.`);
    for (const guest of guests) {
      const invited = this.parties.inviteToParty(host, guest, this.partyIdOf, (a, b) => this.invitePolicy(a, b), Date.now(), false, false, true);
      if (invited !== true) {
        this.dungeonFinder.callOff(hostPartyId, `Your dungeon group is over. ${invited}`);
        break;
      }
      const refused = this.acceptPartyInvite(guest, hostPartyId);
      if (refused) this.sessions.get(guest)?.addLogEntry(refused, 'move');
    }
    this.sendStateToPartyMembers(hostPartyId);
  }

  private withdrawFinderInvite(username: string, partyId: string): void {
    if (this.trips.get(username)?.partyId === partyId) this.endTrip(username, null, { keepInvite: false, stop: true });
    else if (this.parties.getPendingInvites(username).some(invite => invite.partyId === partyId)) this.parties.declineInvite(username, partyId);
    this.sendStateToPlayer(username);
    this.sendStateToPartyMembers(partyId);
  }

  /** The room a player heads for to join a party: where it stands, or where their dungeon group meets. */
  private joiningRoom(username: string, partyId: string): string | undefined {
    return this.dungeonFinder.meetingRoom(username, partyId) ?? this.partyBattles.getTile(partyId)?.id;
  }

  private joiningFailure(username: string, fromPartyId: string, partyId: string): TripFailure | null {
    const meetingRoom = this.dungeonFinder.meetingRoom(username, partyId);
    if (meetingRoom) return this.partyBattles.roomTripFailure(username, fromPartyId, meetingRoom, { throughFog: true });
    return this.partyBattles.tripFailure(username, fromPartyId, partyId);
  }

  /**
   * Send the player's party to `target`'s room, following them until it gets there, then stop. With `pickUp` the target
   * holds an invite from the party and joins on arrival when they asked to, or their rules say yes. A route with a
   * warning not in `accept` changes nothing and asks first. See docs/architecture/social.md → Going to a player.
   */
  goToPlayer(username: string, target: string, opts: { pickUp?: boolean; accept?: readonly unknown[] } = {}, now = Date.now()): GoToPlayerResult {
    const pickUp = opts.pickUp === true;
    const refusal = this.goToRefusal(username, target, pickUp);
    if (refusal) return { ok: false, refusal };
    const session = this.sessions.get(username);
    const partyId = this.partyIdOf(username);
    const targetPartyId = this.partyIdOf(target);
    if (!session || !partyId || !targetPartyId) return { ok: false, refusal: GO_TO_REFUSED };
    if (this.partyBattles.isSameRoom(partyId, targetPartyId)) {
      if (pickUp && this.pickUpHere(partyId, target)) return { ok: true };
      return { ok: false, refusal: pickUp ? `${target} is in your room: they join once they accept your invite.` : 'You\'re already in their room.' };
    }
    if (!this.partyBattles.reachesHallOf(partyId, targetPartyId)) return { ok: false, refusal: IN_GUILD_HALL };
    const last = this.lastRouteMoveAt.get(session);
    if (last !== undefined && now - last < ROUTE_MOVE_GAP_MS) return { ok: false, refusal: moveRefusalText('too_soon') };
    this.lastRouteMoveAt.set(session, now);

    const accept = ROUTE_WARNING_KINDS.filter(kind => opts.accept?.includes(kind));
    const targetTileId = this.partyBattles.getTile(targetPartyId)?.id ?? '';
    const result = this.partyBattles.travelToParty(partyId, targetPartyId, accept);
    if (!result.success) {
      if ('confirm' in result) return { ok: false, confirm: result.confirm, tileId: targetTileId };
      if (result.blocked) return { ok: false, refusal: `You can't reach ${target} yet: ${result.blocked.reason}` };
      return { ok: false, refusal: `You can't find a way to ${target} from here.` };
    }

    this.endOwnTrip(username);
    const previous = this.headings.get(partyId);
    this.headings.set(partyId, { target, orderedBy: username, pickUp, accept, targetTileId });
    if (previous?.pickUp && previous.target !== target) this.sendStateToPlayer(previous.target);
    this.logToParty(partyId, pickUp ? `The party sets off to pick up ${target}.` : `The party sets off for ${target}'s room.`);
    this.sendStateToPartyMembers(partyId);
    if (pickUp) {
      this.getSessionByUsername(target)?.addLogEntry(`${username}'s party set off to pick you up.`, 'move');
      this.sendStateToPlayer(target);
    }
    return { ok: true };
  }

  /** Say yes to a request to join and go and get the requester, unless saying yes already brought them in. */
  acceptJoinRequestAndPickUp(username: string, requester: string, accept: readonly unknown[] = []): GoToPlayerResult {
    if (this.parties.getJoinRequestBy(requester) && !this.wouldComeOnYes(requester)) return { ok: false, refusal: PICK_UP_NOT_YET };
    const refused = this.acceptJoinRequest(username, requester);
    if (refused) return { ok: false, refusal: refused };
    if (this.partyIdOf(requester) === this.partyIdOf(username)) return { ok: true };
    return this.goToPlayer(username, requester, { pickUp: true, accept });
  }

  /** Whether the viewer could send their party to `target`, for the profile; undefined when the question makes no sense. */
  goToView(username: string, target: string): { blocked?: string; heading?: true } | undefined {
    const session = this.sessions.get(username);
    const partyId = this.partyIdOf(username);
    if (!session || !partyId || username === target || this.partyIdOf(target) === partyId) return undefined;
    if (this.headings.get(partyId)?.target === target) return { heading: true };
    const targetPartyId = this.partyIdOf(target);
    if (targetPartyId && this.partyBattles.isSameRoom(partyId, targetPartyId)) return { blocked: 'You\'re in their room.' };
    if (!takeToken(this.lockInspectBudget, session, Date.now(), LOCK_INSPECT_BURST, LOCK_INSPECT_GAP_MS)) return {};
    const kept = this.goToChecks.get(session);
    const checks = kept && kept.size < GO_TO_CHECKS_KEPT ? kept : new Map<string, TripCheck>();
    const blocked = this.goToBlocked(username, target, false, checks, checks);
    this.goToChecks.set(session, checks);
    return blocked ? { blocked } : {};
  }

  /** Ask `target`'s party for an invite, replacing any request the player had open. Returns why it was refused, or null. */
  requestPartyJoin(username: string, target: string): string | null {
    if (username === target) return JOIN_REQUEST_REFUSED;
    if (this.away.has(target)) return awayRefusal(target);
    if (!this.sessions.get(target)?.hasCharacter() || this.isTradeBlocked(username, target)) return JOIN_REQUEST_REFUSED;
    if (!this.joinRequestLimits.allows(username)) return JOIN_REQUEST_LIMIT_REFUSAL;
    const result = this.parties.requestToJoin(username, target, this.partyIdOf);
    if (typeof result === 'string') return result;
    this.joinRequestLimits.take(username);
    if (result.replaced) this.closeJoinRequest(result.replaced);

    const { request } = result;
    this.sendStateToPlayer(username);
    if (this.autoAcceptRequest(request)) return null;
    for (const answerer of this.requestAnswerers(request.partyId)) {
      if (this.isTradeBlocked(answerer, username)) continue;
      this.sendStateToPlayer(answerer);
      this.notify.notify(answerer, 'party_join_request', {
        title: 'Party',
        body: `${username} asked to join your party.`,
        payload: { requesterUsername: username, partyId: request.partyId },
      }, { dedupeKey: username, withinMs: PARTY_INVITE_NOTICE_WINDOW_MS });
    }
    return null;
  }

  /** Close the player's own request; it leaves the party's notifications. */
  withdrawJoinRequest(username: string): string | null {
    const request = this.parties.getJoinRequestBy(username);
    if (!request) return JOIN_REQUEST_NOT_FOUND;
    this.closeJoinRequest(request);
    this.sendStateToPlayer(username);
    return null;
  }

  /** An owner or leader says yes: the requester gets an invite, and sets off at once when nothing would be lost. */
  acceptJoinRequest(username: string, requester: string): string | null {
    const partyId = this.partyIdOf(username);
    const request = this.parties.getJoinRequestBy(requester);
    if (!partyId || !request || request.partyId !== partyId || this.isTradeBlocked(username, requester)) return JOIN_REQUEST_NOT_FOUND;
    if (!this.parties.canAnswerRequests(username, partyId)) return 'Only owners and leaders can answer requests to join.';

    if (this.parties.markInviteRequested(requester, partyId)) {
      this.afterInvite(username, requester, partyId, true);
    } else {
      const refused = this.inviteToParty(username, requester, true);
      if (refused) return refused;
    }
    this.parties.removeJoinRequest(requester);
    this.sendStateToPartyMembers(partyId);
    return null;
  }

  declineJoinRequest(username: string, requester: string): string | null {
    const partyId = this.partyIdOf(username);
    const request = this.parties.getJoinRequestBy(requester);
    if (!partyId || !request || request.partyId !== partyId) return JOIN_REQUEST_NOT_FOUND;
    if (!this.parties.canAnswerRequests(username, partyId)) return 'Only owners and leaders can answer requests to join.';
    this.parties.removeJoinRequest(requester);
    this.sendStateToPlayer(requester);
    this.sendStateToPartyMembers(partyId);
    return null;
  }

  /** Save the player's auto-accept rules, then apply them to what is already waiting. */
  setPartyAutoAccept(username: string, value: unknown): void {
    const session = this.sessions.get(username);
    if (!session) return;
    session.setPartyAutoAccept(value);
    for (const invite of this.parties.getPendingInvites(username)) {
      if (this.autoAcceptInvite(username, invite.partyId)) break;
    }
    const partyId = session.getPartyId();
    if (partyId && this.parties.canAnswerRequests(username, partyId)) {
      for (const request of this.parties.getJoinRequests(partyId)) this.autoAcceptRequest(request);
    }
    this.sendStateToPlayer(username);
  }

  /** The fight under way keeps the roster it began with, so the bonus starts or stops with the next one. */
  setMentor(username: string, enabled: boolean): string | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    const refusal = session.setMentor(enabled);
    if (refusal) return refusal;
    this.rosters.invalidate();
    const partyId = session.getPartyId();
    if (partyId) this.sendStateToPartyMembers(partyId);
    else this.sendStateToPlayer(username);
    return null;
  }

  /** 'waiting': they have no session now, and get it with their next one. `cosmeticGrants.flush` says when that is on disk. */
  grantCosmetic(username: string, cosmeticId: string): 'granted' | 'owned' | 'waiting' | 'unknown' {
    const account = this.accountStore.findByUsername(username);
    if (!account?.username || !this.content.getCosmetic(cosmeticId)) return 'unknown';
    const session = this.suspending.has(account.username) ? undefined : this.sessions.get(account.username);
    if (!session) {
      this.cosmeticGrants.add(account.username, cosmeticId);
      return 'waiting';
    }
    if (!session.grantCosmetic(cosmeticId)) return 'owned';
    this.sendStateToPlayer(account.username);
    return 'granted';
  }

  private giveWaitingCosmetics(session: PlayerSession): void {
    for (const id of this.cosmeticGrants.take(session.username)) session.grantCosmetic(id);
  }

  setCosmetics(username: string, change: Omit<ClientSetCosmeticsMessage, 'type'>): string | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    const refusal = session.setCosmetics(change);
    if (refusal) return refusal;
    this.rosters.invalidate();
    const partyId = session.getPartyId();
    if (partyId) this.sendStateToPartyMembers(partyId);
    else this.sendStateToPlayer(username);
    return null;
  }

  setVictoryPose(username: string, emoteId: string | null): string | null {
    const refusal = this.sessions.get(username)?.setVictoryPose(emoteId) ?? null;
    if (!refusal) this.sendStateToPlayer(username);
    return refusal;
  }

  private readonly partyIdOf = (username: string): string | null => this.sessions.get(username)?.getPartyId() ?? null;

  private afterInvite(inviter: string, target: string, partyId: string, requested: boolean, byLink = false): void {
    this.sendStateToPartyMembers(partyId);
    this.sendStateToPlayer(target);
    const auto = this.autoAcceptInvite(target, partyId, requested);
    const trip = this.parties.getAcceptedInvite(target)?.partyId === partyId;
    const asked = requested && !byLink;
    let body = asked ? `${inviter} accepted your request to join their party.` : `${inviter} invited you to their party.`;
    if (auto && trip) body = asked ? `${inviter} said yes, so you set off to join their party.` : `${inviter} invited you, so you set off to join their party.`;
    else if (auto) body = `You joined ${inviter}'s party.`;
    this.notify.notify(target, 'party_invite_received', {
      title: 'Party invite',
      body,
      payload: { inviterUsername: inviter, partyId },
    }, auto || requested ? undefined : { dedupeKey: inviter, withinMs: PARTY_INVITE_NOTICE_WINDOW_MS });
  }

  /** Accept an invite on the target's behalf when their rules say so, or they asked for it, and nothing would be lost. */
  private autoAcceptInvite(target: string, partyId: string, requested = false): boolean {
    const invite = this.parties.getPendingInvites(target).find(i => i.partyId === partyId);
    if (!invite || !this.wouldAutoAccept(target, invite, requested)) return false;
    return this.acceptPartyInvite(target, partyId) === null;
  }

  private wouldAutoAccept(target: string, invite: Pick<PartyInvite, 'inviterUsername' | 'requested' | 'accepted'>, requested = false): boolean {
    const session = this.sessions.get(target);
    if (!session || invite.accepted || this.parties.getAcceptedInvite(target)) return false;
    if (!requested && !invite.requested) {
      const rule = session.getPartyAutoAccept().invites;
      if (!autoAcceptMatches(rule, invite.inviterUsername, this.autoAcceptFacts(target, invite.inviterUsername))) return false;
    }
    return this.isFreeToGo(target);
  }

  /** A requester told yes takes the invite on the spot. */
  private wouldComeOnYes(requester: string): boolean {
    return this.wouldAutoAccept(requester, { inviterUsername: '', requested: true });
  }

  /** `target` joins the moment the party reaches them: already on their way to it, or they'd take its invite on the spot. */
  private joinsOnArrival(target: string, partyId: string): boolean {
    if (this.trips.get(target)?.partyId === partyId) return true;
    const invite = this.parties.getPendingInvites(target).find(i => i.partyId === partyId);
    return !!invite && this.wouldAutoAccept(target, invite);
  }

  /** The first owner or leader whose rules take this requester answers yes for the party. */
  private autoAcceptRequest(request: PartyJoinRequest): boolean {
    if (this.isPartyCommitted(request.partyId)) return false;
    for (const answerer of this.requestAnswerers(request.partyId)) {
      const rule = this.sessions.get(answerer)?.getPartyAutoAccept().requests;
      if (!rule || !autoAcceptMatches(rule, request.requesterUsername, this.autoAcceptFacts(answerer, request.requesterUsername))) continue;
      if (this.acceptJoinRequest(answerer, request.requesterUsername) === null) return true;
    }
    return false;
  }

  private autoAcceptFacts(username: string, other: string): AutoAcceptFacts {
    const guild = this.guilds.getPlayerGuild(username)?.info.id;
    return {
      isFriend: this.areMutualFriends(username, other),
      isGuildmate: !!guild && this.guilds.getPlayerGuild(other)?.info.id === guild,
    };
  }

  /** No other player in their party, no dungeon group and no dungeon run to end: leaving costs nothing but hires. */
  private isFreeToGo(username: string): boolean {
    if (this.dungeonFinder.isCommitted(username)) return false;
    const partyId = this.partyIdOf(username);
    if (!partyId) return true;
    if (this.partyBattles.isInDungeonRun(partyId)) return false;
    return (this.parties.getParty(partyId)?.members.length ?? 1) <= 1;
  }

  /** Someone in it has a dungeon group to answer or to meet. */
  private isPartyCommitted(partyId: string): boolean {
    return !!this.parties.getParty(partyId)?.members.some(m => this.dungeonFinder.isCommitted(m.username));
  }

  private requestAnswerers(partyId: string): string[] {
    return (this.parties.getParty(partyId)?.members ?? [])
      .filter(m => this.parties.canAnswerRequests(m.username, partyId))
      .map(m => m.username);
  }

  private closeJoinRequest(request: PartyJoinRequest): void {
    if (this.parties.getJoinRequestBy(request.requesterUsername)?.partyId === request.partyId) {
      this.parties.removeJoinRequest(request.requesterUsername);
    }
    for (const m of this.parties.getParty(request.partyId)?.members ?? []) {
      this.removeNotices(m.username, n => n.eventKey === 'party_join_request'
        && n.payload?.requesterUsername === request.requesterUsername && n.payload?.partyId === request.partyId);
    }
    this.sendStateToPartyMembers(request.partyId);
  }

  private removeNotices(username: string, matches: (entry: NotificationEntry) => boolean): void {
    for (const entry of this.notifications.getInbox(username).filter(matches)) this.notifications.removeEntry(username, entry.id);
  }

  private sendStateToPartyMembers(partyId: string): void {
    for (const m of this.parties.getParty(partyId)?.members ?? []) this.sendStateToPlayer(m.username);
  }

  /** Leave whatever would hold the player back, then head for the inviting party. */
  private startTrip(username: string, invite: PartyInvite): string | null {
    const fromPartyId = this.partyIdOf(username);
    if (!fromPartyId) return INVITE_NO_LONGER_VALID;
    const failure = this.joiningFailure(username, fromPartyId, invite.partyId);
    if (failure === 'guild_hall') return IN_GUILD_HALL;
    if (failure === 'unreachable') return `You can't find a way to ${invite.inviterUsername}'s party from here.`;
    if (failure) return `You can't reach ${invite.inviterUsername}'s party yet: ${failure.reason}`;

    const previous = this.trips.get(username);
    if (previous && previous.partyId !== invite.partyId) {
      this.noteFriendStopped(username, previous.partyId);
      this.sendStateToPartyMembers(previous.partyId);
    }
    this.trips.delete(username);
    if ((this.parties.getParty(fromPartyId)?.members.length ?? 1) > 1) {
      this.leaveParty(username);
    } else {
      this.partyBattles.leaveDungeon(fromPartyId);
    }
    this.parties.setInviteAccepted(username, invite.partyId, true);
    this.trips.set(username, { partyId: invite.partyId, inviter: invite.inviterUsername, targetTileId: '' });

    const refused = this.routeTrip(username);
    if (refused) {
      this.endTrip(username, null, { keepInvite: true, stop: true });
      return refused;
    }
    this.getSessionByUsername(username)?.addLogEntry(`You set off to join ${invite.inviterUsername}'s party.`, 'move');
    this.broadcastPartyEvent(invite.partyId, username, `You set off to join ${invite.inviterUsername}'s party.`, `${username} is on the way to join the party.`);
    this.sendStateToPlayer(username);
    this.sendStateToPartyMembers(invite.partyId);
    return null;
  }

  /** Point the traveller's party at the room the party they are joining stands in. Returns why it can't go, or null. */
  private routeTrip(username: string): string | null {
    const trip = this.trips.get(username);
    const fromPartyId = this.partyIdOf(username);
    const targetTileId = trip ? this.joiningRoom(username, trip.partyId) : undefined;
    if (!trip || !fromPartyId || !targetTileId) return INVITE_NO_LONGER_VALID;
    trip.targetTileId = targetTileId;
    if (this.partyBattles.canJoinHere(username, fromPartyId, trip.partyId) || this.partyBattles.getTile(fromPartyId)?.id === targetTileId) return null;
    const result = this.partyBattles.handleMoveToRoom(fromPartyId, targetTileId, ROUTE_WARNING_KINDS, { throughFog: true });
    if (result.success) return null;
    if ('blocked' in result && result.blocked) return `You can't reach ${trip.inviter}'s party yet: ${result.blocked.reason}`;
    return `You can't find a way to ${trip.inviter}'s party from here.`;
  }

  /** Join on arrival; otherwise follow a party that moved, and give up when the way there stopped. */
  private checkTrip(username: string): void {
    const trip = this.trips.get(username);
    if (!trip) return;
    const fromPartyId = this.partyIdOf(username);
    const invite = this.parties.getAcceptedInvite(username);
    if (!fromPartyId || !invite || invite.partyId !== trip.partyId || this.isTradeBlocked(username, invite.inviterUsername)) {
      this.endTrip(username, `${trip.inviter}'s invite ended, so you stopped.`, { keepInvite: false, stop: true });
      return;
    }
    if (this.partyBattles.canJoinHere(username, fromPartyId, trip.partyId)) {
      if (this.partyBattles.isInDungeonRun(trip.partyId)) return;
      const refused = this.joinParty(username, trip.partyId);
      if (refused) this.endTrip(username, `You reached ${trip.inviter}'s party but couldn't join: ${refused}`, { keepInvite: true, stop: false });
      return;
    }
    if (!this.partyBattles.fitsInHallOf(username, trip.partyId) && !this.dungeonFinder.meetingRoom(username, trip.partyId)) {
      this.endTrip(username, `${trip.inviter}'s party is in its guild hall, so you stopped. Their invite is still open.`, { keepInvite: true, stop: true });
      return;
    }
    const targetTileId = this.joiningRoom(username, trip.partyId);
    if (targetTileId !== trip.targetTileId) {
      const refused = this.routeTrip(username);
      if (refused) this.endTrip(username, `${refused} Their invite is still open.`, { keepInvite: true, stop: true });
      return;
    }
    if (this.partyBattles.getTile(fromPartyId)?.id === targetTileId) return;
    if (!this.partyBattles.getDestinationId(fromPartyId)) {
      this.endTrip(username, `Your party stopped on the way to ${trip.inviter}'s party. Their invite is still open.`, { keepInvite: true, stop: false });
    }
  }

  private endTrip(username: string, line: string | null, opts: { keepInvite: boolean; stop: boolean }): void {
    const trip = this.trips.get(username);
    this.trips.delete(username);
    const invite = this.parties.getAcceptedInvite(username);
    if (invite && opts.keepInvite) this.parties.setInviteAccepted(username, invite.partyId, false);
    else if (invite) this.parties.declineInvite(username, invite.partyId);
    const fromPartyId = this.partyIdOf(username);
    if (opts.stop && fromPartyId) this.partyBattles.stopTravel(fromPartyId);
    if (line) this.getSessionByUsername(username)?.addLogEntry(line, 'move');
    this.sendStateToPlayer(username);
    if (trip) this.sendStateToPartyMembers(trip.partyId);
  }

  private endOwnTrip(username: string): void {
    const trip = this.trips.get(username);
    if (!trip) return;
    this.noteFriendStopped(username, trip.partyId);
    this.endTrip(username, `You stopped heading to ${trip.inviter}'s party. Their invite is still open.`, { keepInvite: true, stop: false });
  }

  /** Arrive, follow a target who moved, or give up when the way stopped. */
  private checkHeading(partyId: string): void {
    const heading = this.headings.get(partyId);
    if (!heading) return;
    if (!this.parties.getParty(partyId) || !this.partyBattles.getTile(partyId)) {
      this.headings.delete(partyId);
      return;
    }
    if (this.partyBattles.isInDungeonRun(partyId)) {
      this.endHeading(partyId, null, false);
      return;
    }
    const { target } = heading;
    const targetPartyId = this.partyIdOf(target);
    if (targetPartyId === partyId) {
      this.endHeading(partyId, null, true);
      return;
    }
    if (!targetPartyId || !this.partyBattles.getTile(targetPartyId) || this.isTradeBlocked(heading.orderedBy, target)
      || (!heading.pickUp && this.hidesFromFollowers(target, partyId))) {
      this.endHeading(partyId, `The party lost track of ${target} and stopped.`, true);
      return;
    }
    if (heading.pickUp && !this.parties.getPartyInvites(partyId).some(i => i.targetUsername === target)) {
      this.endHeading(partyId, `${target}'s invite ended, so the party stopped.`, true);
      return;
    }
    if (this.partyBattles.isSameRoom(partyId, targetPartyId)) {
      this.arriveAtPlayer(partyId, heading);
      return;
    }
    if (!this.partyBattles.reachesHallOf(partyId, targetPartyId)) {
      this.endHeading(partyId, `${target}'s party is in its guild hall, so the party stopped.`, true);
      return;
    }
    if (this.partyBattles.getTile(targetPartyId)?.id !== heading.targetTileId) {
      const refused = this.routeHeading(partyId, heading, targetPartyId);
      if (refused) this.endHeading(partyId, refused, true);
      return;
    }
    if (!this.partyBattles.getDestinationId(partyId)) {
      this.endHeading(partyId, `The party stopped on the way to ${target}.`, false);
    }
  }

  /** Point the party at the room its target stands in now. Returns why it can't go, or null. */
  private routeHeading(partyId: string, heading: PartyHeading, targetPartyId: string): string | null {
    heading.targetTileId = this.partyBattles.getTile(targetPartyId)?.id ?? '';
    const result = this.partyBattles.travelToParty(partyId, targetPartyId, heading.accept);
    if (result.success) return null;
    if ('confirm' in result) return `The way to ${heading.target} changed, so the party stopped. Send it again to see what's ahead.`;
    if (result.blocked) return `${heading.target} went where the party can't follow yet, so it stopped: ${result.blocked.reason}`;
    return `The party can't find a way to ${heading.target} from here, so it stopped.`;
  }

  /** In the target's room: stop there, and on a pick-up bring them in when they asked to come or their rules say yes. */
  private arriveAtPlayer(partyId: string, heading: PartyHeading): void {
    this.headings.delete(partyId);
    this.partyBattles.stopTravel(partyId);
    if (!heading.pickUp) {
      this.logToParty(partyId, `The party reached ${heading.target}'s room.`);
      this.sendStateToPartyMembers(partyId);
      return;
    }
    if (this.pickUpHere(partyId, heading.target)) return;
    this.logToParty(partyId, `The party reached ${heading.target}. They join once they accept your invite.`);
    this.sendStateToPartyMembers(partyId);
    this.sendStateToPlayer(heading.target);
    this.notify.notify(heading.target, 'party_invite_received', {
      title: 'Party invite',
      body: `${heading.orderedBy}'s party is in your room to pick you up. Accept their invite to join.`,
      payload: { inviterUsername: heading.orderedBy, partyId },
    });
  }

  /** `target` stands in the party's room: they join when they are already on their way to it, asked to, or their rules say yes. */
  private pickUpHere(partyId: string, target: string): boolean {
    if (this.trips.get(target)?.partyId === partyId) this.checkTrip(target);
    else this.autoAcceptInvite(target, partyId);
    return this.partyIdOf(target) === partyId;
  }

  private endHeading(partyId: string, line: string | null, stop: boolean): void {
    const heading = this.headings.get(partyId);
    if (!heading) return;
    this.headings.delete(partyId);
    if (stop) this.partyBattles.stopTravel(partyId);
    if (line) this.logToParty(partyId, line);
    this.sendStateToPartyMembers(partyId);
    if (heading.pickUp) this.sendStateToPlayer(heading.target);
  }

  private logToParty(partyId: string, line: string): void {
    for (const m of this.parties.getParty(partyId)?.members ?? []) this.getSessionByUsername(m.username)?.addLogEntry(line, 'move');
  }

  /** The player is in the party's room: join now. Returns why they can't, or null. */
  private joinParty(username: string, partyId: string): string | null {
    const oldPartyId = this.partyIdOf(username);
    const departure = this.partyDeparture(username);
    const result = this.parties.acceptInvite(
      username,
      partyId,
      this.partyIdOf,
      (u, id) => this.sessions.get(u)?.setPartyId(id),
      (u, id) => this.joinPolicy(u, id),
    );
    if (typeof result === 'string') return result;
    this.trips.delete(username);
    this.settleFriendInvite(username, partyId);
    this.sessions.get(username)?.clearInnNotice();

    this.handlePartyJoin(username, partyId, oldPartyId);
    this.notePartied(username, result.joined.members.map(m => m.username));
    this.broadcastPartyEvent(partyId, username, 'You joined the party.', `${username} joined the party.`);
    for (const m of result.joined.members) {
      this.sendStateToPlayer(m.username);
      if (m.username !== username) {
        this.notify.notify(m.username, 'party_member_joined', {
          title: 'Party',
          body: `${username} joined your party.`,
          payload: { joinedUsername: username },
        });
      }
    }
    // A joiner arrives mid-fight, and only full snapshots carry what the board and boss bar need.
    for (const ws of this.playerConnections.get(username) ?? []) this.sendCombatResync(ws);
    if (departure) this.announcePartyDeparture(username, departure);
    return null;
  }

  /** Movement hook: runs after the battle loop's own step has finished, since a join can tear down the mover's entry. */
  private onPartyMoved(members: ReadonlySet<string>): void {
    this.homes.checkVisits();
    this.hallFloors.repaint();
    if (this.trips.size === 0 && this.headings.size === 0) return;
    const moved = [...members];
    queueMicrotask(() => {
      for (const [username, trip] of [...this.trips]) {
        const targetMembers = this.parties.getParty(trip.partyId)?.members ?? [];
        if (moved.includes(username) || targetMembers.some(m => moved.includes(m.username))) this.checkTrip(username);
      }
      for (const [partyId, heading] of [...this.headings]) {
        const ownMembers = this.parties.getParty(partyId)?.members ?? [];
        if (moved.includes(heading.target) || ownMembers.some(m => moved.includes(m.username))) this.checkHeading(partyId);
      }
    });
  }

  /** Leave the party for a new solo one. Returns why it was refused, or null. */
  leaveParty(username: string): string | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    const partyId = session.getPartyId();
    if (partyId && this.parties.getParty(partyId)?.members.length === 1) return LONE_LEAVE_REFUSAL;
    const departure = this.partyDeparture(username);

    const result = this.parties.leaveParty(
      username,
      (u) => this.sessions.get(u)?.getPartyId() ?? null,
      (u, id) => this.sessions.get(u)?.setPartyId(id),
    );
    if (typeof result === 'string') return result;

    if (partyId) this.handlePartyLeave(username, partyId);
    else this.ensureParty(username);
    this.sendStateToPlayer(username);
    if (departure) this.announcePartyDeparture(username, departure);
    return null;
  }

  /** Kick a member into a new solo party. Returns why it was refused, or null. */
  kickPartyMember(username: string, target: string): string | null {
    const session = this.sessions.get(username);
    if (!session) return null;
    const partyId = session.getPartyId();
    const departure = this.partyDeparture(target);

    const result = this.parties.kickMember(
      username,
      target,
      (u) => this.sessions.get(u)?.getPartyId() ?? null,
      (u, id) => this.sessions.get(u)?.setPartyId(id),
    );
    if (typeof result === 'string') return result;

    if (departure) this.notePartied(target, departure.others);
    if (partyId) {
      this.broadcastPartyEvent(partyId, target, 'You were kicked from the party.', `${target} was kicked from the party.`);
      this.handlePartyLeave(target, partyId);
      for (const m of this.parties.getParty(partyId)?.members ?? []) this.sendStateToPlayer(m.username);
    } else {
      this.ensureParty(target);
      this.sendStateToPlayer(username);
    }
    this.sendStateToPlayer(target);
    this.notify.notify(target, 'party_kicked', {
      title: 'Party',
      body: 'You were removed from your party.',
      payload: {},
    });
    if (partyId) this.dungeonFinder.noteRemoved(username, target, partyId);
    return null;
  }

  /** Hand the party to another member. Their auto-retreat setting applies from now on, so any retreat under way is called off. */
  transferPartyOwnership(owner: string, target: string): true | string {
    const result = this.parties.transferOwnership(owner, target, (u) => this.sessions.get(u)?.getPartyId() ?? null);
    const partyId = this.sessions.get(owner)?.getPartyId();
    if (result === true && partyId) this.partyBattles.clearRetreatHold(partyId);
    if (result === true) this.settleGuildHalls();
    return result;
  }

  /** Handle a player joining a party (after accept invite). They are already in its room, so their fog stays as it is. */
  handlePartyJoin(username: string, partyId: string, oldPartyId: string | null): void {
    if (oldPartyId) this.partyBattles.removeMember(oldPartyId, username);
    this.partyBattles.addMember(partyId, username);
    this.outcomes?.event([username], 'party_joined');
    this.settleGuildHalls();
  }

  /** Handle a player leaving/being kicked from a party. Creates new solo party at current position. */
  handlePartyLeave(username: string, oldPartyId: string): void {
    this.outcomes?.event([username], 'party_left');
    // Capture the position + map BEFORE removeMember — if this was the last member, the
    // entry will be destroyed and we'd lose them (teleporting the player to start).
    const pos = this.partyBattles.getPosition(oldPartyId);
    const mapId = this.partyBattles.getMapId(oldPartyId) ?? this.content.getWorld().defaultMapId;

    // Remove from party battle
    this.partyBattles.removeMember(oldPartyId, username);

    let tile: import('@idle-party-rpg/shared').HexTile | null = null;
    if (pos) {
      const coord = offsetToCube(pos);
      tile = this.grids.get(mapId)?.getTile(coord) ?? null;
    }

    // Create new solo party at that position on the same map
    if (tile) {
      this.ensurePartyAtTile(username, tile, mapId);
    } else {
      this.ensureParty(username);
    }
    this.settleGuildHalls();
  }

  /**
   * Handle a dungeon entry request. The whole party enters together.
   * Returns an error string on failure, or null on success.
   */
  handleEnterDungeon(username: string, col: number, row: number, dungeonId: string): string | null {
    const session = this.sessions.get(username);
    if (!session) return 'No session.';
    const partyId = session.getPartyId();
    if (!partyId) return 'No party.';

    const party = this.parties.getParty(partyId);
    if (party) {
      const member = party.members.find(m => m.username === username);
      if (!member || !canMove(member.role)) return 'Only owners and leaders can enter a dungeon.';
    }

    // The party must actually be standing on the requested entrance room.
    const pos = this.partyBattles.getPosition(partyId);
    if (!pos || pos.col !== col || pos.row !== row) {
      return 'You must be at the dungeon entrance.';
    }

    const askedReady = this.dungeonFinder.enterInstead(partyId, dungeonId);
    if (askedReady !== undefined) return askedReady;

    const result = this.partyBattles.enterDungeon(partyId, dungeonId);
    if (!result.success) return result.error;
    this.dungeonFinder.noteEntered(username, partyId);

    // State for every member is pushed by enterDungeon's broadcast.
    return null;
  }

  /** Handle a dungeon bail-out request. Returns true if the party left a dungeon. */
  handleLeaveDungeon(username: string): boolean {
    const session = this.sessions.get(username);
    if (!session) return false;
    const partyId = session.getPartyId();
    if (!partyId) return false;
    return this.partyBattles.leaveDungeon(partyId);
  }

  /** A move by room id, at most one per player every ROUTE_MOVE_GAP_MS; one that comes too soon changes nothing and is refused as `too_soon`. */
  handleMoveToRoom(username: string, tileId: string, accept: readonly RouteWarningKind[], now = Date.now()): RoomMoveResult {
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    if (!session || !partyId) return { success: false, reason: 'no_party' };
    const last = this.lastRouteMoveAt.get(session);
    if (last !== undefined && now - last < ROUTE_MOVE_GAP_MS) return { success: false, reason: 'too_soon' };
    this.lastRouteMoveAt.set(session, now);
    return this.partyBattles.handleMoveToRoom(partyId, tileId, accept);
  }

  /** What locks `target` for this player's party: null when the player's inspections ran past LOCK_INSPECT_BURST and the request was dropped. */
  handleInspectLock(username: string, target: LockTarget, now = Date.now()): ServerLockInfoMessage | null {
    const session = this.sessions.get(username);
    if (!session || !takeToken(this.lockInspectBudget, session, now, LOCK_INSPECT_BURST, LOCK_INSPECT_GAP_MS)) return null;
    const partyId = session.getPartyId();
    return { type: 'lock_info', target, lock: partyId ? this.partyBattles.inspectLock(partyId, target, username) : null };
  }

  /** The lock card for an order this player gave that a gate refused. */
  lockForRefusal(username: string, failure: RoomEntryFailure): RoomLockInfo | null {
    const partyId = this.sessions.get(username)?.getPartyId();
    return partyId ? this.partyBattles.lockForRefusal(partyId, failure, username) : null;
  }

  /**
   * Handle a map-transition request. The whole party travels together through
   * the transition on its current room. On failure the result carries an error
   * string, plus `blocked` when the refusal was an unmet entry requirement
   * rather than a structural problem.
   */
  handleEnterTransition(
    username: string,
    targetTileId: string,
  ): { success: true } | { success: false; error: string; blocked?: RoomEntryFailure } {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (!partyId) return { success: false, error: moveRefusalText('no_party') };
    return this.partyBattles.enterTransition(partyId, targetTileId);
  }

  /** Read a portal scroll or use a rune: the whole party goes to this player's bound town or the rune's room. Refused, the item stays. */
  handleUsePortal(username: string, itemId: string): PortalResult {
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    if (!session || !partyId) return { success: false, error: moveRefusalText('no_party') };
    const member = this.parties.getParty(partyId)?.members.find(m => m.username === username);
    const runeRoomId = session.runeDestination(itemId);
    if (member && !canMove(member.role)) return { success: false, error: runeRoomId ? LEADERS_ONLY.rune : LEADERS_ONLY.portal };
    const scroll = session.portalScrollRefusal(itemId);
    if (scroll) return { success: false, error: scroll.message };
    const roomId = runeRoomId ?? session.getPortalRoomId();
    if (!roomId) return { success: false, error: moveRefusalText('gone') };
    const result = this.partyBattles.portalTo(partyId, roomId, () => session.removeFromInventory(itemId, 1), runeRoomId ? RUNE_JUMP : undefined);
    if (result.success) {
      this.outcomes?.item(username, itemId, 'used');
      this.noteOwnTravelOrder(username);
    }
    return result;
  }

  /** A vote that came too late is no error: the player sees which boon was taken. */
  handleVoteBoon(username: string, { offerId, boonId }: ClientVoteBoonMessage): void {
    const partyId = this.sessions.get(username)?.getPartyId();
    if (partyId) this.partyBattles.voteBoon(partyId, username, offerId, boonId);
  }

  /** Refused, the scroll stays in the bags. */
  handleUseCombatScroll(username: string, { battleId, itemId, targetPos, skillId }: ClientUseCombatScrollMessage): ServerErrorMessage | null {
    const refuse = (message: string): ServerErrorMessage => ({ type: 'error', message, code: 'item_use_refused' });
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    if (!session || !partyId) return refuse(COMBAT_SCROLL_REFUSAL_TEXT.not_in_fight);
    const scroll = session.readyCombatScroll(itemId);
    if ('type' in scroll) return scroll;
    const use = { username, scrollName: scroll.name, effect: scroll.effect, targetPos, skillId };
    const reason = this.partyBattles.useCombatScroll(partyId, battleId, use, () => session.spendCombatScroll(itemId));
    return reason ? refuse(COMBAT_SCROLL_REFUSAL_TEXT[reason]) : null;
  }

  /** Travel from the waypoint the party stands at to another; this player pays, and only if the trip happens. */
  handleUseWaypoint(username: string, roomId: string): PortalResult {
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    if (!session?.hasCharacter() || !partyId) return { success: false, error: moveRefusalText('no_party') };
    const member = this.parties.getParty(partyId)?.members.find(m => m.username === username);
    if (!member || !canMove(member.role)) return { success: false, error: LEADERS_ONLY.travel };
    const result = this.partyBattles.portalTo(
      partyId,
      roomId,
      () => { session.deductGold(waypointsOf(this.content).get(roomId) ?? 0, 'gold_waypoints'); },
      {
        refusal: () => this.partyBattles.waypointRefusal(partyId, roomId, session),
        notFound: "Someone in your party hasn't found that room yet.",
        arrived: name => `Your party traveled by waypoint to ${name}.`,
      },
    );
    if (result.success) this.noteOwnTravelOrder(username);
    return result;
  }

  /** Take the whole party back to this player's town for free. Refused, the wait doesn't start. */
  handleRecall(username: string, now = Date.now()): PortalResult {
    const session = this.sessions.get(username);
    const partyId = session?.getPartyId();
    if (!session?.hasCharacter() || !partyId) return { success: false, error: moveRefusalText('no_party') };
    const member = this.parties.getParty(partyId)?.members.find(m => m.username === username);
    if (!member || !canMove(member.role)) return { success: false, error: LEADERS_ONLY.travel };
    const wait = session.getRecallReadyAt(now) - now;
    if (wait > 0) {
      const minutes = Math.ceil(wait / 60_000);
      return { success: false, error: `You can return to town again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.` };
    }
    const roomId = session.getPortalRoomId();
    if (!roomId) return { success: false, error: moveRefusalText('gone') };
    const result = this.partyBattles.portalTo(partyId, roomId, () => session.startRecallCooldown(now + RECALL_COOLDOWN_MS), {
      notFound: "Someone in your party hasn't found that town yet.",
      arrived: name => `Your party returned to ${name}.`,
    });
    if (result.success) this.noteOwnTravelOrder(username);
    return result;
  }

  /** Check if two players are on the same tile (uses party positions). */
  areSameTile(a: string, b: string): boolean {
    const sa = this.sessions.get(a);
    const sb = this.sessions.get(b);
    if (!sa || !sb) return false;
    const pa = sa.getPosition();
    const pb = sb.getPosition();
    return sa.getMapId() === sb.getMapId() && pa.col === pb.col && pa.row === pb.row && this.roomInstanceOf(a) === this.roomInstanceOf(b);
  }

  getOtherPlayers(excludeUsername: string): OtherPlayerState[] {
    const others: OtherPlayerState[] = [];
    const instance = this.roomInstanceOf(excludeUsername);
    for (const [username, session] of this.sessions) {
      if (username === excludeUsername || this.roomInstanceOf(username) !== instance) continue;
      if (!session.hasCharacter()) continue;
      others.push(this.otherPlayerEntry(username, session));
    }
    return others;
  }

  private otherPlayerEntry(username: string, session: PlayerSession): OtherPlayerState {
    const pos = session.getPosition();
    const dungeon = session.getDungeonState?.();
    return {
      username,
      col: pos.col,
      row: pos.row,
      mapId: session.getMapId(),
      zone: session.getZone(),
      className: session.getClassName() ?? undefined,
      partyId: session.getPartyId() ?? undefined,
      inDungeon: dungeon ? true : undefined,
      dungeonName: dungeon?.name,
    };
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  /**
   * Tick all sessions' craft queues. Sessions whose queues advance receive a state push
   * (only if currently online — otherwise the next reconnect will push state anyway).
   */
  tickAllCrafting(now: number = Date.now()): void {
    this.expireCommissions(now);
    this.returnExpiredGifts(now);
    this.market.tick(now);
    this.homes.tick();
    this.hallFloors.repaint();
    for (const [username, session] of this.sessions) {
      if (session.processCraftCompletions(now)) {
        if (this.playerConnections.has(username)) {
          this.sendStateToPlayer(username);
        }
      }
    }
  }

  get connectionCount(): number {
    let count = 0;
    for (const wsSet of this.playerConnections.values()) {
      count += wsSet.size;
    }
    return count;
  }

  /**
   * Collect save data for all active sessions.
   */
  getAllSaveData(): PlayerSaveData[] {
    return this.getAllSessions().map(session => this.saveDataFor(session));
  }

  private saveDataFor(session: PlayerSession): PlayerSaveData {
    const partyId = session.getPartyId();
    const movementData = partyId ? this.partyBattles.getMovementSaveData(partyId) : undefined;
    const dungeonData = partyId ? this.partyBattles.getDungeonSaveData(partyId) : null;

    // Get party role/position info
    let partyInfo: { role: 'owner' | 'leader' | 'member'; gridPosition: number } | undefined;
    if (partyId) {
      const party = this.parties.getParty(partyId);
      if (party) {
        const member = party.members.find(m => m.username === session.username);
        if (member) {
          partyInfo = { role: member.role, gridPosition: member.gridPosition };
        }
      }
    }

    const henchmen = partyId ? this.parties.getHenchmen(partyId) : [];
    const autoRun = partyId ? this.parties.isAutoRun(partyId) : false;
    const data = session.toSaveData(movementData ?? undefined, partyInfo, dungeonData, henchmen, autoRun);
    const invites = this.parties.getPendingInvites(session.username).map((invite): SavedPartyInvite => ({
      inviterUsername: invite.inviterUsername,
      timestamp: invite.timestamp,
      expiresAt: partyInviteExpiresAt(invite),
      ...(invite.requested ? { requested: true } : {}),
      ...(invite.byLink ? { byLink: true } : {}),
      ...(invite.finder ? { finder: true } : {}),
      ...(invite.accepted ? { accepted: true } : {}),
    }));
    if (invites.length > 0) data.partyInvites = invites;
    const request = this.parties.getJoinRequestBy(session.username);
    if (request) data.partyJoinRequest = { targetUsername: request.targetUsername, timestamp: request.timestamp, expiresAt: request.expiresAt };
    const heading = partyId ? this.headings.get(partyId) : undefined;
    if (heading) {
      data.partyHeading = {
        target: heading.target,
        orderedBy: heading.orderedBy,
        ...(heading.pickUp ? { pickUp: true } : {}),
        ...(heading.accept.length > 0 ? { accept: [...heading.accept] } : {}),
      };
    }
    return data;
  }

  /**
   * Restore sessions from saved data. Called on server startup before any connections.
   * Groups players by saved partyId to reconstruct multi-player parties.
   * Players with invalid positions (e.g. after map migration) are moved to start tile.
   */
  restoreFromSaveData(saves: PlayerSaveData[]): void {
    const defaultMapId = this.content.getWorld().defaultMapId;
    let phaseStart: number;

    // Phase 1: Restore all sessions
    phaseStart = performance.now();
    const validSaves: PlayerSaveData[] = [];
    const removedLines = this.removedGuildLines();
    for (const data of saves) {
      if (!data.username || data.username === 'undefined' || !data.position) {
        console.warn(`[PlayerManager] Skipping invalid save data (username="${data.username}", position=${JSON.stringify(data.position)})`);
        continue;
      }

      if (this.isBarred(data.username)) {
        if (!isGuestName(data.username)) this.restoreAway(data);
        console.log(`[PlayerManager] "${data.username}" is not in this world now`);
        continue;
      }

      // Skip deactivated (banned) accounts — they should not resume battling
      const account = this.accountStore.findByUsername(data.username);
      if (account?.deactivated) {
        console.log(`[PlayerManager] Skipping deactivated account "${data.username}"`);
        this.dropSuspendedJobs(data);
        continue;
      }

      // Check if the saved position is valid on its map. If the map or tile is
      // gone (deleted content), send the player back to the default-map start.
      let stranded: DungeonRunState | undefined;
      if (this.isRoomGone(data)) {
        console.warn(`[PlayerManager] Moved "${data.username}" to start tile (old position ${data.mapId ?? defaultMapId}:${data.position.col},${data.position.row} no longer exists)`);
        // dungeonRun.entrance is a bare (col,row) against the old map — it cannot survive.
        stranded = data.dungeonRun;
        data.dungeonRun = undefined;
        this.moveToStart(data);
      }

      try {
        const session = PlayerSession.fromSaveData(data, this.grids, this.content);
        if (removedLines.size > 0) session.removeChatLines(removedLines);
        this.addSession(session, data.claimedGiftIds);
        session.beginAway();
        if (stranded) this.partyBattles.payStrandedPot(data.username, stranded);
        validSaves.push(data);
        console.log(`[PlayerManager] Restored session for "${data.username}"`);
      } catch (err) {
        console.error(`[PlayerManager] Failed to restore "${data.username}":`, err);
      }
    }

    for (const { username } of validSaves) this.dropFormerFriends(this.sessions.get(username)!);

    console.log(`[Startup] Phase 1: ${validSaves.length} sessions deserialized in ${(performance.now() - phaseStart).toFixed(1)}ms`);

    // Phase 2: Group by saved partyId
    const partyGroups = new Map<string, PlayerSaveData[]>();
    const soloSaves: PlayerSaveData[] = [];

    for (const data of validSaves) {
      // Skip characterless players — they don't exist in the game yet
      const session = this.sessions.get(data.username);
      if (session && !session.hasCharacter()) continue;

      if (data.partyId && data.partyRole !== undefined) {
        const group = partyGroups.get(data.partyId) ?? [];
        group.push(data);
        partyGroups.set(data.partyId, group);
      } else {
        soloSaves.push(data);
      }
    }

    // Phase 3: Restore multi-player parties
    phaseStart = performance.now();
    for (const [savedPartyId, group] of partyGroups) {
      // If only one member left, treat as solo
      if (group.length === 1) {
        soloSaves.push(group[0]);
        continue;
      }

      // Use the owner's (or first member's) position/movement/map data for the party
      const ownerData = group.find(d => d.partyRole === 'owner') ?? group[0];
      const partyMapId = ownerData.mapId ?? defaultMapId;
      const partyGrid = this.grids.get(partyMapId);
      const currentTile = partyGrid?.getTile(offsetToCube(ownerData.position));
      if (!partyGrid || !currentTile) {
        // Fall back to solo for all members
        soloSaves.push(...group);
        continue;
      }

      let targetTile = null;
      if (ownerData.target) {
        targetTile = partyGrid.getTile(offsetToCube(ownerData.target)) ?? null;
      }
      const movementQueue = restoreQueue(partyGrid, ownerData.movementQueue);

      // Restore the party in PartySystem
      const members = group.map(d => ({
        username: d.username,
        role: (d.partyRole ?? 'member') as PartyRole,
        gridPosition: (d.partyGridPosition ?? 4) as PartyGridPosition,
      }));

      const party = this.parties.restoreParty(
        savedPartyId,
        members,
        (u, id) => this.sessions.get(u)?.setPartyId(id),
      );

      // Create battle entry with the first member, then add the rest
      const firstUsername = members[0].username;
      this.partyBattles.createEntryFromSave(
        party.id,
        firstUsername,
        currentTile,
        targetTile,
        movementQueue ?? [],
        partyMapId,
      );

      for (let i = 1; i < members.length; i++) {
        this.partyBattles.addMember(party.id, members[i].username);
      }

      // Every member's save mirrors the roster — read only the owner's or they duplicate.
      if (ownerData.partyHenchmen?.length) {
        this.parties.restoreHenchmen(party.id, this.validHenchmen(ownerData.partyHenchmen, partyMapId));
      }

      this.parties.setAutoRun(party.id, ownerData.partyAutoRun === true);

      // After the henchmen, so a run dropped for vanished content can announce them rejoining.
      if (ownerData.dungeonRun) {
        this.partyBattles.restoreDungeonRun(party.id, ownerData.dungeonRun);
      } else if (movementQueue) {
        this.partyBattles.restoreRoute(party.id, ownerData.route);
      }

      this.partyBattles.startEntry(party.id);

      console.log(`[PlayerManager] Restored party "${savedPartyId}" with ${members.length} members`);
    }

    console.log(`[Startup] Phase 3: ${partyGroups.size} multi-player parties restored in ${(performance.now() - phaseStart).toFixed(1)}ms`);

    // Phase 4: Restore solo players (no party or single-member groups)
    phaseStart = performance.now();
    for (const data of soloSaves) this.restoreSoloParty(data);

    if (saves.length > 0) {
      console.log(`[Startup] Phase 4: ${soloSaves.length} solo parties created in ${(performance.now() - phaseStart).toFixed(1)}ms`);
      console.log(`[PlayerManager] Restored ${this.sessions.size} sessions`);
    }

    this.settleGuildHalls();
    this.restorePartyInvites(validSaves);
    this.restorePartyHeadings(validSaves);
  }

  private isRoomGone({ mapId, position }: PlayerSaveData): boolean {
    return !this.grids.get(mapId ?? this.content.getWorld().defaultMapId)?.getTile(offsetToCube(position));
  }

  private moveToStart(data: PlayerSaveData): void {
    const { col, row } = this.content.getStartTile();
    data.position = { col, row };
    data.mapId = this.content.getWorld().defaultMapId;
    data.target = null;
    data.movementQueue = [];
    data.route = undefined;
  }

  /** The player's own party as they saved it: room, way, seat, hires, auto run and dungeon run. */
  private restoreSoloParty(data: PlayerSaveData): void {
    const defaultMapId = this.content.getWorld().defaultMapId;
    const mapId = data.mapId ?? defaultMapId;
    const grid = this.grids.get(mapId);
    const currentTile = grid?.getTile(offsetToCube(data.position));
    if (!grid || !currentTile) {
      // Position was already corrected to start tile, but double-check
      const startTile = this.defaultGrid().getTile(offsetToCube(this.content.getStartTile()));
      if (startTile) {
        const partyId = this.createSoloPartyAtTile(data.username, startTile, null, [], defaultMapId);
        if (partyId) this.partyBattles.startEntry(partyId);
      }
      return;
    }

    let targetTile = null;
    if (data.target) {
      targetTile = grid.getTile(offsetToCube(data.target)) ?? null;
    }
    const movementQueue = restoreQueue(grid, data.movementQueue);

    const partyId = this.createSoloPartyAtTile(data.username, currentTile, targetTile, movementQueue ?? [], mapId);
    if (!partyId) return;

    if (data.partyGridPosition !== undefined) {
      this.parties.setGridPosition(data.username, data.partyGridPosition as PartyGridPosition, () => partyId);
    }
    if (data.partyHenchmen?.length) {
      this.parties.restoreHenchmen(partyId, this.validHenchmen(data.partyHenchmen, mapId));
    }
    this.parties.setAutoRun(partyId, data.partyAutoRun === true);
    // After the henchmen, so a run dropped for vanished content can announce them rejoining.
    if (data.dungeonRun) this.partyBattles.restoreDungeonRun(partyId, data.dungeonRun);
    else if (movementQueue) this.partyBattles.restoreRoute(partyId, data.route);
    this.partyBattles.startEntry(partyId);
  }

  /** The first member's save that holds one sets it; the first check re-routes, since the target may have moved. */
  private restorePartyHeadings(saves: PlayerSaveData[]): void {
    for (const data of saves) {
      const saved = data.partyHeading;
      if (!isSavedPartyHeading(saved)) continue;
      const partyId = this.partyIdOf(data.username);
      if (!partyId || this.headings.has(partyId)) continue;
      this.headings.set(partyId, {
        target: saved.target,
        orderedBy: saved.orderedBy,
        pickUp: saved.pickUp === true,
        accept: ROUTE_WARNING_KINDS.filter(kind => saved.accept?.includes(kind)),
        targetTileId: '',
      });
    }
  }

  /** Solo parties get new ids on restore, so each saved invite is pointed at its inviter's party as it is now. */
  private restorePartyInvites(saves: PlayerSaveData[], now: number = Date.now()): void {
    for (const data of saves) {
      if (!Array.isArray(data.partyInvites) || !this.sessions.get(data.username)?.hasCharacter()) continue;
      for (const saved of data.partyInvites) {
        if (!isSavedPartyInvite(saved)) continue;
        const inviter = this.sessions.get(saved.inviterUsername);
        const partyId = inviter?.hasCharacter() ? inviter.getPartyId() : null;
        if (!partyId || this.isTradeBlocked(saved.inviterUsername, data.username)) continue;
        const accepted = saved.accepted === true;
        const restored = this.parties.restoreInvite({
          partyId,
          inviterUsername: saved.inviterUsername,
          targetUsername: data.username,
          timestamp: saved.timestamp,
          expiresAt: accepted ? Math.min(saved.expiresAt, now + PARTY_INVITE_TTL_MS) : Math.min(saved.expiresAt, saved.timestamp + PARTY_INVITE_TTL_MS),
          ...(saved.requested === true ? { requested: true } : {}),
          ...(saved.byLink === true ? { byLink: true } : {}),
          ...(saved.finder === true ? { finder: true } : {}),
          ...(accepted ? { accepted: true } : {}),
        }, now);
        if (restored && this.parties.getAcceptedInvite(data.username, now)?.partyId === partyId) {
          this.trips.set(data.username, { partyId, inviter: saved.inviterUsername, targetTileId: '' });
        }
      }
    }
    for (const data of saves) {
      const saved = data.partyJoinRequest;
      if (!isSavedJoinRequest(saved) || !this.sessions.get(data.username)?.hasCharacter()) continue;
      const partyId = this.sessions.get(saved.targetUsername)?.getPartyId();
      if (!partyId || this.isTradeBlocked(saved.targetUsername, data.username)) continue;
      this.parties.restoreJoinRequest({
        partyId,
        requesterUsername: data.username,
        targetUsername: saved.targetUsername,
        timestamp: saved.timestamp,
        expiresAt: Math.min(saved.expiresAt, saved.timestamp + PARTY_INVITE_TTL_MS),
      }, now);
    }
  }

  /** Create a solo party and its (not yet started) battle entry at a specific tile. Returns the party id. */
  private createSoloPartyAtTile(
    username: string,
    currentTile: import('@idle-party-rpg/shared').HexTile,
    targetTile: import('@idle-party-rpg/shared').HexTile | null,
    movementQueue: import('@idle-party-rpg/shared').HexTile[],
    mapId: string,
  ): string | null {
    const partyResult = this.parties.createParty(
      username,
      (u) => this.sessions.get(u)?.getPartyId() ?? null,
      (u, id) => this.sessions.get(u)?.setPartyId(id),
    );
    if (typeof partyResult === 'string') return null;

    this.partyBattles.createEntryFromSave(
      partyResult.id,
      username,
      currentTile,
      targetTile,
      movementQueue,
      mapId,
    );
    return partyResult.id;
  }

  /**
   * After the world changed, send every party that can't stay where it is to the world start room: its room is gone,
   * blocked or newly gated, or no door leads in or out of it any more. Returns the number of parties moved.
   * Anything short of certain leaves the party alone. See docs/architecture/content.md → Room entry requirements.
   */
  relocateDisplacedParties(grids: WorldGrids, content: ContentStore): number {
    return this.relocateDisplaced(this.partyBattles.getAllPartyIds(), grids, content);
  }

  private relocateDisplaced(partyIds: Iterable<string>, grids: WorldGrids, content: ContentStore): number {
    const { defaultMapId, startTile } = content.getWorld();
    const start = grids.get(defaultMapId)?.getTile(offsetToCube(startTile));
    if (!start) return 0;
    const cutOff = this.cutOffCheck(content, start);
    let relocated = 0;

    for (const partyId of partyIds) {
      const tile = this.partyBattles.getTile(partyId);
      if (!tile) continue;
      const currentMapId = this.partyBattles.getMapId(partyId) ?? defaultMapId;
      const room = grids.get(currentMapId)?.getTile(tile.coord);
      if (room === start) continue;
      if (room?.isGuildHall && this.partyBattles.checkPartyRoomEntry(partyId, room)) {
        this.leaveGuildHall(partyId);
        relocated++;
        continue;
      }

      const reason = !room
        ? 'the room your party was in is gone.'
        : this.partyBattles.checkPartyRoomEntry(partyId, room)?.reason
          ?? (!room.isTraversable && start.isTraversable ? 'the room your party was in is blocked now.' : null)
          ?? (cutOff(room) ? 'no path leads to the room your party was in any more.' : null);
      if (!reason) continue;

      this.relocatePartyTo(partyId, start, defaultMapId, currentMapId,
        `The world changed — ${reason} Your party was moved to the starting room.`,
        'world_room_gated');
      relocated++;
    }

    return relocated;
  }

  /**
   * Whether a room is sealed off: no walk or chain of doors, gates ignored, joins it to the start room in either
   * direction. Never true while the world itself is in doubt (a blocked start room, or two rooms with one id).
   */
  private cutOffCheck(content: ContentStore, start: HexTile): (room: HexTile) => boolean {
    const { tiles } = content.getWorld();
    const index = routeIndexOf(content);
    const startArea = index.areaOf(start.id);
    if (startArea === undefined || new Set(tiles.map(t => t.id)).size !== tiles.length) return () => false;
    const reachable = areasReachedFrom(index, startArea);
    return room => {
      const area = index.areaOf(room.id);
      return area !== undefined && !reachable.has(area) && !areasLeadInto(index, area, reachable);
    };
  }

  /**
   * Move a party to `tile`, re-seat every member's fog of war, and tell them
   * why, in the log and as an `eventKey` notification for their next login.
   */
  private relocatePartyTo(
    partyId: string,
    tile: HexTile,
    targetMapId: string,
    currentMapId: string,
    logMessage: string,
    eventKey: string,
  ): void {
    const mapChanged = targetMapId !== currentMapId;
    this.partyBattles.relocateParty(partyId, tile, targetMapId);

    const members = this.partyBattles.getMembers(partyId);
    if (!members) return;
    for (const username of members) {
      const session = this.sessions.get(username);
      if (!session) continue;
      if (mapChanged) session.switchMapGrid(tile);
      else session.forceUnlockTileArea(tile);
      session.addLogEntry(logMessage, 'move');
      if (eventKey) {
        this.notify.notify(username, eventKey, {
          title: 'Your party was moved',
          body: logMessage,
        });
      }
      this.sendStateToPlayer(username);
    }
  }

  /**
   * Master reset: reset all players to level 1, 0 XP, start tile, keeping their chosen class.
   * What it empties is in docs/architecture/persistence.md → Master reset.
   * Disbands all parties and restarts everyone as solo at the start tile.
   * Returns the number of players reset.
   */
  masterReset(): number {
    const startPos = this.content.getStartTile();
    const startCoord = offsetToCube(startPos);
    const defaultMapId = this.content.getWorld().defaultMapId;
    const startTile = this.defaultGrid().getTile(startCoord);
    if (!startTile) throw new Error('Invalid starting position for master reset');

    this.dungeonFinder.clear();

    // Destroy all party battle entries
    for (const partyId of this.partyBattles.getAllPartyIds()) {
      this.partyBattles.destroyEntry(partyId);
    }

    // Gold a trade holds is part of the purse the reset empties.
    for (const trade of this.trades.getAllTrades()) {
      this.trades.cancelTrade(trade.id, trade.initiator.username);
    }
    this.commissions.restore([]);
    this.market.clear();
    this.guildBanks.emptyAll();
    this.guildWar.reset();
    this.arenas.clear();
    this.mailboxes.dropPlayerGifts();
    this.saveTogether(...this.sessions.keys());

    // Disband all parties
    this.parties.disbandAll();

    let count = 0;
    for (const session of this.sessions.values()) {
      session.resetForMasterReset(startTile);
      this.wireCallbacks(session);

      // Create a fresh solo party at start tile (only for players with characters)
      if (session.hasCharacter()) {
        const partyId = this.createSoloPartyAtTile(session.username, startTile, null, [], defaultMapId);
        if (partyId) this.partyBattles.startEntry(partyId);
      }
      count++;
    }
    for (const username of this.sessions.keys()) this.refreshPresence(username);

    console.log(`[PlayerManager] Master reset: ${count} players reset to start`);
    return count;
  }

  /** Sync friend lists and outgoing requests for both players, then send both their state. */
  syncFriendState(a: string, b: string): void {
    for (const username of [a, b]) {
      const session = this.sessions.get(username);
      session?.setFriends(this.friends.getFriends(username));
      session?.setOutgoingFriendRequests(this.friends.getOutgoingRequests(username));
      this.sendStateToPlayer(username);
    }
  }

  /** End a friendship. If an invite link made it, the link has nothing more to do. */
  removeFriend(username: string, other: string): void {
    if (this.friends.removeFriend(username, other)) {
      const [email, otherEmail] = [username, other].map(name => this.accountStore.findByUsername(name)?.email);
      const invite = email && otherEmail ? this.friendInvites?.unsettledBetween(email, otherEmail) : undefined;
      if (invite) this.friendInvites?.settle(invite);
    }
    this.syncFriendState(username, other);
  }

  /** Whether the player has turned in the quest that ends the tutorial; with none marked, whether they have a character. */
  hasFinishedTutorial(username: string): boolean {
    const session = this.sessions.get(username);
    if (!session?.hasCharacter()) return false;
    const questId = this.content.getTutorialQuestId();
    return questId === null || session.quests.getCompletedQuestIds().has(questId);
  }

  private tutorialQuestTitle(): string | undefined {
    const questId = this.content.getTutorialQuestId();
    const quest = questId === null ? undefined : this.content.getQuest(questId);
    return quest && questTitle(quest);
  }

  /** The player's own invite links. They let anyone in, so the reply goes to nobody else. */
  buildFriendInvites(username: string): ServerFriendInvitesMessage | null {
    const email = this.accountStore.findByUsername(username)?.email;
    if (!email || !this.friendInvites) return null;
    return this.friendInvites.view(email, this.hasFinishedTutorial(username) ? undefined : invitesAfterTutorial(this.tutorialQuestTitle()));
  }

  /** Returns why no link was made, or null. */
  async createFriendInvite(username: string): Promise<string | null> {
    const email = this.accountStore.findByUsername(username)?.email;
    if (!email || !this.friendInvites) return 'You can\'t invite friends right now.';
    if (!this.hasFinishedTutorial(username)) return invitesAfterTutorial(this.tutorialQuestTitle());
    if (!this.friendInviteLimits.allows(username)) return FRIEND_INVITE_LIMIT_REFUSAL;
    this.friendInviteLimits.take(username);
    return this.friendInvites.create(email);
  }

  async revokeFriendInvite(username: string, id: string): Promise<string | null> {
    const email = this.accountStore.findByUsername(username)?.email;
    if (!email || !this.friendInvites) return 'You can\'t change your invites right now.';
    return this.friendInvites.revoke(email, id);
  }

  /** Bring players who came by an invite link together with whoever invited them. See docs/architecture/social.md → Invite a friend. */
  tickFriendInvites(now = Date.now()): void {
    if (!this.friendInvites) return;
    this.friendInvites.prune();
    const waits = new Map<string, FriendInviteWait>();
    for (const invite of this.friendInvites.unsettled()) {
      const inviter = this.accountStore.findByEmail(invite.inviterEmail);
      const friend = this.accountStore.findByEmail(invite.inviteeEmail!);
      if (!inviter?.username || inviter.deactivated || !friend || now >= invite.usedAt! + FRIEND_INVITE_JOIN_WINDOW_MS) {
        this.friendInvites.settle(invite);
        continue;
      }
      if (!friend.username || !this.sessions.get(friend.username)?.hasCharacter()) continue;
      const waitingFor = this.advanceFriendInvite(invite, inviter.username, friend.username, this.friendInvites, now);
      if (!waitingFor) continue;
      const quest = waitingFor === 'tutorial' ? this.tutorialQuestTitle() : undefined;
      waits.set(friend.username, { username: inviter.username, waitingFor, ...(quest ? { quest } : {}) });
    }
    this.setFriendInviteWaits(waits);
  }

  /** One step for one invite, from the world as it stands. Returns what the friend waits for, or null. */
  private advanceFriendInvite(invite: FriendInvite, inviter: string, friend: string, invites: FriendInvites, now: number): FriendInviteWaitReason | null {
    if (this.isTradeBlocked(inviter, friend)) {
      invites.settle(invite);
      return null;
    }
    // Friends live in player saves, which a suspended or unloaded inviter's session would overwrite.
    if (!this.sessions.get(inviter)?.hasCharacter() && !this.away.has(inviter)) return 'inviter_online';
    this.befriendInvited(invite, inviter, friend, invites);
    if (this.away.has(inviter)) return 'inviter_online';

    const partyId = this.partyIdOf(inviter);
    const friendPartyId = this.partyIdOf(friend);
    if (!partyId || !friendPartyId) return null;
    if (partyId === friendPartyId) {
      invites.settle(invite);
      return null;
    }
    if (!this.hasFinishedTutorial(friend)) return 'tutorial';
    if ((this.parties.getParty(friendPartyId)?.members.length ?? 1) > 1) {
      invites.settle(invite);
      return null;
    }
    if (this.trips.get(friend)?.partyId === partyId) return null;
    if (this.partyBattles.isInDungeonRun(friendPartyId) || this.dungeonFinder.isCommitted(friend)) return 'free';
    if (!this.playerConnections.has(inviter)) return 'inviter_online';
    if (this.isPartyFull(partyId)) {
      this.invitesWaitingForSeat.add(invite.id);
      this.tellInviter(invite, inviter, friend, 'full', invites);
      return 'seat';
    }
    const seatFreed = this.invitesWaitingForSeat.delete(invite.id);
    return this.sendInvitedFriend(invite, inviter, friend, partyId, seatFreed, invites, now);
  }

  private befriendInvited(invite: FriendInvite, inviter: string, friend: string, invites: FriendInvites): void {
    if (!this.areMutualFriends(inviter, friend)) {
      this.friends.befriend(inviter, friend);
      this.syncFriendState(inviter, friend);
    }
    if (invite.befriended) return;
    invites.note(invite, { befriended: true });
    const next = this.hasFinishedTutorial(friend) ? 'They\'ll join your party as soon as they can.' : 'They\'ll join your party after the tutorial.';
    this.notify.notify(inviter, 'friend_invite_joined', {
      title: 'Your friend is here',
      body: `${friend} joined from your invite and is now your friend. ${next}`,
      payload: { username: friend },
    });
  }

  /** Open the inviter's party to the friend, who sets off when the way is clear; a plain member can only have them ask. */
  private sendInvitedFriend(invite: FriendInvite, inviter: string, friend: string, partyId: string, seatFreed: boolean, invites: FriendInvites, now: number): FriendInviteWaitReason | null {
    const mayInvite = this.parties.canAnswerRequests(inviter, partyId);
    const open = this.parties.getPendingInvites(friend).find(i => i.partyId === partyId);
    if (open && (invite.sentAt !== undefined || !mayInvite)) {
      if (seatFreed && !invite.friendStopped) this.autoAcceptInvite(friend, partyId);
      if (mayInvite && this.partyIdOf(friend) !== partyId && !this.trips.has(friend)) this.tellInviter(invite, inviter, friend, 'blocked', invites);
      return null;
    }
    if (mayInvite) {
      if (!open) {
        if (this.inviteToParty(inviter, friend, !invite.friendStopped, true) !== null) return null;
      } else if (!invite.friendStopped) {
        this.parties.markInviteRequested(friend, partyId);
        this.afterInvite(inviter, friend, partyId, true, true);
      }
      if (invite.settledAt === undefined) invites.note(invite, { sentAt: now });
      return null;
    }
    const asked = this.parties.getJoinRequestBy(friend)?.partyId;
    if (asked === partyId) return 'answer';
    if (invite.friendStopped || invite.askedPartyId === partyId) {
      invites.settle(invite);
      return null;
    }
    // A request the friend made themselves stays until it is answered.
    if (asked !== undefined && asked !== invite.askedPartyId) return null;
    if (this.requestPartyJoin(friend, inviter) === null && invite.settledAt === undefined) invites.note(invite, { askedPartyId: partyId });
    return this.parties.getJoinRequestBy(friend)?.partyId === partyId ? 'answer' : null;
  }

  /** The friend's own order wins: from now on their link only gets them ordinary invites. */
  private noteFriendStopped(friend: string, partyId: string): void {
    const invite = this.unsettledInviteOf(friend);
    if (!invite || invite.friendStopped) return;
    const inviter = this.accountStore.findByEmail(invite.inviterEmail)?.username;
    if (inviter && this.partyIdOf(inviter) === partyId) this.friendInvites?.note(invite, { friendStopped: true });
  }

  private unsettledInviteOf(friend: string): FriendInvite | undefined {
    const email = this.accountStore.findByUsername(friend)?.email;
    const invite = email ? this.friendInvites?.usedBy(email) : undefined;
    return invite?.settledAt === undefined ? invite : undefined;
  }

  private tellInviter(invite: FriendInvite, inviter: string, friend: string, what: 'full' | 'blocked', invites: FriendInvites): void {
    if (invite.toldInviter === 'blocked' || invite.toldInviter === what) return;
    invites.note(invite, { toldInviter: what });
    this.notify.notify(inviter, 'friend_invite_waiting', {
      title: 'Your friend is waiting',
      body: what === 'full'
        ? `${friend} is ready to join your party, but it's full. Free a seat and they'll come.`
        : `${friend} is ready to join your party but isn't on the way. Pick them up from the Party tab.`,
      payload: { username: friend },
    });
  }

  private setFriendInviteWaits(waits: Map<string, FriendInviteWait>): void {
    const before = this.friendInviteWaits;
    this.friendInviteWaits = waits;
    for (const username of new Set([...before.keys(), ...waits.keys()])) {
      const [was, is] = [before.get(username), waits.get(username)];
      if (was?.username !== is?.username || was?.waitingFor !== is?.waitingFor || was?.quest !== is?.quest) this.sendStateToPlayer(username);
    }
  }

  /** The friend joined `partyId`, or its invite was turned down or taken back. Before the end of the tutorial only the inviter's party counts. */
  private settleFriendInvite(friend: string, partyId: string): void {
    if (!this.friendInvites) return;
    const invite = this.unsettledInviteOf(friend);
    if (!invite) return;
    const inviter = this.accountStore.findByEmail(invite.inviterEmail)?.username;
    const joinedOthers = this.partyIdOf(friend) === partyId && this.hasFinishedTutorial(friend);
    if (!inviter || (this.partyIdOf(inviter) !== partyId && !joinedOthers)) return;
    if ((this.sessions.has(inviter) || this.away.has(inviter)) && !this.isTradeBlocked(inviter, friend)) this.befriendInvited(invite, inviter, friend, this.friendInvites);
    this.friendInvites.settle(invite);
    this.friendInviteWaits.delete(friend);
  }

  private isPartyFull(partyId: string): boolean {
    const party = this.parties.getParty(partyId);
    return !!party && party.members.length + (party.henchmen?.length ?? 0) >= MAX_PARTY_SIZE;
  }

  /** The account a friend request may go to, under its own spelling, or why it can't be sent. */
  friendRequestTarget(username: string, name: string): { target: string } | { refusal: string } {
    if (isGuestName(name) && this.sessions.has(name)) return { refusal: guestTargetRefusal(name, 'you can\'t add them as a friend.') };
    const target = this.accountStore.findByUsername(name)?.username;
    if (!target) return { refusal: 'Player not found' };
    if (this.away.has(target)) return { refusal: awayRefusal(target) };
    const targetSession = this.sessions.get(target);
    if (!targetSession?.hasCharacter() || this.isTradeBlocked(username, target)) return { refusal: FRIEND_REQUEST_REFUSED };
    const askedFirst = this.friends.getIncomingRequests(username).some(r => r.fromUsername === target);
    if (!askedFirst && targetSession.contacts.getPrivacy().friendRequests === 'nobody') return { refusal: FRIEND_REQUEST_REFUSED };
    return { target };
  }

  /** Check if either player has the other blocked (in either direction). */
  isTradeBlocked(a: string, b: string): boolean {
    return isBlockedUser(b, this.blocksOf(a)) || isBlockedUser(a, this.blocksOf(b));
  }

  /** Returns why the gift can't be sent, or null once it has gone. A quest item's refusal carries its own code. */
  sendGift(fromUsername: string, targetUsername: string, itemId: string | null, quantity: number, gold = 0): string | ServerErrorMessage | null {
    if (itemId === null && gold === 0) return 'Pick something to send';
    if (itemId !== null && !isWholeItemCount(quantity)) return 'Invalid quantity';
    if (gold !== 0 && !isWholeItemCount(gold)) return 'Pick a whole amount of gold';
    if (isGuestName(targetUsername) && this.sessions.has(targetUsername)) return guestTargetRefusal(targetUsername, NO_GUEST_TRADE);
    const target = this.accountStore.findByUsername(targetUsername);
    if (!target?.username) return 'Player not found';
    // Accounts match a name in any case, but mailboxes are keyed by the exact one.
    const toUsername = target.username;
    if (toUsername === fromUsername) return 'Cannot gift to yourself';
    // One message for both, so a refusal doesn't reveal that someone blocked you.
    if (target.deactivated || this.isTradeBlocked(fromUsername, toUsername)) return 'That player can\'t receive gifts';
    const sender = this.sessions.get(fromUsername);
    if (!sender || this.suspending.has(fromUsername)) return 'No session';
    if (sender.getGold() < gold) return 'You don\'t have that much gold';
    if (gold > 0) {
      const waiting = this.mailboxes.getMailbox(toUsername).filter(e => e.gold && !e.returned && e.fromUsername === fromUsername).length;
      if (waiting >= MAX_GOLD_GIFTS_WAITING) return `${toUsername} still has ${waiting} gifts of gold from you to open`;
    }
    if (itemId !== null) {
      const kept = sender.protectedItemRefusal(itemId);
      if (kept) return kept;
      if (!sender.removeFromInventory(itemId, quantity)) return 'Not enough items in inventory';
    }
    if (gold > 0) sender.deductGold(gold, 'gold_gifts_sent');

    const contents = { ...(itemId !== null ? { itemId, quantity } : {}), ...(gold > 0 ? { gold } : {}) };
    this.mailboxes.addContents(toUsername, fromUsername, contents, { expiresAt: Date.now() + GIFT_EXPIRY_MS });
    this.saveTogether(fromUsername);
    sender.addLogEntry(`Sent ${this.contentsLabel(contents)} to ${toUsername}`, 'unlock');

    this.sendStateToPlayer(fromUsername);
    this.sendStateToPlayer(toUsername);
    return null;
  }

  // --- Commissions ---

  /** Party members, friends and guildmates `username` could ask for work. */
  commissionCrafters(username: string): CommissionCrafter[] {
    const names = new Set<string>(this.friends.getFriends(username));
    const partyId = this.sessions.get(username)?.getPartyId();
    for (const member of (partyId ? this.parties.getParty(partyId)?.members : undefined) ?? []) names.add(member.username);
    for (const member of this.guilds.getPlayerGuild(username)?.members ?? []) names.add(member.username);
    names.delete(username);
    const crafters: CommissionCrafter[] = [];
    for (const name of names) {
      const session = this.sessions.get(name);
      const className = session?.getClassName();
      if (!session || !className || isGuestName(name) || this.isTradeBlocked(username, name)) continue;
      if (this.accountStore.findByUsername(name)?.deactivated) continue;
      const knownRecipeIds = session.getKnownRecipeIds().filter(id => this.content.getRecipe(id)?.enhance);
      crafters.push({
        username: name, className, level: session.getLevel(), craftLevel: session.getCraftLevel(),
        ...(knownRecipeIds.length > 0 ? { knownRecipeIds } : {}),
      });
    }
    return crafters.sort((a, b) => a.username.localeCompare(b.username));
  }

  private commissionView(c: Commission): ClientCommission {
    const recipe = this.content.getRecipe(c.recipeId);
    const crafterLevel = this.sessions.get(c.crafter)?.getCraftLevel() ?? 1;
    return {
      id: c.id,
      owner: c.owner,
      crafter: c.crafter,
      recipeId: c.recipeId,
      recipeName: recipe?.name ?? c.recipeId,
      targetKey: c.choice.targetKey,
      ...(c.choice.insertItemId ? { insertItemId: c.choice.insertItemId } : {}),
      tipGold: c.tipGold,
      createdAt: c.createdAt,
      expiresAt: c.createdAt + COMMISSION_EXPIRY_MS,
      accepted: c.acceptedAt !== undefined,
      successChance: recipe ? craftSuccessChance(crafterLevel, recipe.requiredCraftLevel) : 0,
    };
  }

  private itemName(itemId: string): string {
    return this.content.getItem(itemId)?.name ?? itemId;
  }

  /** Returns why the request can't be sent, or null once the item and materials are in escrow. */
  requestCommission(owner: string, crafterName: string, recipeId: string, choice: EnhanceChoice, tipGold: number, now: number = Date.now()): string | null {
    const ownerSession = this.sessions.get(owner);
    if (!ownerSession?.getClassName() || this.suspending.has(owner)) return ENQUEUE_ERROR_TEXT.no_character;
    const crafter = this.commissionCrafters(owner).find(c => c.username.toLowerCase() === crafterName.toLowerCase());
    if (isGuestName(crafterName) && this.sessions.has(crafterName)) return guestTargetRefusal(crafterName, 'they can\'t take crafting orders.');
    if (this.away.has(crafterName)) return awayRefusal(crafterName);
    if (!crafter || this.suspending.has(crafter.username)) return 'You can ask party members, friends and guildmates.';
    const recipe = this.content.getRecipe(recipeId);
    if (!recipe?.enhance) return ENQUEUE_ERROR_TEXT.unknown_recipe;
    if (!Number.isInteger(tipGold) || tipGold < 0 || tipGold > MAX_COMMISSION_TIP) return 'Invalid tip.';
    if (this.commissions.sentBy(owner).length >= MAX_COMMISSIONS_OUT) return `You can have ${MAX_COMMISSIONS_OUT} requests out at once.`;
    if (this.commissions.waitingOn(crafter.username).length >= MAX_COMMISSIONS_IN) return `${crafter.username} has too many requests waiting.`;
    const check = canQueueRecipe(
      recipe, ownerSession.getInventory(), emptyCraftQueue(), crafter.className, crafter.level,
      { craftLevel: crafter.craftLevel, lookup: id => this.content.getItem(id), knownRecipeIds: crafter.knownRecipeIds, skipStation: true }, choice,
    );
    if (!check.ok) {
      if (check.reason === 'class_restricted') return `${crafter.username} can't do that work.`;
      if (check.reason === 'craft_level_too_low') return `${crafter.username}'s craft level is too low for that work.`;
      if (check.reason === 'not_learned') return `${crafter.username} hasn't learned that work yet.`;
      if (check.reason === 'level_too_low') return `${crafter.username} isn't high enough level for that work.`;
      return ENQUEUE_ERROR_TEXT[check.reason];
    }
    if (ownerSession.getGold() < tipGold) return 'Not enough gold for that tip.';
    const escrow = ownerSession.takeEscrow(recipe, choice);
    if (!escrow) return ENQUEUE_ERROR_TEXT.missing_ingredients;
    if (tipGold > 0) ownerSession.deductGold(tipGold, 'gold_tips_offered');
    const job = buildJob(recipe, choice);
    const commission = this.commissions.add({
      owner,
      crafter: crafter.username,
      recipeId,
      choice: {
        targetKey: choice.targetKey,
        ...(job.insertItemId ? { insertItemId: job.insertItemId } : {}),
        ...(job.socketIndex !== undefined ? { socketIndex: job.socketIndex } : {}),
      },
      escrow,
      tipGold,
      createdAt: now,
    });
    this.saveTogether(owner);
    const itemName = this.itemName(choice.targetKey);
    ownerSession.addLogEntry(`Asked ${crafter.username} to do ${recipe.name} on your ${itemName}.`, 'unlock');
    this.notify.notify(crafter.username, 'commission_received', {
      title: 'Work request',
      body: `${owner} asks you to do ${recipe.name} on their ${itemName}${tipGold > 0 ? ` for a ${tipGold} gold tip` : ''}.`,
      payload: { commissionId: commission.id, fromUsername: owner },
    });
    this.sendStateToPlayer(owner);
    this.sendStateToPlayer(crafter.username);
    return null;
  }

  /** The crafter takes on or turns down a request. Returns why it can't be answered, or null. */
  respondCommission(crafter: string, id: string, accept: boolean, now: number = Date.now()): string | null {
    const commission = this.commissions.get(id);
    if (!commission || commission.crafter !== crafter || commission.acceptedAt !== undefined || this.suspending.has(crafter)) return 'That request is no longer open.';
    const recipe = this.content.getRecipe(commission.recipeId);
    const itemName = this.itemName(commission.choice.targetKey);
    if (!accept) {
      this.returnCommission(commission);
      this.sessions.get(crafter)?.addLogEntry(`Turned down ${commission.owner}'s request.`, 'notice');
      this.notify.notify(commission.owner, 'commission_answered', {
        title: 'Request turned down',
        body: `${crafter} turned down your request. Your ${itemName} and materials are back with you.`,
        payload: { commissionId: id },
      });
      this.sendStateToPlayer(crafter);
      return null;
    }
    const session = this.sessions.get(crafter);
    if (!session || !recipe) return ENQUEUE_ERROR_TEXT.unknown_recipe;
    const block = crafterBlock(recipe, session.getClassName(), session.getLevel(), session.getCraftLevel(), session.getKnownRecipeIds())
      ?? stationBlock(recipe, session.getRoomTypeId());
    if (block) return ENQUEUE_ERROR_TEXT[block];
    if (!session.pushCommissionJob(commissionJob(commission), now)) return ENQUEUE_ERROR_TEXT.queue_full;
    this.commissions.markAccepted(id, now);
    this.saveTogether(crafter);
    session.addLogEntry(`Took on ${recipe.name} for ${commission.owner}.`, 'unlock');
    this.notify.notify(commission.owner, 'commission_answered', {
      title: 'Request taken on',
      body: `${crafter} started ${recipe.name} on your ${itemName}.`,
      payload: { commissionId: id },
    });
    this.sendStateToPlayer(crafter);
    this.sendStateToPlayer(commission.owner);
    return null;
  }

  /** The owner takes back a request the crafter hasn't started. */
  withdrawCommission(owner: string, id: string): string | null {
    const commission = this.commissions.get(id);
    if (!commission || commission.owner !== owner) return 'That request is no longer open.';
    if (commission.acceptedAt !== undefined) return `${commission.crafter} has already started; ask them to cancel it.`;
    this.returnCommission(commission);
    this.sessions.get(owner)?.addLogEntry(`Took back your request to ${commission.crafter}.`, 'notice');
    this.sendStateToPlayer(commission.crafter);
    return null;
  }

  /** Close a commission and send its escrow and tip back to the owner. */
  private returnCommission(commission: Commission): void {
    this.commissions.remove(commission.id);
    this.deliverItems(commission.owner, commission.crafter, commission.escrow);
    this.giveBackGold(commission.owner, commission.crafter, commission.tipGold, 'gold_tips_returned');
    this.saveTogether(commission.owner);
    this.sendStateToPlayer(commission.owner);
  }

  /** Into the bags where they fit; the rest waits in the mailbox, where it can't be sent back. */
  private deliverItems(toUsername: string, fromUsername: string, items: readonly ItemStack[]): void {
    const session = this.suspending.has(toUsername) ? undefined : this.sessions.get(toUsername);
    for (const item of items) {
      if (session?.addToInventory(item.itemId, item.quantity)) continue;
      this.mailboxes.addEntry(toUsername, fromUsername, item.itemId, item.quantity, { commission: true });
    }
  }

  /** Not while they are being suspended: the save already taken may still hold the job, so it would pay twice. */
  private mailCraftOverflow(username: string, items: readonly ItemStack[], gold: number): void {
    if (this.suspending.has(username)) return;
    for (const { itemId, quantity } of items) this.mailboxes.addEntry(username, CRAFT_QUEUE_SENDER, itemId, quantity, { returned: true });
    this.giveBackGold(username, CRAFT_QUEUE_SENDER, gold, 'gold_refunds');
    this.saveTogether(username);
    const what = [...items.map(item => this.contentsLabel(item)), ...(gold > 0 ? [this.contentsLabel({ gold })] : [])].join(', ');
    this.sessions.get(username)?.addLogEntry(`You couldn't carry all of it. In your mailbox: ${what}.`, 'notice');
  }

  /** A commission job left the crafter's queue: finished, failed or cancelled. */
  private endCommission(crafter: string, job: CraftJob, items: ItemStack[], outcome: 'success' | 'failure' | 'cancelled'): void {
    if (!job.commission) return;
    const record = this.commissions.remove(job.commission.id);
    const owner = record?.owner ?? job.commission.owner;
    const tip = record?.tipGold ?? 0;
    const recipeName = this.content.getRecipe(job.recipeId)?.name ?? 'Your commission';
    this.deliverItems(owner, crafter, outcome === 'cancelled' && record ? record.escrow : items);
    this.saveTogether(owner, crafter);
    let body: string;
    if (outcome === 'cancelled') {
      this.giveBackGold(owner, crafter, tip, 'gold_tips_returned');
      body = `${crafter} cancelled ${recipeName}. Your item and materials are back with you.`;
    } else {
      if (tip > 0) {
        this.giveBackGold(crafter, owner, tip, 'gold_tips_earned');
        this.sessions.get(crafter)?.addLogEntry(`${owner} tipped you ${tip} gold.`, 'loot');
      }
      const worked = items[0] ? this.itemName(items[0].itemId) : 'your item';
      body = outcome === 'success'
        ? `${crafter} finished ${recipeName}: ${worked} is back with you.`
        : `${crafter}'s ${recipeName} failed. The materials were used up; ${worked} is back with you unchanged.`;
    }
    this.sessions.get(owner)?.addLogEntry(body, outcome === 'success' ? 'unlock' : 'notice');
    this.notify.notify(owner, 'commission_finished', {
      title: outcome === 'success' ? 'Commission finished' : outcome === 'failure' ? 'Commission failed' : 'Commission cancelled',
      body,
      payload: { commissionId: job.commission.id },
    });
    this.sendStateToPlayer(owner);
  }

  private expireCommissions(now: number): void {
    for (const commission of this.commissions.expired(now)) {
      this.returnCommission(commission);
      this.sessions.get(commission.owner)?.addLogEntry(`${commission.crafter} didn't answer your request in time. Your things are back with you.`, 'notice');
      this.sendStateToPlayer(commission.crafter);
    }
  }

  /** After a restart: an accepted commission whose job didn't survive in the crafter's save goes back to its owner. */
  reconcileCommissions(): number {
    let returned = 0;
    for (const commission of this.commissions.all()) {
      if (commission.acceptedAt === undefined) continue;
      if (this.sessions.get(commission.crafter)?.hasCommissionJob(commission.id)) continue;
      this.returnCommission(commission);
      returned++;
    }
    return returned;
  }

  /** Returns why the gift can't be accepted, or null once it has been. */
  acceptGift(username: string, entryId: string): string | null {
    const session = this.sessions.get(username);
    if (!session || this.suspending.has(username)) return 'No session';
    const entry = this.mailboxes.findEntry(username, entryId);
    if (!entry) return GIFT_NOT_FOUND;
    if (!session.hasCharacter()) return 'Choose a class before you take a gift';
    if (entry.gold && entry.gold > this.goldRoom(username)) return 'You can\'t carry that much gold. Spend some first.';
    if (entry.itemId && !session.addToInventory(entry.itemId, entry.quantity ?? 1)) return 'Inventory full for that item (max 99)';
    if (entry.gold) session.grantGold(entry.gold, entry.goldReason ?? (entry.staffGiftId !== undefined ? 'gold_gifts' : entry.war ? 'gold_guild_rooms' : entry.market ? 'gold_market_earned' : entry.returned ? 'gold_gifts_returned' : 'gold_gifts_received'));

    this.mailboxes.removeEntry(username, entryId);
    session.noteGiftClaimed(entryId);
    session.addLogEntry(`Accepted ${this.contentsLabel(entry)} from ${entry.fromUsername}`, 'loot');

    this.sendStateToPlayer(username);
    return null;
  }

  /** Returns why the gift can't be declined, or null once it has been. One that already came back is only thrown away with `discard`. */
  denyGift(username: string, entryId: string, discard = false): string | null {
    const entry = this.mailboxes.findEntry(username, entryId);
    if (!entry) return GIFT_NOT_FOUND;
    const returnTo = this.accountStore.findByUsername(entry.fromUsername)?.username;
    if (entry.commission) return 'Items back from a commission can\'t be sent back. Take it once you have room.';
    if (entry.market) return 'Things from the Market can\'t be sent back or thrown away. Take them once you have room.';
    const thrownAway = entry.returned || entry.war || entry.staffGiftId !== undefined;
    if (entry.returned && !discard) return 'That gift already came back to you. Take it, or reload the page to throw it away.';
    if (!thrownAway && !returnTo) return 'That gift can\'t be sent back';

    if (thrownAway) {
      this.mailboxes.removeEntry(username, entryId);
      // Other gold in the mail, a dungeon pot's too, isn't counted as made until it is taken, and an artisan's is still counted as spent.
      if (entry.returned && entry.gold && entry.goldReason !== 'gold_refunds' && entry.goldReason !== 'gold_dungeons') this.outcomes?.event([username], 'gold_discarded', entry.gold);
    } else if (returnTo) {
      this.mailboxes.sendBack(username, entryId, returnTo);
      this.sendStateToPlayer(returnTo);
    }
    const session = this.sessions.get(username);
    session?.addLogEntry(`${thrownAway ? 'Discarded' : 'Declined'} ${this.contentsLabel(entry)} from ${entry.fromUsername}`, 'notice');

    this.sendStateToPlayer(username);
    return null;
  }

  /** Each gift goes back to its sender once; one whose sender has no account stays where it is. */
  private returnExpiredGifts(now: number): void {
    if (now < this.nextGiftSweepAt) return;
    this.nextGiftSweepAt = now + GIFT_SWEEP_MS;
    for (const { username, entry } of this.mailboxes.expired(now, GIFT_EXPIRY_MS)) {
      const returnTo = this.accountStore.findByUsername(entry.fromUsername)?.username;
      if (!returnTo || !this.mailboxes.sendBack(username, entry.id, returnTo)) continue;
      const what = this.contentsLabel(entry);
      this.sessions.get(username)?.addLogEntry(`A gift from ${returnTo} waited too long and went back: ${what}.`, 'notice');
      this.sessions.get(returnTo)?.addLogEntry(`${username} didn't open your gift in time. It is back in your mailbox: ${what}.`, 'notice');
      this.sendStateToPlayer(username);
      this.sendStateToPlayer(returnTo);
    }
  }

  private goldRoom(username: string): number {
    return MAX_GOLD - (this.sessions.get(username)?.getGold() ?? 0);
  }

  /** `returned`, so it never runs out and can't be sent back to a player with the dungeon's name. */
  private mailPot(username: string, from: string, { gold, items }: RunPot): void {
    if (gold > 0) this.mailboxes.addContents(username, from, { gold }, { returned: true, goldReason: 'gold_dungeons' });
    for (const [itemId, quantity] of Object.entries(items)) {
      for (let left = quantity; left > 0; left -= MAX_STACK) {
        this.mailboxes.addEntry(username, from, itemId, Math.min(left, MAX_STACK), { returned: true });
      }
    }
  }

  /** Into the purse as far as it fits; the rest waits in the mailbox. */
  private giveBackGold(username: string, fromUsername: string, gold: number, reason: 'gold_trades_returned' | 'gold_tips_returned' | 'gold_tips_earned' | 'gold_refunds' | 'gold_market_earned', market?: MailboxEntry['market']): void {
    if (gold <= 0) return;
    const session = this.suspending.has(username) ? undefined : this.sessions.get(username);
    const fits = session?.hasCharacter() ? Math.min(gold, this.goldRoom(username)) : 0;
    if (fits > 0) session?.grantGold(fits, reason);
    if (gold > fits) this.mailboxes.addContents(username, fromUsername, { gold: gold - fits }, { ...(reason === 'gold_tips_earned' ? { commission: true } : { returned: true }), ...(market ? { market } : { goldReason: reason }) });
    this.saveTogether(username);
  }

  /** At startup, so entries taken in from old saves are in the store before any player save drops them. */
  saveMailboxes(): Promise<void> {
    return this.inSaveOrder(async () => {
      const boxes = this.mailboxes.snapshot();
      const since = this.renames.length;
      await this.mailboxStore?.save(boxes);
      this.savedMailboxes = this.mailboxesNow(boxes, since);
    });
  }

  /**
   * Puts staff gifts in mailboxes, all or none. They are in the mailbox file, and `record` has settled, before any
   * player can take one. See docs/architecture/social.md → Gifts from staff.
   */
  deliverStaffGifts(gifts: Mailboxes, record: () => Promise<void>): Promise<void> {
    const asked = this.renames.length;
    return this.inSaveOrder(async () => {
      const boxes = mailboxesWithEntriesFrom(this.mailboxesNow(gifts, asked), this.savedMailboxes);
      const since = this.renames.length;
      await this.mailboxStore?.save(boxes);
      this.savedMailboxes = this.mailboxesNow(boxes, since);
      await record();
      const delivered = this.mailboxesNow(gifts, asked);
      for (const [username, entries] of delivered) this.mailboxes.mergeEntries(username, entries);
      for (const username of delivered.keys()) {
        if (this.playerConnections.has(username)) this.sendStateToPlayer(username);
      }
    });
  }

  /** A player's state as it would be saved now, or a suspended player's saved file. */
  async readSaveData(username: string): Promise<{ data: PlayerSaveData; live: boolean } | null> {
    const session = this.sessions.get(username);
    if (session) return { data: this.saveDataFor(session), live: true };
    const data = await this.loadSaveData(username);
    return data ? { data, live: false } : null;
  }

  private async loadSaveData(username: string): Promise<PlayerSaveData | null> {
    const unsaved = this.unsavedLeavers.get(username);
    return unsaved ? structuredClone(unsaved) : this.loadOwnFile(username);
  }

  /** A renamed player's old file is theirs until a save deletes it, whoever has the old name by now. */
  private async loadOwnFile(username: string): Promise<PlayerSaveData | null> {
    return this.isStaleSave(username) ? null : this.store.load(username);
  }

  private isStaleSave(username: string): boolean {
    return this.staleSaves.some(({ from }) => from === username);
  }

  private contentsLabel({ itemId, quantity, gold }: MailboxContents): string {
    return [
      ...(itemId ? [this.giftLabel(itemId, quantity ?? 1)] : []),
      ...(gold ? [`${gold.toLocaleString('en-US')} gold`] : []),
    ].join(' and ');
  }

  private giftLabel(itemId: string, quantity: number): string {
    const name = this.content.getItem(itemId)?.name ?? itemId;
    return quantity > 1 ? `${name} x${quantity}` : name;
  }

  /** A shutdown can land during a periodic save, and an older mailbox file must not be written last. */
  private inSaveOrder(pass: () => Promise<void>): Promise<void> {
    const done = this.saveQueue.then(pass);
    this.saveQueue = done.catch(() => {});
    return done;
  }

  /** A mailbox fault mustn't cost every player's progress too, so it is logged and tried again next pass. */
  private async writeMailboxes(boxes: Mailboxes, since: number): Promise<boolean> {
    try {
      await this.mailboxStore?.save(boxes);
      this.savedMailboxes = this.mailboxesNow(boxes, since);
      return true;
    } catch (err) {
      console.error('[PlayerManager] Failed to save mailboxes:', err);
      return false;
    }
  }

  /** What went wrong, or undefined. Without it the pass goes on, unless an older journal is still on disk: that one would undo this pass at the next boot. */
  private async writeJournal(entry: SaveJournalEntry): Promise<unknown> {
    try {
      await this.saveJournal!.save(entry);
      this.journalOnDisk = true;
      return undefined;
    } catch (err) {
      if (this.journalOnDisk) throw err;
      console.error('[PlayerManager] Failed to write the save journal:', err);
      return err ?? new Error('No save journal');
    }
  }

  /** What a settled day pays, and what the Market moved, may only be written behind a journal, so only players with no part in anything shared are saved. */
  private async saveUninvolved(store: GameStateStore, data: readonly PlayerSaveData[], together: ReadonlySet<string>): Promise<void> {
    const alone = data.filter(({ username, claimedGiftIds }) => !together.has(username) && !claimedGiftIds?.length);
    if (alone.length > 0) await store.saveAll(alone);
  }

  private announceWarDays(days: readonly (() => void)[]): void {
    this.unsavedWarDays = this.unsavedWarDays.filter(day => !days.includes(day));
    for (const announce of days) {
      try { announce(); } catch (err) { console.error('[PlayerManager] Failed to announce guild room battles:', err); }
    }
  }

  private async clearJournal(): Promise<void> {
    try {
      await this.saveJournal!.clear();
      this.journalOnDisk = false;
    } catch (err) {
      console.error('[PlayerManager] Failed to clear the save journal:', err);
    }
  }

  /** What `username` may offer in a trade, one whole-number line per item, or why it's refused. */
  tradeOffer(username: string, rawItems: unknown, rawGold?: unknown): ParsedOffer | ServerErrorMessage {
    const offer = parseOffer(rawItems, rawGold);
    if (!offer) return tradeRefusal(INVALID_TRADE_ITEMS);
    const session = this.sessions.get(username);
    for (const { itemId } of offer.items) {
      const kept = session?.protectedItemRefusal(itemId);
      if (kept) return kept;
    }
    return offer;
  }

  /** Null once the offer is out and its gold is set aside. */
  proposeTrade(username: string, targetUsername: string, rawItems: unknown, rawGold?: unknown): ServerErrorMessage | null {
    if (isGuestName(targetUsername) && this.sessions.has(targetUsername)) return tradeRefusal(guestTargetRefusal(targetUsername, NO_GUEST_TRADE));
    const target = this.accountStore.findByUsername(targetUsername);
    if (!target?.username) return tradeRefusal('Player not found');
    if (this.away.has(target.username) && !target.deactivated) return tradeRefusal(awayRefusal(target.username));
    if (target.deactivated || !this.canTradeNow(username, target.username)) return tradeRefusal(TRADE_PLAYER_AWAY);
    const offer = this.tradeOffer(username, rawItems, rawGold);
    if ('type' in offer) return offer;
    const session = this.sessions.get(username);
    if (!session || session.getGold() < offer.gold) return tradeRefusal('You don\'t have that much gold');
    const trade = this.trades.proposeTrade(
      username, target.username, offer.items,
      (u, itemId, qty) => this.hasItemInInventory(u, itemId, qty),
      (a, b) => this.isTradeBlocked(a, b),
      offer.gold,
    );
    if (typeof trade === 'string') return tradeRefusal(trade);
    if (offer.gold > 0) {
      session.deductGold(offer.gold, 'gold_trades_offered');
      this.saveTogether(username);
    }
    this.notifyTrade(target.username, 'proposed', username, trade.id);
    this.sendStateToPlayer(username);
    this.sendStateToPlayer(target.username);
    return null;
  }

  /** Replaces this player's side. Only the difference in gold moves. */
  counterTrade(username: string, tradeId: string, rawItems: unknown, rawGold?: unknown): ServerErrorMessage | null {
    const partner = this.trades.getTradePartner(tradeId, username);
    const before = this.trades.getTrade(tradeId);
    if (!partner || !before) return tradeRefusal(TRADE_NOT_FOUND);
    if (!this.canTradeNow(username, partner)) return tradeRefusal(TRADE_PLAYER_AWAY);
    if (hasTradeGold(before) && rawGold === undefined) return UNSEEN_GOLD_REFUSAL;
    const offer = this.tradeOffer(username, rawItems, rawGold);
    if ('type' in offer) return offer;
    const session = this.sessions.get(username);
    const held = (before.initiator.username === username ? before.initiator : before.target)?.gold ?? 0;
    if (!session || session.getGold() < offer.gold - held) return tradeRefusal('You don\'t have that much gold');
    const trade = this.trades.counterTrade(tradeId, username, offer.items, (u, itemId, qty) => this.hasItemInInventory(u, itemId, qty), offer.gold);
    if (typeof trade === 'string') return tradeRefusal(trade);
    if (offer.gold > held) session.deductGold(offer.gold - held, 'gold_trades_offered');
    else this.giveBackGold(username, partner, held - offer.gold, 'gold_trades_returned');
    if (offer.gold !== held) this.saveTogether(username);
    this.notifyTrade(partner, 'countered', username, tradeId);
    this.sendStateToPlayer(username);
    this.sendStateToPlayer(partner);
    return null;
  }

  /** `rawSeenGold` is the gold the player's page showed, going out and coming in. */
  confirmTrade(username: string, tradeId: string, nonce: string, rawSeenGold?: unknown): ServerErrorMessage | null {
    const partner = this.trades.getTradePartner(tradeId, username);
    const trade = this.trades.getTrade(tradeId);
    if (!partner || !trade?.target) return tradeRefusal(TRADE_NOT_FOUND);
    if (!this.canTradeNow(username, partner)) return tradeRefusal(TRADE_PLAYER_AWAY);
    const [mine, theirs] = trade.initiator.username === username ? [trade.initiator, trade.target] : [trade.target, trade.initiator];
    const sides = [username, partner];
    if (hasTradeGold(trade)) {
      const seen = rawSeenGold as { give?: unknown; get?: unknown } | null | undefined;
      if (seen?.give !== (mine.gold ?? 0) || seen?.get !== (theirs.gold ?? 0)) {
        this.sendStateToPlayer(username);
        return seen ? { type: 'error', message: TRADE_NONCE_MISMATCH, code: 'trade_nonce_mismatch' } : UNSEEN_GOLD_REFUSAL;
      }
    }

    const result = this.trades.confirmTrade(
      tradeId, username, nonce,
      (u, itemId, qty) => this.hasItemInInventory(u, itemId, qty),
      (u, itemId) => this.sessions.get(u)?.getInventoryCount(itemId) ?? 0,
      u => this.goldRoom(u),
    );
    if (typeof result === 'string') {
      if (result === TRADE_NO_LONGER_VALID) this.returnTradeGold(trade);
      for (const side of sides) this.sendStateToPlayer(side);
      return result === TRADE_NONCE_MISMATCH ? { type: 'error', message: result, code: 'trade_nonce_mismatch' } : tradeRefusal(result);
    }
    if ('success' in result) {
      const full = result.affectedPlayer === 'initiator' ? trade.initiator.username : trade.target.username;
      const [your, their] = result.reason === 'purse_full'
        ? ['You can\'t carry that much gold', 'They can\'t carry that much gold']
        : [`Your inventory is full for that item (max ${MAX_STACK})`, `Their inventory is full for that item (max ${MAX_STACK})`];
      this.sendErrorToPlayer(partner, partner === full ? your : their);
      for (const side of sides) this.sendStateToPlayer(side);
      return tradeRefusal(username === full ? your : their);
    }

    const { initiatorOffer, targetOffer } = result;
    const initiator = this.sessions.get(initiatorOffer.username);
    const target = this.sessions.get(targetOffer.username);
    const failure = initiator && target ? swapTradeItems(initiator, initiatorOffer.items, target, targetOffer.items) : 'item_missing';
    if (!initiator || !target || failure) {
      this.returnTradeGold(trade);
      for (const side of sides) this.sendStateToPlayer(side);
      return tradeRefusal(failure === 'inventory_full' ? 'Trade failed — inventory full' : 'Trade failed — item no longer available');
    }
    this.saveTogether(...sides);
    if (targetOffer.gold) initiator.grantGold(targetOffer.gold, 'gold_trades_earned');
    if (initiatorOffer.gold) target.grantGold(initiatorOffer.gold, 'gold_trades_earned');
    initiator.addLogEntry(`Trade complete: received ${this.offerLabel(targetOffer)} from ${targetOffer.username}`, 'loot');
    target.addLogEntry(`Trade complete: received ${this.offerLabel(initiatorOffer)} from ${initiatorOffer.username}`, 'loot');
    this.notifyTrade(partner, 'completed', username, tradeId);
    for (const side of sides) this.sendStateToPlayer(side);
    return null;
  }

  cancelTrade(username: string, tradeId: string): void {
    const partner = this.trades.getTradePartner(tradeId, username);
    const cancelled = this.trades.cancelTrade(tradeId, username, 'Trade cancelled');
    if (cancelled) this.returnTradeGold(cancelled);
    if (cancelled && partner) {
      this.notifyTrade(partner, 'cancelled', username, tradeId);
      this.sendStateToPlayer(partner);
    }
    this.sendStateToPlayer(username);
  }

  /** Gold held by saved trades that could not be read back. Call once every session is restored. */
  returnDroppedTradeGold(dropped: readonly { username: string; gold: number }[]): void {
    for (const { username, gold } of dropped) {
      this.giveBackGold(this.accountStore.findByUsername(username)?.username ?? username, 'a trade', gold, 'gold_trades_returned');
    }
  }

  private canTradeNow(username: string, partner: string): boolean {
    return [username, partner].every(name => !this.suspending.has(name) && !this.away.has(name) && !isGuestName(name));
  }

  /** Both sides' gold goes back. The trade must be out of the trade system by now. */
  private returnTradeGold(trade: TradeState): void {
    const sides: [TradeOffer, string | undefined][] = [[trade.initiator, trade.target?.username]];
    if (trade.target) sides.push([trade.target, trade.initiator.username]);
    for (const [side, partner] of sides) {
      if (!side.gold) continue;
      this.giveBackGold(side.username, partner ?? 'a trade', side.gold, 'gold_trades_returned');
      this.sessions.get(side.username)?.addLogEntry(`${side.gold.toLocaleString('en-US')} gold from your trade with ${partner ?? 'a player'} is back with you.`, 'notice');
    }
  }

  private offerLabel({ items, gold }: TradeOffer): string {
    return [
      ...items.map(({ itemId, quantity }) => this.giftLabel(itemId, quantity)),
      ...(gold ? [`${gold.toLocaleString('en-US')} gold`] : []),
    ].join(', ');
  }

  /** Check if a player has an item in their unequipped inventory. */
  hasItemInInventory(username: string, itemId: string, quantity: number = 1): boolean {
    const session = this.sessions.get(username);
    if (!session) return false;
    return session.getInventoryCount(itemId) >= quantity;
  }

  /** Saves every session, the mailboxes, the trades, the commissions, the Market and, with a journal, the guilds. See docs/architecture/persistence.md → Save journal. */
  saveAll(store: GameStateStore): Promise<void> {
    return this.inSaveOrder(async () => {
      this.pruneExpiredInvites();
      for (const { username } of this.away.all()) {
        const save = this.away.refresh(username);
        if (save) this.unsavedLeavers.set(username, save);
      }
      const since = this.renames.length;
      const boxes = this.mailboxes.snapshot();
      const leavers = [...this.unsavedLeavers.values()];
      const data = [...this.getAllSaveData(), ...leavers];
      const guilds = this.saveJournal ? this.guildStore.snapshot() : null;
      const trades = structuredClone(this.trades.getAllTrades());
      const { staleSaves } = this;
      // Someone else may have the old name by now, and their save under it stays.
      const usernames = data.map(({ username }) => username);
      const renamedPlayers = staleSaves.filter(({ from }) => !usernames.includes(from));
      const commissions = this.commissions.snapshot();
      const takenCosmetics = this.cosmeticGrants.takenNow();
      const sentBack = this.mailboxes.sentBackIds();
      // Whoever took an old name writes over the renamed player's only file, so the two are saved together.
      const together = new Set([...this.savedTogether, ...usernames.filter(username => this.isStaleSave(username))]);
      this.savedTogether = new Set();
      const war = this.guildWarStore ? this.guildWar.snapshot() : null;
      const warDays = [...this.unsavedWarDays];
      const market = this.marketStore && this.market.system.changes !== this.savedMarketChanges ? this.market.system.snapshot() : null;
      const removed = this.mailboxes.takeRemoved();
      // New entries land before player files change, and old ones go after, so a crash mid-pass can't lose a gift.
      const onDiskOrRemoved = mailboxesWithEntriesFrom(this.savedMailboxes, removed);
      const withNewEntries = mailboxesWithEntriesFrom(onDiskOrRemoved, boxes, sentBack);
      try {
        if (guilds && (together.size > 0 || this.journalOnDisk || warDays.length > 0 || market || staleSaves.length > 0)) {
          const journalFault = await this.writeJournal({
            guilds,
            players: data.filter(({ username }) => together.has(username)),
            mailboxes: Array.from(withNewEntries, ([username, entries]) => ({ username, entries })),
            sentBackIds: [...sentBack],
            trades,
            commissions,
            ...(war && war.changes !== this.savedWarChanges ? { guildWar: war.state } : {}),
            ...(market ? { market: market.state } : {}),
            ...(renamedPlayers.length > 0 ? { renamed: renamedPlayers } : {}),
          });
          if (journalFault !== undefined && (warDays.length > 0 || market)) {
            await this.saveUninvolved(store, data, together);
            throw journalFault;
          }
          this.announceWarDays(warDays);
        }
        const mailboxesSaved = await this.writeMailboxes(withNewEntries, since);
        // Without a journal on disk, nothing that must be saved together follows a part that failed.
        const canRepair = this.journalOnDisk || together.size === 0 || !this.saveJournal;
        const tradeFault = this.tradeStore && (mailboxesSaved || canRepair) ? await faultOf(this.tradeStore.save(trades)) : undefined;
        const marketFault = market ? await this.saveMarket(market) : undefined;
        const guildsMayGo = canRepair || (mailboxesSaved && tradeFault === undefined);
        const guildFault = guilds && guildsMayGo ? await faultOf(this.guildStore.save(guilds)) : undefined;
        const warFault = war && guildsMayGo && war.changes !== this.savedWarChanges ? await this.saveGuildWar(war) : undefined;
        const fault = guildFault ?? tradeFault ?? marketFault ?? warFault;
        const halfSaved = (fault !== undefined || !mailboxesSaved) && !canRepair;
        const players = halfSaved ? data.filter(({ username }) => !together.has(username)) : data;
        if (players.length > 0) await store.saveAll(players);
        const saved = new Set(players.map(({ username }) => username));
        this.cosmeticGrants.settle(takenCosmetics.filter(({ username }) => saved.has(username)).map(row => ({ ...row, username: this.nameNow(row.username, since) })));
        if (!halfSaved && staleSaves.length > 0) {
          await deleteRenamedSaves(store, renamedPlayers, usernames);
          this.staleSaves = this.staleSaves.filter(rename => !staleSaves.includes(rename));
        }
        for (const leaver of leavers) {
          if (players.includes(leaver) && this.unsavedLeavers.get(leaver.username) === leaver) this.unsavedLeavers.delete(leaver.username);
        }
        if (!halfSaved) await this.commissionStore?.save(commissions);
        if (fault !== undefined) throw fault;
        if (halfSaved) this.saveTogether(...[...together].map(name => this.nameNow(name, since)));
        if (this.journalOnDisk && mailboxesSaved) await this.clearJournal();
        if (!guilds && mailboxesSaved) this.announceWarDays(warDays);
      } catch (err) {
        this.saveTogether(...[...together].map(name => this.nameNow(name, since)));
        this.mailboxes.putBackRemoved(this.mailboxesNow(removed, since));
        throw err;
      }
      if (!await this.writeMailboxes(boxes, since)) return;
      this.mailboxes.forgetSentBack(sentBack);
      for (const { username, claimedGiftIds } of data) {
        if (claimedGiftIds) this.sessions.get(this.nameNow(username, since))?.forgetClaimedGifts(claimedGiftIds);
      }
    }).finally(() => this.saveWaitingCosmetics());
  }

  private saveWaitingCosmetics(): Promise<void> {
    return this.cosmeticGrants.flush().catch(err => console.error('[PlayerManager] Failed to save waiting cosmetics:', err));
  }

  private async saveMarket({ state, changes }: ReturnType<Market['system']['snapshot']>): Promise<unknown> {
    const fault = await faultOf(this.marketStore!.save(state));
    if (fault === undefined) this.savedMarketChanges = changes;
    return fault;
  }

  private async saveGuildWar({ state, changes }: ReturnType<GuildWar['snapshot']>): Promise<unknown> {
    const fault = await faultOf(this.guildWarStore!.save(state));
    if (fault === undefined) this.savedWarChanges = changes;
    return fault;
  }

  /**
   * Add a "Server shutting down" log entry to all sessions before saving.
   */
  addShutdownLog(): void {
    this.market.tellSellers(Infinity);
    for (const session of this.sessions.values()) {
      session.addLogEntry('Server shutting down — saving state...', 'battle');
    }
  }

  /**
   * Broadcast a party event to all current members of `partyId`, with a personalized
   * message for the subject of the event ("You were ..." vs "<name> was ...").
   * If the subject is no longer in the party (e.g. just kicked), they get a server
   * channel message instead.
   */
  broadcastPartyEvent(
    partyId: string,
    subjectUsername: string,
    selfText: string,
    othersText: string,
  ): void {
    const party = this.parties.getParty(partyId);
    if (!party) return;

    const timestamp = Date.now();
    const subjectInParty = party.members.some(m => m.username === subjectUsername);

    for (const member of party.members) {
      const text = member.username === subjectUsername ? selfText : othersText;
      this.sendChatToPlayer(member.username, {
        id: randomUUID(),
        channelType: 'party',
        channelId: partyId,
        senderUsername: 'Server',
        text,
        timestamp,
      });
    }

    if (!subjectInParty) {
      this.sendChatToPlayer(subjectUsername, {
        id: randomUUID(),
        channelType: 'server',
        channelId: 'server',
        senderUsername: 'Server',
        text: selfText,
        timestamp,
      });
    }
  }

  /**
   * Broadcast a server chat message to all existing sessions, or only to `only`.
   */
  broadcastServerMessage(text: string, only?: ReadonlySet<string>): void {
    const recipients = Array.from(this.sessions.entries())
      .filter(([u, s]) => s.hasCharacter() && (!only || only.has(u)))
      .map(([u]) => ({ username: u, send: (m: ChatMessage) => this.sendChatToPlayer(u, m) }));
    this.chat.sendMessage('Server', 'server', 'server', text, recipients);
  }
}

/** No code, so no toast, for a trade that is gone: a double tap gets that after the first tap worked. */
function tradeRefusal(message: string): ServerErrorMessage {
  return message === TRADE_NOT_FOUND ? { type: 'error', message } : { type: 'error', message, code: 'trade_refused' };
}

async function faultOf(work: Promise<void>): Promise<unknown> {
  try {
    await work;
    return undefined;
  } catch (err) {
    return err ?? new Error('Save failed');
  }
}

/** A token bucket: `burst` at once, then one more each `gapMs`. A dropped request spends nothing. */
function takeToken(budgets: WeakMap<PlayerSession, TokenBucket>, session: PlayerSession, now: number, burst: number, gapMs: number): boolean {
  const last = budgets.get(session);
  const refilled = last ? last.tokens + Math.max(0, now - last.at) / gapMs : burst;
  const tokens = Math.min(burst, refilled);
  if (tokens < 1) return false;
  budgets.set(session, { tokens: tokens - 1, at: now });
  return true;
}

const SYNC_CHAT_LIMIT = 200;
const SYNC_CHAT_DM_LIMIT = 100;
const SYNC_CHAT_GROUP_LIMIT = 50;

/** The newest messages overall, plus the newest DMs and party, guild or alliance lines however busy public chat has been. In time order. */
function latestChatBatch(history: readonly ChatMessage[]): ChatMessage[] {
  const picked = new Set(history.slice(-SYNC_CHAT_LIMIT));
  let dms = 0;
  let groups = 0;
  for (let i = history.length - 1; i >= 0 && (dms < SYNC_CHAT_DM_LIMIT || groups < SYNC_CHAT_GROUP_LIMIT); i--) {
    const bucket = chatBucket(history[i].channelType);
    if (bucket === 'dm' && dms < SYNC_CHAT_DM_LIMIT) {
      picked.add(history[i]);
      dms++;
    } else if (bucket === 'group' && groups < SYNC_CHAT_GROUP_LIMIT) {
      picked.add(history[i]);
      groups++;
    }
  }
  const seenIds = new Set<string>();
  const batch: ChatMessage[] = [];
  for (const message of history) {
    if (!picked.has(message) || seenIds.has(message.id)) continue;
    seenIds.add(message.id);
    batch.push(message);
  }
  return batch.sort((a, b) => a.timestamp - b.timestamp);
}

/** A saved queue on its map's grid, or null when any of its rooms is gone: a queue with a hole in it would jump. */
function restoreQueue(grid: HexGrid, saved: readonly { col: number; row: number }[] | undefined): HexTile[] | null {
  const queue: HexTile[] = [];
  for (const step of saved ?? []) {
    const tile = grid.getTile(offsetToCube(step));
    if (!tile) return null;
    queue.push(tile);
  }
  return queue;
}

/** A tapped push is ignored unless its id is at most 64 letters, digits, _ and -, and a season's id can hold more. */
function seasonNoticeId(prefix: string, occurrence: string): string {
  return `${prefix}-${createHash('sha256').update(occurrence).digest('hex').slice(0, 32)}`;
}

function chatExcerpt(text: string): string {
  return text.length > CHAT_EXCERPT_LENGTH ? `${text.slice(0, CHAT_EXCERPT_LENGTH)}…` : text;
}
