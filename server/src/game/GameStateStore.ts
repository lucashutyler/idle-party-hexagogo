import type { DiceDay, PlayerCosmetics, PartyAutoAccept, RouteWarningKind, HiredHenchman, CombatLogEntry, BlockLevel, ChatMessage, FriendRequest, SkillLoadout, MailboxEntry, CraftQueueState, QuestProgressEntry, CompletedQuestEntry, NotificationEntry, NotificationPreferences, WebPushSubscription, DungeonRunState, CombatPrefs, AwayLedger, CodexSaveData, CutsceneSaveData, ActiveElixir, GearLoadout, HomeState, InnNotice, SavedWeekStats } from '@idle-party-rpg/shared';
import type { SavedContacts } from './social/ContactBook.js';

/** A party invite this player received. Restored onto the inviter's party as it is after the restart. */
export interface SavedPartyInvite {
  inviterUsername: string;
  timestamp: number;
  expiresAt: number;
  /** It answers this player's request to join. */
  requested?: boolean;
  /** Sent because this player came by the inviter's link. */
  byLink?: boolean;
  /** Sent by the dungeon finder. */
  finder?: boolean;
  /** This player accepted it and is travelling to the inviter's party. */
  accepted?: boolean;
}

/** Where this player's party is heading, mirrored onto every member's save. Restored onto the party they are in. */
export interface SavedPartyHeading {
  target: string;
  orderedBy: string;
  pickUp?: boolean;
  accept?: RouteWarningKind[];
}

/** This player's open request to join a party. Restored onto the party its target is in after the restart. */
export interface SavedPartyJoinRequest {
  targetUsername: string;
  timestamp: number;
  expiresAt: number;
}

/**
 * Serializable snapshot of a player's persistent state.
 */
export interface SavedBossNotice {
  /** When it was due (epoch ms). */
  at: number;
  /** Quiet hours held its push, email or Discord message back. */
  held?: true;
}

