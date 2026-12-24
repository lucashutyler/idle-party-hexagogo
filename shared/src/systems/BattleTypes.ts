import type { ServerReportResultMessage } from './ReportTypes.js';
import type { ServerGuildLogMessage } from './GuildTypes.js';
import type { ServerGuildListMessage } from './GuildFinderTypes.js';
import type { InnNotice, ServerInnBoardMessage } from './InnTypes.js';
import type { ServerGuildLeaderboardMessage } from './GuildScoreTypes.js';
import type { ClientRequestSeasonMessage, ServerSeasonMessage } from './SeasonTypes.js';
import type { ClientArenaMessage, ServerArenaMatchMessage, ServerArenasMessage } from './ArenaTypes.js';
import type { ClientRequestDungeonRecordsMessage, ServerDungeonRecordsMessage } from './DungeonRecordTypes.js';
import type { EquipSlot, ItemDefinition } from './ItemTypes.js';
import type { FactionUnlock, Standings } from './FactionTypes.js';
import type { SetDefinition } from './SetTypes.js';
import type { PricedShop } from './ShopTypes.js';
import type { HenchmanOffer } from './HenchmanTypes.js';
import type { RecipeDefinition, CraftQueueState, ActiveJobProgress, EnhanceChoice } from './CraftingTypes.js';
import type { ClientMarketMessage, ServerMarketPageMessage, ServerMarketResultMessage } from './MarketTypes.js';
import type { ClientCommissionRequestMessage, ClientCommissionRespondMessage, ClientCommissionWithdrawMessage } from './CommissionTypes.js';
import type { ClientCombatSnapshot, CombatEvent } from './CombatEvents.js';
import type {
  ClientSocialState,
  ClientSocialMessage,
  PlayerListEntry,
  ServerSocialStateMessage,
  ServerChatMessageMessage,
  ServerSyncChatMessage,
  ServerChatRemovedMessage,
  ServerTradeProposedMessage,
  ServerTradeCancelledMessage,
  ServerTradeCompletedMessage,
} from './SocialTypes.js';
import type { ServerChatReactionMessage } from './ChatReactions.js';
import type { PlayerPlace, ServerMessageRequestsMessage, ServerPlayerLocationsMessage } from './PrivacyTypes.js';
import type { ServerFriendInvitesMessage } from './FriendInviteTypes.js';
import type { SkillLoadout } from './SkillTypes.js';
import type { DungeonRunInfo, DungeonRunResult } from './DungeonTypes.js';
import type { ClientNotificationMessage, ServerNotificationMessage } from './NotificationTypes.js';
import type { RoomEntryFailureKind } from './RoomRequirements.js';
import type { CombatPrefs, ForecastRequestTarget, ForecastResult, ForecastStatus, ForecastTarget } from './ForecastTypes.js';
import type { MasteryEntry, MasterySummary } from './Mastery.js';
import type { AwayLedger } from './AwayTypes.js';
import type { LockTarget, RoomLockInfo } from './RoomLock.js';
import type { ClientRequestCodexMessage, CodexRef, ServerCodexMessage } from './CodexTypes.js';
import type {
  ClientAckCutsceneMessage, ClientCutscenes, ClientNpcTalkedMessage, ClientRequestCutsceneMessage, ClientSetCutsceneAutoplayMessage,
  ServerCutsceneMessage, ServerCutsceneWatchedMessage,
} from './CutsceneTypes.js';
import type { ClientRequestLoreMessage, ServerLorePageMessage } from './LoreTypes.js';
import type { ClientSetVictoryPoseMessage, ClientUseEmoteMessage } from './EmoteTypes.js';
import type { ClientPlayDiceMessage, ServerDiceResultMessage } from './DiceTypes.js';
import type { ClientBuyCosmeticMessage, ClientSetCosmeticsMessage, OwnCosmetics, PlayerLook, WornNames } from './CosmeticTypes.js';
import type {
  ClientRequestThemeSubmissionsMessage, ClientSubmitThemeMessage, ClientWithdrawThemeMessage, ServerThemeSubmissionsMessage,
} from './ThemeTypes.js';

export type BattleTimerState = 'battle' | 'result';
export type BattleResult = 'victory' | 'defeat';
export type PartyState = 'idle' | 'moving' | 'in_battle';

export const RESULT_PAUSE = 600;      // ms to show victory/defeat before movement
export const MOVE_DURATION = 400;     // ms for tile movement (client animation)
export const GAME_VERSION = '2026.12.23.1'; // Keep in sync with PATCH_NOTES in client

// --- Protocol types (server → client, client → server) ---

export type BattleVisual = 'none' | 'fighting' | 'victory' | 'defeat' | 'retreat';

export interface ServerPartyState {
  col: number;
  row: number;
  state: PartyState;
  targetCol?: number;
  targetRow?: number;
  /** The current leg, on `currentMapId`. */
  path: { col: number; row: number }[];
  /** Present only while at least one door is left on the way. */
  route?: ServerPartyRoute;
}

