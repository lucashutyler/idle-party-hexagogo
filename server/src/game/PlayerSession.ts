import {
  isGuestName,
  HexGrid,
  HexTile,
  UnlockSystem,
  offsetToCube,
  createCharacter,
  ALL_CLASS_NAMES,
  CUTSCENE_TRIGGER_INFO,
  addXp,
  addGold,
  playerBaseStats,
  buildPlayerCombatant,
  xpForNextLevel,
  MAX_FACTIONS,
  MAX_STACK,
  addItemToInventory,
  equipItem,
  unequipItem,
  destroyItems,
  equipItemForceDestroy,
  getItemsDisplacedByEquip,
  isWholeItemCount,
  itemSellValue,
  activeEconomy,
  pricedShop,
  DICE_BETS,
  diceBetWins,
  dicePays,
  diceWinnings,
  isDiceBet,
  MAX_GOLD,
  salePercent,
  EQUIP_SLOTS,
  isTwoHandedEquipped,
  getOwnedItemIds,
  getEquippedItemIds,
  getEquippedBaseIds,
  holdsAnyCopy,
  getZone,
  getSetsWithPieces,
  activeSetLook,
  createDefaultSkillLoadout,
  findAttackSkill,
  isActionSkill,
  MAX_ACTION_ORDER_LENGTH,
  reconcileSkillLoadout,
  computeGrantedSkillIds,
  getUnlockedSkillsForLevel,
  equipSkillInSlot,
  unequipSkillFromSlot,
  emptyCraftQueue,
  enqueueRecipe,
  cancelJobAt,
  processCompletions,
  getActiveJobProgress,
  getVisibleRecipes,
  pushJob,
  buildJob,
  jobHeldItems,
  ENQUEUE_ERROR_TEXT,
  MAX_CRAFT_QUEUE,
  craftXpFor,
  baseItemId,
  isTileTraversable,
  canClassEquipItem,
  emptyPotionBelt,
  normalizePotionBelt,
  isElixirActive,
  describeElixirBonuses,
  withArticle,
  POTION_BELT_SLOTS,
  MAX_ELIXIR_MINUTES,
  RECALL_COOLDOWN_MS,
  addCraftXp,
  xpForCraftLevel,
  getCraftSkillName,
  emptyNotificationPreferences,
  parseNotificationPreferences,
  STATE_LOG_TAIL,
  DEFAULT_COMBAT_PREFS,
  sanitizeCombatPrefs,
  sanitizePartyAutoAccept,
  activeMentoring,
  activeSoloHelp,
  soloHelpPercent,
  isAutoAcceptOn,
  masteryRank,
  masteryBonus,
  isMasteryMoment,
  buildMasteryEntry,
  MASTERY_THRESHOLDS,
  effectiveMonsterTier,
  isAuthoredMonsterLevel,
  clampMonsterLevel,
  createAwayLedger,
  closeAwayLedger,
  isAwayLedgerWorthRecap,
  mergeAwayLedgers,
  recordAwayBattle,
  recordAwayItem,
  recordAwayItemsLost,
  recordAwayRetreat,
  recordAwayMastery,
  recordAwayCloseCall,
  recordAwayRouteStopped,
  recordAwayStanding,
  addAwayMoment,
  awayRarityRank,
  AWAY_NOTABLE_MIN_RARITY,
  AWAY_MAX_MOMENTS,
  AWAY_MAX_NOTABLE_ITEMS,
  AWAY_MAX_DUNGEONS,
  AWAY_MAX_RETREATS,
  AWAY_MOMENT_PRIORITY,
  acceptableQuestIds,
  reputationRefusal,
  shopStandingRefusal,
  standingWith,
  titlesEarned,
  WEEKLY_COOLDOWN_MS,
  nextWeeklyReopening,
  createPaysXpCheck,
  passesGate,
  MAX_LOADOUTS,
  MAX_LOADOUT_NAME_LENGTH,
  MAX_SELL_LINES,
  cleanLoadoutName,
  planLoadoutEquipment,
  planLoadoutSkills,
  sanitizeLoadouts,
  snapshotLoadout,
} from '@idle-party-rpg/shared';
import { COMBAT_PACE, hireLevelLimitText, isHireWithinLevelLimit, paceHitDamage } from '@idle-party-rpg/shared';
import type {
  ClientXpGauge,
  CombatPrefs,
  PartyAutoAccept,
  ClientMentoring,
  DungeonRunState,
  DungeonRunResult,
  AwayLedger,
  AwayMoment,
  AwayMomentKind,
  AwayRetreatEntry,
  AwayCloseCall,
  AwayStanding,
  AwayDungeonEntry,
  AwayDungeonOutcome,
  AwayMasteryUp,
  AwayNotableItem,
  ItemRarity,
  MasteryEntry,
  MasteryMonsterInfo,
  MasterySummary,
  MonsterInstance,
  MonsterTier,
  HiredHenchman,
  HenchmanOffer,
  ServerStateMessage,
  ServerCodexMessage,
  ServerBattleState,
  ServerPartyState,
  OtherPlayerState,
  ServerErrorMessage,
  CombatScrollEffect,
  CombatLogEntry,
  CharacterState,
  ClassName,
  PartyCombatantInit,
  ClientCharacterState,
  EquipSlot,
  ClientSocialState,
  BlockLevel,
  ChatMessage,
  PartyGridPosition,
  FriendRequest,
  ChatChannelType,
  ItemDefinition,
  SetDefinition,
  PricedShop,
  ClientSetCosmeticsMessage,
  ServerDiceResultMessage,
  CosmeticDefinition,
  OwnCosmetics,
  PlayerLook,
  WornNames,
  ShopDefinition,
  SkillLoadout,
  SkillContent,
  MailboxEntry,
  CraftQueueState,
  CraftJob,
  CrafterContext,
  EnhanceChoice,
  FactionUnlock,
  ItemStack,
  RecipeDefinition,
  ReputationChange,
  ReputationContext,
  ReputationSource,
  StandingChange,
  ActiveElixir,
  ClientCraftingCatalog,
  ClientCraftingProgress,
  EnqueueError,
  NotificationEntry,
  NotificationPreferences,
  WebPushSubscription,
  GateRef,
  RoomEntryGuild,
  RoomEntryMemberInfo,
  WorldMapMeta,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { readHome } from './HomeKeeping.js';
import type { HomeState } from '@idle-party-rpg/shared';
import { INN_NOTICE_MS, isTownLike, knowsRecipe, planSalvage, rollSalvage, sanitizeInnNotice, townNameOf } from '@idle-party-rpg/shared';
import type { InnAim, InnNotice } from '@idle-party-rpg/shared';
import { DEFAULT_HARVEST_VERB, harvestSpotOf, rewardAppliesToClass, rollDungeonRewards, waitText, withoutHarvestLoot } from '@idle-party-rpg/shared';
import type { SetBonuses } from '@idle-party-rpg/shared';
import type { ClientHarvest, HarvestSpot, PublicHarvestNode, TileTypeDefinition } from '@idle-party-rpg/shared';
import type { ClientWaypoint, GearLoadout, SellLine, ServerLoadoutAppliedMessage } from '@idle-party-rpg/shared';
import { randomUUID } from 'crypto';
import { BLOCKED_NAME_REFUSAL, hasBlockedTerm } from '../auth/nameFilter.js';
import { addItemWithParts } from './ItemDefinitions.js';
import type { PlayerSaveData, SavedBossNotice } from './GameStateStore.js';
import type { ContentStore } from './ContentStore.js';
import { WeekStats } from './WeekStats.js';
import { recentBossNotices, restoreBossClaims, restoreBossNotices } from './BossContent.js';
import type { WorldGrids } from './WorldGrids.js';
import { QuestSystem } from './QuestSystem.js';
import type { QuestEvent } from './QuestSystem.js';
import { questOnlyCollectItems } from './QuestKeptItems.js';
import { portalDestination } from './TownPortal.js';
import { isGuildHall } from './GuildHalls.js';
import { innRoomIds } from './Inns.js';
import { waypointsOf } from './Waypoints.js';
import { harvestWaitsToSave, restoreHarvestWaits } from './HarvestWaits.js';
import { buildQuestGuide, levelLimitQuests, questGivers } from './QuestGuide.js';
import { questChains, questGiverRooms, questsOpenedNext } from './QuestChains.js';
import type { QuestChainInput } from './QuestChains.js';
import { gateIndex, gatesOpenedByLevel } from './GateIndexCache.js';
import type { GameOutcomeSink } from './GameOutcomes.js';
import { roomLevelBands } from './RoomLevels.js';
import type { LevelBand } from './RoomLevels.js';
import type { ChatLineReactions, ChatReactionChange } from '@idle-party-rpg/shared';
import { ContactBook, withRenamedUser } from './social/ContactBook.js';
import { renamed } from './UsernameKeyed.js';
import { Wardrobe } from './cosmetics/Wardrobe.js';
import type { CombatLook } from './CombatLooks.js';
import { DiceLedger, rollDice } from './DiceLedger.js';
import type { RollDice } from './DiceLedger.js';
import { Reputation } from './Reputation.js';
import { factionUnlocks } from './FactionUnlocks.js';
import { CodexKnowledge } from './codex/CodexKnowledge.js';
import { buildCodexMessage } from './codex/CodexBuild.js';
import { ANY_CLASS, cutsceneIndexOf, dungeonFloorTarget } from './cutscenes/CutsceneIndex.js';
import { hasEnteredElsewhere, roomsNeverWonIn } from './cutscenes/CutscenePlaces.js';
import type { PlayerPlace } from './cutscenes/CutscenePlaces.js';
import { CutsceneProgress } from './cutscenes/CutsceneProgress.js';
import { hasEarnedLore, loreIndexOf } from './codex/LoreIndex.js';
import type { LoreFacts } from './codex/LoreIndex.js';
import type { CodexBackfill, CodexFightPlace } from './codex/CodexKnowledge.js';
import type { ClientCutscenes, CutsceneScript, CutsceneTriggerKind, LorePage, LoreTriggerKind } from '@idle-party-rpg/shared';
import type { ChatRemover, CompletedJobEvent, GameEvent, GoldCost, GoldGain, ItemOutcome, RemovedChatLine } from '@idle-party-rpg/shared';
import type { ActiveWorldEvent, ClientBoss, LevelLimit, QuestDefinition, QuestGuide, QuestProgressEntry, CompletedQuestEntry } from '@idle-party-rpg/shared';
import {
  SERVER_CHAT_CAPS,
  chatBucket,
  countChatBuckets,
  currentStage,
  pendingLevelLimit,
  questStageCount,
  questTitle,
  canUseEmote,
  classPose,
  removedChatMessage,
  applyChatReaction,
  canReactTo,
  trimChatHistory,
  xpPaused,
} from '@idle-party-rpg/shared';

const MAX_LOG_ENTRIES = 1000;
const MAX_SAVE_LOG_ENTRIES = 1000;
const MAX_PUSH_SUBSCRIPTIONS = 20;
const MASTERY_RECENT_COUNT = 5;
/** A bulk sale's journal line names this many items, then counts the rest. */
const SOLD_NAMES_IN_LOG = 3;
/** A victory at or below this share of party HP becomes a recap moment. */
const CLOSE_CALL_MOMENT_PCT = 20;
const TIER_NEWS_MS = 60 * 60_000;
/** More openings than this at once share one "Now open" line. */
const MAX_OPENING_LINES = 3;

/** A monster credited to kill mastery; the tier is the one it had in the fight. */
export interface KilledMonster {
  id: string;
  name: string;
  tier?: MonsterTier;
}

/** What the player had before a turn-in or level-up, to tell which locks just opened. */
interface GateProgress {
  level: number;
  completed: ReadonlySet<string>;
}

/** The queue without the jobs done for others. */
export function withoutCommissionJobs(queue: CraftQueueState, now: number = Date.now()): CraftQueueState {
  const jobs = queue.jobs.filter(job => !job.commission);
  if (jobs.length === queue.jobs.length) return queue;
  return { jobs, activeStartedAtMs: jobs.length === 0 ? null : jobs[0] === queue.jobs[0] ? queue.activeStartedAtMs : now };
}

export class PlayerSession {
  username: string;
  private grids: WorldGrids;
  private content: ContentStore;
  private unlockSystem: UnlockSystem;
  private combatLog: CombatLogEntry[] = [];
  private logIdCounter = 0;
  private battleCount = 0;
  private character: CharacterState | null = null;
  private chatHistory: ChatMessage[] = [];
  private chatBucketCounts = countChatBuckets([]);
  private friends: string[] = [];
  private outgoingFriendRequests: FriendRequest[] = [];
  private blockedUsers: Record<string, BlockLevel> = {};
  private blocksBrought?: string[];
  contacts = new ContactBook();
  private guildId: string | null = null;
  private guildMotdSeen: string | undefined;
  private partyId: string | null = null;
  /** Dungeon IDs this player has cleared at least once (for one-time first-clear rewards). */
  private clearedDungeons = new Set<string>();
  private monsterKills: Record<string, number> = emptyKillCounts();
  /** Monster ids by most recent kill, newest first. In memory only. */
  private recentKills: string[] = [];
  private codex = new CodexKnowledge();
  /** The content lore was last worked out for. In memory only. */
  private loreEpoch: number | null = null;
  private cutscenes = new CutsceneProgress();
  /** Where the last overworld fight began. In memory only. */
  private lastPlace: PlayerPlace | null = null;
  private combatPrefs: CombatPrefs = { ...DEFAULT_COMBAT_PREFS };
  private partyAutoAccept: PartyAutoAccept = sanitizePartyAutoAccept(undefined);
  private offersMentoring = false;
  private innNotice: InnNotice | undefined;
  private home: HomeState | undefined;
  /** Set by the player manager: what their home is called. */
  getOwnHome?: () => ServerStateMessage['home'];
  private autoRetreatNotified = false;
  private awayLedger: AwayLedger | null = null;
  private pendingRecap: AwayLedger | null = null;
  private dungeonResult: DungeonRunResult | null = null;
  private chatSendChannel: ChatChannelType = 'zone';
  private chatDmTarget = '';
  private chatSeenAt = 0;
  private craftQueue: CraftQueueState = emptyCraftQueue();
  private potionBelt: (string | null)[] = emptyPotionBelt();
  private activeElixir: ActiveElixir | null = null;
  private loadouts: GearLoadout[] = [];
  private knownRecipes = new Set<string>();
  private wardrobe = new Wardrobe();
  private victoryPose: string | undefined;
  private dice = new DiceLedger();
  private reputation = new Reputation();
  /** When kills last put a player in a tier, by faction and tier. */
  private tierNews = new Map<string, number>();
  private knownUnlocks: { key: string; unlocks: Record<string, FactionUnlock[]> | undefined } | null = null;
  private boundRoomId: string | null = null;
  private recallReadyAt = 0;
  private harvestReadyAt = new Map<string, number>();
  /** Timed boss id → the start of the last appearance that paid this player. Kept through a master reset. */
  private bossClaims = new Map<string, number>();
  /** By boss notice id. */
  private bossNotices = new Map<string, SavedBossNotice>();
  private foundWaypoints = new Set<string>();
  readonly weekStats: WeekStats = new WeekStats();
  outcomes?: GameOutcomeSink;
  onXpGained?: (xp: number, levelBefore: number) => void;
  /** A commission job ended: send its items back to the owner. */
  onCommissionEnded?: (job: CraftJob, items: ItemStack[], outcome: 'success' | 'failure' | 'cancelled') => void;
  /** What a job gave back and this player can't carry. */
  onCraftOverflow?: (items: ItemStack[], gold: number) => void;
  onQuestNotice?: (eventKey: 'quest_ready' | 'quest_step', quest: QuestDefinition, text: string) => void;
  /** Mailbox entries from a save written before MailboxStore existed. */
  private initialMailbox: MailboxEntry[] = [];
  private claimedGiftIds: string[] = [];
  /** Initial notification inbox snapshot from save data; live state lives in NotificationSystem. */
  private initialNotifications: NotificationEntry[] = [];
  /** Callback to fetch the player's live notification inbox from NotificationSystem. */
  getNotifications?: () => NotificationEntry[];
  private notificationPreferences: NotificationPreferences = emptyNotificationPreferences();
  private pushSubscriptions: WebPushSubscription[] = [];
  private lastVisitId?: string;
  /** Which chat thread the player is actively looking at right now, if any — ephemeral, not persisted. */
  private chatFocus: { channelType: string; channelId: string } | null = null;
  private availableQuests: { key: string; ids: string[]; computedAt: number; staleAt: number } | null = null;
  private questGuide: { key: string; guide: QuestGuide; computedAt: number; staleAt: number } | null = null;
  private acceptingQuestId: string | null = null;
  /** Per-player quest tracking. */
  quests: QuestSystem;

  /** XP rate tracking — in-memory only, resets on server restart. */
  private xpRateStartTime = Date.now();
  private xpRateXpTotal = 0;

  /** Callback to get social state — set by PlayerManager after construction. */
  getSocialState?: () => ClientSocialState;

  /** Callback to get battle state — set by PlayerManager. */
  getBattleState?: () => ServerBattleState | null;

  /** Callback to get party movement state — set by PlayerManager. */
  getPartyPositionState?: () => ServerPartyState | null;

  /** Callback to get zone — set by PlayerManager. */
  getPartyZone?: () => string | null;

  /** Callback to get the party's current mapId — set by PlayerManager. */
  getPartyMapId?: () => string | null;

  /** Callback to get position — set by PlayerManager. */
  getPartyPosition?: () => { col: number; row: number } | null;

  /** Callback to get the current tile — set by PlayerManager. */
  getCurrentTile?: () => HexTile | null;
  getRoomGuild?: () => RoomEntryGuild | undefined;

  /** Callback to get the remaining movement path — set by PlayerManager. */
  getCurrentPath?: () => HexTile[];

  /** Callback to get the highest human level in the party — set by PlayerManager. */
  getPartyTopLevel?: () => number;

  /** Callback to get the active dungeon run state — set by PlayerManager. */
  getDungeonState?: () => import('@idle-party-rpg/shared').DungeonRunInfo | null;

  /** Callback to get this member's XP gauge — set by PlayerManager. */
  getXpGauge?: () => ClientXpGauge | null;

  /** Callback to get the rooms this member has explored and the rest of the party hasn't — set by PlayerManager. */
  getPartyFog?: () => string[] | null;
  getWorldEvents?: () => ActiveWorldEvent[];
  getBosses?: () => readonly ClientBoss[];
  getWaypoints?: () => ClientWaypoint[] | null;

  constructor(username: string, grids: WorldGrids, content: ContentStore, onQuestEvent?: (event: QuestEvent) => void) {
    this.username = username;
    this.grids = grids;
    this.content = content;
    this.quests = new QuestSystem(
      () => this.username,
      event => this.handleQuestEvent(event, onQuestEvent),
      () => this.getCurrentTile?.()?.id,
      itemId => this.getInventoryCount(itemId),
    );

    const startPos = content.getStartTile();
    const startCoord = offsetToCube(startPos);
    // New players spawn on the world's default map.
    const startTile = this.defaultGrid().getTile(startCoord);

    if (!startTile) {
      throw new Error('Invalid starting position');
    }

    this.unlockSystem = new UnlockSystem(this.defaultGrid(), startTile);
    this.syncLore();
  }

  /** The world's default (spawn) map grid — used for spawn / starting-tile lookups. */
  private defaultGrid(): HexGrid {
    return this.grids.getOrThrow(this.content.getWorld().defaultMapId);
  }

  /** The grid for the map the party is currently on (falls back to the default map). */
  private currentGrid(): HexGrid {
    const mapId = this.getPartyMapId?.() ?? this.content.getWorld().defaultMapId;
    return this.grids.get(mapId) ?? this.defaultGrid();
  }

  /** The map the party is currently on. */
  getMapId(): string {
    return this.getPartyMapId?.() ?? this.content.getWorld().defaultMapId;
  }

  /**
   * Re-seat unlocks on the map the party just switched to and reveal the arrival
   * area. The party's mapId must already be switched before this is called (the
   * grid is resolved from the party's current mapId).
   */
  switchMapGrid(arrivalTile: HexTile): void {
    this.unlockSystem.useGrid(this.currentGrid());
    this.forceUnlockTileArea(arrivalTile);
  }

  /** What this player's card shows in a fight besides the fight. */
  getCombatLook(): CombatLook {
    if (!this.character) return {};
    const { equipment, className } = this.character;
    const setLook = activeSetLook(equipment, this.content.getAllSets(), className);
    const pose = this.getVictoryPose() ?? classPose(this.content.emoteList(), className)?.id;
    return { ...(setLook && { setLook }), ...(pose !== undefined && { pose }) };
  }

  /** The pose the player picked, while content has it. */
  getVictoryPose(): string | undefined {
    return this.victoryPose !== undefined && canUseEmote(this.content.getEmote(this.victoryPose), 'victory') ? this.victoryPose : undefined;
  }

  /** Shows from the next fight on. Null goes back to the class's own. */
  setVictoryPose(emoteId: string | null): string | null {
    if (emoteId !== null && !canUseEmote(this.content.getEmote(emoteId), 'victory')) return 'That isn\'t a victory pose.';
    this.victoryPose = emoteId ?? undefined;
    return null;
  }

  /** Get combat info for the party combat system. Requires character to exist. Without `gridPosition` it is read from the party. */
  getCombatInfo(gridPosition?: PartyGridPosition, extraBonuses?: SetBonuses): PartyCombatantInit {
    if (!this.character) throw new Error('getCombatInfo called on characterless session');
    const { className, level, equipment, skillLoadout, inventory } = this.character;
    const info = buildPlayerCombatant({
      username: this.username,
      className,
      level,
      equipment,
      equippedSkills: skillLoadout.equippedSkills,
      actionOrder: skillLoadout.actionOrder,
      gridPosition: gridPosition ?? this.partyGridPosition(),
      elixirItemId: this.runningElixirId(),
      monsterKills: this.monsterKills,
      potionBelt: this.potionBelt,
      inventory,
      ...(extraBonuses ? { extraBonuses } : {}),
    }, this.combatContent());
    if (this.isMentor()) info.mentor = true;
    return info;
  }

  /** For a guild room battle: the character as it stands, without what is drunk or carried. */
  getDuelInfo(gridPosition: PartyGridPosition): PartyCombatantInit {
    if (!this.character) throw new Error('getDuelInfo called on characterless session');
    const { className, level, equipment, skillLoadout } = this.character;
    return buildPlayerCombatant({
      username: this.username,
      className,
      level,
      equipment,
      equippedSkills: skillLoadout.equippedSkills,
      actionOrder: skillLoadout.actionOrder,
      gridPosition,
    }, this.combatContent());
  }

  private combatContent(): Parameters<typeof buildPlayerCombatant>[1] {
    return {
      items: this.content.itemTable(),
      sets: this.content.getAllSets(),
      skills: this.content.getAllSkills(),
      tierOf: id => this.monsterTier(id),
    };
  }

  private runningElixirId(): string | undefined {
    return isElixirActive(this.activeElixir, Date.now()) ? this.activeElixir.itemId : undefined;
  }

  /** Take the potions a finished fight drank out of the bags. */
  consumePotions(used: Record<string, number>): void {
    if (!this.character) return;
    for (const [itemId, count] of Object.entries(used)) {
      if (count > 0) this.noteItem(itemId, 'used', destroyItems(this.character.inventory, itemId, count).removed);
    }
  }

  private noteItem(itemId: string, outcome: ItemOutcome, count = 1): void {
    if (outcome === 'dropped' || outcome === 'reward') this.weekStats.add({ items: count });
    this.outcomes?.item(this.username, itemId, outcome, count);
  }

  private noteEvent(event: GameEvent, count = 1): void {
    this.outcomes?.event([this.username], event, count);
  }

  handleSetPotionBelt(slot: number, itemId: string | null): string | null {
    if (!this.character) return 'Pick a class first.';
    if (!Number.isInteger(slot) || slot < 0 || slot >= POTION_BELT_SLOTS) return 'That belt slot does not exist.';
    if (itemId === null) {
      this.potionBelt[slot] = null;
      return null;
    }
    if (!this.content.getItem(itemId)?.potion) return 'Only combat potions go on the belt.';
    if ((this.character.inventory[itemId] ?? 0) < 1) return "You don't have that potion.";
    this.potionBelt[slot] = itemId;
    return null;
  }

  handleDrinkElixir(itemId: string, now: number = Date.now()): string | null {
    if (!this.character) return 'Pick a class first.';
    const def = this.content.getItem(itemId);
    if (!def?.elixir) return 'That is not an elixir.';
    if (!canClassEquipItem(def, this.character.className)) return `Only ${(def.classRestriction ?? []).join(', ')} can drink ${def.name}.`;
    if ((this.character.inventory[itemId] ?? 0) < 1) return `You don't have a ${def.name}.`;
    destroyItems(this.character.inventory, itemId, 1);
    this.noteItem(itemId, 'used');
    const minutes = Math.min(MAX_ELIXIR_MINUTES, Math.max(1, def.elixir.durationMinutes));
    this.activeElixir = { itemId, expiresAtMs: now + minutes * 60_000 };
    this.addLogEntry(`You drink ${withArticle(def.name)}: ${describeElixirBonuses(def.elixir.bonuses)} for ${minutes} minutes.`, 'unlock');
    return null;
  }

  /** The combat scroll `itemId` is to this player, or why they can't use it in any fight. */
  readyCombatScroll(itemId: string): { name: string; effect: CombatScrollEffect } | ServerErrorMessage {
    if (!this.character) return itemRefusal('Pick a class first.');
    const def = hasOwn(this.character.inventory, itemId) ? this.content.getItem(itemId) : undefined;
    if (!def || this.getInventoryCount(itemId) < 1) return itemRefusal("You don't have that scroll.");
    if (!def.combatScroll) return itemRefusal(`${def.name} is not a combat scroll.`);
    if (!canClassEquipItem(def, this.character.className)) return itemRefusal(`Only ${(def.classRestriction ?? []).join(', ')} can use ${def.name}.`);
    return this.protectedItemRefusal(itemId) ?? { name: def.name, effect: def.combatScroll };
  }

  spendCombatScroll(itemId: string): void {
    if (!this.removeFromInventory(itemId, 1)) return;
    this.noteItem(itemId, 'used');
    this.refreshCollectQuests();
  }

  /** Break copies down for their materials. Refused, nothing changes. */
  handleSalvageItems(itemId: string, quantity: number, rng: () => number = Math.random): ServerErrorMessage | null {
    if (!this.character) return itemRefusal('Pick a class first.');
    if (!isWholeItemCount(quantity)) return itemRefusal('Invalid quantity');
    const held = hasOwn(this.character.inventory, itemId) ? this.getInventoryCount(itemId) : 0;
    const def = held > 0 ? this.content.getItem(itemId) : undefined;
    if (!def || held < quantity) return itemRefusal(`You no longer have ${quantity} ${def?.name ?? 'of that item'}.`);
    const kept = this.protectedItemRefusal(itemId);
    if (kept) return kept;
    const lookup = (id: string) => this.content.getItem(id);
    const plan = planSalvage(itemId, quantity, this.character.inventory, lookup);
    if (!plan.ok) {
      return itemRefusal(plan.reason === 'not_salvageable'
        ? `${def.name} can't be salvaged.`
        : `Your bags might not have room for the ${lookup(plan.itemId)?.name ?? 'materials'}. Nothing was salvaged.`);
    }

    this.removeFromInventory(itemId, quantity);
    this.noteItem(itemId, 'salvaged', quantity);
    const given = rollSalvage(plan.table, plan.returned, quantity, rng);
    for (const stack of given) this.addToInventory(stack.itemId, stack.quantity);
    const names = given.map(s => `${s.quantity} ${lookup(s.itemId)?.name ?? s.itemId}`).join(', ');
    this.addLogEntry(`Salvaged ${def.name}${quantity > 1 ? ` x${quantity}` : ''}: ${names || 'nothing useful came out'}.`, 'loot');
    this.refreshCollectQuests();
    return null;
  }

  /** Read a recipe scroll; it is used up only when something was learned. */
  handleLearnRecipe(itemId: string): ServerErrorMessage | null {
    if (!this.character) return itemRefusal('Pick a class first.');
    const def = hasOwn(this.character.inventory, itemId) ? this.content.getItem(itemId) : undefined;
    if (!def || this.getInventoryCount(itemId) < 1) return itemRefusal("You don't have that scroll.");
    const recipe = def.teachesRecipeId ? this.content.getRecipe(def.teachesRecipeId) : undefined;
    if (!recipe) return itemRefusal(`${def.name} teaches nothing.`);
    const classes = recipe.classRestriction ?? [];
    if (classes.length > 0 && !classes.includes(this.character.className)) return itemRefusal(`Only ${classes.join(', ')} can learn ${recipe.name}.`);
    if (knowsRecipe(recipe, [...this.knownRecipes])) return itemRefusal(`You already know ${recipe.name}.`);
    const kept = this.protectedItemRefusal(itemId);
    if (kept) return kept;
    this.removeFromInventory(itemId, 1);
    this.noteItem(itemId, 'used');
    this.learnRecipe(recipe);
    this.refreshCollectQuests();
    return null;
  }

  getKnownRecipeIds(): string[] {
    return [...this.knownRecipes];
  }

  /** Replaces the notice they had and starts its days again. */
  postInnNotice(aims: readonly InnAim[], now = Date.now()): void {
    this.innNotice = { aims: [...aims], postedAt: now, expiresAt: now + INN_NOTICE_MS };
  }

  clearInnNotice(): void {
    this.innNotice = undefined;
  }

  /** The notice they have up, or undefined once it has run out. */
  getInnNotice(now = Date.now()): InnNotice | undefined {
    return this.innNotice && this.innNotice.expiresAt > now ? this.innNotice : undefined;
  }

  private shownInnNotice(): InnNotice | undefined {
    const notice = this.getInnNotice();
    return notice && innRoomIds(this.content).size > 0 ? notice : undefined;
  }

  /** Make the town or inn the party stands in this player's portal destination. */
  handleBindTown(): ServerErrorMessage | null {
    if (!this.character) return itemRefusal('Pick a class first.');
    if (this.getDungeonState?.()) return itemRefusal('Leave the dungeon first.');
    const roomId = this.getCurrentTile?.()?.id;
    const room = roomId ? this.content.getTileById(roomId) : undefined;
    if (!room || !isTownLike(room) || isGuildHall(this.content, room)) return itemRefusal('Only a town or an inn can be your town.');
    this.boundRoomId = room.id;
    this.addLogEntry(`${townNameOf(room)} is now your town. Returning to town and town portals bring you here.`, 'unlock');
    return null;
  }

  getPortalRoomId(): string | undefined {
    return portalDestination(this.content, this.grids, this.boundRoomId);
  }

  /** When this player can next return to town. A clock set back can't make the wait longer than a whole one. */
  getRecallReadyAt(now: number): number {
    return Math.min(this.recallReadyAt, now + RECALL_COOLDOWN_MS);
  }

  startRecallCooldown(readyAt: number): void {
    this.recallReadyAt = readyAt;
  }

  /** The room a teleport rune this player holds was made for. */
  runeDestination(itemId: string): string | undefined {
    return this.getInventoryCount(itemId) > 0 ? this.content.getItem(itemId)?.variant?.destinationTileId : undefined;
  }

  /** Why the scroll or rune can't be used, whoever leads the party; null when it can. */
  portalScrollRefusal(itemId: string): ServerErrorMessage | null {
    if (!this.character) return itemRefusal('Pick a class first.');
    const def = hasOwn(this.character.inventory, itemId) ? this.content.getItem(itemId) : undefined;
    if (!def || this.getInventoryCount(itemId) < 1) return itemRefusal("You don't have that item.");
    if (def.rune && !def.variant?.destinationTileId) return itemRefusal(`This ${def.name} leads nowhere. Only a crafted one is made for a room.`);
    if (!def.portal && !def.rune) return itemRefusal(`${def.name} opens no portal.`);
    return this.protectedItemRefusal(itemId);
  }

  /** The node this player can work where the party stands. Rooms where nobody may harvest belong in this check. */
  private harvestSpotHere(): HarvestSpot | null {
    if (!this.character || this.getDungeonState?.()) return null;
    const roomId = this.getCurrentTile?.()?.id;
    const room = roomId ? this.content.getTileById(roomId) : undefined;
    return room && !isGuildHall(this.content, room) ? harvestSpotOf(room, this.content.getTileType(room.type)) : null;
  }

  /** A shorter wait authored since, or a clock set back, never leaves more than one whole wait. */
  private harvestWait({ key, node }: HarvestSpot, now: number): number {
    const latest = now + node.waitMinutes * 60_000;
    const readyAt = Math.min(this.harvestReadyAt.get(key) ?? 0, latest);
    if (readyAt === latest) this.harvestReadyAt.set(key, latest);
    return readyAt - now;
  }

  private harvestState(now: number): ClientHarvest | undefined {
    const spot = this.harvestSpotHere();
    if (!spot) return undefined;
    const { name, icon, verb = DEFAULT_HARVEST_VERB, minLevel = 1 } = spot.node;
    const wait = this.harvestWait(spot, now);
    return {
      name, icon, verb,
      ...(wait > 0 ? { readyAt: now + wait } : {}),
      ...(this.getLevel() < minLevel ? { lockedLevel: minLevel } : {}),
    };
  }

  /** Gather from the node in the party's room, for this player alone. Refused, no wait starts. */
  handleHarvest(now: number = Date.now(), rng: () => number = Math.random): ServerErrorMessage | null {
    if (!this.character) return harvestRefusal('Pick a class first.');
    if (this.getDungeonState?.()) return harvestRefusal('Leave the dungeon first.');
    const spot = this.harvestSpotHere();
    if (!spot) return harvestRefusal('There is nothing to harvest here.');
    const { name, minLevel = 1, loot, waitMinutes } = spot.node;
    if (this.character.level < minLevel) return harvestRefusal(`${name} needs level ${minLevel}.`);
    const wait = this.harvestWait(spot, now);
    if (wait > 0) return harvestRefusal(`You can use ${name} again in ${waitText(wait)}.`);
    const { className } = this.character;
    const possible = loot.filter(entry => rewardAppliesToClass(entry, className) && this.content.getItem(entry.itemId));
    if (possible.length === 0) return harvestRefusal('There is nothing here your class can use.');
    if (possible.every(entry => this.getInventoryCount(entry.itemId) >= MAX_STACK)) {
      return harvestRefusal('Your bags have no room for anything found here.');
    }

    for (const [key, readyAt] of this.harvestReadyAt) if (readyAt <= now) this.harvestReadyAt.delete(key);
    this.harvestReadyAt.set(spot.key, now + waitMinutes * 60_000);
    this.storeHarvest(name, rollDungeonRewards(possible, rng));
    return null;
  }

  private storeHarvest(nodeName: string, drops: readonly { itemId: string; quantity: number }[]): void {
    const gathered = new Map<string, number>();
    let leftBehind = 0;
    for (const { itemId, quantity } of drops) {
      for (let i = 0; i < quantity; i++) {
        const reward = this.storeRewardItem(itemId);
        if (!reward) break;
        this.noteItem(itemId, reward.stored ? 'reward' : 'left');
        if (reward.stored) gathered.set(reward.def.name, (gathered.get(reward.def.name) ?? 0) + 1);
        else leftBehind++;
      }
    }
    const found = [...gathered].map(([name, count]) => `${count} ${name}`).join(', ');
    if (found || leftBehind === 0) this.addLogEntry(`${nodeName}: ${found || 'You found nothing this time.'}`, 'loot');
    this.noteItemsLeftBehind(leftBehind);
    if (found) this.refreshCollectQuests();
  }

  /** Remember the room when it is a waypoint; the first visit is journalled. */
  noteWaypoint(roomId: string): void {
    if (this.foundWaypoints.has(roomId) || !waypointsOf(this.content).has(roomId)) return;
    this.foundWaypoints.add(roomId);
    const name = this.content.getTileById(roomId)?.name;
    this.addLogEntry(`Waypoint found${name ? `: ${name}` : ''}. Travel here from any other waypoint.`, 'unlock');
  }

  hasFoundWaypoint(roomId: string): boolean {
    return this.foundWaypoints.has(roomId);
  }

  private learnRecipe(recipe: RecipeDefinition): void {
    this.knownRecipes.add(recipe.id);
    this.addLogEntry(`You learned a recipe: ${recipe.name}!`, 'unlock');
  }

  private partyGridPosition(): PartyGridPosition {
    const member = this.getSocialState?.().party?.members.find(m => m.username === this.username);
    return member?.gridPosition ?? 4;
  }

  /**
   * Handle victory rewards (called by PartyBattleManager with pre-split rewards).
   * Set `options.unlockTiles = false` to skip adjacent-tile unlocking (dungeon
   * floors aren't overworld tiles). `itemSources[i]` is the monster that dropped `items[i]`.
   */
  handleVictory(
    rewards: { xp: number; gold: number; items: string[]; itemSources?: readonly string[] },
    tile: HexTile,
    options?: { unlockTiles?: boolean; kills?: number },
  ): { gold: number; items: string[]; xp: number } {
    if (!this.character) return { gold: 0, items: [], xp: 0 };
    this.addLogEntry('Victory!', 'victory');

    if (options?.unlockTiles !== false) {
      this.syncLore();
      const found = this.unlockSystem.unlockAdjacentTiles(tile);
      if (found.length > 0) {
        this.addLogEntry(`${found.length} new room${found.length > 1 ? 's' : ''} discovered`, 'discover');
        this.noteRoomsFound(found);
      }
    }

    let goldAdded = 0;
    if (rewards.gold > 0) {
      goldAdded = this.grantGold(rewards.gold, 'gold_fights');
      this.addLogEntry(`+${rewards.gold} Gold`, 'loot');
    }

    const stored: string[] = [];
    let leftBehind = 0;
    for (const [i, itemId] of rewards.items.entries()) {
      const reward = this.storeRewardItem(itemId);
      if (!reward) continue;
      this.noteItem(itemId, reward.stored ? 'dropped' : 'left');
      if (reward.stored) {
        stored.push(itemId);
        const source = rewards.itemSources?.[i];
        if (source !== undefined) this.codex.noteDrop(source, itemId);
        this.addLogEntry(`Found ${reward.def.name}!`, 'loot');
      } else {
        leftBehind++;
      }
    }
    this.noteItemsLeftBehind(leftBehind);
    if (stored.length > 0) this.refreshCollectQuests();

    const { gained, levelsGained } = this.gainXp(rewards.xp);
    if (gained > 0) this.addLogEntry(`+${gained} XP`, 'victory');
    this.announceLevelUps(levelsGained);
    this.updateAway(l => recordAwayBattle(l, { won: true, xp: gained, gold: goldAdded, kills: options?.kills ?? 0 }));
    return { gold: goldAdded, items: stored, xp: gained };
  }

  /** A won fight in a guild hall pays and counts nothing. It opens only more of the hall, so training never explores the world. */
  noteTrainingWin(tile: HexTile): void {
    if (!this.character) return;
    this.addLogEntry('Training win', 'victory');
    this.syncLore();
    const found = this.unlockSystem.unlockAdjacentTiles(tile, neighbor => neighbor.isGuildHall);
    if (found.length === 0) return;
    this.addLogEntry(`${found.length} new room${found.length > 1 ? 's' : ''} discovered`, 'discover');
    this.noteRoomsFound(found);
  }

  /** The level this player can't pass until they turn a quest in. See docs/architecture/content.md → Level limits. */
  private levelLimit(): LevelLimit | null {
    if (!this.character) return null;
    return pendingLevelLimit(levelLimitQuests(this.content), this.quests.getCompletedQuestIds(), this.character.level);
  }

  /** Every XP gain goes through here; `gained` is what the level limit let the player keep. */
  private gainXp(amount: number): { gained: number; levelsGained: number } {
    if (!this.character || !(amount > 0)) return { gained: 0, levelsGained: 0 };
    const levelBefore = this.character.level;
    const { gained, levelsGained } = addXp(this.character, amount, this.levelLimit()?.level);
    this.xpRateXpTotal += gained;
    this.weekStats.add({ xp: gained });
    if (gained > 0) this.onXpGained?.(gained, levelBefore);
    return { gained, levelsGained };
  }

  /** Level-up lines, then any lock the new level opens. */
  private announceLevelUps(levelsGained: number): void {
    if (!this.character || levelsGained <= 0) return;
    this.logLevelUps(levelsGained);
    this.announceOpenings({ level: this.character.level - levelsGained, completed: this.quests.getCompletedQuestIds() });
  }

  /** Journal lines, recap moment and skill unlocks for levels just gained. */
  private logLevelUps(levelsGained: number): void {
    if (!this.character || levelsGained <= 0) return;
    this.noteEvent('level_up', levelsGained);
    for (let i = 0; i < levelsGained; i++) {
      const level = this.character.level - levelsGained + i + 1;
      this.addLogEntry(`Level up! Now level ${level}!`, 'levelup');
      this.cutsceneMoment('reach_level', String(level));
    }
    this.addAwayMoment('level_up', `Reached level ${this.character.level}`);
    this.autoUnlockSkills();
    const limit = this.levelLimit();
    if (limit && xpPaused(limit, this.character.level)) {
      const text = `XP paused at level ${limit.level}. Turn in "${questTitle({ name: limit.questName })}" to level up again.`;
      this.addLogEntry(text, 'levelup');
      this.addAwayMoment('xp_paused', text);
    }
  }

  /** Drops paid some time after the fight. */
  noteDrops(monsterId: string, itemId: string, count: number): void {
    for (let i = 0; i < count; i++) this.codex.noteDrop(monsterId, itemId);
  }

  /** Add a combat reward item; a full stack leaves it behind. Null for an unknown item. */
  private storeRewardItem(itemId: string): { def: ItemDefinition; stored: boolean } | null {
    if (!this.character) return null;
    const def = this.content.getItem(itemId);
    if (!def) return null;
    if (!addItemToInventory(this.character.inventory, itemId)) return { def, stored: false };
    this.noteItemHeld(itemId);
    const rarity = def.rarity ?? 'common';
    this.updateAway(l => recordAwayItem(l, itemId, rarity));
    if (awayRarityRank(rarity) >= awayRarityRank(AWAY_NOTABLE_MIN_RARITY)) {
      this.addAwayMoment('rare_item', `Found ${def.name}`, { itemId });
    }
    return { def, stored: true };
  }

  /** One journal line for items a full stack couldn't take, also counted in the away recap. */
  private noteItemsLeftBehind(count: number, what = count === 1 ? '1 item' : `${count} items`): void {
    if (count <= 0) return;
    this.addLogEntry(`Bags full: ${what} couldn't be carried. Sell some from the Hero screen.`, 'battle');
    this.updateAway(l => recordAwayItemsLost(l, count));
  }

  /** Collect objectives follow the inventory; a quest they complete announces itself through the `ready` event. */
  private refreshCollectQuests(): void {
    if (this.quests.getActiveQuestIds().size === 0) return;
    this.quests.recomputeCollect(this.content.getQuestCatalog(), itemId => this.getInventoryCount(itemId));
  }

  /** A quest ready the moment it is accepted is announced after the "Accepted quest" line instead. */
  private handleQuestEvent(event: QuestEvent, forward?: (event: QuestEvent) => void): void {
    if (event.type === 'ready' && event.questId !== this.acceptingQuestId) this.announceQuestReady(event.questId);
    if (event.type === 'stage') this.announceQuestStage(event.questId);
    forward?.(event);
  }

  private announceQuestStage(questId: string): void {
    const def = this.content.getQuestCatalog()[questId];
    const entry = this.quests.getProgress(questId);
    if (!def || !entry) return;
    const step = currentStage(def, entry.progress);
    const text = `${def.name}: step ${step} of ${questStageCount(def)}`;
    this.addLogEntry(text, 'unlock');
    this.onQuestNotice?.('quest_step', def, text);
  }

  private announceQuestReady(questId: string): void {
    const def = this.content.getQuestCatalog()[questId];
    if (!def) return;
    const text = `Quest ready to turn in: ${def.name}`;
    this.addLogEntry(text, 'unlock');
    this.addAwayMoment('quest_ready', text);
    this.onQuestNotice?.('quest_ready', def, `${def.name} is ready to turn in.`);
    this.cutsceneMoment('quest_ready', questId, () => !this.quests.getCompletedQuestIds().has(questId));
  }

  /** Weekly quests whose wait ended after `sinceMs`, up to `nowMs`. */
  weekliesReopened(sinceMs: number, nowMs: number): QuestDefinition[] {
    const catalog = this.content.getQuestCatalog();
    return Object.entries(this.quests.getWeeklyCompletions())
      .filter(([, iso]) => {
        const reopensAt = new Date(iso).getTime() + WEEKLY_COOLDOWN_MS;
        return reopensAt > sinceMs && reopensAt <= nowMs;
      })
      .map(([questId]) => catalog[questId])
      .filter((quest): quest is QuestDefinition => !!quest && reputationRefusal(quest.requiredReputation, this.reputationContext) === null);
  }

  private gateProgress(): GateProgress {
    return { level: this.getLevel(), completed: this.quests.getCompletedQuestIds() };
  }

  /** "Now open" lines for every lock, in a room the player has found, that `before` failed and the player passes now. */
  private announceOpenings(before: GateProgress): void {
    if (!this.character) return;
    const index = gateIndex(this.content);
    const completed = this.quests.getCompletedQuestIds();
    const candidates = new Set<GateRef>();
    for (const questId of completed) {
      if (before.completed.has(questId)) continue;
      for (const gate of index.byQuest.get(questId) ?? []) candidates.add(gate);
    }
    for (const gate of gatesOpenedByLevel(index, before.level, this.character.level)) candidates.add(gate);
    if (candidates.size === 0) return;

    const now: RoomEntryMemberInfo = {
      username: this.username,
      level: this.character.level,
      equippedItemIds: this.getEquippedBaseIds(),
      completedQuestIds: completed,
      guild: this.getRoomGuild?.(),
    };
    const was: RoomEntryMemberInfo = { ...now, level: before.level, completedQuestIds: before.completed };
    const opened = new Map<string, GateRef>();
    for (const gate of candidates) {
      if (!this.isTileIdUnlocked(gate.tileId)) continue;
      if (!passesGate(gate, now) || passesGate(gate, was)) continue;
      opened.set(`${gate.kind}:${gate.tileId}:${gate.linkTileId ?? ''}`, gate);
    }
    const roomsOpened = new Set([...opened.values()].filter(gate => gate.kind === 'room').map(gate => gate.tileId));
    const gates = [...opened.values()].filter(gate => gate.kind === 'room' || !roomsOpened.has(gate.linkTileId ?? ''));
    if (gates.length === 0) return;

    if (gates.length <= MAX_OPENING_LINES) {
      for (const gate of gates) this.logOpening(`Now open: ${this.gateLabel(gate)}`, gate.tileId);
    } else {
      this.logOpening(`Now open: ${this.gateLabel(gates[0])}, ${this.gateLabel(gates[1])} and ${gates.length - 2} more`);
    }
  }

  private logOpening(text: string, roomId?: string): void {
    this.addLogEntry(text, 'opened', roomId ? { roomId } : undefined);
    this.addAwayMoment('opened', text);
  }

  /** "{room}" for a room; "{door room} → {map}" for a door, or the room behind it when the door stays on its map. */
  private gateLabel(gate: GateRef): string {
    const room = this.roomLabel(this.content.getTileById(gate.tileId));
    if (gate.kind === 'room') return room;
    const world = this.content.getWorld();
    const destination = gate.linkMapId && gate.linkMapId !== gate.mapId
      ? mapName(world.maps, gate.linkMapId)
      : gate.linkTileId ? this.roomLabel(this.content.getTileById(gate.linkTileId)) : undefined;
    return destination ? `${room} → ${destination}` : room;
  }

  private roomLabel(tile: WorldTileDefinition | undefined): string {
    if (tile?.name) return tile.name;
    const zone = tile ? this.content.getZone(tile.zone)?.displayName : undefined;
    return zone ? `a room in ${zone}` : 'a room';
  }

  /** Check if a tile is unlocked for this player. */
  isTileUnlocked(tile: HexTile): boolean {
    return this.unlockSystem.isUnlocked(tile);
  }

  /** Unlocks are keyed by room GUID, so this works for rooms on any map. */
  isTileIdUnlocked(tileId: string): boolean {
    return this.unlockSystem.isUnlockedByKey(tileId);
  }

  /** Returns true if this player has no character (hasn't selected a class yet). */
  isNewPlayer(): boolean {
    return this.character === null;
  }

  /** Returns true if this player has a character (has selected a class). */
  hasCharacter(): boolean {
    return this.character !== null;
  }

  incrementBattleCount(): void {
    this.battleCount++;
  }

  resetXpRate(): void {
    this.xpRateStartTime = Date.now();
    this.xpRateXpTotal = 0;
  }

  /**
   * Get all world tiles with zone display names populated.
   * Client determines fog of war rendering using state.unlocked.
   */
  getWorldData({ worldGates = false }: { worldGates?: boolean } = {}): {
    startTile: { col: number; row: number };
    defaultMapId: string;
    maps: WorldMapMeta[];
    tiles: (Omit<WorldTileDefinition, 'harvest'> & { harvest?: PublicHarvestNode | 'none' })[];
    tileTypes: Record<string, Omit<TileTypeDefinition, 'harvest'> & { harvest?: PublicHarvestNode | 'none' }>;
    /** Authored monster levels of each zone's encounter table; zones without any are left out. */
    zoneLevels: Record<string, LevelBand>;
  } {
    const world = this.content.getWorld();
    const allZones = this.content.getAllZones();
    const noXp = noXpTileIds(this.content);
    const levels = roomLevelBands(this.content);

    return {
      startTile: world.startTile,
      defaultMapId: world.defaultMapId,
      maps: world.maps,
      tiles: world.tiles.map(({ defendable: _secret, worldGate, ...wt }) => {
        const zone = getZone(wt.zone, allZones);
        return {
          ...withoutHarvestLoot(wt),
          ...(worldGate && worldGates ? { worldGate } : {}),
          zoneName: zone?.displayName ?? wt.zone,
          noXp: noXp.has(wt.id) ? true : undefined,
          levels: levels.rooms.get(wt.id),
        };
      }),
      tileTypes: Object.fromEntries(Object.entries(this.content.getAllTileTypes()).map(([id, type]) => [id, withoutHarvestLoot(type)])),
      zoneLevels: { ...levels.zones },
    };
  }

  /**
   * Build item definitions for items the player currently owns (inventory + equipment),
   * plus shop items, gifts waiting in the mailbox, both sides of every pending trade, and
   * every piece of any set the player has at least one piece of —
   * the latter so the set-info popup can render piece names instead of item GUIDs.
   */
  private getOwnedItemDefinitions(
    setDefs: Record<string, SetDefinition>,
    social: ClientSocialState | undefined,
  ): Record<string, ItemDefinition> {
    if (!this.character) return {};
    const defs: Record<string, ItemDefinition> = {};

    const addDef = (itemId: string | null | undefined): void => {
      if (!itemId || defs[itemId]) return;
      const def = this.content.getItem(itemId);
      if (def) defs[itemId] = def;
    };

    for (const itemId of getOwnedItemIds(this.character.inventory, this.character.equipment)) {
      addItemWithParts(defs, itemId, id => this.content.getItem(id));
    }
    for (const job of this.craftQueue.jobs) {
      addDef(job.targetKey);
      addDef(job.insertItemId);
    }
    this.potionBelt.forEach(addDef);
    addDef(this.activeElixir?.itemId);
    for (const loadout of this.loadouts) Object.values(loadout.equipment).forEach(addDef);

    const socialItemIds = [
      ...(social?.mailbox ?? []).flatMap(entry => entry.itemId ?? []),
      ...(social?.commissions ?? []).flatMap(c => [c.targetKey, ...(c.insertItemId ? [c.insertItemId] : [])]),
      ...(social?.proposedTrades ?? []).flatMap(trade => [...trade.initiator.items, ...(trade.target?.items ?? [])].map(line => line.itemId)),
    ];
    for (const itemId of socialItemIds) {
      if (defs[itemId]) continue;
      const def = this.content.getItem(itemId);
      if (def) defs[itemId] = def;
    }

    // Shop items (so client has defs for buyable items), and what its artisan's work takes
    const shop = this.getCurrentShop();
    for (const service of shop?.services ?? []) {
      this.content.getRecipe(service.recipeId)?.ingredients.forEach(ing => addDef(ing.itemId));
    }
    if (shop) {
      for (const si of shop.inventory) {
        if (!defs[si.itemId]) {
          const def = this.content.getItem(si.itemId);
          if (def) defs[si.itemId] = def;
        }
      }
    }

    // Set pieces — needed so the popup can render names for unowned pieces of a set the player partially owns.
    for (const set of Object.values(setDefs)) {
      for (const itemId of set.itemIds) {
        if (!defs[itemId]) {
          const def = this.content.getItem(itemId);
          if (def) defs[itemId] = def;
        }
      }
    }

    return defs;
  }

  /**
   * Build set definitions for sets the player can activate AND owns at least one piece of.
   * Class-restricted sets that don't include the player's class are excluded — owning a
   * piece of a Knight set as a Bard does nothing for the Bard, so the popup shouldn't
   * mention it on their own item view.
   */
  private getOwnedSetDefinitions(): Record<string, SetDefinition> {
    if (!this.character) return {};
    const { inventory, equipment, className } = this.character;
    return getSetsWithPieces(getOwnedItemIds(inventory, equipment), this.content.getAllSets(), className);
  }

  /** Shop for the player's current room. Resolve rooms by GUID — col/row repeat across maps. */
  getCurrentShop(): ShopDefinition | undefined {
    const tileId = this.getCurrentTile?.()?.id;
    if (!tileId) return undefined;
    const tileDef = this.content.getTileById(tileId);
    if (!tileDef?.shopId || isGuildHall(this.content, tileDef)) return undefined;
    return this.content.getShop(tileDef.shopId);
  }

  /** The same shop with every price filled in, which is what players see and pay. */
  getPricedShop(): PricedShop | undefined {
    const shop = this.getCurrentShop();
    return shop && pricedShop(shop, id => this.content.getItem(id), this.cosmeticOf);
  }

  /** What selling pays, as a percent of an item's value: in this room, and from the bags anywhere else. */
  private sellPercents(): { here: number; bag: number } {
    const economy = activeEconomy(this.content.getGameRules());
    return { here: salePercent(economy, this.getCurrentShop()), bag: salePercent(economy) };
  }

  private get cosmeticOf(): (id: string) => CosmeticDefinition | undefined {
    return id => this.content.getCosmetic(id);
  }

  get reputationContext(): ReputationContext {
    return { standings: this.reputation.standings, factionOf: id => this.content.getFaction(id) };
  }

  /** Counts what one won fight or one quest does to the player's standings, and gives the titles they have earned. */
  earnReputation(changes: readonly ReputationChange[], source: ReputationSource): StandingChange[] {
    if (changes.length === 0) return [];
    const { factionOf } = this.reputationContext;
    const moved = this.reputation.apply(changes, factionOf, source);
    for (const { factionId, before, after, tierBefore, tierAfter } of moved) {
      const { name, tiers } = factionOf(factionId)!;
      if (source === 'quest') this.addLogEntry(`${signedText(after - before)} standing with ${name} (quest reward)`, after > before ? 'loot' : 'battle');
      this.updateAway(l => recordAwayStanding(l, { factionId, name, from: before, to: after, tierFrom: tiers[tierBefore].name, tierTo: tiers[tierAfter].name }));
      if (tierAfter === tierBefore) continue;
      const climbed = tierAfter > tierBefore;
      this.noteEvent(climbed ? 'faction_tier_up' : 'faction_tier_down');
      if (source === 'kill' && this.isOldTierNews(`${factionId}:${tierAfter}`)) continue;
      this.addLogEntry(climbed ? `You rose to ${tiers[tierAfter].name} with ${name}.` : `You fell to ${tiers[tierAfter].name} with ${name}.`, climbed ? 'unlock' : 'battle');
    }
    // Also for a standing that can't rise any more: its title may be newer than it is.
    for (const factionId of new Set(changes.map(change => change.factionId))) {
      const faction = factionOf(factionId);
      for (const id of faction ? titlesEarned(faction, standingWith(this.reputation.standings, factionId)) : []) this.grantCosmetic(id);
    }
    return moved;
  }

  /** Fights against two rivals can tip a standing to and fro all night, so each tier is news once an hour. */
  private isOldTierNews(tier: string, now = Date.now()): boolean {
    const last = this.tierNews.get(tier);
    if (last !== undefined && now - last < TIER_NEWS_MS) return true;
    this.tierNews.set(tier, now);
    return false;
  }

  private getFactionUnlocks(): Record<string, FactionUnlock[]> | undefined {
    const factionIds = Object.keys(this.reputation.standings);
    if (factionIds.length === 0) return undefined;
    const shopIds = this.codex.shopIds();
    const key = `${this.content.contentEpoch}:${this.content.getQuestRevision()}:${this.quests.getRevision()}:${this.unlockSystem.unlockedCount}:${shopIds.length}:${factionIds.length}`;
    if (this.knownUnlocks?.key === key) return this.knownUnlocks.unlocks;
    const unlocks = factionUnlocks(this.content, { factionIds, shopIds, completedQuestIds: this.quests.getCompletedQuestIds(), isRoomFound: id => this.isTileIdUnlocked(id) });
    this.knownUnlocks = { key, unlocks };
    return unlocks;
  }

  /** What other players see of the cosmetics worn. */
  getLook(): PlayerLook | undefined {
    return this.wardrobe.look(this.cosmeticOf);
  }

  getWornNames(): WornNames | undefined {
    return this.wardrobe.names(this.cosmeticOf);
  }

  private ownCosmetics(): OwnCosmetics | undefined {
    if (!this.content.hasCosmetics()) return undefined;
    const sold = this.codex.shopIds().flatMap(id => {
      const shop = this.content.getShop(id);
      const lines = shop?.cosmetics ? pricedShop({ ...shop, inventory: [] }, () => undefined, this.cosmeticOf).cosmetics : undefined;
      return (lines ?? []).map(line => ({ line, shop: shop!.name }));
    });
    return this.wardrobe.view(this.content.cosmeticList(), this.cosmeticOf, sold);
  }

  /** Gives a cosmetic, whether or not it can be drawn today. False when they had it already. */
  grantCosmetic(id: string): boolean {
    if (!this.wardrobe.add(id)) return false;
    const cosmetic = this.content.getCosmetic(id);
    if (cosmetic) this.addLogEntry(`You got a ${cosmetic.kind}: ${cosmetic.name}. Wear it from Look in Hero.`, 'unlock');
    return true;
  }

  setCosmetics(change: Omit<ClientSetCosmeticsMessage, 'type'>): string | null {
    return this.wardrobe.wear(change, this.cosmeticOf);
  }

  /** Why it wasn't bought, or null once it is. */
  buyCosmetic(id: string, seenPrice: number): string | null {
    if (!this.character) return 'Pick a class first.';
    const shop = this.getPricedShop();
    if (!shop) return 'No shop here';
    const line = shop.cosmetics?.find(({ cosmeticId }) => cosmeticId === id);
    if (!line) return 'Not available in this shop';
    if (this.wardrobe.has(id)) return 'You already have that';
    const locked = shopStandingRefusal(shop, line, this.reputationContext);
    if (locked) return locked;
    if (line.price > seenPrice) return 'The price has gone up since you looked';
    if (this.getGold() < line.price) return 'Not enough gold';

    this.deductGold(line.price, 'gold_cosmetics');
    this.wardrobe.add(id);
    this.noteCodexShop(shop.id);
    this.addLogEntry(`Bought ${line.cosmetic.name} for ${line.price} gold`, 'victory');
    return null;
  }

  /** Why nothing was rolled, or the roll, already paid. */
  playDice(stake: number, bet: unknown, seenPays: number, roll: RollDice = rollDice): string | ServerDiceResultMessage {
    if (!this.character) return 'Pick a class first.';
    const shop = this.getPricedShop();
    const table = shop?.diceTable;
    if (!shop || !table) return 'No dice table here';
    const locked = shopStandingRefusal(shop, table, this.reputationContext);
    if (locked) return locked;
    if (!isDiceBet(bet) || !table.stakes.includes(stake)) return 'This table doesn\'t take that bet';
    if (dicePays(table, bet) < seenPays) return 'This table pays less than when you looked. Nothing was rolled.';
    if (this.dice.stakedToday() + stake > table.dailyStakeLimit) return 'That is more than you can still stake today';
    if (this.getGold() < stake) return 'Not enough gold';
    const winnings = diceWinnings(table, bet, stake);
    if (this.getGold() - stake + winnings > MAX_GOLD) return 'Your purse has no room for a win. Nothing was rolled.';

    this.deductGold(stake, 'gold_dice_staked');
    this.dice.add(stake);
    const dice = roll();
    const won = diceBetWins(bet, dice);
    const paid = won ? this.grantGold(winnings, 'gold_dice_won') : 0;
    this.addLogEntry(`Dice: ${dice[0]} and ${dice[1]}. You staked ${stake} gold on ${DICE_BETS[bet].label} and ${won ? `got ${paid} back` : 'lost it'}.`, won ? 'victory' : 'battle');
    return { type: 'dice_result', dice, bet, stake, paid };
  }

  getShopServiceRecipes(): Record<string, RecipeDefinition> | undefined {
    const services = this.getCurrentShop()?.services;
    if (!services?.length) return undefined;
    const recipes: Record<string, RecipeDefinition> = {};
    for (const service of services) {
      const recipe = this.content.getRecipe(service.recipeId);
      if (recipe?.enhance) recipes[recipe.id] = recipe;
    }
    return recipes;
  }

  getHenchmanOffers(): HenchmanOffer[] {
    const shop = this.getCurrentShop();
    if (!shop?.henchmanIds?.length) return [];
    const topLevel = this.getPartyTopLevel?.() ?? this.getLevel();
    const offers: HenchmanOffer[] = [];
    for (const id of shop.henchmanIds) {
      const def = this.content.getHenchman(id);
      if (!def) continue;
      offers.push({
        henchmanId: def.id,
        name: def.name,
        description: def.description,
        emoji: def.emoji,
        artworkUrl: def.artworkUrl,
        level: def.level,
        maxHp: def.maxHp,
        baseDamage: paceHitDamage(COMBAT_PACE, def.className, def.baseDamage),
        ...(isHireWithinLevelLimit(def.level, topLevel) ? {} : { levelLimitReason: hireLevelLimitText(def.level, topLevel) }),
      });
    }
    return offers;
  }

  /** NPC definition for the player's current room, if any. */
  private getCurrentNpc(): import('@idle-party-rpg/shared').NpcDefinition | undefined {
    const tileId = this.getCurrentTile?.()?.id;
    if (!tileId) return undefined;
    const tileDef = this.content.getTileById(tileId);
    if (!tileDef?.npcId || isGuildHall(this.content, tileDef)) return undefined;
    return this.content.getNpc(tileDef.npcId);
  }

  /** Quests some NPC offers that this player can accept now; recomputed only when an input to that answer changes. */
  private getAvailableQuestIds(
    allQuests: Readonly<Record<string, QuestDefinition>>,
    weeklyCompletions: Record<string, string>,
  ): string[] {
    if (!this.character) return [];
    const key = `${this.content.contentEpoch}:${this.content.getQuestRevision()}:${this.quests.getRevision()}:${this.character.level}:${this.reputation.revision}`;
    const now = Date.now();
    const cached = this.availableQuests;
    if (cached && cached.key === key && now >= cached.computedAt && now < cached.staleAt) return cached.ids;

    const ids = acceptableQuestIds(this.content.getNpcQuestIds(), allQuests, {
      playerLevel: this.character.level,
      activeQuestIds: this.quests.getActiveQuestIds(),
      completedQuestIds: this.quests.getCompletedQuestIds(),
      weeklyCompletions,
      now: new Date(now),
      reputation: this.reputationContext,
    });
    this.availableQuests = { key, ids, computedAt: now, staleAt: nextWeeklyReopening(weeklyCompletions, now) };
    return ids;
  }

  /** The next main-story steps; recomputed only when an input to that answer changes. */
  private getQuestGuide(
    allQuests: Readonly<Record<string, QuestDefinition>>,
    weeklyCompletions: Record<string, string>,
    availableQuestIds: readonly string[],
  ): QuestGuide | undefined {
    if (!this.character) return undefined;
    const mapId = this.getMapId();
    const key = `${this.content.contentEpoch}:${this.content.getQuestRevision()}:${this.quests.getRevision()}:${this.character.level}:${mapId}:${this.unlockSystem.unlockedCount}:${this.reputation.revision}`;
    const now = Date.now();
    const cached = this.questGuide;
    if (cached && cached.key === key && now >= cached.computedAt && now < cached.staleAt) return cached.guide;

    const chainInput = this.questChainInput(now);
    const chains = questChains(chainInput);
    const next = questsOpenedNext(chainInput);
    const guide = buildQuestGuide({
      catalog: allQuests,
      completedIds: this.quests.getCompletedQuestIds(),
      activeIds: this.quests.getActiveQuestIds(),
      level: this.character.level,
      weeklyCompletions,
      now: new Date(now),
      givers: questGivers(this.content),
      currentMapId: mapId,
      limitQuestId: this.levelLimit()?.questId,
      reputation: this.reputationContext,
    }, availableQuestIds);
    if (chains.length > 0) guide.chains = chains;
    if (next.length > 0) guide.next = next;
    this.questGuide = { key, guide, computedAt: now, staleAt: nextWeeklyReopening(weeklyCompletions, now) };
    return guide;
  }

  private questChainInput(now: number): QuestChainInput {
    return {
      catalog: this.content.getQuestCatalog(),
      completedIds: this.quests.getCompletedQuestIds(),
      activeIds: this.quests.getActiveQuestIds(),
      level: this.getLevel(),
      weeklyCompletions: this.quests.getWeeklyCompletions(),
      now: new Date(now),
      givers: questGiverRooms(this.content),
      isRoomFound: roomId => this.isTileIdUnlocked(roomId),
      reputation: this.reputationContext,
    };
  }

  /** Quest data block for the state message: active progress, completed history, defs, offered IDs. */
  private buildQuestState(): {
    activeQuests: QuestProgressEntry[];
    completedQuests: CompletedQuestEntry[];
    weeklyCompletions: Record<string, string>;
    questDefinitions: Record<string, QuestDefinition>;
    offeredQuestIds: string[];
    questGiverNpcId: string | undefined;
    availableQuestIds: string[];
    questGuide: QuestGuide | undefined;
    questResolutions: {
      monsters: Record<string, string>;
      items: Record<string, string>;
      tiles: Record<string, { name: string; zoneName: string }>;
      zones: Record<string, string>;
      dungeons: Record<string, string>;
      recipes?: Record<string, string>;
      factions?: Record<string, string>;
    };
  } {
    const allQuests = this.content.getQuestCatalog();

    // Recompute collect progress before exposing state
    this.quests.recomputeCollect(allQuests, (itemId) => this.getInventoryCount(itemId));

    const npc = this.getCurrentNpc();
    const offeredQuestIds = npc?.questIds ?? [];
    const weeklyCompletions = this.quests.getWeeklyCompletions();
    const availableQuestIds = this.getAvailableQuestIds(allQuests, weeklyCompletions);

    // A quest removed from the content stays in the save but is not shown.
    const activeProgress = this.quests.getActiveProgress().filter(entry => allQuests[entry.questId]);
    const completedQuests = this.quests.getCompleted().filter(entry => allQuests[entry.questId]);

    const defs: Record<string, QuestDefinition> = {};
    for (const entry of activeProgress) defs[entry.questId] = allQuests[entry.questId];
    for (const entry of completedQuests) defs[entry.questId] = allQuests[entry.questId];
    for (const qid of offeredQuestIds) {
      const def = allQuests[qid];
      if (def) defs[qid] = def;
    }

    // Resolve display names for every monster/item/tile referenced by these quests + reward items
    const monsterNames: Record<string, string> = {};
    const itemNames: Record<string, string> = {};
    const tileLookups: Record<string, { name: string; zoneName: string }> = {};
    const zoneNames: Record<string, string> = {};
    const dungeonNames: Record<string, string> = {};
    const recipeNames: Record<string, string> = {};
    const factionNames: Record<string, string> = {};
    for (const def of Object.values(defs)) {
      for (const obj of def.objectives) {
        if (obj.kind === 'kill') {
          const m = this.content.getMonster(obj.monsterId);
          if (m) monsterNames[obj.monsterId] = m.name;
        } else if (obj.kind === 'hunt') {
          for (const monsterId of obj.monsterIds ?? []) {
            const m = this.content.getMonster(monsterId);
            if (m) monsterNames[monsterId] = m.name;
          }
          const zone = obj.zoneId ? this.content.getZone(obj.zoneId) : undefined;
          if (zone) zoneNames[zone.id] = zone.displayName;
        } else if (obj.kind === 'clear') {
          const dungeon = this.content.getDungeon(obj.dungeonId);
          if (dungeon) dungeonNames[obj.dungeonId] = dungeon.name;
        } else if (obj.kind === 'collect') {
          const it = this.content.getItem(obj.itemId);
          if (it) itemNames[obj.itemId] = it.name;
        } else if (obj.kind === 'visit') {
          const tile = this.content.getTileById(obj.tileId);
          if (tile) {
            tileLookups[obj.tileId] = { name: tile.name, zoneName: this.content.getZone(tile.zone)?.displayName ?? tile.zone };
          }
        }
      }
      for (const r of def.rewards) {
        if (r.kind === 'item') {
          const it = this.content.getItem(r.itemId);
          if (it) itemNames[r.itemId] = it.name;
        } else if (r.kind === 'recipe') {
          const recipe = this.content.getRecipe(r.recipeId);
          if (recipe) recipeNames[r.recipeId] = recipe.name;
        } else if (r.kind === 'reputation') {
          const faction = this.content.getFaction(r.factionId);
          if (faction) factionNames[r.factionId] = faction.name;
        }
      }
    }

    return {
      activeQuests: activeProgress,
      completedQuests,
      weeklyCompletions,
      questDefinitions: defs,
      offeredQuestIds,
      questGiverNpcId: npc?.id,
      availableQuestIds,
      questGuide: this.getQuestGuide(allQuests, weeklyCompletions, availableQuestIds),
      questResolutions: { monsters: monsterNames, items: itemNames, tiles: tileLookups, zones: zoneNames, dungeons: dungeonNames, recipes: recipeNames, ...(Object.keys(factionNames).length > 0 && { factions: factionNames }) },
    };
  }

  // --- Quest action handlers (called by PlayerManager) ---

  handleAcceptQuest(questId: string, partySize: number): { success: boolean; error?: string } {
    if (!this.character) return { success: false, error: 'No character.' };
    const npc = this.getCurrentNpc();
    if (!npc || !(npc.questIds ?? []).includes(questId)) {
      return { success: false, error: "That quest isn't offered in this room." };
    }
    const def = this.content.getQuest(questId);
    if (!def) return { success: false, error: 'Quest not found.' };

    this.acceptingQuestId = questId;
    let reason: string | null;
    try {
      reason = this.quests.accept(def, {
        playerLevel: this.character.level,
        partySize,
        currentTileId: this.getCurrentTile?.()?.id,
        reputation: this.reputationContext,
      });
    } finally {
      this.acceptingQuestId = null;
    }
    if (reason) return { success: false, error: reason };
    this.addLogEntry(`Accepted quest: ${def.name}`, 'battle');
    this.cutsceneMoment('quest_accepted', questId, () => !this.quests.getCompletedQuestIds().has(questId));
    if (this.quests.isStatus(questId, 'ready')) this.announceQuestReady(questId);
    return { success: true };
  }

  handleAbandonQuest(questId: string): { success: boolean; error?: string } {
    const def = this.content.getQuest(questId);
    if (!this.quests.abandon(questId)) return { success: false, error: 'Quest not accepted.' };
    this.addLogEntry(`Abandoned quest: ${def?.name ?? 'a quest'}`, 'battle');
    return { success: true };
  }

  handleTurnInQuest(questId: string): { success: boolean; error?: string } {
    if (!this.character) return { success: false, error: 'No character.' };
    const npc = this.getCurrentNpc();
    if (!npc || !(npc.questIds ?? []).includes(questId)) {
      return { success: false, error: 'Turn this quest in to someone who offers it.' };
    }
    const def = this.content.getQuest(questId);
    if (!def) return { success: false, error: 'Quest not found.' };

    const before = this.gateProgress();
    this.syncLore();
    const result = this.quests.turnIn(
      questId,
      this.content.getAllQuests(),
      (itemId, count) => {
        const removed = this.removeFromInventory(itemId, count);
        if (removed) this.noteItem(itemId, 'used', count);
        return removed;
      },
      (itemId) => this.getInventoryCount(itemId),
    );
    if (!result.success) return { success: false, error: result.error };

    this.noteEvent('quest_done');

    // Grant rewards
    let totalXp = 0;
    let totalGold = 0;
    const grantedItems: string[] = [];
    const standing: ReputationChange[] = [];
    let leftBehind = 0;
    for (const reward of result.rewards ?? []) {
      if (reward.kind === 'xp') totalXp += reward.amount;
      else if (reward.kind === 'gold') totalGold += reward.amount;
      else if (reward.kind === 'item') {
        for (let i = 0; i < reward.quantity; i++) {
          const stored = this.addOneToInventory(reward.itemId);
          if (stored) grantedItems.push(reward.itemId);
          else leftBehind++;
          this.noteItem(reward.itemId, stored ? 'reward' : 'left');
        }
      } else if (reward.kind === 'recipe') {
        const recipe = this.content.getRecipe(reward.recipeId);
        if (recipe && !knowsRecipe(recipe, [...this.knownRecipes])) this.learnRecipe(recipe);
      } else if (reward.kind === 'reputation') standing.push(reward);
    }
    if (totalGold > 0) {
      this.grantGold(totalGold, 'gold_quests');
      this.addLogEntry(`+${totalGold} Gold (quest reward)`, 'loot');
    }
    for (const itemId of grantedItems) {
      const itemDef = this.content.getItem(itemId);
      if (itemDef) this.addLogEntry(`Quest reward: ${itemDef.name}`, 'loot');
    }
    this.noteItemsLeftBehind(leftBehind, leftBehind === 1 ? '1 quest reward' : `${leftBehind} quest rewards`);
    if (totalXp > 0) {
      const { gained, levelsGained } = this.gainXp(totalXp);
      this.outcomes?.rewardXp(this.username, this.character.className, 'quest', gained);
      this.addLogEntry(gained > 0 ? `+${gained} XP (quest reward)` : 'Quest reward XP lost: XP is paused', 'victory');
      this.logLevelUps(levelsGained);
    }
    this.earnReputation(standing, 'quest');
    this.addLogEntry(`Completed quest: ${def.name}`, 'victory');
    for (const next of questsOpenedNext(this.questChainInput(Date.now()))) {
      if (next.afterId !== questId || !next.name) continue;
      this.addLogEntry(`Next quest: ${questTitle({ name: next.name })}. Talk to ${next.npcName}.`, 'unlock', { roomId: next.roomId });
    }
    this.announceOpenings(before);
    this.noteLore('quest', questId);
    this.cutsceneMoment('quest_turned_in', questId, () => !before.completed.has(questId));
    return { success: true };
  }

  getState(otherPlayers: OtherPlayerState[]): Omit<ServerStateMessage, 'type' | 'serverVersion'> {
    const battleState = this.getBattleState?.();
    const partyState = this.getPartyPositionState?.();
    const partyZone = this.getPartyZone?.();
    const unlocked = this.unlockSystem.getUnlockedKeys();
    // First: it can finish a quest, which moves the journal, the Codex marker and the scenes below.
    const questBlock = this.buildQuestState();
    const cutscenes = this.cutsceneState();
    this.syncLore();

    let charState: ClientCharacterState | null = null;
    if (this.character) {
      const stats = playerBaseStats(
        { ...this.character, elixirItemId: this.runningElixirId() },
        { items: this.content.itemTable(), sets: this.content.getAllSets() },
      );

      charState = {
        className: this.character.className,
        level: this.character.level,
        xp: this.character.xp,
        xpForNextLevel: xpForNextLevel(this.character.level),
        maxHp: stats.maxHp,
        gold: this.character.gold,
        baseDamage: stats.baseDamage,
        damageType: stats.playerDamageType,
        skillLoadout: this.character.skillLoadout,
        grantedSkillIds: this.getGrantedSkillIds(),
        inventory: { ...this.character.inventory },
        equipment: { ...this.character.equipment },
        xpRate: { startTime: this.xpRateStartTime, totalXp: this.xpRateXpTotal },
        craftLevel: this.character.craftLevel,
        craftXp: this.character.craftXp,
        combatPrefs: { ...this.combatPrefs },
        mastery: this.getMasterySummary(),
        codexVersion: this.codexVersion(unlocked.length),
        potionBelt: [...this.potionBelt],
      };
      if (isElixirActive(this.activeElixir, Date.now())) charState.activeElixir = { ...this.activeElixir };
      if (this.loadouts.length > 0) charState.loadouts = this.loadouts;
      if (this.knownRecipes.size > 0) charState.knownRecipeIds = [...this.knownRecipes];
      const boundRoomId = this.getPortalRoomId();
      if (boundRoomId) charState.boundRoomId = boundRoomId;
      if (this.recallReadyAt > Date.now()) charState.recallReadyAt = this.recallReadyAt;
      const levelLimit = this.levelLimit();
      if (levelLimit) charState.levelLimit = levelLimit;
      const inventory = this.character.inventory;
      const questKeptItemIds = this.questKeptItemIds().filter(itemId => hasOwn(inventory, itemId));
      if (questKeptItemIds.length > 0) charState.questKeptItemIds = questKeptItemIds;
      const reputation = this.reputation.toSave();
      if (reputation) charState.reputation = reputation;
    }

    const allZones = this.content.getAllZones();
    const zone = partyZone ? getZone(partyZone, allZones) : null;
    const zoneName = zone ? zone.displayName : (partyZone ?? 'Unknown');

    const setDefs = this.getOwnedSetDefinitions();
    const recap = this.pendingRecap ? this.recapBlock(this.pendingRecap) : {};
    const social = this.getSocialState?.();
    const sell = this.sellPercents();
    const shopDefinition = this.getPricedShop();

    return {
      ...recap,
      username: this.username,
      party: partyState ?? { col: 0, row: 0, state: 'idle', path: [] },
      battle: battleState ?? { state: 'battle', visual: 'none', duration: 0 },
      unlocked,
      mapSize: this.currentGrid().size,
      currentMapId: this.getMapId(),
      otherPlayers,
      combatLog: this.combatLog.slice(-STATE_LOG_TAIL),
      battleCount: this.battleCount,
      character: charState,
      zone: partyZone ?? '',
      zoneName,
      social,
      itemDefinitions: this.getOwnedItemDefinitions(setDefs, social),
      setDefinitions: setDefs,
      shopDefinition,
      diceStakedToday: (shopDefinition?.diceTable && this.dice.stakedToday()) || undefined,
      soloHelp: soloHelpPercent(activeSoloHelp(this.content.getGameRules()), this.character?.className) || undefined,
      sellPercent: sell.here === 100 ? undefined : sell.here,
      bagSellPercent: sell.bag === sell.here ? undefined : sell.bag,
      cosmetics: this.ownCosmetics(),
      victoryPose: this.getVictoryPose(),
      factionUnlocks: this.character ? this.getFactionUnlocks() : undefined,
      shopServiceRecipes: this.getShopServiceRecipes(),
      henchmanOffers: this.getHenchmanOffers(),
      crafting: this.getCraftingProgress(),
      craftingCatalog: this.getCraftingCatalog(),
      activeQuests: questBlock.activeQuests,
      completedQuests: questBlock.completedQuests,
      weeklyCompletions: questBlock.weeklyCompletions,
      questDefinitions: questBlock.questDefinitions,
      offeredQuestIds: questBlock.offeredQuestIds,
      questGiverNpcId: questBlock.questGiverNpcId,
      availableQuestIds: questBlock.availableQuestIds,
      questGuide: questBlock.questGuide,
      questResolutions: questBlock.questResolutions,
      dungeon: this.getDungeonState?.() ?? undefined,
      partyFog: this.getPartyFog?.() ?? undefined,
      waypoints: this.character ? this.getWaypoints?.() ?? undefined : undefined,
      innNotice: this.shownInnNotice(),
      home: this.home && this.getOwnHome?.(),
      harvest: this.harvestState(Date.now()),
      dungeonResult: this.dungeonResult ?? undefined,
      cutscenes,
      xpGauge: this.character ? this.getXpGauge?.() ?? undefined : undefined,
      chatSeenAt: this.chatSeenAt,
      worldEvents: this.worldEventsNow(),
      bosses: this.bossesNow(),
    };
  }

  private worldEventsNow(): ActiveWorldEvent[] | undefined {
    const active = this.getWorldEvents?.() ?? [];
    return active.length > 0 ? active : undefined;
  }

  private bossesNow(): ClientBoss[] | undefined {
    const bosses = (this.getBosses?.() ?? []).filter(boss => this.isTileIdUnlocked(boss.tileId));
    if (bosses.length === 0) return undefined;
    return bosses.map(boss => (this.hasClaimedBoss(boss.id, boss.startsAt) ? { ...boss, paid: true as const } : boss));
  }

  private recapBlock(recap: AwayLedger): Pick<ServerStateMessage, 'awayRecap' | 'awayRecapItemDefinitions'> {
    const defs: Record<string, ItemDefinition> = {};
    const itemIds = [...recap.notableItems.map(n => n.itemId), ...recap.moments.map(m => m.itemId)];
    for (const itemId of itemIds) {
      const def = itemId ? this.content.getItem(itemId) : undefined;
      if (itemId && def) defs[itemId] = def;
    }
    return { awayRecap: recap, awayRecapItemDefinitions: defs };
  }

  // ── Crafting ──────────────────────────────────────

  getCraftingCatalog(): ClientCraftingCatalog | undefined {
    if (!this.character) return undefined;
    const allRecipes = this.content.getAllRecipes();
    const visible = getVisibleRecipes(allRecipes, this.character.className);
    const visibleIds = new Set(visible.map(r => r.id));
    const commissionRecipes = Object.values(allRecipes).filter(r => r.enhance && !visibleIds.has(r.id));

    const itemDefs: Record<string, ItemDefinition> = {};
    for (const recipe of [...visible, ...commissionRecipes]) {
      for (const itemId of [recipe.result?.itemId, ...recipe.ingredients.map(ing => ing.itemId)]) {
        const def = itemId ? this.content.getItem(itemId) : undefined;
        if (itemId && def) itemDefs[itemId] = def;
      }
    }

    return commissionRecipes.length > 0 ? { recipes: visible, commissionRecipes, itemDefs } : { recipes: visible, itemDefs };
  }

  getCraftingProgress(now: number = Date.now()): ClientCraftingProgress | undefined {
    if (!this.character) return undefined;
    return {
      queue: { activeStartedAtMs: this.craftQueue.activeStartedAtMs, jobs: [...this.craftQueue.jobs] },
      activeProgress: getActiveJobProgress(this.content.getAllRecipes(), this.craftQueue, now),
      skillName: getCraftSkillName(this.character.className),
      skillLevel: this.character.craftLevel,
      skillXp: this.character.craftXp,
      skillXpForNext: xpForCraftLevel(this.character.craftLevel),
    };
  }

  /** Process completed jobs and add results to inventory (with combat log entries). Returns true if anything completed. */
  processCraftCompletions(now: number = Date.now()): boolean {
    if (!this.character) return false;
    if (this.craftQueue.jobs.length === 0) return false;
    const recipes = this.content.getAllRecipes();
    const events = processCompletions(recipes, this.character.inventory, this.craftQueue, now, this.character.craftLevel, Math.random, id => this.content.getItem(id), id => this.canFinishFor(id));
    if (events.length === 0) return false;
    let totalCraftXp = 0;
    let produced = false;
    for (const ev of events) {
      const recipe = recipes[ev.recipeId];
      if (recipe && !ev.handedBack) this.noteCraftOutcome(recipe, ev);
      if (ev.handedBack) {
        this.endHandedBackJob(recipe?.name ?? 'A recipe', ev);
      } else if (ev.job.commission) {
        this.onCommissionEnded?.(ev.job, ev.outputs, ev.success ? 'success' : 'failure');
        const verb = ev.success ? 'Finished' : 'Failed at';
        this.addLogEntry(`${verb} ${recipe?.name ?? 'a commission'} for ${ev.job.commission.owner}. Their item is on its way back to them.`, ev.success ? 'unlock' : 'battle');
      } else {
        this.logCraftResult(recipe, ev.job, ev.success, ev.delivered);
      }
      for (const out of ev.delivered) {
        this.noteItemHeld(baseItemId(out.itemId));
        produced = true;
      }
      if (ev.left.length > 0 && !ev.handedBack) {
        const lostName = this.content.getItem(ev.left[0].itemId)?.name ?? ev.left[0].itemId;
        const count = ev.left.reduce((sum, { quantity }) => sum + quantity, 0);
        this.noteItemsLeftBehind(count, `${lostName}${count > 1 ? ` x${count}` : ''} from crafting`);
      }
      if (recipe && !ev.handedBack) totalCraftXp += craftXpFor(recipe, ev.success, ev.job);
    }
    if (produced) this.refreshCollectQuests();
    if (totalCraftXp > 0) {
      const skillName = getCraftSkillName(this.character.className);
      const result = addCraftXp(this.character, totalCraftXp);
      if (result.leveledUp) {
        this.addLogEntry(`${skillName} reached level ${this.character.craftLevel}!`, 'levelup');
      }
    }
    return true;
  }

  /** Pays an artisan's price back, and passes on what the purse and the bags can't hold. */
  private finishHandingBack({ artisan }: CraftJob, left: ItemStack[]): void {
    const gold = artisan ? artisan.gold - this.grantGold(artisan.gold, 'gold_refunds') : 0;
    if (gold > 0 || left.length > 0) this.onCraftOverflow?.(left, gold);
  }

  private endHandedBackJob(name: string, { job, outputs, left }: CompletedJobEvent): void {
    const why = job.destinationTileId ? `The room ${name} was to lead to is gone.` : `${name} now needs a room to lead to.`;
    if (job.commission) {
      this.onCommissionEnded?.(job, outputs, 'cancelled');
      this.addLogEntry(`${why} ${job.commission.owner}'s things are on their way back.`, 'battle');
    } else {
      this.addLogEntry(`${why} You have your ${job.artisan ? 'things and gold' : 'materials'} back.`, 'battle');
    }
    this.finishHandingBack(job, left);
  }

  /** Counted when the job ends: a cancelled one gives everything back. An enhanced item is the same item, so it isn't used or made. */
  private noteCraftOutcome(recipe: RecipeDefinition, ev: CompletedJobEvent): void {
    for (const used of jobHeldItems(recipe, { ...ev.job, targetKey: undefined })) this.noteItem(used.itemId, 'used', used.quantity);
    if (recipe.enhance || !ev.success) return;
    for (const out of ev.outputs) {
      const kept = ev.job.commission ? out.quantity : ev.delivered.find(d => d.itemId === out.itemId)?.quantity ?? 0;
      this.noteItem(out.itemId, 'made', kept);
      this.noteItem(out.itemId, 'left', out.quantity - kept);
    }
  }

  private logCraftResult(recipe: RecipeDefinition | undefined, job: CraftJob, success: boolean, delivered: ItemStack[]): void {
    const name = recipe?.name ?? 'a craft';
    const nameOf = (itemId: string | undefined): string => (itemId ? this.content.getItem(itemId)?.name ?? itemId : 'the item');
    if (!recipe?.enhance) {
      if (!success) {
        this.addLogEntry(`Your attempt at ${name} failed. The materials were used up.`, 'battle');
        return;
      }
      for (const out of delivered) this.addLogEntry(`Crafted ${nameOf(out.itemId)}${out.quantity > 1 ? ` x${out.quantity}` : ''}.`, 'unlock');
      return;
    }
    if (!success) {
      this.addLogEntry(`${name} failed. The materials were used up; ${nameOf(job.targetKey)} is unchanged.`, 'battle');
      return;
    }
    const [worked, ...extra] = delivered;
    const extraText = extra.length > 0 ? ` You get back ${extra.map(e => nameOf(e.itemId)).join(', ')}.` : '';
    this.addLogEntry(`${name} worked: ${nameOf(worked?.itemId)}.${extraText}`, 'unlock');
  }

  handleCraftQueue(
    recipeId: string,
    now: number = Date.now(),
    choice?: EnhanceChoice,
    destinationTileId?: string,
  ): { ok: true } | { ok: false; reason: EnqueueError | 'no_character' | 'unknown_recipe' } | { ok: false; reason: 'item_protected'; refusal: ServerErrorMessage } {
    if (!this.character) return { ok: false, reason: 'no_character' };
    const recipe = this.content.getRecipe(recipeId);
    if (!recipe) return { ok: false, reason: 'unknown_recipe' };
    // Drain completions first so the queue accurately reflects current state.
    this.processCraftCompletions(now);
    const refusal = this.craftItemsRefusal(recipe, choice);
    if (refusal) return { ok: false, reason: 'item_protected', refusal };
    const result = enqueueRecipe(
      recipe,
      this.character.inventory,
      this.craftQueue,
      this.character.className,
      this.character.level,
      now,
      { ...this.crafterContext(), destinationTileId: this.canLeadTo(destinationTileId) ? destinationTileId : undefined },
      choice,
    );
    if (!result.ok) return result;
    const target = result.job.targetKey ? this.content.getItem(result.job.targetKey)?.name : undefined;
    this.addLogEntry(target ? `Started ${recipe.name} on ${target}.` : `Started crafting ${recipe.name}.`, 'battle');
    return { ok: true };
  }

  /** A guest found the room at home, before they came. */
  private canFinishFor(roomId: string): boolean {
    return isGuestName(this.username) ? this.isRuneRoom(roomId) : this.canLeadTo(roomId);
  }

  private canLeadTo(roomId: string | undefined): boolean {
    return !!roomId && this.isTileIdUnlocked(roomId) && this.isRuneRoom(roomId);
  }

  private isRuneRoom(roomId: string): boolean {
    const room = this.content.getTileById(roomId);
    return !!room && !isGuildHall(this.content, room) && isTileTraversable(room.type, this.content.getTileType(room.type));
  }

  /** Hire the current shop's artisan: the job runs in this player's queue, paid up front. */
  handleArtisanOrder(recipeId: string, choice: EnhanceChoice, now: number = Date.now()): string | ServerErrorMessage | null {
    if (!this.character) return ENQUEUE_ERROR_TEXT.no_character;
    const shop = this.getCurrentShop();
    const service = shop?.services?.find(s => s.recipeId === recipeId);
    const recipe = service ? this.content.getRecipe(recipeId) : undefined;
    if (!shop || !service || !recipe?.enhance) return 'No artisan here offers that.';
    const locked = shopStandingRefusal(shop, undefined, this.reputationContext);
    if (locked) return locked;
    const price = Math.max(0, Math.floor(service.price));
    if (this.getGold() < price) return 'Not enough gold.';
    this.processCraftCompletions(now);
    const refusal = this.craftItemsRefusal(recipe, choice);
    if (refusal) return refusal;
    const artisan = { shopId: shop.id, gold: price };
    const result = enqueueRecipe(
      recipe, this.character.inventory, this.craftQueue, this.character.className, this.character.level, now,
      { lookup: id => this.content.getItem(id), artisan }, choice,
    );
    if (!result.ok) return ENQUEUE_ERROR_TEXT[result.reason];
    this.deductGold(price, 'gold_artisans');
    const target = result.job.targetKey ? this.content.getItem(result.job.targetKey)?.name : undefined;
    this.addLogEntry(`${shop.name} starts ${recipe.name}${target ? ` on ${target}` : ''} for ${price} gold.`, 'battle');
    return null;
  }

  /** Why this work can't have the items it would hold: a quest still needs one of them. */
  private craftItemsRefusal(recipe: RecipeDefinition, choice?: EnhanceChoice): ServerErrorMessage | null {
    for (const { itemId } of jobHeldItems(recipe, buildJob(recipe, choice))) {
      const kept = this.getInventoryCount(itemId) > 0 ? this.protectedItemRefusal(itemId) : null;
      if (kept) return kept;
    }
    return null;
  }

  /**
   * Take a commission's item, insert and materials out of this player's bags into escrow.
   * Null with nothing taken when the owner doesn't hold them all.
   */
  takeEscrow(recipe: RecipeDefinition, choice: EnhanceChoice): ItemStack[] | null {
    if (!this.character) return null;
    const held = jobHeldItems(recipe, buildJob(recipe, choice));
    const needed = new Map<string, number>();
    for (const item of held) needed.set(item.itemId, (needed.get(item.itemId) ?? 0) + item.quantity);
    for (const [itemId, quantity] of needed) {
      if ((this.character.inventory[itemId] ?? 0) < quantity) return null;
      if (this.protectedItemRefusal(itemId)) return null;
    }
    for (const [itemId, quantity] of needed) destroyItems(this.character.inventory, itemId, quantity);
    return held;
  }

  crafterContext(): CrafterContext {
    return {
      craftLevel: this.character?.craftLevel ?? 1, lookup: id => this.content.getItem(id), knownRecipeIds: [...this.knownRecipes],
      roomTypeId: this.getRoomTypeId(),
    };
  }

  /** Tile type of the room this player stands in; undefined in a dungeon, where the saved room is only the entrance. */
  getRoomTypeId(): string | undefined {
    const roomId = this.getDungeonState?.() ? undefined : this.getCurrentTile?.()?.id;
    return roomId ? this.content.getTileById(roomId)?.type : undefined;
  }

  /** Start a job whose items are already held elsewhere (a commission this player accepted). */
  pushCommissionJob(job: CraftJob, now: number = Date.now()): boolean {
    if (!this.character) return false;
    this.processCraftCompletions(now);
    if (this.craftQueue.jobs.length >= MAX_CRAFT_QUEUE) return false;
    pushJob(this.craftQueue, job, now);
    return true;
  }

  craftQueueLength(): number {
    return this.craftQueue.jobs.length;
  }

  handleCraftCancel(index: number, now: number = Date.now()): boolean {
    this.processCraftCompletions(now);
    return this.cancelCraftJob(index, now);
  }

  /** Ends every job this player is doing for someone else, sending their things back. */
  cancelCommissionJobs(now: number = Date.now()): void {
    this.processCraftCompletions(now);
    let index: number;
    do index = this.craftQueue.jobs.findIndex(job => job.commission);
    while (index >= 0 && this.cancelCraftJob(index, now));
  }

  /** Forgets jobs done for others without handing anything back. */
  dropCommissionJobs(now: number = Date.now()): void {
    this.craftQueue = withoutCommissionJobs(this.craftQueue, now);
  }

  private cancelCraftJob(index: number, now: number): boolean {
    if (!this.character) return false;
    const recipes = this.content.getAllRecipes();
    const cancelled = cancelJobAt(index, recipes, this.character.inventory, this.craftQueue, now);
    if (!cancelled) return false;
    const recipe = recipes[cancelled.job.recipeId];
    if (cancelled.job.commission) {
      this.onCommissionEnded?.(cancelled.job, cancelled.returned, 'cancelled');
      this.addLogEntry(`Cancelled ${recipe?.name ?? 'a commission'} for ${cancelled.job.commission.owner}. Their things are on their way back.`, 'battle');
    } else if (recipe) {
      this.addLogEntry(`Cancelled craft: ${recipe.name}.`, 'battle');
    }
    this.finishHandingBack(cancelled.job, cancelled.left);
    return true;
  }

  getPosition(): { col: number; row: number } {
    return this.getPartyPosition?.() ?? { col: 0, row: 0 };
  }

  getZone(): string {
    return this.getPartyZone?.() ?? 'hatchetmill';
  }

  // ── Social Accessors ──────────────────────────────────────

  getFriends(): string[] { return this.friends; }
  setFriends(friends: string[]): void { this.friends = friends; }

  getOutgoingFriendRequests(): FriendRequest[] { return this.outgoingFriendRequests; }
  setOutgoingFriendRequests(requests: FriendRequest[]): void { this.outgoingFriendRequests = requests; }

  getBlockedUsers(): Record<string, BlockLevel> { return this.blockedUsers; }
  setBlockedUsers(blocked: Record<string, BlockLevel>): void { this.blockedUsers = blocked; }

  blockUser(username: string, level: BlockLevel): void {
    // Object.fromEntries, not assignment: `blocked['__proto__'] = level` is silently dropped.
    this.blockedUsers = Object.fromEntries([...Object.entries(this.blockedUsers), [username, level]]);
    this.blocksBrought = this.blocksBrought?.filter(name => name !== username);
  }

  /** Follows a player to their new name in everything this session remembers about others; its own name and friend lists are set from outside. */
  renameUser(oldUsername: string, newUsername: string): void {
    const move = (name: string): string => renamed(name, oldUsername, newUsername);
    this.contacts.rename(oldUsername, newUsername);
    this.blockedUsers = Object.fromEntries(Object.entries(this.blockedUsers).map(([name, level]): [string, BlockLevel] => [move(name), level]));
    this.blocksBrought = this.blocksBrought?.map(move);
    this.chatHistory = this.chatHistory.map(message => withRenamedUser(message, oldUsername, newUsername));
    this.chatDmTarget = move(this.chatDmTarget);
    if (this.chatFocus?.channelType === 'dm') this.chatFocus = { ...this.chatFocus, channelId: move(this.chatFocus.channelId) };
    for (const rule of Object.values(this.partyAutoAccept)) if (rule.users) rule.users = rule.users.map(move);
    this.craftQueue = {
      ...this.craftQueue,
      jobs: this.craftQueue.jobs.map(job => (job.commission ? { ...job, commission: { ...job.commission, owner: move(job.commission.owner) } } : job)),
    };
  }

  getGuildId(): string | null { return this.guildId; }
  setGuildId(id: string | null): void { this.guildId = id; }

  /** False when this message of the day was sent to the player before. */
  markGuildMotdSeen(key: string): boolean {
    if (this.guildMotdSeen === key) return false;
    this.guildMotdSeen = key;
    return true;
  }

  getPartyId(): string | null { return this.partyId; }
  setPartyId(id: string | null): void { this.partyId = id; }

  getChatSendChannel(): ChatChannelType { return this.chatSendChannel; }
  setChatSendChannel(channel: ChatChannelType): void { this.chatSendChannel = channel; }
  getChatDmTarget(): string { return this.chatDmTarget; }
  setChatDmTarget(target: string): void { this.chatDmTarget = target; }
  getChatSeenAt(): number { return this.chatSeenAt; }

  /** Only ever moves forward, and never past `now`. False when nothing changed. */
  markChatSeen(seenAt: number, now: number = Date.now()): boolean {
    const at = Math.min(Math.floor(seenAt), now);
    if (!Number.isFinite(at) || at <= this.chatSeenAt) return false;
    this.chatSeenAt = at;
    return true;
  }

  /** Remembered in this player's save until the mailbox file has dropped the gift. */
  noteGiftClaimed(entryId: string): void {
    this.claimedGiftIds.push(entryId);
  }

  forgetClaimedGifts(entryIds: readonly string[]): void {
    this.claimedGiftIds = this.claimedGiftIds.filter(id => !entryIds.includes(id));
  }

  /** Mailbox entries from an old save file, to be taken into MailboxSystem once. */
  consumeInitialMailbox(): MailboxEntry[] {
    const m = this.initialMailbox;
    this.initialMailbox = [];
    return m;
  }

  /** Notification inbox snapshot from save data — used once at startup to populate NotificationSystem. */
  consumeInitialNotifications(): NotificationEntry[] {
    const n = this.initialNotifications;
    this.initialNotifications = [];
    return n;
  }

  getNotificationPreferences(): NotificationPreferences { return this.notificationPreferences; }
  setNotificationPreferences(prefs: NotificationPreferences): void {
    // keep-when-absent: another device's window may predate these; turning quiet hours off sends `enabled: false`
    const { quietHours, cadence } = this.notificationPreferences;
    this.notificationPreferences = { ...(quietHours ? { quietHours } : {}), ...(cadence ? { cadence } : {}), ...prefs };
  }

  getPushSubscriptions(): WebPushSubscription[] { return this.pushSubscriptions; }
  addPushSubscription(sub: WebPushSubscription): void {
    if (this.pushSubscriptions.some(s => s.endpoint === sub.endpoint)) return;
    const { endpoint, expirationTime, keys } = sub;
    const kept: WebPushSubscription = { endpoint, expirationTime: expirationTime ?? null, keys: { p256dh: keys.p256dh, auth: keys.auth } };
    this.pushSubscriptions = [...this.pushSubscriptions, kept].slice(-MAX_PUSH_SUBSCRIPTIONS);
  }
  removePushSubscription(endpoint: string): void {
    this.pushSubscriptions = this.pushSubscriptions.filter(s => s.endpoint !== endpoint);
  }

  getChatFocus(): { channelType: string; channelId: string } | null { return this.chatFocus; }
  setChatFocus(focus: { channelType: string; channelId: string } | null): void { this.chatFocus = focus; }

  /** Store a chat message in this player's personal history; past its bucket's cap, that bucket's oldest goes. */
  addChatMessage(message: ChatMessage): void {
    this.chatHistory.push(message);
    const bucket = chatBucket(message.channelType);
    this.chatBucketCounts[bucket]++;
    if (this.chatBucketCounts[bucket] <= SERVER_CHAT_CAPS[bucket]) return;
    const oldest = this.chatHistory.findIndex(m => chatBucket(m.channelType) === bucket);
    this.chatHistory.splice(oldest, 1);
    this.chatBucketCounts[bucket]--;
  }

  /** Puts the notice in place of each line taken down; returns the ones this changed. */
  removeChatLines(lines: ReadonlyMap<string, ChatRemover>): RemovedChatLine[] {
    const changed: RemovedChatLine[] = [];
    this.chatHistory = this.chatHistory.map((message) => {
      const by = lines.get(message.id);
      if (!by || message.removed) return message;
      changed.push({ id: message.id, by });
      return removedChatMessage(message, by);
    });
    return changed;
  }

  /** Changes a line's reactions; false when the player doesn't have the line or nothing changed. */
  applyChatReaction({ messageId, ...change }: ChatReactionChange, now: number = Date.now()): boolean {
    for (let i = this.chatHistory.length - 1; i >= 0; i--) {
      const message = this.chatHistory[i];
      if (message.id !== messageId) continue;
      if (!canReactTo(message)) return false;
      const reactions = applyChatReaction(message.reactions, change);
      if (!reactions) return false;
      const { reactions: _old, ...rest } = message;
      this.chatHistory[i] = { ...rest, ...(reactions.length > 0 ? { reactions } : {}), reactedAt: now };
      return true;
    }
    return false;
  }

  /** Lines whose reactions changed at or after `since`. */
  getReactionsSince(since: number): ChatLineReactions[] {
    return this.chatHistory.flatMap(({ id, reactions, reactedAt }) => (reactedAt !== undefined && reactedAt >= since ? [{ id, reactions: reactions ?? [] }] : []));
  }

  /** Every line in the history that was taken down. */
  getRemovedChatLines(): RemovedChatLine[] {
    return this.chatHistory.flatMap(({ id, removed }) => (removed ? [{ id, by: removed }] : []));
  }

  /** Get all chat history. */
  getChatHistory(): ChatMessage[] {
    return this.chatHistory;
  }

  /** Get messages since a given message ID. Returns found=false if ID not in history. */
  getMessagesSince(sinceId: string): { messages: ChatMessage[]; found: boolean } {
    const idx = this.chatHistory.findIndex(m => m.id === sinceId);
    if (idx === -1) return { messages: [], found: false };
    return { messages: this.chatHistory.slice(idx + 1), found: true };
  }

  /** Returns the count of an item in the unequipped inventory (0 if not present). */
  getInventoryCount(itemId: string): number {
    if (!this.character) return 0;
    // Own keys only: item ids come from clients, and `constructor` is on every object.
    return Object.prototype.hasOwnProperty.call(this.character.inventory, itemId) ? this.character.inventory[itemId] : 0;
  }

  /** Remove one item from the unequipped inventory. Returns false if item not present. */
  removeOneFromInventory(itemId: string): boolean {
    if (!this.character) return false;
    const current = this.character.inventory[itemId] ?? 0;
    if (current <= 0) return false;
    if (current === 1) {
      delete this.character.inventory[itemId];
    } else {
      this.character.inventory[itemId] = current - 1;
    }
    return true;
  }

  /** Add one item to the unequipped inventory. Returns false if stack is full (MAX_STACK). */
  addOneToInventory(itemId: string): boolean {
    if (!this.character) return false;
    if (!addItemToInventory(this.character.inventory, itemId)) return false;
    this.noteItemHeld(baseItemId(itemId));
    return true;
  }

  /** Remove `quantity` items from the unequipped inventory. Returns false if insufficient. */
  removeFromInventory(itemId: string, quantity: number): boolean {
    if (!this.character) return false;
    const current = this.getInventoryCount(itemId);
    if (current < quantity) return false;
    const newCount = current - quantity;
    if (newCount === 0) {
      delete this.character.inventory[itemId];
    } else {
      this.character.inventory[itemId] = newCount;
    }
    return true;
  }

  /** Add `quantity` items to the unequipped inventory. Returns false if it would exceed MAX_STACK. */
  addToInventory(itemId: string, quantity: number): boolean {
    if (!this.character) return false;
    const current = this.character.inventory[itemId] ?? 0;
    if (current + quantity > MAX_STACK) return false;
    this.character.inventory[itemId] = current + quantity;
    if (quantity > 0) this.noteItemHeld(baseItemId(itemId));
    return true;
  }

  getGold(): number { return this.character?.gold ?? 0; }

  /** Deduct gold from the character. Returns false if insufficient gold. `reason` is only a label for the game totals. */
  deductGold(amount: number, reason: GoldCost): boolean {
    if (!this.character) return false;
    if (this.character.gold < amount) return false;
    this.character.gold -= amount;
    this.noteEvent(reason, amount);
    return true;
  }

  /** Add gold to the character, up to MAX_GOLD. Returns what was added. `reason` is only a label for the game totals. */
  grantGold(amount: number, reason: GoldGain): number {
    if (!this.character) return 0;
    const added = addGold(this.character, amount);
    this.noteEvent(reason, added);
    return added;
  }

  /**
   * Grant XP from a non-combat source (e.g. dungeon first-clear bonus). Handles
   * level-ups, skill auto-unlocks, and XP-rate tracking. Pass `logText` to emit
   * a combat-log line for the award.
   */
  grantXp(amount: number, logText?: string): void {
    if (!this.character || amount <= 0) return;
    const { levelsGained } = this.gainXp(amount);
    if (logText) this.addLogEntry(logText, 'victory');
    this.announceLevelUps(levelsGained);
  }

  /** XP from a dungeon or timed boss reward, counted in the away recap. Logs "{label}: +N XP!" and returns what was kept. */
  grantRewardXp(amount: number, label?: string, source: 'dungeon' | 'boss' = 'dungeon'): number {
    if (!this.character || amount <= 0) return 0;
    const { gained, levelsGained } = this.gainXp(amount);
    this.outcomes?.rewardXp(this.username, this.character.className, source, gained);
    if (label) this.addLogEntry(gained > 0 ? `${label}: +${gained} XP!` : `${label}: no XP while XP is paused`, 'victory');
    this.announceLevelUps(levelsGained);
    this.updateAway(l => ({ ...l, xp: l.xp + gained }));
    return gained;
  }

  /** Gold from combat and dungeon rewards; the recap counts what was actually added (capped at MAX_GOLD). */
  grantRewardGold(amount: number, reason: 'gold_dungeons' | 'gold_bosses' = 'gold_dungeons'): void {
    if (!this.character || amount <= 0) return;
    const added = this.grantGold(amount, reason);
    this.updateAway(l => ({ ...l, gold: l.gold + added }));
  }

  /** One dungeon reward item; false when it is unknown or the stack is full (then journaled and counted as left behind). */
  grantRewardItem(itemId: string): boolean {
    const reward = this.storeRewardItem(itemId);
    if (!reward) return false;
    this.noteItem(itemId, reward.stored ? 'reward' : 'left');
    if (!reward.stored) {
      this.noteItemsLeftBehind(1, reward.def.name);
      return false;
    }
    this.refreshCollectQuests();
    return true;
  }

  /** Reward items that went to the mailbox because the bags were full. */
  noteRewardMailed(itemId: string, count: number): void {
    this.noteItem(itemId, 'reward', count);
  }

  getLevel(): number { return this.character?.level ?? 0; }

  getClassName(): ClassName | null { return this.character?.className ?? null; }

  getCraftLevel(): number { return this.character?.craftLevel ?? 1; }

  /** A read-only view of the unequipped bags. */
  getInventory(): Readonly<Record<string, number>> { return this.character?.inventory ?? {}; }

  /** Whether anything in the craft queue is work for another player. */
  hasCommissionJobs(): boolean {
    return this.craftQueue.jobs.some(job => job.commission);
  }

  hasCommissionJob(commissionId: string): boolean {
    return this.craftQueue.jobs.some(job => job.commission?.id === commissionId);
  }
  getSkillLoadout(): SkillLoadout | null { return this.character?.skillLoadout ?? null; }

  // ── Dungeon clear tracking ──────────────────────────────────────

  /** Whether this player has ever cleared the given dungeon (gates first-clear rewards). */
  hasDungeonCleared(dungeonId: string): boolean { return this.clearedDungeons.has(dungeonId); }

  /** Record a dungeon as cleared by this player. */
  markDungeonCleared(dungeonId: string): void {
    this.syncLore();
    this.clearedDungeons.add(dungeonId);
    this.noteLore('dungeon', dungeonId);
  }

  /** All dungeon IDs this player has cleared (for persistence). */
  getClearedDungeons(): string[] { return [...this.clearedDungeons]; }

  // ── Timed bosses ──────────────────────────────────────

  /** Whether this player was paid for this appearance. A start moved to an earlier time doesn't open it again. */
  hasClaimedBoss(scheduleId: string, startsAt: number): boolean {
    return (this.bossClaims.get(scheduleId) ?? -Infinity) >= startsAt;
  }

  claimBoss(scheduleId: string, startsAt: number): void {
    this.bossClaims.set(scheduleId, startsAt);
  }

  /**
   * Records a boss notification to send now. False when it was sent before, or `limit` went out in the 24 hours before it.
   * Those that quiet hours held back are counted by themselves.
   */
  takeBossNotice(noticeId: string, notice: SavedBossNotice, limit: number): boolean {
    this.bossNotices = recentBossNotices(this.bossNotices, notice.at);
    const alike = [...this.bossNotices.values()].filter(({ held }) => held === notice.held).length;
    if (this.bossNotices.has(noticeId) || alike >= limit) return false;
    this.bossNotices.set(noticeId, notice);
    return true;
  }

  /** Undoes `takeBossNotice` for one that was never sent. */
  forgetBossNotice(noticeId: string): void {
    this.bossNotices.delete(noticeId);
  }

  private bossNoticesToSave(): PlayerSaveData['bossNotices'] {
    const recent = recentBossNotices(this.bossNotices, Date.now());
    return recent.size > 0 ? Object.fromEntries(recent) : undefined;
  }

  // ── Kill mastery ──────────────────────────────────────

  getMonsterKills(): Record<string, number> { return { ...this.monsterKills }; }

  /** Credit kills (one entry per monster killed); rank-ups go to the journal and the away recap. */
  recordKills(killed: readonly KilledMonster[]): void {
    this.weekStats.add({ monsters: killed.length });
    this.syncLore();
    const tally = new Map<string, { monster: KilledMonster; count: number }>();
    for (const monster of killed) {
      const seen = tally.get(monster.id);
      if (seen) seen.count++;
      else tally.set(monster.id, { monster, count: 1 });
    }
    for (const { monster, count } of tally.values()) {
      const before = killCount(this.monsterKills, monster.id);
      const after = before + count;
      this.monsterKills[monster.id] = after;
      this.recentKills = [monster.id, ...this.recentKills.filter(id => id !== monster.id)].slice(0, MASTERY_RECENT_COUNT);
      this.noteLore('monster', monster.id);
      this.cutsceneMoment('kill_monster', monster.id, () => before === 0);
      const rankFrom = masteryRank(before, monster.tier);
      const rankTo = masteryRank(after, monster.tier);
      if (rankTo <= rankFrom) continue;
      const bonusPct = Math.round(masteryBonus(rankTo) * 100);
      this.addLogEntry(`Mastery rank ${rankTo}: ${monster.name} (+${bonusPct}% against them).`, 'mastery');
      this.updateAway(l => recordAwayMastery(l, { monsterId: monster.id, name: monster.name, rankFrom, rankTo }));
      if (isMasteryMoment(rankTo, monster.tier)) {
        this.addAwayMoment('mastery', `${monster.name} mastery rank ${rankTo}`, { monsterId: monster.id });
      }
    }
  }

  getMasterySummary(): MasterySummary {
    let discovered = 0;
    let mastered = 0;
    let version = 0;
    for (const [id, kills] of Object.entries(this.monsterKills)) {
      version += kills;
      const def = this.content.getMonster(id);
      if (!def) continue;
      discovered++;
      const tier = effectiveMonsterTier(def);
      if (masteryRank(kills, tier) >= MASTERY_THRESHOLDS[tier].length) mastered++;
    }
    const recentIds = this.recentKills.length > 0
      ? this.recentKills
      : Object.entries(this.monsterKills).sort((a, b) => b[1] - a[1]).slice(0, MASTERY_RECENT_COUNT).map(([id]) => id);
    const recent = recentIds
      .map(id => this.masteryEntry(id))
      .filter((e): e is MasteryEntry => e !== null);
    return { discovered, mastered, version, recent };
  }

  /** Every monster this player has killed that still exists in content, by name. */
  getBestiary(): MasteryEntry[] {
    return Object.keys(this.monsterKills)
      .map(id => this.masteryEntry(id))
      .filter((e): e is MasteryEntry => e !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Levels shown are authored only; a monster without one has no level scaling and shows none. */
  private masteryEntry(monsterId: string): MasteryEntry | null {
    const kills = killCount(this.monsterKills, monsterId);
    const def = this.content.getMonster(monsterId);
    if (!def || kills <= 0) return null;
    const info: MasteryMonsterInfo = { name: def.name, tier: effectiveMonsterTier(def) };
    if (isAuthoredMonsterLevel(def.level)) info.level = clampMonsterLevel(def.level);
    return buildMasteryEntry(monsterId, kills, info);
  }

  private monsterTier(monsterId: string): MonsterTier | undefined {
    const def = this.content.getMonster(monsterId);
    return def ? effectiveMonsterTier(def) : undefined;
  }

  // ── Codex ──────────────────────────────────────

  /** Credit a fight this player is in; each first meeting with a monster gets its own journal line. */
  noteCodexFight(monsters: readonly Pick<MonsterInstance, 'id' | 'name'>[], place: CodexFightPlace): void {
    this.syncLore();
    const met = this.codex.noteFight(monsters.map(m => m.id), place);
    for (const id of met) {
      const name = monsters.find(m => m.id === id)?.name ?? id;
      this.addLogEntry(`New in your Codex: ${name}.`, 'codex', { codex: { kind: 'monster', id } });
    }
    for (const id of met) this.noteLore('monster', id);
    for (const id of new Set(monsters.map(m => m.id))) this.cutsceneMoment('meet_monster', id, () => met.includes(id));
  }

  /** An item reached the bags, by any route. */
  private noteItemHeld(itemId: string): void {
    this.syncLore();
    if (!this.codex.noteItem(itemId)) return;
    this.noteLore('item', itemId);
    this.cutsceneMoment('get_item', itemId);
  }

  /** Credit a shop the player bought or hired from, as a fight in its room would. */
  noteCodexShop(shopId: string): void {
    this.codex.noteShop(shopId);
  }

  /** This player's whole Codex reply; its version is the `codexVersion` the state carries. */
  buildCodex(): ServerCodexMessage {
    this.syncLore();
    const unlocked = this.unlockSystem.getUnlockedKeys();
    return buildCodexMessage(
      {
        knowledge: this.codex,
        unlocked,
        kills: this.monsterKills,
        version: this.codexVersion(unlocked.length),
        cutscenes: this.cutscenes.list(cutsceneIndexOf(this.content).scenes),
      },
      this.content,
    );
  }

  /** What the save already proves: kills, bag, gear, dungeons cleared or under way. */
  private codexBackfill(runDungeonId: unknown): CodexBackfill {
    const items = new Set<string>();
    if (this.character) {
      for (const itemId of Object.keys(this.character.inventory)) items.add(baseItemId(itemId));
      for (const itemId of Object.values(this.character.equipment)) {
        if (typeof itemId === 'string') items.add(baseItemId(itemId));
      }
    }
    const dungeons = [...this.clearedDungeons];
    if (typeof runDungeonId === 'string') dungeons.push(runDungeonId);
    return { monsters: Object.keys(this.monsterKills), items, dungeons };
  }

  private codexVersion(unlockedCount: number): string {
    return `${this.content.contentEpoch}.${this.codex.serial}.${this.codex.revision + this.cutscenes.revision}.${unlockedCount}`;
  }

  // ── Lore ──────────────────────────────────────

  /** Adds, without a line, every page the player has already earned. Once per content epoch. See docs/architecture/codex.md → Lore. */
  syncLore(): void {
    if (this.loreEpoch === this.content.contentEpoch) return;
    this.loreEpoch = this.content.contentEpoch;
    const facts = this.loreFacts();
    for (const page of loreIndexOf(this.content).pages.values()) {
      if (!this.codex.hasLore(page.id) && hasEarnedLore(page, facts)) this.codex.backfillLore(page.id);
    }
  }

  /** What the player's client needs to show a page they have found, or null. */
  lorePage(id: string): LorePage | null {
    this.syncLore();
    const page = this.codex.hasLore(id) ? loreIndexOf(this.content).pages.get(id) : undefined;
    return page ? { id: page.id, title: page.title, text: page.text } : null;
  }

  /** The player just did this. Call `syncLore` before their record changes and this after, or the page is added without a line. */
  private noteLore(kind: LoreTriggerKind, target: string): void {
    const pages = loreIndexOf(this.content).pagesOn(kind, target).filter(page => !this.codex.hasLore(page.id));
    if (pages.length === 0) return;
    const facts = this.loreFacts();
    for (const page of pages) {
      if (!hasEarnedLore(page, facts) || !this.codex.noteLore(page.id)) continue;
      this.addLogEntry(`New in your Codex: ${page.title}.`, 'codex', { codex: { kind: 'lore', id: page.id } });
    }
  }

  private noteRoomsFound(rooms: readonly HexTile[]): void {
    for (const room of rooms) this.noteLore('room', room.id);
  }

  private loreFacts(): LoreFacts {
    const finished = this.quests.getCompletedQuestIds();
    return {
      foundRoom: id => this.unlockSystem.isUnlockedByKey(id),
      metMonster: id => this.codex.hasMonster(id),
      kills: id => killCount(this.monsterKills, id),
      heldItem: id => this.codex.hasItem(id),
      finishedQuest: id => finished.has(id),
      clearedDungeon: id => this.clearedDungeons.has(id),
    };
  }

  // ── Cutscenes ──────────────────────────────────────

  /**
   * Something happened that a scene may hang on. `first` is only asked when one does; `again` is false when a repeating
   * scene has no reason to play, and never counts for moments where only the first time does. Returns whether the player reached a scene. See docs/architecture/content.md → Cutscenes.
   */
  cutsceneMoment(kind: CutsceneTriggerKind, target: string, first: () => boolean = () => true, again = true): boolean {
    const { scenes, moments } = cutsceneIndexOf(this.content);
    const matching = moments.get(kind)?.get(target);
    if (!matching) return false;
    const now = Date.now();
    this.expireCutscenes(now);
    const plays = !this.isAway() && (CUTSCENE_TRIGGER_INFO[kind].once ? first() : again);
    let reached = false;
    for (const scene of matching) {
      const result = this.cutscenes.reach(scene, { first, again: plays }, scenes, now);
      if (!result) continue;
      reached = true;
      if (result === 'unplayed') this.announceCutscenes([scene.id]);
    }
    return reached;
  }

  /** The party's fight starts here. Staying put is not an arrival, nor is a deploy that renames the zone underfoot. */
  enterPlace(place: PlayerPlace): void {
    const last = this.lastPlace;
    this.lastPlace = place;
    const isNew = this.unlockSystem.enterRoom(place.roomId);
    const moved = last?.roomId !== place.roomId;
    if (!isNew && !moved) return;
    const firstOf = (area: 'map' | 'zone') => () => isNew && !hasEnteredElsewhere(this.grids, this.unlockSystem.enteredIds(), place, area);
    this.cutsceneMoment('enter_map', place.mapId, firstOf('map'), moved && last?.mapId !== place.mapId);
    this.cutsceneMoment('enter_zone', place.zoneId, firstOf('zone'), moved && last?.zoneId !== place.zoneId);
    this.cutsceneMoment('enter_room', place.roomId, () => isNew, moved);
  }

  /** Floor 1 is entering the dungeon. */
  noteDungeonFloor(dungeonId: string, floor: number): void {
    this.cutsceneMoment('dungeon_floor', dungeonFloorTarget(dungeonId, floor),
      () => (floor === 1 ? !this.knowsDungeon(dungeonId) : !this.hasDungeonCleared(dungeonId)));
  }

  /** Ignored unless the NPC is in the player's room. */
  noteNpcTalk(npcId: string): boolean {
    return this.getCurrentNpc()?.id === npcId && this.cutsceneMoment('npc_talk', npcId);
  }

  /** What the player's client needs to play a scene they have reached, or null. */
  cutsceneScript(id: string): CutsceneScript | null {
    const scene = this.cutscenes.hasReached(id) ? cutsceneIndexOf(this.content).scenes.get(id) : undefined;
    return scene ? { id: scene.id, name: scene.name, cast: scene.cast, steps: scene.steps } : null;
  }

  /** Returns whether anything changed. */
  ackCutscene(id: string, at: number): boolean {
    return this.cutscenes.ack(id, at);
  }

  /** The scene ran with nobody there. Returns whether anything changed. */
  leaveCutscene(id: string, at: number): boolean {
    if (!this.cutscenes.leave(id, at)) return false;
    if (!this.cutscenes.isWatched(id)) this.announceCutscenes([id]);
    return true;
  }

  setCutsceneAutoplay(enabled: boolean): void {
    this.announceCutscenes(this.cutscenes.setAutoPlay(enabled));
  }

  private cutsceneState(): ClientCutscenes | undefined {
    this.expireCutscenes(Date.now());
    const next = this.cutscenes.next(cutsceneIndexOf(this.content).scenes);
    if (!next && this.cutscenes.autoPlays) return undefined;
    return { ...(next ? { next } : {}), ...(this.cutscenes.autoPlays ? {} : { autoPlay: false }) };
  }

  private expireCutscenes(now: number): void {
    this.announceCutscenes(this.cutscenes.expire(now));
  }

  /** For scenes that won't play on their own. */
  private announceCutscenes(ids: readonly string[]): void {
    for (const id of ids) {
      const name = cutsceneIndexOf(this.content).scenes.get(id)?.name;
      if (name) this.addLogEntry(`New cutscene in your Codex: ${name}.`, 'codex', { codex: { kind: 'cutscene', id } });
    }
  }

  private noteClassChosen(className: ClassName): void {
    this.cutsceneMoment('class_chosen', ANY_CLASS);
    this.cutsceneMoment('class_chosen', className);
  }

  // ── Combat preferences ──────────────────────────────────────

  getCombatPrefs(): CombatPrefs { return { ...this.combatPrefs }; }

  /** True only the first time auto-retreat acts for this player (the one-time explanation). */
  noteAutoRetreat(): boolean {
    if (this.autoRetreatNotified) return false;
    this.autoRetreatNotified = true;
    return true;
  }

  /** Returns whether anything changed. */
  setCombatPrefs(prefs: CombatPrefs): boolean {
    const next = sanitizeCombatPrefs(prefs);
    const changed = next.autoRetreatBelowPct !== this.combatPrefs.autoRetreatBelowPct;
    this.combatPrefs = next;
    return changed;
  }

  getPartyAutoAccept(): PartyAutoAccept { return sanitizePartyAutoAccept(this.partyAutoAccept); }

  joinsAnyParty(): boolean { return !!this.partyAutoAccept.invites.everyone; }

  knowsDungeon(dungeonId: string): boolean { return this.codex.hasDungeon(dungeonId); }

  setPartyAutoAccept(value: unknown): void {
    this.partyAutoAccept = sanitizePartyAutoAccept(value);
  }

  /** Why the offer can't be made, or null once it is saved. Withdrawing it always works. */
  setMentor(enabled: boolean): string | null {
    if (enabled) {
      if (!this.character) return 'Pick a class first.';
      const rules = activeMentoring(this.content.getGameRules());
      if (!rules) return 'There is no mentoring in this world.';
      if (this.character.level < rules.mentorMinLevel) return `You can mentor from level ${rules.mentorMinLevel}.`;
    }
    this.offersMentoring = enabled;
    return null;
  }

  isMentor(): boolean {
    if (!this.offersMentoring || !this.character) return false;
    const rules = activeMentoring(this.content.getGameRules());
    return rules !== null && this.character.level >= rules.mentorMinLevel;
  }

  getMentoring(): ClientMentoring | undefined {
    const rules = activeMentoring(this.content.getGameRules());
    if (!rules) return undefined;
    return { on: this.offersMentoring, minLevel: rules.mentorMinLevel, newcomerMaxLevel: rules.newcomerMaxLevel, xpPercent: rules.xpPercent };
  }

  // ── While you were away ──────────────────────────────────────

  isAway(): boolean { return this.awayLedger !== null; }

  getAwayLedger(): AwayLedger | null { return this.awayLedger; }

  getPendingRecap(): AwayLedger | null { return this.pendingRecap; }

  /** Open a ledger unless one is already open. Characterless players have nothing to recap. */
  beginAway(now: number = Date.now()): void {
    if (this.awayLedger || !this.character) return;
    this.awayLedger = createAwayLedger(randomUUID(), now, this.awayProgress());
  }

  /**
   * Close the open ledger. A long enough absence with something in it becomes (or folds into) the
   * pending recap; anything else is dropped. Returns whether the pending recap changed.
   */
  endAway(now: number = Date.now()): boolean {
    const ledger = this.awayLedger;
    if (!ledger) return false;
    this.awayLedger = null;
    if (!isAwayLedgerWorthRecap(ledger, now)) return false;
    const closed = closeAwayLedger(ledger, now, this.awayProgress());
    // A fresh id, so an ack for the recap the client already showed can't clear what was merged in.
    this.pendingRecap = this.pendingRecap ? { ...mergeAwayLedgers(this.pendingRecap, closed), id: closed.id } : closed;
    return true;
  }

  /** The card for a run that just ended; replaces any the client hasn't acked. */
  setDungeonResult(result: DungeonRunResult): void {
    this.dungeonResult = result;
  }

  /** Clears the pending run result when `id` matches it. */
  ackDungeonResult(id: string): boolean {
    if (this.dungeonResult?.id !== id) return false;
    this.dungeonResult = null;
    return true;
  }

  /** Clears the pending recap when `id` matches it. */
  ackRecap(id: string): boolean {
    if (!this.pendingRecap || this.pendingRecap.id !== id) return false;
    this.pendingRecap = null;
    return true;
  }

  /** Apply a recap update while a ledger is open; a no-op otherwise. */
  recordAway(update: (ledger: AwayLedger) => AwayLedger): void {
    this.updateAway(update);
  }

  addAwayMoment(kind: AwayMomentKind, text: string, refs: { monsterId?: string; itemId?: string } = {}): void {
    this.updateAway(l => addAwayMoment(l, { at: Date.now(), kind, text, ...refs }));
  }

  /** Recap hook for auto-retreat: every retreat counts; a relocation is also a moment. */
  recordRetreat(retreat: AwayRetreatEntry): void {
    this.updateAway(l => recordAwayRetreat(l, retreat));
    if (retreat.kind === 'relocate') {
      const to = retreat.to ? ` to ${retreat.to}` : '';
      this.addAwayMoment('relocate', `Retreated from ${retreat.from}${to} (win chance ${Math.round(retreat.winPct)}%)`);
    }
  }

  recordRouteStopped(where: string): void {
    this.updateAway(l => recordAwayRouteStopped(l, Date.now(), where));
  }

  /** Keeps the lowest-HP victory; a new low at or below CLOSE_CALL_MOMENT_PCT is also a moment. */
  recordCloseCall(call: AwayCloseCall): void {
    const ledger = this.awayLedger;
    if (!ledger) return;
    const previous = ledger.closestCall?.hpPct;
    this.awayLedger = recordAwayCloseCall(ledger, call);
    if (call.hpPct <= CLOSE_CALL_MOMENT_PCT && (previous === undefined || call.hpPct < previous)) {
      this.addAwayMoment('closest_call', `Won with ${call.hpPct}% health left against ${call.vs}`);
    }
  }

  private updateAway(update: (ledger: AwayLedger) => AwayLedger): void {
    if (this.awayLedger) this.awayLedger = update(this.awayLedger);
  }

  private awayProgress(): { level: number; xpFrac: number } {
    if (!this.character) return { level: 0, xpFrac: 0 };
    const need = xpForNextLevel(this.character.level);
    return { level: this.character.level, xpFrac: need > 0 ? Math.min(1, Math.max(0, this.character.xp / need)) : 0 };
  }

  /** Returns publicly visible profile data (no HP, damage, gold, inventory). */
  getPublicProfile(): { className: string; level: number; equipment: Record<string, string | null>; skillLoadout: SkillLoadout } | null {
    if (!this.character) return null;
    return {
      className: this.character.className,
      level: this.character.level,
      equipment: { ...this.character.equipment },
      skillLoadout: {
        unlockedSkills: this.character.skillLoadout.unlockedSkills,
        equippedSkills: [...this.character.skillLoadout.equippedSkills],
      },
    };
  }

  /** Set class for a new character. Only works if no character exists yet. */
  setClass(className: ClassName): boolean {
    if (this.character !== null) return false;
    this.character = createCharacter(className, this.skillContent());
    this.noteClassChosen(className);
    return true;
  }

  /** Admin: force-change class, keeping level, XP, gold, and inventory. Unequips all gear. */
  forceSetClass(className: ClassName): void {
    if (!this.character) {
      // Admin creating a character for a player who hasn't chosen yet
      this.character = createCharacter(className, this.skillContent());
      this.autoUnlockSkills();
      this.addLogEntry(`Class set to ${className}!`, 'battle');
      this.noteClassChosen(className);
      return;
    }
    // Unequip all gear back to inventory (skip offhand if same as mainhand — 2H weapon)
    for (const slot of EQUIP_SLOTS) {
      const itemId = this.character.equipment[slot];
      if (itemId) {
        const skip = slot === 'offhand' && itemId === this.character.equipment.mainhand;
        if (!skip) {
          this.character.inventory[itemId] = (this.character.inventory[itemId] ?? 0) + 1;
        }
        this.character.equipment[slot] = null;
      }
    }
    this.character.className = className;
    this.character.skillLoadout = createDefaultSkillLoadout(className, this.skillContent());
    this.loadouts = [];
    this.autoUnlockSkills();
    this.addLogEntry(`Class changed to ${className}!`, 'battle');
  }

  // ── Skill System ──────────────────────────────────────

  /** Live skill content (definitions + per-class slot schedules) from the content store. */
  private skillContent(): SkillContent {
    return {
      skills: this.content.getAllSkills(),
      slotSchedules: this.content.getAllSkillSlotSchedules(),
    };
  }

  /** Skill IDs granted by currently equipped items/sets. Grants gate availability only. */
  getGrantedSkillIds(): string[] {
    if (!this.character) return [];
    return computeGrantedSkillIds(
      this.character.equipment,
      this.content.itemTable(),
      this.content.getAllSets(),
      this.character.className,
    );
  }

  /**
   * Auto-unlock all skills the player qualifies for based on level, then
   * reconcile the equipped loadout against current content (schedule length,
   * removed/edited skills, lost grants).
   */
  autoUnlockSkills(): void {
    if (!this.character) return;
    const skillContent = this.skillContent();
    this.character.skillLoadout.unlockedSkills = getUnlockedSkillsForLevel(this.character.className, this.character.level, skillContent);
    this.character.skillLoadout = reconcileSkillLoadout(
      this.character.skillLoadout,
      this.character.className,
      this.character.level,
      this.getGrantedSkillIds(),
      skillContent,
    );
  }

  handleEquipSkill(skillId: string, slotIndex: number): boolean {
    if (!this.character) return false;
    const result = equipSkillInSlot(
      skillId,
      slotIndex,
      this.character.className,
      this.character.level,
      this.character.skillLoadout,
      this.getGrantedSkillIds(),
      this.skillContent(),
    );
    if (!result) return false;
    this.noteSkillChanges(this.character.skillLoadout.equippedSkills, result);
    this.character.skillLoadout.equippedSkills = result;
    return true;
  }

  handleUnequipSkill(slotIndex: number): boolean {
    if (!this.character) return false;
    const newEquipped = unequipSkillFromSlot(slotIndex, this.character.skillLoadout.equippedSkills);
    this.noteSkillChanges(this.character.skillLoadout.equippedSkills, newEquipped);
    this.character.skillLoadout.equippedSkills = newEquipped;
    return true;
  }

  private noteSkillChanges(before: readonly (string | null)[], after: readonly (string | null)[]): void {
    for (const id of after) if (id && !before.includes(id)) this.outcomes?.skill(this.username, id, 'equips');
    for (const id of before) if (id && !after.includes(id)) this.outcomes?.skill(this.username, id, 'unequips');
  }

  /** Replace the priority list. Every id must be the player's own attack skill or an action skill they own; empty resets it. */
  handleSetActionOrder(actionOrder: unknown): boolean {
    if (!this.character) return false;
    if (!Array.isArray(actionOrder) || actionOrder.length > MAX_ACTION_ORDER_LENGTH) return false;
    if (!actionOrder.every((id): id is string => typeof id === 'string')) return false;
    if (new Set(actionOrder).size !== actionOrder.length) return false;

    const { className, skillLoadout } = this.character;
    const granted = this.getGrantedSkillIds();
    const owned = (id: string): boolean => {
      const skill = this.content.getSkill(id);
      if (!skill) return false;
      if (skill.type === 'attack') return skill.id === findAttackSkill(className, this.content.getAllSkills())?.id;
      return isActionSkill(skill) && ((skill.className === className && skillLoadout.unlockedSkills.includes(id)) || granted.includes(id));
    };
    if (!actionOrder.every(owned)) return false;

    if (actionOrder.length > 0) skillLoadout.actionOrder = actionOrder;
    else delete skillLoadout.actionOrder;
    return true;
  }

  addLogEntry(text: string, type: CombatLogEntry['type'], refs?: Pick<CombatLogEntry, 'roomId' | 'codex'>): void {
    this.combatLog.push({ id: ++this.logIdCounter, text, type, ...refs });
    if (this.combatLog.length > MAX_LOG_ENTRIES) {
      this.combatLog.shift();
    }
  }

  /** The newest journal entry of this type (the journal survives restarts). */
  lastLogEntryOfType(type: CombatLogEntry['type']): CombatLogEntry | undefined {
    for (let i = this.combatLog.length - 1; i >= 0; i--) {
      if (this.combatLog[i].type === type) return this.combatLog[i];
    }
    return undefined;
  }

  /** Force-unlock a tile and its adjacent tiles (for relocation after deploy). */
  forceUnlockTileArea(tile: HexTile): void {
    const found = [tile, ...this.currentGrid().getTraversableNeighbors(tile.coord)].filter(room => !this.unlockSystem.isUnlocked(room));
    this.syncLore();
    for (const room of found) this.unlockSystem.forceUnlock(room);
    this.noteRoomsFound(found);
  }

  /**
   * Master reset: reset character to level 1 with 0 XP (keeping class),
   * clear inventory/equipment, move to start tile, reset unlocks and combat log.
   */
  resetForMasterReset(startTile: HexTile): void {
    if (this.character) {
      this.character = createCharacter(this.character.className, this.skillContent());
    }
    this.loadouts = [];
    this.wardrobe.masterReset(this.cosmeticOf);
    this.reputation.clear();
    this.tierNews.clear();
    this.knownUnlocks = null;
    this.knownRecipes.clear();
    this.boundRoomId = null;
    this.recallReadyAt = 0;
    this.innNotice = undefined;
    this.home = undefined;
    this.harvestReadyAt.clear();
    this.weekStats.clear();
    this.foundWaypoints.clear();
    this.craftQueue = emptyCraftQueue();
    this.activeElixir = null;

    this.battleCount = 0;
    this.combatLog = [];
    this.logIdCounter = 0;
    // Master reset returns everyone to the default map's start tile.
    this.unlockSystem = new UnlockSystem(this.defaultGrid(), startTile);
    this.partyId = null;
    this.clearedDungeons.clear();
    this.monsterKills = emptyKillCounts();
    this.recentKills = [];
    this.codex = new CodexKnowledge();
    this.cutscenes.reset(cutsceneIndexOf(this.content).scenes);
    this.lastPlace = null;
    this.loreEpoch = null;
    this.syncLore();
    this.awayLedger = null;
    this.pendingRecap = null;

    this.addLogEntry('The world has been reset! Starting fresh...', 'battle');
  }

  getStartingTile(): HexTile {
    const startPos = this.content.getStartTile();
    const startCoord = offsetToCube(startPos);
    const tile = this.defaultGrid().getTile(startCoord);
    if (!tile) throw new Error('Invalid starting position');
    return tile;
  }

  getUnlockedKeys(): string[] {
    return this.unlockSystem.getUnlockedKeys();
  }

  exploredCount(): number {
    return this.unlockSystem.unlockedCount;
  }

  toSaveData(movementData?: {
    position: { col: number; row: number };
    mapId: string;
    target: { col: number; row: number } | null;
    movementQueue: { col: number; row: number }[];
    route?: PlayerSaveData['route'];
  }, partyInfo?: {
    role: 'owner' | 'leader' | 'member';
    gridPosition: number;
  }, dungeonRun?: DungeonRunState | null, partyHenchmen?: HiredHenchman[], partyAutoRun?: boolean): PlayerSaveData {
    const pos = movementData?.position ?? this.getPosition();

    return {
      username: this.username,
      battleCount: this.battleCount,
      combatLog: this.combatLog.slice(-MAX_SAVE_LOG_ENTRIES),
      unlockedKeys: this.unlockSystem.getUnlockedKeys(),
      unenteredRoomIds: this.unlockSystem.getUnenteredKeys(),
      position: { col: pos.col, row: pos.row },
      mapId: movementData?.mapId ?? this.getMapId(),
      target: movementData?.target ?? null,
      movementQueue: movementData?.movementQueue ?? [],
      ...(movementData?.route ? { route: movementData.route } : {}),
      character: this.character ? {
        className: this.character.className,
        level: this.character.level,
        xp: this.character.xp,
        gold: this.character.gold,
        inventory: { ...this.character.inventory },
        equipment: { ...this.character.equipment },
        skillLoadout: { ...this.character.skillLoadout },
        craftLevel: this.character.craftLevel,
        craftXp: this.character.craftXp,
      } : undefined,
      friends: [...this.friends],
      outgoingFriendRequests: [...this.outgoingFriendRequests],
      blockedUsers: { ...this.blockedUsers },
      ...(this.blocksBrought?.length ? { blocksBrought: [...this.blocksBrought] } : {}),
      contacts: this.contacts.toSave(),
      guildId: this.guildId,
      guildMotdSeen: this.guildMotdSeen,
      partyId: this.partyId,
      partyRole: partyInfo?.role,
      partyGridPosition: partyInfo?.gridPosition,
      chatHistory: [...this.chatHistory],
      chatSendChannel: this.chatSendChannel,
      chatDmTarget: this.chatDmTarget,
      chatSeenAt: this.chatSeenAt || undefined,
      craftQueue: { activeStartedAtMs: this.craftQueue.activeStartedAtMs, jobs: this.craftQueue.jobs.map(job => ({ ...job })) },
      potionBelt: this.potionBelt.some(Boolean) ? [...this.potionBelt] : undefined,
      activeElixir: isElixirActive(this.activeElixir, Date.now()) ? { ...this.activeElixir } : undefined,
      loadouts: this.loadouts.length > 0 ? this.loadouts.map(l => ({ ...l })) : undefined,
      knownRecipeIds: this.knownRecipes.size > 0 ? [...this.knownRecipes] : undefined,
      cosmetics: this.wardrobe.toSave(),
      victoryPose: this.victoryPose,
      dice: this.dice.toSave(),
      reputation: this.reputation.toSave(),
      boundRoomId: this.boundRoomId ?? undefined,
      recallReadyAt: this.recallReadyAt > Date.now() ? this.recallReadyAt : undefined,
      harvestReadyAt: harvestWaitsToSave(this.harvestReadyAt, Date.now()),
      bossClaims: this.bossClaims.size > 0 ? Object.fromEntries(this.bossClaims) : undefined,
      bossNotices: this.bossNoticesToSave(),
      weekStats: this.weekStats.toSave(),
      foundWaypointIds: this.foundWaypoints.size > 0 ? [...this.foundWaypoints] : undefined,
      activeQuests: this.quests.toSaveData().active,
      completedQuests: this.quests.toSaveData().completed,
      weeklyCompletions: this.quests.toSaveData().weeklyCompletions,
      dungeonRun: dungeonRun ?? undefined,
      partyHenchmen: partyHenchmen?.length ? partyHenchmen : undefined,
      partyAutoRun: partyAutoRun || undefined,
      clearedDungeons: [...this.clearedDungeons],
      monsterKills: { ...this.monsterKills },
      codex: this.codex.toSave(),
      cutscenes: this.cutscenes.toSave(),
      combatPrefs: { ...this.combatPrefs },
      partyAutoAccept: isAutoAcceptOn(this.partyAutoAccept.invites) || isAutoAcceptOn(this.partyAutoAccept.requests)
        ? this.getPartyAutoAccept()
        : undefined,
      mentor: this.offersMentoring || undefined,
      innNotice: this.getInnNotice(),
      home: this.home && structuredClone(this.home),
      autoRetreatNotified: this.autoRetreatNotified || undefined,
      awayLedger: this.awayLedger,
      pendingRecap: this.pendingRecap,
      claimedGiftIds: this.claimedGiftIds.length > 0 ? [...this.claimedGiftIds] : undefined,
      notifications: this.getNotifications ? this.getNotifications() : this.initialNotifications,
      notificationPreferences: this.notificationPreferences,
      pushSubscriptions: [...this.pushSubscriptions],
      lastVisitId: this.lastVisitId,
    };
  }

  /**
   * Restore a PlayerSession from saved data.
   * Battle timer is NOT started here — PartyBattleManager handles that.
   */
  static fromSaveData(
    data: PlayerSaveData,
    grids: WorldGrids,
    content: ContentStore,
    onQuestEvent?: (event: QuestEvent) => void,
  ): PlayerSession {
    // Build session via Object.create to bypass constructor
    const session = Object.create(PlayerSession.prototype) as PlayerSession;
    (session as { username: string }).username = data.username;
    session['grids'] = grids;
    session['content'] = content;
    // Resolve the grid for the saved map (legacy saves → default map) for unlock seeding.
    const grid = grids.get(data.mapId ?? content.getWorld().defaultMapId) ?? grids.getOrThrow(content.getWorld().defaultMapId);
    session['battleCount'] = data.battleCount;
    session.quests = new QuestSystem(
      () => session.username,
      event => session.handleQuestEvent(event, onQuestEvent),
      () => session.getCurrentTile?.()?.id,
      itemId => session.getInventoryCount(itemId),
    );
    session.quests.loadFromSaveData({
      active: data.activeQuests ?? [],
      completed: data.completedQuests ?? [],
      weeklyCompletions: data.weeklyCompletions ?? {},
    }, content.getQuestCatalog());
    // Migrate old log entries without IDs and restore the counter
    const restoredLog = data.combatLog.slice(-MAX_LOG_ENTRIES).map(withCurrentLogType);
    let maxId = 0;
    for (const entry of restoredLog) {
      if (!entry.id) entry.id = ++maxId;
      else if (entry.id > maxId) maxId = entry.id;
    }
    session['combatLog'] = restoredLog;
    session['logIdCounter'] = maxId;
    // Migrate old cube-key-based unlocks ("q,r,s") to tile GUIDs
    let unlockedKeys = data.unlockedKeys;
    if (unlockedKeys.length > 0 && unlockedKeys[0].split(',').length === 3) {
      // Old format: cube coordinate keys — map to tile GUIDs via grid lookup
      const migrated: string[] = [];
      for (const cubeKey of unlockedKeys) {
        const tile = grid.getTileByKey(cubeKey);
        if (tile) migrated.push(tile.id);
      }
      unlockedKeys = migrated;
    }
    const mapId = data.mapId && grids.has(data.mapId) ? data.mapId : content.getWorld().defaultMapId;
    const here = grid.getTile(offsetToCube(data.position));
    session['lastPlace'] = here ? { roomId: here.id, zoneId: here.zone, mapId } : null;
    session['unlockSystem'] = UnlockSystem.fromKeys(grid, unlockedKeys, Array.isArray(data.unenteredRoomIds)
      ? data.unenteredRoomIds
      : roomsNeverWonIn(grids, unlockedKeys, here?.id));
    session['cutscenes'] = CutsceneProgress.fromSave(data.cutscenes, Date.now());

    // Restore character — null if class is invalid/legacy (forces class selection)
    const savedClassName = data.character?.className;
    const isValidClass = savedClassName && ALL_CLASS_NAMES.includes(savedClassName as ClassName);

    if (data.character && isValidClass) {
      const className = savedClassName as ClassName;

      // Migrate skill loadout from old saves. Content is loaded before session
      // restore (GameLoop.init), so the store-backed skill content is available.
      const skillLoadout: SkillLoadout = data.character.skillLoadout
        ? { ...data.character.skillLoadout, equippedSkills: [...data.character.skillLoadout.equippedSkills] }
        : createDefaultSkillLoadout(className, {
            skills: content.getAllSkills(),
            slotSchedules: content.getAllSkillSlotSchedules(),
          });

      session['character'] = {
        className,
        level: data.character.level,
        xp: data.character.xp,
        gold: data.character.gold ?? 0,
        inventory: sanitizeInventory(data.character.inventory, data.username),
        equipment: data.character.equipment
          ? { ...data.character.equipment }
          : { head: null, shoulders: null, chest: null, bracers: null, gloves: null, mainhand: null, offhand: null, foot: null, ring: null, necklace: null, back: null, relic: null },
        skillLoadout,
        craftLevel: data.character.craftLevel ?? 1,
        craftXp: data.character.craftXp ?? 0,
      };
    } else {
      // Invalid or legacy class — no character (will force class selection on login)
      session['character'] = null;
    }

    // Auto-unlock skills for current level and reconcile the equipped loadout
    // against current content — pads/truncates to the class schedule (replaces
    // the old pad-to-5 migration) and drops removed or no-longer-available skills.
    if (session['character']) {
      session.autoUnlockSkills();
    }

    // Restore social state
    session['friends'] = data.friends ? [...data.friends] : [];
    session['outgoingFriendRequests'] = data.outgoingFriendRequests ? [...data.outgoingFriendRequests] : [];
    session['blockedUsers'] = data.blockedUsers ? { ...data.blockedUsers } : {};
    session['blocksBrought'] = data.blocksBrought && [...data.blocksBrought];
    session['guildId'] = data.guildId ?? null;
    session['guildMotdSeen'] = typeof data.guildMotdSeen === 'string' ? data.guildMotdSeen : undefined;
    session['partyId'] = null; // Parties are transient, not restored across restarts
    session['clearedDungeons'] = new Set(data.clearedDungeons ?? []);
    session['monsterKills'] = sanitizeKillCounts(data.monsterKills);
    session['recentKills'] = [];
    session['codex'] = CodexKnowledge.fromSave(data.codex);
    session['codex'].mergeBackfill(session.codexBackfill(data.dungeonRun?.dungeonId));
    session['loreEpoch'] = null;
    session.syncLore();
    session['combatPrefs'] = sanitizeCombatPrefs(data.combatPrefs);
    session['partyAutoAccept'] = sanitizePartyAutoAccept(data.partyAutoAccept);
    session['offersMentoring'] = data.mentor === true;
    session['innNotice'] = sanitizeInnNotice(data.innNotice, Date.now());
    session['home'] = readHome(data.home, data.username);
    session['autoRetreatNotified'] = data.autoRetreatNotified === true;
    const level = data.character?.level ?? 0;
    session['awayLedger'] = sanitizeLedger(data.awayLedger, level);
    session['pendingRecap'] = sanitizeLedger(data.pendingRecap, level);
    session['chatHistory'] = trimChatHistory(savedChatHistory(data.chatHistory), SERVER_CHAT_CAPS);
    session['chatBucketCounts'] = countChatBuckets(session['chatHistory']);
    session.contacts = ContactBook.fromSave(data.contacts, data.username, session['chatHistory']);
    session['chatSendChannel'] = (data.chatSendChannel as ChatChannelType) ?? 'zone';
    session['chatDmTarget'] = data.chatDmTarget ?? '';
    session['chatSeenAt'] = 0;
    if (typeof data.chatSeenAt === 'number') session.markChatSeen(data.chatSeenAt);
    session['initialMailbox'] = data.mailbox ? [...data.mailbox] : [];
    session['claimedGiftIds'] = Array.isArray(data.claimedGiftIds) ? data.claimedGiftIds.filter(id => typeof id === 'string') : [];
    session['initialNotifications'] = data.notifications ? [...data.notifications] : [];
    session['notificationPreferences'] = parseNotificationPreferences(data.notificationPreferences);
    session['pushSubscriptions'] = data.pushSubscriptions ? [...data.pushSubscriptions] : [];
    session['lastVisitId'] = isSavedId(data.lastVisitId) ? data.lastVisitId : undefined;
    session['chatFocus'] = null;
    session['acceptingQuestId'] = null;

    // Restore craft queue (lazy completion happens on next tick)
    session['craftQueue'] = data.craftQueue
      ? { activeStartedAtMs: data.craftQueue.activeStartedAtMs, jobs: data.craftQueue.jobs.map(job => ({ ...job })) }
      : emptyCraftQueue();
    session['potionBelt'] = normalizePotionBelt(data.potionBelt);
    session['activeElixir'] = data.activeElixir && typeof data.activeElixir.itemId === 'string' ? { ...data.activeElixir } : null;

    session['loadouts'] = session['character'] ? sanitizeLoadouts(data.loadouts) : [];
    session['knownRecipes'] = new Set(Array.isArray(data.knownRecipeIds) ? data.knownRecipeIds.filter(id => typeof id === 'string') : []);
    session['wardrobe'] = Wardrobe.fromSave(data.cosmetics);
    session['victoryPose'] = isSavedId(data.victoryPose) ? data.victoryPose : undefined;
    session['dice'] = DiceLedger.fromSave(data.dice);
    session['reputation'] = Reputation.fromSave(data.reputation);
    session['tierNews'] = new Map();
    session['boundRoomId'] = typeof data.boundRoomId === 'string' ? data.boundRoomId : null;
    session['recallReadyAt'] = typeof data.recallReadyAt === 'number' && Number.isFinite(data.recallReadyAt)
      ? Math.min(data.recallReadyAt, Date.now() + RECALL_COOLDOWN_MS)
      : 0;
    session['harvestReadyAt'] = restoreHarvestWaits(data.harvestReadyAt, content, Date.now());
    session['bossClaims'] = restoreBossClaims(data.bossClaims, content.getAllBossSchedules(), Date.now());
    session['bossNotices'] = restoreBossNotices(data.bossNotices, Date.now());
    (session as { weekStats: WeekStats }).weekStats = WeekStats.fromSave(data.weekStats);
    session['foundWaypoints'] = new Set(Array.isArray(data.foundWaypointIds) ? data.foundWaypointIds.filter(id => typeof id === 'string') : []);

    // XP rate tracking — auto-start from session restore time
    session['xpRateStartTime'] = Date.now();
    session['xpRateXpTotal'] = 0;

    // Add server-online log entry
    session['addLogEntry']('Server back online — resuming!', 'battle');

    return session;
  }

  handleEquipItem(itemId: string): boolean {
    if (!this.character) return false;
    const def = this.content.getItem(itemId);
    if (!def || !def.equipSlot || this.equipLockRefusal(itemId)) return false;

    const result = equipItem(this.character.inventory, this.character.equipment, itemId, this.content.itemTable(), this.character.className);
    if (result.success) {
      this.noteItem(itemId, 'equipped');
      this.reconcileLoadoutAfterEquipmentChange();
    }
    return result.success;
  }

  /** Re-validate the equipped skill loadout after an equipment change — a lost grant must null its slot. */
  private reconcileLoadoutAfterEquipmentChange(): void {
    if (!this.character) return;
    this.character.skillLoadout = reconcileSkillLoadout(
      this.character.skillLoadout,
      this.character.className,
      this.character.level,
      this.getGrantedSkillIds(),
      this.skillContent(),
    );
  }

  /** Whether the player holds the item or any enhanced copy of it, worn or in the bags. */
  holdsAnyCopy(baseId: string): boolean {
    return !!this.character && holdsAnyCopy(baseId, this.character.inventory, this.character.equipment);
  }

  /** What is worn, by base item: what room entry gates look at. */
  getEquippedBaseIds(): Set<string> {
    return getEquippedBaseIds(this.character?.equipment ?? {});
  }

  /** Exact keys of what is worn, enhanced copies included. */
  getEquippedItemIds(): Set<string> {
    if (!this.character) return new Set();
    return getEquippedItemIds(this.character.equipment);
  }

  /** Get base item IDs locked by the current tile and remaining path (required for traversal). */
  getLockedItemIds(): string[] {
    const locked = new Set<string>();
    const tile = this.getCurrentTile?.();
    if (tile?.requiredItemId) locked.add(tile.requiredItemId);
    const path = this.getCurrentPath?.() ?? [];
    for (const t of path) {
      if (t.requiredItemId) locked.add(t.requiredItemId);
    }
    return [...locked];
  }

  /** Why the party's room or route keeps the player from putting this on, because of what would come off. */
  equipLockRefusal(itemId: string): ServerErrorMessage | null {
    if (!this.character) return null;
    const { inventory, equipment, className } = this.character;
    const after = { ...equipment };
    equipItemForceDestroy({ ...inventory }, after, itemId, this.content.itemTable(), className);
    const kept = getEquippedBaseIds(after);
    const worn = this.getEquippedBaseIds();
    const lost = this.getLockedItemIds().find(id => worn.has(id) && !kept.has(id));
    return lost ? this.routeLockRefusal(lost) : null;
  }

  private routeLockRefusal(baseId: string): ServerErrorMessage {
    return plainError(`Cannot unequip ${this.content.getItem(baseId)?.name ?? 'this item'} — required for this route`);
  }

  /** Null once taken off. */
  handleUnequipItem(slot: EquipSlot): ServerErrorMessage | null {
    if (!this.character || !EQUIP_SLOTS.includes(slot)) return plainError('Cannot unequip item');

    // Check if the equipped item in this slot is locked by tile traversal
    const equippedInSlot = this.character.equipment[slot];
    if (equippedInSlot) {
      const baseId = baseItemId(equippedInSlot);
      if (this.getLockedItemIds().includes(baseId)) return this.routeLockRefusal(baseId);
    }

    const result = unequipItem(this.character.inventory, this.character.equipment, slot, this.content.itemTable());
    if (!result.success) return plainError('Cannot unequip item');
    this.reconcileLoadoutAfterEquipmentChange();
    return null;
  }

  /** Save what is worn and equipped now under `name`. Null once saved. */
  handleSaveLoadout(name: unknown): ServerErrorMessage | null {
    if (!this.character) return loadoutRefusal('Pick a class first.');
    if (this.loadouts.length >= MAX_LOADOUTS) return loadoutRefusal(`You can keep ${MAX_LOADOUTS} loadouts. Delete one first.`);
    const cleaned = cleanLoadoutName(name);
    const refusal = this.loadoutNameRefusal(cleaned);
    if (refusal) return refusal;
    this.loadouts = [...this.loadouts, snapshotLoadout(randomUUID(), cleaned, this.character.equipment, this.character.skillLoadout)];
    return null;
  }

  handleUpdateLoadout(id: string): ServerErrorMessage | null {
    const loadout = this.loadouts.find(l => l.id === id);
    if (!this.character || !loadout) return loadoutRefusal(LOADOUT_GONE);
    const updated = snapshotLoadout(id, loadout.name, this.character.equipment, this.character.skillLoadout);
    this.loadouts = this.loadouts.map(l => (l === loadout ? updated : l));
    return null;
  }

  handleRenameLoadout(id: string, name: unknown): ServerErrorMessage | null {
    const loadout = this.loadouts.find(l => l.id === id);
    if (!loadout) return loadoutRefusal(LOADOUT_GONE);
    const cleaned = cleanLoadoutName(name);
    const refusal = this.loadoutNameRefusal(cleaned, id);
    if (refusal) return refusal;
    this.loadouts = this.loadouts.map(l => (l === loadout ? { ...l, name: cleaned } : l));
    return null;
  }

  handleDeleteLoadout(id: string): ServerErrorMessage | null {
    if (!this.loadouts.some(l => l.id === id)) return loadoutRefusal(LOADOUT_GONE);
    this.loadouts = this.loadouts.filter(l => l.id !== id);
    return null;
  }

  /** Wear and equip a saved loadout. Fights read gear and skills when they are built, so it counts from the next one. */
  handleApplyLoadout(id: string): ServerErrorMessage | ServerLoadoutAppliedMessage {
    const loadout = this.loadouts.find(l => l.id === id);
    if (!this.character || !loadout) return loadoutRefusal(LOADOUT_GONE);
    const { className, level } = this.character;
    const gear = planLoadoutEquipment({
      saved: loadout.equipment,
      inventory: this.character.inventory,
      equipment: this.character.equipment,
      getItem: itemId => this.content.getItem(itemId),
      className,
      lockedItemIds: this.getLockedItemIds(),
    });
    const skills = planLoadoutSkills({
      saved: loadout,
      current: this.character.skillLoadout,
      className,
      level,
      grantedSkillIds: computeGrantedSkillIds(gear.equipment, this.content.itemTable(), this.content.getAllSets(), className),
      content: this.skillContent(),
    });
    const worn = this.getEquippedItemIds();
    for (const itemId of getEquippedItemIds(gear.equipment)) if (!worn.has(itemId)) this.noteItem(itemId, 'equipped');
    this.noteSkillChanges(this.character.skillLoadout.equippedSkills, skills.skillLoadout.equippedSkills);
    this.character.inventory = gear.inventory;
    this.character.equipment = gear.equipment;
    this.character.skillLoadout = skills.skillLoadout;
    return { type: 'loadout_applied', name: loadout.name, skipped: [...gear.skipped, ...skills.skipped] };
  }

  private loadoutNameRefusal(name: string, ownId?: string): ServerErrorMessage | null {
    if (!name) return loadoutRefusal('Give the loadout a name.');
    if (name.length > MAX_LOADOUT_NAME_LENGTH) return loadoutRefusal(`Keep the name to ${MAX_LOADOUT_NAME_LENGTH} characters.`);
    if (hasBlockedTerm(name)) return loadoutRefusal(BLOCKED_NAME_REFUSAL);
    const taken = this.loadouts.some(l => l.id !== ownId && l.name.toLowerCase() === name.toLowerCase());
    return taken ? loadoutRefusal('You already have a loadout with that name.') : null;
  }

  /** Check why equip failed — returns the blocking item info if inventory full. */
  getEquipBlockInfo(itemId: string): { blockedByItemId: string; blockedBySlot: EquipSlot } | null {
    if (!this.character) return null;
    const def = this.content.getItem(itemId);
    if (!def || !def.equipSlot) return null;

    const slot = def.equipSlot;

    const is2H = slot === 'twohanded';

    // If a 2H weapon is equipped and we're touching mainhand/offhand/twohanded, check that
    if ((slot === 'mainhand' || slot === 'offhand' || is2H) && isTwoHandedEquipped(this.character.equipment, this.content.itemTable())) {
      const twoHandId = this.character.equipment.mainhand!;
      const current = this.character.inventory[twoHandId] ?? 0;
      if (current >= 99) {
        return { blockedByItemId: twoHandId, blockedBySlot: 'mainhand' };
      }
      return null;
    }

    // If equipping a 2H weapon, also check offhand stack
    if (is2H) {
      const offhandItem = this.character.equipment.offhand;
      if (offhandItem && (this.character.inventory[offhandItem] ?? 0) >= 99) {
        return { blockedByItemId: offhandItem, blockedBySlot: 'offhand' };
      }
      const mainhandItem = this.character.equipment.mainhand;
      if (mainhandItem && (this.character.inventory[mainhandItem] ?? 0) >= 99) {
        return { blockedByItemId: mainhandItem, blockedBySlot: 'mainhand' };
      }
    }

    // For twohanded items, check mainhand slot (since that's where it maps in the equipment record)
    const effectiveSlot = is2H ? 'mainhand' : slot;
    const currentEquipped = this.character.equipment[effectiveSlot];
    if (!currentEquipped) return null;

    // Check if the old item's stack is at max
    const current = this.character.inventory[currentEquipped] ?? 0;
    if (current >= 99) {
      return { blockedByItemId: currentEquipped, blockedBySlot: slot };
    }
    return null;
  }

  /** Null once equipped. Refused when an item it would destroy is one a quest still needs. */
  handleEquipItemForceDestroy(itemId: string): ServerErrorMessage | null {
    if (!this.character) return plainError('Cannot equip item');
    const def = this.content.getItem(itemId);
    if (!def || !def.equipSlot) return plainError('Cannot equip item');

    const locked = this.equipLockRefusal(itemId);
    if (locked) return locked;
    const displaced = getItemsDisplacedByEquip(def, this.character.equipment);
    for (const destroyedId of displaced) {
      const kept = this.protectedItemRefusal(destroyedId);
      if (kept) return kept;
    }
    const result = equipItemForceDestroy(
      this.character.inventory, this.character.equipment, itemId, this.content.itemTable(), this.character.className
    );
    if (!result.success) return plainError('Cannot equip item');
    for (const destroyedId of displaced) this.noteItem(destroyedId, 'destroyed');
    this.noteItem(itemId, 'equipped');
    this.reconcileLoadoutAfterEquipmentChange();
    return null;
  }

  /** Null once destroyed. */
  handleDestroyItems(itemId: string, count: number): ServerErrorMessage | null {
    if (!this.character) return plainError('Cannot destroy item');
    const kept = this.protectedItemRefusal(itemId);
    if (kept) return kept;
    const result = destroyItems(this.character.inventory, itemId, count);
    if (!result.success) return plainError('Cannot destroy item');
    this.noteItem(itemId, 'destroyed', result.removed);
    return null;
  }

  /** Null once bought. An older page sends no `seenPrice`. */
  handleShopBuy(itemId: string, seenPrice?: unknown): ServerErrorMessage | null {
    const shop = this.getPricedShop();
    if (!shop) return plainError('No shop here');
    const shopItem = shop.inventory.find(si => si.itemId === itemId);
    if (!shopItem) return plainError('Item not available in this shop');
    const locked = shopStandingRefusal(shop, shopItem, this.reputationContext);
    if (locked) return plainError(locked);
    if (typeof seenPrice === 'number' && shopItem.price > seenPrice) return plainError('The price has gone up since you looked');
    if (this.getGold() < shopItem.price) return plainError('Not enough gold');
    if (!this.addOneToInventory(itemId)) return plainError('Inventory full');

    this.deductGold(shopItem.price, 'gold_spent');
    this.noteItem(itemId, 'bought');
    this.noteCodexShop(shop.id);
    this.addLogEntry(`Bought ${this.content.getItem(itemId)?.name ?? itemId} for ${shopItem.price} gold`, 'victory');
    return null;
  }

  /** Why a sale can't go ahead at today's rate: the player was shown a better one. An older page sends none. */
  private salePriceRefusal(seenPercent: unknown): ServerErrorMessage | null {
    if (typeof seenPercent !== 'number' || this.sellPercents().here >= seenPercent) return null;
    return { type: 'error', message: 'Prices have changed since you looked. Nothing was sold.', code: 'sale_repriced' };
  }

  /** Sell at this room's rate; no shop is needed in the room. Null once sold. */
  handleSellItems(itemId: string, quantity: number, seenPercent?: unknown): ServerErrorMessage | null {
    if (!isWholeItemCount(quantity)) return plainError('Invalid quantity');
    if (this.getInventoryCount(itemId) < quantity) return plainError('Not enough items');
    const def = this.content.getItem(itemId);
    if (!def) return plainError('Unknown item');
    const kept = this.protectedItemRefusal(itemId);
    if (kept) return kept;
    const repriced = this.salePriceRefusal(seenPercent);
    if (repriced) return repriced;
    if (!this.removeFromInventory(itemId, quantity)) return plainError('Failed to remove items');

    const gold = itemSellValue(def, this.sellPercents().here) * quantity;
    this.grantGold(gold, 'gold_sold');
    this.noteItem(itemId, 'sold', quantity);
    const sold = quantity > 1 ? `${def.name} x${quantity}` : def.name;
    this.addLogEntry(`Sold ${sold} for ${gold} gold`, 'victory');
    return null;
  }

  /** Sell every line or none, at this room's rate. Null once sold. */
  handleSellMany(raw: unknown, seenPercent?: unknown): ServerErrorMessage | null {
    if (!Array.isArray(raw) || raw.length === 0) return plainError('Nothing to sell');
    if (raw.length > MAX_SELL_LINES) return plainError(`Sell at most ${MAX_SELL_LINES} kinds of item at once.`);

    const lines: (SellLine & { def: ItemDefinition })[] = [];
    const seen = new Set<string>();
    for (const line of raw as unknown[]) {
      if (!isRecord(line) || typeof line.itemId !== 'string' || !isWholeItemCount(line.quantity)) return plainError('Invalid quantity');
      const { itemId, quantity } = line;
      if (seen.has(itemId)) return plainError('An item is listed twice. Nothing was sold.');
      seen.add(itemId);
      const held = this.getInventoryCount(itemId);
      const def = held > 0 ? this.content.getItem(itemId) : undefined;
      if (held < quantity) return plainError(`You no longer have ${quantity} ${def?.name ?? 'of an item you picked'}. Nothing was sold.`);
      if (!def) return plainError('Unknown item');
      const kept = this.protectedItemRefusal(itemId);
      if (kept) return kept;
      lines.push({ itemId, quantity, def });
    }
    const repriced = this.salePriceRefusal(seenPercent);
    if (repriced) return repriced;

    const { here } = this.sellPercents();
    let gold = 0;
    for (const { itemId, quantity, def } of lines) {
      this.removeFromInventory(itemId, quantity);
      this.noteItem(itemId, 'sold', quantity);
      gold += itemSellValue(def, here) * quantity;
    }
    this.grantGold(gold, 'gold_sold');
    const names = lines.slice(0, SOLD_NAMES_IN_LOG).map(l => (l.quantity > 1 ? `${l.def.name} x${l.quantity}` : l.def.name));
    const rest = lines.length - names.length;
    this.addLogEntry(`Sold ${names.join(', ')}${rest > 0 ? ` and ${rest} more` : ''} for ${gold} gold`, 'victory');
    return null;
  }

  /** Why `quantity` copies can't go from the bags into a guild bank; null when they can. */
  bankDepositRefusal(itemId: string, quantity: number): string | ServerErrorMessage | null {
    if (!this.character) return 'Pick a class first.';
    const held = hasOwn(this.character.inventory, itemId) ? this.getInventoryCount(itemId) : 0;
    const def = held > 0 ? this.content.getItem(itemId) : undefined;
    if (!def || held < quantity) return `You no longer have ${quantity} ${def?.name ?? 'of that item'}.`;
    return this.protectedItemRefusal(itemId);
  }

  /** Items from a guild bank or the Market. False, with nothing added, when the bags have no room for all of them. */
  takeFromBank(itemId: string, quantity: number): boolean {
    if (!this.addToInventory(itemId, quantity)) return false;
    this.refreshCollectQuests();
    return true;
  }

  getHome(): HomeState | undefined {
    return this.home;
  }

  setHome(home: HomeState): void {
    this.home = home;
  }

  /** One piece of furniture out of the bags. Returns why not, or null. */
  giveToHome(itemId: string): string | null {
    if (!this.character || !hasOwn(this.character.inventory, itemId) || this.getInventoryCount(itemId) < 1) return "You don't have that in your bags.";
    const kept = this.protectedItemRefusal(itemId);
    if (kept) return kept.message;
    this.removeFromInventory(itemId, 1);
    this.refreshCollectQuests();
    return null;
  }

  /** Items an unfinished one-time quest collects that nothing repeatable hands out. See docs/architecture/content.md → Quest items. */
  questKeptItemIds(): string[] {
    const questOnly = questOnlyCollectItems(this.content);
    if (questOnly.size === 0) return [];
    const completed = this.quests.getCompletedQuestIds();
    const kept: string[] = [];
    for (const [itemId, questIds] of questOnly) {
      if (questIds.some(questId => !completed.has(questId))) kept.push(itemId);
    }
    return kept;
  }

  /** Why `itemId` can't be destroyed, sold, gifted or traded away; null when it can. */
  protectedItemRefusal(itemId: string): ServerErrorMessage | null {
    const questIds = questOnlyCollectItems(this.content).get(itemId);
    if (!questIds) return null;
    const completed = this.quests.getCompletedQuestIds();
    if (questIds.every(questId => completed.has(questId))) return null;
    const name = this.content.getItem(itemId)?.name ?? 'This item';
    return { type: 'error', message: `${name} is needed for a quest.`, code: 'item_protected' };
  }

}

const LOADOUT_GONE = 'That loadout is gone.';

function loadoutRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'loadout_refused' };
}

function itemRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'item_use_refused' };
}