export interface PlayerSaveData {
  username: string;
  battleCount: number;
  combatLog: CombatLogEntry[];
  unlockedKeys: string[];
  /** Rooms in `unlockedKeys` the player has never stood in. Absent in older saves, where it is worked out once on load. */
  unenteredRoomIds?: string[];
  position: { col: number; row: number };
  /** Map the party is on. Absent on legacy saves → defaults to the world's default map. */
  mapId?: string;
  target: { col: number; row: number } | null;
  movementQueue: { col: number; row: number }[];
  /** The doors still ahead once `movementQueue` is walked. Absent → no door route. Checked on restore, never re-planned. */
  route?: { destinationId: string; doors: { fromTileId: string; toTileId: string }[] };
  character?: {
    className: string;
    level: number;
    xp: number;
    gold?: number;
    inventory?: Record<string, number>;
    equipment?: Record<string, string | null>;
    skillLoadout?: SkillLoadout;
    craftLevel?: number;
    craftXp?: number;
    // Legacy fields (ignored on load, kept for backward compat with old saves)
    skillPoints?: number;
    stats?: Record<string, number>;
    priorityStat?: string | null;
  };
  friends?: string[];
  outgoingFriendRequests?: FriendRequest[];
  blockedUsers?: Record<string, BlockLevel>;
  /** Guests only: the names in `blockedUsers` that came from home, so an unblock there counts on the next visit. */
  blocksBrought?: string[];
  guildId?: string | null;
  /** The newest guild message of the day the player was sent, as `guildId:motdAt`. */
  guildMotdSeen?: string;
  /** Privacy settings, message requests and who the player knows. */
  contacts?: SavedContacts;
  partyId?: string | null;
  partyRole?: 'owner' | 'leader' | 'member';
  partyGridPosition?: number;
  chatHistory?: ChatMessage[];
  chatSendChannel?: string;
  chatDmTarget?: string;
  /** Timestamp of the newest chat line the player has seen on any device. */
  chatSeenAt?: number;
  /** Only in saves from before MailboxStore. Read on load, never written. */
  mailbox?: MailboxEntry[];
  /** Gifts already in this save's bags that the mailbox file may still hold, so a crash can't hand them over twice. Absent → none. */
  claimedGiftIds?: string[];
  /** Per-player FIFO craft queue. Materials are reserved (already deducted from inventory). */
  craftQueue?: CraftQueueState;
  /** Potion item ids on the belt, one per slot; absent when empty. */
  potionBelt?: (string | null)[];
  /** The elixir buff under way; absent once it runs out. */
  activeElixir?: ActiveElixir;
  /** Saved gear and skill sets. Absent → none. Dropped on a class change. */
  loadouts?: GearLoadout[];
  /** Recipes learned from scrolls and quests. Absent → none. */
  knownRecipeIds?: string[];
  /** Cosmetics owned and worn, by id. Absent → none. See docs/architecture/content.md → Cosmetics. */
  cosmetics?: PlayerCosmetics;
  /** The emote picked for after a win. Absent → the class's own. Kept while content lacks it. */
  victoryPose?: string;
  /** Gold staked at dice on one UTC day. Absent → none today. */
  dice?: DiceDay;
  /** Faction id → standing. Absent → no faction knows the player. Kept while content lacks the faction. */
  reputation?: Record<string, number>;
  /** Town room portal scrolls lead to. Absent → the world's start room. */
  boundRoomId?: string;
  /** When the player can next return to town for free (epoch ms). Absent → now. */
  recallReadyAt?: number;
  /** When each harvest node can be used again (epoch ms), by `HarvestSpot.key`. Absent → all now. */
  harvestReadyAt?: Record<string, number>;
  /** Timed boss id → the start (epoch ms) of the last appearance that paid this player. Absent → none. */
  bossClaims?: Record<string, number>;
  /** Timed boss notifications of the last 24 hours, by notice id. Absent → none. */
  bossNotices?: Record<string, SavedBossNotice>;
  /** Monsters, XP and items this week, and last week's until they are sent. Absent → nothing to tell. */
  weekStats?: SavedWeekStats;
  /** Waypoint rooms this player has stood in. Absent → none. */
  foundWaypointIds?: string[];
  /** Active quests the player has accepted (status: accepted/in_progress/ready). */
  activeQuests?: QuestProgressEntry[];
  /** Completed (turned-in) quests history. */
  completedQuests?: CompletedQuestEntry[];
  /** ISO timestamp of last completion per weekly-repeatable quest ID. */
  weeklyCompletions?: Record<string, string>;
  /** Active dungeon run (floor index, entrance), restored across restarts. */
  dungeonRun?: DungeonRunState;
  /** Dungeon IDs this player has cleared at least once (gates first-clear rewards). */
  clearedDungeons?: string[];
  /** Lifetime kills per monster definition id (kill mastery). */
  monsterKills?: Record<string, number>;
  /** Codex knowledge: what this player has met, fought, held and visited. Absent → empty. See docs/architecture/codex.md. */
  codex?: CodexSaveData;
  /** Cutscenes reached, watched and waiting. Absent → none. See docs/architecture/content.md → Cutscenes. */
  cutscenes?: CutsceneSaveData;
  /** Absent → DEFAULT_COMBAT_PREFS. */
  combatPrefs?: CombatPrefs;
  /** The one-time "auto-retreat kept your party out of a losing fight" notification was sent. */
  autoRetreatNotified?: boolean;
  /** The "while you were away" ledger still being recorded. */
  awayLedger?: AwayLedger | null;
  /** A finished recap the player has not acknowledged yet. */
  pendingRecap?: AwayLedger | null;
  /** Henchmen the party holds, mirrored onto every member's save like `dungeonRun`. */
  partyHenchmen?: HiredHenchman[];
  /** The party's auto run setting, mirrored onto every member's save like `partyHenchmen`. */
  partyAutoRun?: boolean;
  /** Party invites this player has received and not answered. Absent → none. */
  partyInvites?: SavedPartyInvite[];
  /** Absent → none. */
  partyJoinRequest?: SavedPartyJoinRequest;
  /** The player the party is on its way to. Absent → none. */
  partyHeading?: SavedPartyHeading;
  /** Whose party invites and requests to join this player accepts without asking. Absent → nobody's. */
  partyAutoAccept?: PartyAutoAccept;
  /** Offers to help new players. Absent → no. */
  mentor?: true;
  /** Their notice on the inn board. Absent → none. */
  innNotice?: InnNotice;
  /** Their home and the furniture in it. Absent → none. */
  home?: HomeState;
  /** Capped notification inbox (most recent last). */
  notifications?: NotificationEntry[];
  /** Per-category/channel notification opt-ins. Absent → registry defaults apply. */
  notificationPreferences?: NotificationPreferences;
  /** Registered browser push endpoints for this player. */
  pushSubscriptions?: WebPushSubscription[];
  /** The visit to another world whose result this save already holds. Absent → never came home from one. */
  lastVisitId?: string;
}

/**
 * Abstract interface for persisting game state.
 * Swap implementations (JSON files → SQLite → Postgres) without changing game code.
 */
export interface GameStateStore {
  /** Save a single player's state. */
  save(data: PlayerSaveData): Promise<void>;

  /** Save multiple players at once (batch). */
  saveAll(data: PlayerSaveData[]): Promise<void>;

  /** Settles once this player's last save would survive a power cut. Rejects when they have none. */
  flush(username: string): Promise<void>;

  /** Load a single player's state, or null if not found. */
  load(username: string): Promise<PlayerSaveData | null>;

  /** Load all saved player states. */
  loadAll(): Promise<PlayerSaveData[]>;

  /** Delete a player's save data. */
  delete(username: string): Promise<void>;

  /** Whether two names that differ only by case share one save here. Without this, they don't. */
  isSameSave?(a: string, b: string): Promise<boolean>;
}