/** A route through doors, possibly across maps. */
export interface ServerPartyRoute {
  destinationId: string;
  destinationMapId: string;
  /** Doors still ahead. */
  doors: number;
  /** Room steps still ahead, door steps included. */
  rooms: number;
  /** Some door ahead leads to another map, so hires stay behind. */
  leavesMap: boolean;
}

export interface ServerBattleState {
  state: BattleTimerState;
  result?: BattleResult;
  visual: BattleVisual;
  duration: number;
  /** Time left before the next fight, while no fight is live. */
  regroupMs?: number;
  /** Autorun is walking the party on. Only the server knows: a room any member has explored is open to all. */
  autoRunWalking?: boolean;
  /** Real time until Autorun leaves this fight, while it is waiting to. */
  autoRunLeaveMs?: number;
  /** A fight failed to run and the server is waiting to try again. */
  recovering?: boolean;
  /** This fight is against a timed boss, whatever the tier of its monsters. */
  timedBoss?: true;
  /** Always a full snapshot. */
  combat?: ClientCombatSnapshot;
}

/** Live combat stream: events and log lines since the last message, plus an optional snapshot. */
export interface ServerCombatMessage {
  type: 'combat';
  battleId: number;
  snapshot?: ClientCombatSnapshot;
  events: CombatEvent[];
  log: string[];
  /** One per line of `log`, in the same order. Older servers leave it out. */
  logKinds?: CombatLineKind[];
}

export type CombatLineKind = 'damage' | 'heal' | 'skill' | 'death' | 'other';

/** Tells the server whether this socket currently shows the combat view. */
export interface ClientCombatViewMessage {
  type: 'combat_view';
  visible: boolean;
}

export interface ClientCharacterState {
  className: string;
  level: number;
  xp: number;
  xpForNextLevel: number;
  maxHp: number;
  gold: number;
  baseDamage: number;
  damageType: string;
  skillLoadout: SkillLoadout;
  /** Skill IDs granted by currently equipped items/sets. Grants gate availability only —
   *  the player still equips granted skills into normal slots; losing the grant clears the slot. */
  grantedSkillIds: string[];
  inventory: Record<string, number>;
  equipment: Record<string, string | null>;
  /** XP rate tracking — in-memory only, resets on server restart. */
  xpRate: { startTime: number; totalXp: number };
  craftLevel: number;
  craftXp: number;
  combatPrefs?: CombatPrefs;
  mastery?: MasterySummary;
  /** Inventory items a quest still needs: they can't be destroyed, sold, gifted or traded. Absent when none. */
  questKeptItemIds?: string[];
  /** Moves whenever this player's Codex reply would change; clients refetch while the Codex is open. */
  codexVersion?: string;
  /** The level this player can't pass until they turn a quest in; XP is paused once they are at it. */
  levelLimit?: import('./QuestTypes.js').LevelLimit;
  /** Potion item ids on the belt, one per slot. */
  potionBelt?: (string | null)[];
  /** The elixir buff under way, if any. */
  activeElixir?: import('./ConsumableTypes.js').ActiveElixir;
  /** Saved gear and skill sets. Absent when none. */
  loadouts?: import('./LoadoutTypes.js').GearLoadout[];
  /** Recipes this player learned. Absent when none. */
  knownRecipeIds?: string[];
  /** The town room a portal scroll or a return to town takes them to. Absent when they have nowhere to go. */
  boundRoomId?: string;
  /** When this player can next return to town (epoch ms). Absent when they can now. */
  recallReadyAt?: number;
  /** Standing by faction id, for the factions that know this player. Absent when none do. */
  reputation?: Standings;
}

/** The Hero screen's XP gauge. See docs/architecture/combat.md → XP gauge. */
export interface ClientXpGauge {
  /** `run`: measured since this dungeon run began. */
  basis: 'measuring' | 'estimate' | 'settling' | 'steady' | 'run';
  /** Two significant figures; absent while measuring, and in a run until its first floor is cleared. */
  perHour?: number;
  /** No pack this room can roll pays anyone XP. */
  noXp?: true;
  /** The party wins under half its fights here. */
  losing?: true;
  /** Real ms from this push until the fight under way counts as long; 0 once it does. */
  longFightInMs?: number;
}

export interface ClientResetXpRateMessage {
  type: 'reset_xp_rate';
}

export interface OtherPlayerState {
  username: string;
  col: number;
  row: number;
  /** Which map this player is on. Clients hide players that aren't on the viewer's current map. */
  mapId?: string;
  zone: string;
  className?: string;
  /** The party this player belongs to. Surfaced to the client so the map
   *  modal can group co-located players into per-party boxes. Absent only
   *  in the brief transient window where a session has no party assigned. */
  partyId?: string;
  /** True while this player's party is inside a dungeon (parked at the entrance room). */
  inDungeon?: boolean;
  /** Name of the dungeon this player's party is currently delving (when inDungeon). */
  dungeonName?: string;
}