function harvestRefusal(message: string): ServerErrorMessage {
  return { type: 'error', message, code: 'harvest_refused' };
}

function plainError(message: string): ServerErrorMessage {
  return { type: 'error', message };
}

function mapName(maps: readonly WorldMapMeta[], mapId: string): string | undefined {
  return maps.find(map => map.id === mapId)?.name;
}

const noXpTiles = new WeakMap<ContentStore, { epoch: number; ids: ReadonlySet<string> }>();

/** Rooms whose table (their own, else their zone's) can roll no pack that pays anyone XP, once per content change. */
function noXpTileIds(content: ContentStore): ReadonlySet<string> {
  const known = noXpTiles.get(content);
  if (known?.epoch === content.contentEpoch) return known.ids;
  const paysXp = createPaysXpCheck(content.getAllMonsters(), content.getAllEncounters());
  const zones = content.getAllZones();
  const ids = new Set<string>();
  for (const wt of content.getWorld().tiles) {
    const table = wt.encounterTable?.length ? wt.encounterTable : zones[wt.zone]?.encounterTable ?? [];
    if (!paysXp(table) || isGuildHall(content, wt)) ids.add(wt.id);
  }
  noXpTiles.set(content, { epoch: content.contentEpoch, ids });
  return ids;
}

/** Older saves hold lines typed 'checkpoint'. */
function withCurrentLogType(entry: CombatLogEntry): CombatLogEntry {
  return (entry.type as string) === 'checkpoint' ? { ...entry, type: 'battle' } : entry;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function savedChatHistory(raw: unknown): ChatMessage[] {
  const messages = Array.isArray(raw) ? raw.filter((message): message is ChatMessage => isRecord(message)) : [];
  return messages.map(message => (message.emoteId === undefined || isSavedId(message.emoteId) ? message : { ...message, emoteId: undefined }));
}

const MAX_SAVED_ID = 128;

export function isSavedId(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= MAX_SAVED_ID;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Keyed by free-form monster ids, so it must not inherit keys such as `constructor`. */
function emptyKillCounts(): Record<string, number> {
  return Object.create(null) as Record<string, number>;
}

function killCount(kills: Record<string, number>, monsterId: string): number {
  return hasOwn(kills, monsterId) ? kills[monsterId] : 0;
}

export function sanitizeKillCounts(raw: unknown): Record<string, number> {
  const kills = emptyKillCounts();
  if (!isRecord(raw)) return kills;
  for (const [id, count] of Object.entries(raw)) {
    if (isNonNegativeInteger(count) && count > 0) kills[id] = count;
  }
  return kills;
}

/** Whole stacks only: a stack below 1 is dropped and a fractional one rounded down, each logged. */
function sanitizeInventory(raw: unknown, username: string): Record<string, number> {
  if (!isRecord(raw)) return {};
  const kept: [string, number][] = [];
  for (const [itemId, stored] of Object.entries(raw)) {
    const whole = isFiniteNumber(stored) && stored >= 1 ? Math.floor(stored) : 0;
    if (whole !== stored) console.log(`[PlayerSession] ${username}: inventory ${itemId} ${String(stored)} -> ${whole}`);
    if (whole > 0) kept.push([itemId, whole]);
  }
  return Object.fromEntries(kept);
}

const AWAY_DUNGEON_OUTCOMES: readonly AwayDungeonOutcome[] = ['cleared', 'ejected', 'left', 'in_progress'];

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function count(value: unknown): number {
  return isFiniteNumber(value) && value > 0 ? value : 0;
}

function clamp(value: unknown, max: number): number {
  return isFiniteNumber(value) ? Math.min(max, Math.max(0, value)) : 0;
}

function recordsOf<T>(raw: unknown, parse: (value: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(value => {
    const parsed = isRecord(value) ? parse(value) : null;
    return parsed ? [parsed] : [];
  });
}

function sanitizeRarity(value: unknown): ItemRarity | undefined {
  return typeof value === 'string' && awayRarityRank(value as ItemRarity) >= 0 ? value as ItemRarity : undefined;
}

function sanitizeNotable(v: Record<string, unknown>): AwayNotableItem | null {
  if (typeof v.itemId !== 'string' || count(v.count) <= 0) return null;
  const item: AwayNotableItem = { itemId: v.itemId, count: count(v.count) };
  const rarity = sanitizeRarity(v.rarity);
  if (rarity) item.rarity = rarity;
  return item;
}

function sanitizeMasteryUp(v: Record<string, unknown>): AwayMasteryUp | null {
  if (typeof v.monsterId !== 'string' || typeof v.name !== 'string') return null;
  return { monsterId: v.monsterId, name: v.name, rankFrom: count(v.rankFrom), rankTo: count(v.rankTo) };
}

function sanitizeDungeonEntry(v: Record<string, unknown>): AwayDungeonEntry | null {
  const outcome = AWAY_DUNGEON_OUTCOMES.find(o => o === v.outcome);
  if (typeof v.dungeonId !== 'string' || typeof v.name !== 'string' || !outcome) return null;
  return { dungeonId: v.dungeonId, name: v.name, outcome, ...(v.potLost === true ? { potLost: true as const } : {}) };
}

function sanitizeRetreatEntry(v: Record<string, unknown>): AwayRetreatEntry | null {
  const kind = v.kind === 'skip' || v.kind === 'relocate' ? v.kind : null;
  if (!isFiniteNumber(v.at) || !kind || typeof v.from !== 'string') return null;
  const entry: AwayRetreatEntry = { at: v.at, kind, from: v.from, winPct: clamp(v.winPct, 100) };
  if (typeof v.to === 'string') entry.to = v.to;
  return entry;
}

function sanitizeMoment(v: Record<string, unknown>): AwayMoment | null {
  const kind = typeof v.kind === 'string' && hasOwn(AWAY_MOMENT_PRIORITY, v.kind) ? v.kind as AwayMomentKind : null;
  if (!isFiniteNumber(v.at) || !kind || typeof v.text !== 'string') return null;
  const moment: AwayMoment = { at: v.at, kind, text: v.text };
  if (typeof v.monsterId === 'string') moment.monsterId = v.monsterId;
  if (typeof v.itemId === 'string') moment.itemId = v.itemId;
  return moment;
}

function sanitizeStanding({ factionId, name, from, to, tierFrom, tierTo }: Record<string, unknown>): AwayStanding | null {
  if (typeof factionId !== 'string' || typeof name !== 'string' || typeof tierFrom !== 'string' || typeof tierTo !== 'string') return null;
  return isFiniteNumber(from) && isFiniteNumber(to) ? { factionId, name, from, to, tierFrom, tierTo } : null;
}

function signedText(amount: number): string {
  return `${amount > 0 ? '+' : ''}${amount}`;
}

/** Rebuilt field by field: a malformed save must not reach the recap code, which trusts every field. */
function sanitizeLedger(raw: unknown, level: number): AwayLedger | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !isFiniteNumber(raw.since)) return null;
  const items: Partial<Record<ItemRarity, number>> = {};
  if (isRecord(raw.items)) {
    for (const [key, n] of Object.entries(raw.items)) {
      const rarity = sanitizeRarity(key);
      if (rarity && count(n) > 0) items[rarity] = count(n);
    }
  }
  const notableItems = recordsOf(raw.notableItems, sanitizeNotable).slice(0, AWAY_MAX_NOTABLE_ITEMS);
  const masteryUps = recordsOf(raw.masteryUps, sanitizeMasteryUp);
  const dungeons = recordsOf(raw.dungeons, sanitizeDungeonEntry).slice(-AWAY_MAX_DUNGEONS);
  const retreatLog = recordsOf(raw.retreatLog, sanitizeRetreatEntry).slice(-AWAY_MAX_RETREATS);
  const moments = recordsOf(raw.moments, sanitizeMoment).slice(-AWAY_MAX_MOMENTS);

  const ledger: AwayLedger = {
    id: raw.id,
    since: raw.since,
    battles: count(raw.battles),
    wins: count(raw.wins),
    losses: count(raw.losses),
    retreats: count(raw.retreats),
    skips: count(raw.skips),
    xp: count(raw.xp),
    gold: count(raw.gold),
    levelFrom: isFiniteNumber(raw.levelFrom) && raw.levelFrom >= 0 ? raw.levelFrom : level,
    levelTo: isFiniteNumber(raw.levelTo) && raw.levelTo >= 0 ? raw.levelTo : level,
    xpFracFrom: clamp(raw.xpFracFrom, 1),
    xpFracTo: clamp(raw.xpFracTo, 1),
    items,
    notableItems,
    itemsLost: count(raw.itemsLost),
    kills: count(raw.kills),
    masteryUps,
    dungeons,
    retreatLog,
    moments,
  };
  if (isFiniteNumber(raw.until)) ledger.until = raw.until;
  const stopped = raw.routeStopped;
  if (isRecord(stopped) && isFiniteNumber(stopped.at) && typeof stopped.where === 'string') {
    ledger.routeStopped = { at: stopped.at, where: stopped.where };
  }
  const call = raw.closestCall;
  if (isRecord(call) && isFiniteNumber(call.hpPct) && typeof call.vs === 'string' && typeof call.where === 'string') {
    ledger.closestCall = { hpPct: call.hpPct, vs: call.vs, where: call.where };
  }
  const standings = recordsOf(raw.standings, sanitizeStanding).slice(0, MAX_FACTIONS);
  if (standings.length > 0) ledger.standings = standings;
  if (isRecord(raw.arena) && isFiniteNumber(raw.arena.change)) {
    ledger.arena = { wins: count(raw.arena.wins), losses: count(raw.arena.losses), draws: count(raw.arena.draws), change: raw.arena.change };
  }
  return ledger;
}