export type CombatLogType = 'battle' | 'victory' | 'defeat' | 'move' | 'notice' | 'discover' | 'loot' | 'unlock' | 'damage' | 'levelup' | 'retreat' | 'mastery' | 'opened' | 'codex';

export interface CombatLogEntry {
  id: number;
  text: string;
  type: CombatLogType;
  /** The room a line is about (an `opened` line names the room or door room that opened). */
  roomId?: string;
  /** What a `codex` line announces. */
  codex?: CodexRef;
}

export interface ServerStateMessage {
  type: 'state';
  username: string;
  party: ServerPartyState;
  battle: ServerBattleState;
  unlocked: string[];
  mapSize: number;
  /** The map the player's party is currently on. The client renders only this map's rooms. */
  currentMapId: string;
  /** Everyone else in this player's zone, which is as far as any reader looks. See docs/architecture/client.md. */
  otherPlayers: OtherPlayerState[];
  combatLog: CombatLogEntry[];
  battleCount: number;
  character: ClientCharacterState | null;
  /** Raw key of the zone the party is in, which is what zone chat addresses. Empty when it isn't in one. */
  zone: string;
  zoneName: string;
  social?: ClientSocialState;
  /** Item definitions for items the player currently owns (inventory + equipment). */
  itemDefinitions: Record<string, ItemDefinition>;
  /** Set definitions for sets that include items the player owns. */
  setDefinitions?: Record<string, SetDefinition>;
  /** Shop definition for the player's current room (if any). */
  shopDefinition?: PricedShop;
  /** Absent while there are none in this world. */
  cosmetics?: OwnCosmetics;
  /** The victory pose the player picked. Absent: their class's own. */
  victoryPose?: string;
  /** What the tiers of the factions in `character.reputation` open, by faction id. Absent when nothing this player knows of. */
  factionUnlocks?: Record<string, FactionUnlock[]>;
  /** Gold staked at dice today, over every table. Absent: none, or no dice table here. */
  diceStakedToday?: number;
  /** The percent of the level gap this player's class is spared while fighting alone. Absent: none. */
  soloHelp?: number;
  /** What selling pays right here, as a percent of an item's value. Absent: 100. */
  sellPercent?: number;
  /** What it pays away from this shop. Absent: the same as here. */
  bagSellPercent?: number;
  /** The recipes behind the current shop's artisan services, by id. */
  shopServiceRecipes?: Record<string, RecipeDefinition>;
  /** Henchmen the current room's shop offers for hire. */
  henchmanOffers?: HenchmanOffer[];
  /** Craft queue, progress on the active job, and craft skill. */
  crafting?: ClientCraftingProgress;
  /** Recipes this class can see. Separate from `crafting` because it almost never changes. */
  craftingCatalog?: ClientCraftingCatalog;
  /** Active quests the player has accepted (with live progress / status). */
  activeQuests?: import('./QuestTypes.js').QuestProgressEntry[];
  /** Completed quest history (most recent at the end). */
  completedQuests?: import('./QuestTypes.js').CompletedQuestEntry[];
  /** Last turn-in time per weekly quest — the server's cooldown clock, fed to `canAcceptQuest`. */
  weeklyCompletions?: Record<string, string>;
  /** Quest definitions the player is currently aware of (active + offered by NPC at current room). */
  questDefinitions?: Record<string, import('./QuestTypes.js').QuestDefinition>;
  /** Quest IDs offered by an NPC at the player's current room (for popup display). */
  offeredQuestIds?: string[];
  /** The NPC whose quests `offeredQuestIds` lists, if the current room has one. */
  questGiverNpcId?: string;
  /** Quests some NPC offers that this player can accept now (solo scope ignored). Sorted. */
  availableQuestIds?: string[];
  /** The player's next main-story steps. Absent from an older server and before a class is chosen. */
  questGuide?: import('./QuestTypes.js').QuestGuide;
  /** Display-name lookups for IDs referenced by the player's active/offered quests. Tiles are keyed by room GUID. */
  questResolutions?: {
    monsters: Record<string, string>;
    items: Record<string, string>;
    tiles: Record<string, { name: string; zoneName: string }>;
    /** Zone names for hunt objectives and dungeon names for clear objectives. */
    zones?: Record<string, string>;
    dungeons?: Record<string, string>;
    /** Names of recipes given as rewards. */
    recipes?: Record<string, string>;
    factions?: Record<string, string>;
  };
  /** Active dungeon run state (floor progress) — present only while the party is inside a dungeon. */
  dungeon?: DungeonRunInfo;
  /** Rooms on `currentMapId` this player has explored and another party member hasn't. Absent when there are none. */
  partyFog?: string[];
  /** The other waypoints this player has visited. Present only while the party stands at a waypoint, outside a dungeon. */
  waypoints?: import('../hex/Waypoint.js').ClientWaypoint[];
  /** What this player can gather in the party's room. Absent without a node there and inside a dungeon. */
  harvest?: import('./HarvestTypes.js').ClientHarvest;
  /** The last finished run, sent until the client acks it with `ack_dungeon_result`. In memory only. */
  dungeonResult?: DungeonRunResult;
  /** Absent when no scene waits and scenes play on their own. */
  cutscenes?: ClientCutscenes;
  /** In memory only: a restart starts it over. */
  xpGauge?: ClientXpGauge;
  /** Timestamp of the newest chat line the player has seen on any device; 0 until one says. */
  chatSeenAt?: number;
  /** World events running now. Absent when there are none. */
  worldEvents?: import('./WorldEventTypes.js').ActiveWorldEvent[];
  /** Timed bosses that are up or announced. Absent when there are none. */
  bosses?: import('./BossScheduleTypes.js').ClientBoss[];
  /** The guild rooms this player has found, on every map. Absent in a world with none. */
  guildWarRooms?: import('./GuildWarTypes.js').GuildWarRoomMark[];
  /** Set while the player looks for a dungeon group or has one. Its time left changes on every push, so it must stay out of `social`. */
  dungeonFinder?: import('./DungeonFinderTypes.js').DungeonFinderState;
  /** What the finder last told the player, such as why a search ended. */
  dungeonFinderNote?: string;
  /** Present only while the party stands in a guild hall, where fights pay nothing. */
  guildHall?: import('./GuildHallTypes.js').ClientGuildHall;
  /** The player's notice on the inn board. Absent without one, and in a world that has no inn. */
  innNotice?: InnNotice;
  /** The player's own home, for getting to it from anywhere. Absent without one. */
  home?: { name?: string };
  /** Present only for a guest from a linked world. */
  visiting?: VisitingState;
  /** Server version identifier — changes on restart/deploy, triggers client reload on mismatch. */
  serverVersion: string;
  /** Sent on every state until the client acks it with `ack_recap`. */
  awayRecap?: AwayLedger;
  /** Definitions for the recap's notable items. */
  awayRecapItemDefinitions?: Record<string, ItemDefinition>;
  /**
   * Wire only: fields left out because this socket already holds the same value.
   * `restoreElidedState` fills them back in, so subscribers never see this. See docs/architecture/client.md.
   */
  unchangedFields?: string[];
  /**
   * Wire only: how this socket's copies of the player rosters change. `restoreElidedState` applies it, so
   * subscribers never see this. A state without it holds the rosters itself. See docs/architecture/client.md.
   */
  rosters?: RosterChanges;
}

export interface ClientCraftingCatalog {
  recipes: RecipeDefinition[];
  /** Other classes' enhancement recipes, for asking someone else to do the work. */
  commissionRecipes?: RecipeDefinition[];
  /** Item definitions for every ingredient and result referenced by `recipes` — needed so the
   *  client can render names even for items the player doesn't own yet. */
  itemDefs: Record<string, ItemDefinition>;
}

export interface ClientCraftingProgress {
  queue: CraftQueueState;
  activeProgress: ActiveJobProgress | null;
  /** Per-class craft skill name (Smithing, Alchemy, etc.). */
  skillName: string;
  skillLevel: number;
  skillXp: number;
  skillXpForNext: number;
}

export type ClientCraftingState = ClientCraftingCatalog & ClientCraftingProgress;

/** What changed in one roster since this socket's last copy. */
export interface RosterChange<T> {
  whole?: T[];
  upserts?: T[];
  removes?: string[];
}

/** A roster missing from here hasn't changed. */
export interface RosterChanges {
  otherPlayers?: RosterChange<OtherPlayerState>;
  allPlayers?: RosterChange<PlayerListEntry>;
  onlinePlayers?: RosterChange<string>;
}

/** WebSocket URL query parameter: this client understands `unchangedFields` and `rosters`. */
export const PARTIAL_STATE_PARAM = 'partialStateV2';

/** WebSocket URL query parameter: this browser asks not to be tracked. See docs/architecture/analytics.md. */
export const NO_TRACKING_PARAM = 'noTracking';

function applyRosterChange<T>(
  previous: T[] | undefined,
  change: RosterChange<T> | undefined,
  keyOf: (entry: T) => string,
  skipKey?: string,
): T[] {
  if (!change) return previous ?? [];
  const byKey = new Map<string, T>();
  if (!change.whole) {
    for (const entry of previous ?? []) byKey.set(keyOf(entry), entry);
  }
  for (const key of change.removes ?? []) byKey.delete(key);
  for (const entry of change.whole ?? change.upserts ?? []) {
    if (keyOf(entry) !== skipKey) byKey.set(keyOf(entry), entry);
  }
  return [...byKey.values()];
}

/** Fills in what the server left out of a state push, from the previous state on the same socket. Mutates `msg`. */
export function restoreElidedState(msg: ServerStateMessage, previous: ServerStateMessage | null): void {
  const target = msg as unknown as Record<string, unknown>;
  const source = previous as unknown as Record<string, unknown> | null;
  for (const field of msg.unchangedFields ?? []) target[field] = source?.[field];
  delete msg.unchangedFields;

  const { rosters } = msg;
  if (!rosters) return;
  delete msg.rosters;
  // The server's roster for a zone includes this player.
  msg.otherPlayers = applyRosterChange(previous?.otherPlayers, rosters.otherPlayers, player => player.username, msg.username);
  if (!msg.social) return;
  const allPlayers = applyRosterChange(previous?.social?.allPlayers, rosters.allPlayers, player => player.username);
  const onlinePlayers = applyRosterChange(previous?.social?.onlinePlayers, rosters.onlinePlayers, username => username);
  // An elided `social` is the previous state's object, which a subscriber may still hold.
  if (msg.social.allPlayers !== allPlayers || msg.social.onlinePlayers !== onlinePlayers) {
    msg.social = { ...msg.social, allPlayers, onlinePlayers };
  }
}

/** By room id, a move may cross doors and maps; col and row alone keep to the party's walkable area. */
export interface ClientMoveMessage {
  type: 'move';
  tileId?: string;
  col?: number;
  row?: number;
  /** Warnings already accepted for this route. */
  accept?: RouteWarningKind[];
}

export type RouteWarningKind = 'hires_leave' | 'no_way_back';

export const ROUTE_WARNING_KINDS: readonly RouteWarningKind[] = ['hires_leave', 'no_way_back'];

export type RouteWarning =
  | { kind: 'hires_leave'; names: string[]; mapName: string }
  | { kind: 'no_way_back' };

/** A route that needs the player's go-ahead first; resend the move with these kinds in `accept`. */
export interface ServerRouteConfirmMessage {
  type: 'route_confirm';
  tileId: string;
  warnings: RouteWarning[];
  /** The order was to go to this player: saying yes resends `go_to_player`, not `move`. */
  toPlayer?: { username: string; pickUp?: true };
}

export interface ClientRequestStateMessage {
  type: 'request_state';
}

export interface ClientEquipItemMessage {
  type: 'equip_item';
  itemId: string;
}

export interface ClientUnequipItemMessage {
  type: 'unequip_item';
  slot: EquipSlot;
}

export interface ClientDestroyItemsMessage {
  type: 'destroy_items';
  itemId: string;
  count: number;
}

export interface ClientEquipItemForceDestroyMessage {
  type: 'equip_item_force_destroy';
  itemId: string;
}

export interface ServerEquipBlockedMessage {
  type: 'equip_blocked';
  itemId: string;
  blockedByItemId: string;
  blockedBySlot: EquipSlot;
}

/**
 * A move or a map transition was refused because the party doesn't meet a
 * room's entry requirements. `requirement`/`reason` describe the gate; the
 * kind-specific fields carry the details for clients that want to format
 * their own message. The item fields predate the generalized gate and stay
 * populated for item gates.
 */
export interface ServerMoveBlockedMessage {
  type: 'move_blocked';
  /** Which kind of requirement was unmet. */
  requirement: RoomEntryFailureKind;
  /** Player-facing sentence naming the unmet requirement. */
  reason: string;
  /** Party members who don't satisfy it. */
  missingPlayers: string[];
  /** Item gates only. */
  itemId?: string;
  itemName?: string;
  /** Quest gates only. */
  questId?: string;
  questName?: string;
  /** Level gates only. */
  minLevel?: number;
  /** Guild gates only, when the guild's level is too low. */
  minGuildLevel?: number;
  /** The room whose gate failed; for a door, the room the door is in. */
  roomId?: string;
  onRoute?: true;
  door?: true;
  doorTileId?: string;
  /** Everything that stops the party, for the lock card. Absent from an older server. */
  lock?: RoomLockInfo;
}

/** What locks a room or one of the party's room's doors. A few at once are answered, then about one each 200 ms; the rest are dropped. */
export interface ClientInspectLockMessage {
  type: 'inspect_lock';
  target: LockTarget;
}

/** `lock` is null when nothing stops the party. */
export interface ServerLockInfoMessage {
  type: 'lock_info';
  target: LockTarget;
  lock: RoomLockInfo | null;
}

export interface ClientEquipSkillMessage {
  type: 'equip_skill';
  skillId: string;
  slotIndex: number;
}

export interface ClientUnequipSkillMessage {
  type: 'unequip_skill';
  slotIndex: number;
}

/** The player's priority list; empty resets it to the default. Applies from the next fight. */
export interface ClientSetActionOrderMessage {
  type: 'set_action_order';
  actionOrder: string[];
}

/**
 * Machine-readable tag on an `error` message, for the cases a screen needs to react
 * to rather than just log. Most errors carry no code.
 */
import type { ServerGuildHallFloorMessage } from './GuildHallTypes.js';
import type { ClientWorldMessage, ServerWorldTravelMessage, ServerWorldsMessage, VisitingState } from './WorldVisitTypes.js';
import type { ServerHomeInvitedMessage, ServerHomeViewMessage, ServerHomesMessage } from './HomeTypes.js';

export type ServerErrorCode = 'trade_nonce_mismatch' | 'quest_refused' | 'dungeon_entry_refused' | 'home_refused' | 'chat_refused' | 'gift_refused' | 'travel_refused' | 'party_refused' | 'item_protected'
  | 'item_use_refused' | 'trade_refused' | 'guild_refused' | 'hall_refused' | 'friend_refused' | 'loadout_refused' | 'rate_limited' | 'invalid_message' | 'reaction_refused' | 'emote_refused' | 'dungeon_records_refused' | 'season_refused' | 'arena_refused' | 'harvest_refused' | 'boss_refused' | 'sale_repriced' | 'view_only' | 'world_refused';

export interface ServerForecastMessage {
  type: 'forecast';
  target: ForecastTarget;
  key: string;
  result: ForecastResult | null;
  status: ForecastStatus;
}

export interface ServerBestiaryMessage {
  type: 'bestiary';
  version: number;
  entries: MasteryEntry[];
}

export type ServerMessage =
  | ServerStateMessage
  | ServerCombatMessage
  | ServerSocialStateMessage
  | ServerChatMessageMessage
  | ServerSyncChatMessage
  | ServerEquipBlockedMessage
  | ServerMoveBlockedMessage
  | ServerLockInfoMessage
  | ServerRouteConfirmMessage
  | ServerTradeProposedMessage
  | ServerTradeCancelledMessage
  | ServerTradeCompletedMessage
  | ServerNotificationMessage
  | PlayerProfileMessage
  | ServerForecastMessage
  | ServerBestiaryMessage
  | ServerCodexMessage
  | ServerCutsceneMessage
  | ServerCutsceneWatchedMessage
  | ServerLorePageMessage
  | ServerErrorMessage
  | ServerGuildLogMessage
  | ServerGuildListMessage
  | ServerInnBoardMessage
  | ServerGuildHallFloorMessage
  | ServerHomesMessage
  | ServerHomeViewMessage
  | ServerHomeInvitedMessage
  | ServerMarketPageMessage
  | ServerMarketResultMessage
  | ServerDiceResultMessage
  | ServerGuildLeaderboardMessage
  | ServerDungeonRecordsMessage
  | ServerSeasonMessage
  | ServerArenasMessage
  | ServerArenaMatchMessage
  | ServerChatRemovedMessage
  | ServerChatReactionMessage
  | ServerMessageRequestsMessage
  | ServerPlayerLocationsMessage
  | ServerFriendInvitesMessage
  | ServerLoadoutAppliedMessage
  | ServerThemeSubmissionsMessage
  | ServerReportResultMessage
  | ServerWorldsMessage
  | ServerWorldTravelMessage;

export interface ServerErrorMessage {
  type: 'error';
  message: string;
  code?: ServerErrorCode;
  /** Set on `quest_refused`: the quest the refused accept/turn-in named. */
  questId?: string;
  /** Set on a `chat_refused` about the line itself (sent too fast, or a bad command): the channel and recipient were fine. */
  sendLimited?: true;
}

export interface ClientViewPlayerMessage {
  type: 'view_player';
  username: string;
}

export interface PlayerProfileMessage {
  type: 'player_profile';
  username: string;
  className: string;
  level: number;
  guildName: string | null;
  guildTag?: string;
  /** Absent in a world without guild levels. */
  guildLevel?: number;
  /** The target's guild takes applications and the viewer could send one. */
  guildApply?: { guildId: string; full?: true };
  equipment: Record<string, string | null>;
  skillLoadout: SkillLoadout;
  itemDefinitions: Record<string, ItemDefinition>;
  setDefinitions?: Record<string, SetDefinition>;
  partyMembers: { username: string; className?: string; level?: number }[];
  /** Whether the viewer can send their party to this player; absent when it makes no sense (themself, a party mate). */
  goTo?: { blocked?: string; heading?: true };
  /** Where they are, for a friend or guildmate who shares it. */
  place?: PlayerPlace;
  /** They offer to help new players. */
  mentor?: true;
  /** Their home lets the viewer in. `here`: both are where it is. `roomId`: where to go, when the viewer has found it. */
  home?: { here?: true; roomId?: string };
  look?: PlayerLook;
  wornNames?: WornNames;
  /** In another world for now. `place` names it when the viewer may know. */
  away?: true;
  /** A guest: the world they are from. */
  visitingFrom?: string;
}

/**
 * Owners and leaders send the party to another player's room, following them until it gets there.
 * With `pickUp`, the player holds an invite from the party and joins on arrival.
 */
export interface ClientGoToPlayerMessage {
  type: 'go_to_player';
  username: string;
  pickUp?: boolean;
  accept?: RouteWarningKind[];
}

export interface ClientRunMessage {
  type: 'run';
}

/** Owners and leaders end the party's route in whatever room it has reached. */
export interface ClientStopTravelMessage {
  type: 'stop_travel';
}

/** Owners and leaders turn the party's auto run on or off. */
export interface ClientSetAutoRunMessage {
  type: 'set_auto_run';
  enabled: boolean;
}

export interface ClientShopBuyMessage {
  type: 'shop_buy';
  itemId: string;
  /** The price the player was shown. A purchase that would now cost more is refused. */
  seenPrice?: number;
}

export interface ClientShopSellMessage {
  type: 'shop_sell';
  itemId: string;
  quantity: number;
  /** The `sellPercent` the player was shown. A sale that would now pay less is refused. */
  seenPercent?: number;
}

/** Sells every line or none. */
export interface ClientShopSellManyMessage {
  type: 'shop_sell_many';
  lines: import('./ItemTypes.js').SellLine[];
  /** As for `shop_sell`. */
  seenPercent?: number;
}

/** Break copies in the bags down for materials. */
export interface ClientSalvageItemsMessage {
  type: 'salvage_items';
  itemId: string;
  quantity: number;
}

/** Read a recipe scroll. */
export interface ClientLearnRecipeMessage {
  type: 'learn_recipe';
  itemId: string;
}

/** Make the town room the party stands in the player's own portal destination. */
export interface ClientBindTownMessage {
  type: 'bind_town';
}

/** Owners and leaders take the party to their own bound town. */
export interface ClientUsePortalMessage {
  type: 'use_portal';
  itemId: string;
}

/** Owners and leaders take the party from the waypoint it stands at to another; the sender pays. */
export interface ClientUseWaypointMessage {
  type: 'use_waypoint';
  roomId: string;
}

/** Take the party back to this player's town, for free, once per RECALL_COOLDOWN_MS. */
export interface ClientRecallMessage {
  type: 'recall';
}

/** Gather from the node in the party's room, for this player alone. */
export interface ClientHarvestMessage {
  type: 'harvest';
}

/** Owners and leaders send the party back at the timed boss in its room that it lost to, from its next fight. */
export interface ClientChallengeBossMessage {
  type: 'challenge_boss';
}

export const RECALL_COOLDOWN_MS = 30 * 60 * 1000;

/** Save what is worn and equipped now as a new loadout. */
export interface ClientSaveLoadoutMessage {
  type: 'save_loadout';
  name: string;
}

/** Overwrite a loadout with what is worn and equipped now. */
export interface ClientUpdateLoadoutMessage {
  type: 'update_loadout';
  id: string;
}

export interface ClientRenameLoadoutMessage {
  type: 'rename_loadout';
  id: string;
  name: string;
}

export interface ClientDeleteLoadoutMessage {
  type: 'delete_loadout';
  id: string;
}

export interface ClientApplyLoadoutMessage {
  type: 'apply_loadout';
  id: string;
}

export interface ServerLoadoutAppliedMessage {
  type: 'loadout_applied';
  name: string;
  /** What stayed as it was, and why. */
  skipped: import('./LoadoutTypes.js').LoadoutSkip[];
}

export interface ClientCraftQueueMessage {
  type: 'craft_queue';
  recipeId: string;
  /** Enhancement recipes: the item worked on and any gem or enchant. */
  choice?: EnhanceChoice;
  /** Teleport rune recipes: the found room the rune will lead to. */
  destinationTileId?: string;
}

/** Hire the current shop's artisan for one of its services. */
export interface ClientArtisanOrderMessage {
  type: 'artisan_order';
  recipeId: string;
  choice: EnhanceChoice;
}

export interface ClientSetPotionBeltMessage {
  type: 'set_potion_belt';
  slot: number;
  itemId: string | null;
}

export interface ClientDrinkElixirMessage {
  type: 'drink_elixir';
  itemId: string;
}

/** Choose one of the boons a roguelike run offers. A second vote replaces the first. */
export interface ClientVoteBoonMessage {
  type: 'vote_boon';
  offerId: string;
  boonId: string;
}

/** Read a combat scroll in the fight under way, on the player or hire standing at `targetPos`. */
export interface ClientUseCombatScrollMessage {
  type: 'use_combat_scroll';
  battleId: number;
  itemId: string;
  targetPos: number;
  /** `reset_skill` only. May be left out for a hire, whose longest charge is then picked. */
  skillId?: string;
}

export interface ClientCraftCancelMessage {
  type: 'craft_cancel';
  index: number;
}

export interface ClientAcceptQuestMessage {
  type: 'accept_quest';
  questId: string;
}

export interface ClientTurnInQuestMessage {
  type: 'turn_in_quest';
  questId: string;
}

export interface ClientAbandonQuestMessage {
  type: 'abandon_quest';
  questId: string;
}

/** The player opened a screen one of their quests asks for. */
export interface ClientQuestScreenOpenedMessage {
  type: 'quest_screen_opened';
  screen: import('./QuestTypes.js').QuestScreen;
}

export interface ClientSetClassMessage {
  type: 'set_class';
  className: string;
}

export interface ClientEnterDungeonMessage {
  type: 'enter_dungeon';
  /** Entrance room coordinates (must match the party's current room). */
  col: number;
  row: number;
  /** Dungeon to enter — must match the room's linked `dungeonId`. */
  dungeonId: string;
}

export interface ClientLeaveDungeonMessage {
  type: 'leave_dungeon';
}

/** Travel through one of the current room's transitions (identified by target room GUID). */
export interface ClientEnterTransitionMessage {
  type: 'enter_transition';
  tileId: string;
}

export interface ClientRequestForecastMessage {
  type: 'request_forecast';
  target: ForecastRequestTarget;
}

export interface ClientSetCombatPrefsMessage {
  type: 'set_combat_prefs';
  autoRetreatBelowPct: CombatPrefs['autoRetreatBelowPct'];
}

export interface ClientRequestBestiaryMessage {
  type: 'request_bestiary';
}

export interface ClientAckRecapMessage {
  type: 'ack_recap';
  id: string;
}

export interface ClientAckDungeonResultMessage {
  type: 'ack_dungeon_result';
  id: string;
}

/** Page visibility, separate from `combat_view`; a socket that never sends it counts as visible. */
export interface ClientPresenceMessage {
  type: 'presence';
  visible: boolean;
}

export type ClientMessage =
  | ClientMoveMessage
  | ClientCombatViewMessage
  | ClientRequestStateMessage
  | ClientEquipItemMessage
  | ClientUnequipItemMessage
  | ClientDestroyItemsMessage
  | ClientEquipItemForceDestroyMessage
  | ClientSetClassMessage
  | ClientResetXpRateMessage
  | ClientEquipSkillMessage
  | ClientUnequipSkillMessage
  | ClientSetActionOrderMessage
  | ClientRunMessage
  | ClientStopTravelMessage
  | ClientSetAutoRunMessage
  | ClientViewPlayerMessage
  | ClientGoToPlayerMessage
  | ClientShopBuyMessage
  | ClientBuyCosmeticMessage
  | ClientPlayDiceMessage
  | ClientSetCosmeticsMessage
  | ClientUseEmoteMessage
  | ClientSetVictoryPoseMessage
  | ClientShopSellMessage
  | ClientShopSellManyMessage
  | ClientSalvageItemsMessage
  | ClientLearnRecipeMessage
  | ClientBindTownMessage
  | ClientUsePortalMessage
  | ClientUseWaypointMessage
  | ClientRecallMessage
  | ClientHarvestMessage
  | ClientChallengeBossMessage
  | ClientSaveLoadoutMessage
  | ClientUpdateLoadoutMessage
  | ClientRenameLoadoutMessage
  | ClientDeleteLoadoutMessage
  | ClientApplyLoadoutMessage
  | ClientCraftQueueMessage
  | ClientCraftCancelMessage
  | ClientArtisanOrderMessage
  | ClientSetPotionBeltMessage
  | ClientDrinkElixirMessage
  | ClientUseCombatScrollMessage
  | ClientVoteBoonMessage
  | ClientCommissionRequestMessage
  | ClientCommissionRespondMessage
  | ClientCommissionWithdrawMessage
  | ClientMarketMessage
  | ClientAcceptQuestMessage
  | ClientTurnInQuestMessage
  | ClientAbandonQuestMessage
  | ClientQuestScreenOpenedMessage
  | ClientEnterDungeonMessage
  | ClientLeaveDungeonMessage
  | ClientEnterTransitionMessage
  | ClientInspectLockMessage
  | ClientRequestForecastMessage
  | ClientSetCombatPrefsMessage
  | ClientRequestBestiaryMessage
  | ClientRequestCodexMessage
  | ClientAckRecapMessage
  | ClientAckDungeonResultMessage
  | ClientSubmitThemeMessage
  | ClientWithdrawThemeMessage
  | ClientRequestThemeSubmissionsMessage
  | ClientRequestCutsceneMessage
  | ClientRequestLoreMessage
  | ClientAckCutsceneMessage
  | ClientNpcTalkedMessage
  | ClientSetCutsceneAutoplayMessage
  | ClientPresenceMessage
  | ClientSocialMessage
  | ClientRequestDungeonRecordsMessage
  | ClientRequestSeasonMessage
  | ClientArenaMessage
  | ClientNotificationMessage
  | ClientWorldMessage;
