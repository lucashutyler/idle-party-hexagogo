// Hex utilities
export {
  createCube,
  cubeDistance,
  cubeEquals,
  cubeToKey,
  keyToCube,
  cubeToPixel,
  pixelToCube,
  cubeRound,
  cubeToOffset,
  offsetToCube,
  getNeighbors,
  getNeighbor,
  getHexCorners,
  HEX_SIZE,
  HEX_WIDTH,
  HEX_HEIGHT,
} from './hex/HexUtils.js';
export type { CubeCoord, OffsetCoord, PixelCoord } from './hex/HexUtils.js';

// Hex tile
export { TileType, TILE_CONFIGS, SEED_TILE_TYPES, HexTile, isTileTraversable } from './hex/HexTile.js';
export type { TileConfig, TileTypeDefinition } from './hex/HexTile.js';

// Hex grid & pathfinding
export { computeFogLevels } from './hex/FogLevels.js';
export type { FogLevel, FogRoom } from './hex/FogLevels.js';
export { cellIndex, nearestRoom, pixelOf } from './hex/RoomCells.js';
export { HexGrid } from './hex/HexGrid.js';
export { HexPathfinder } from './hex/HexPathfinder.js';
export { MAX_ROUTE_DOORS, areasLeadInto, areasReachedFrom, buildRouteIndex, planRouteDoors } from './hex/WorldRoute.js';
export type { RouteRoom, RouteDoor, RouteIndex } from './hex/WorldRoute.js';

// Map
export { WORLD_MAP, DEFAULT_MAP_ID, migrateWorldData, zoneMapConflict, findZonesSpanningMaps } from './hex/MapSchema.js';
export type { MapSchema, TileDefinition, WorldTileDefinition, WorldData, WorldMapMeta, MapTransitionLink } from './hex/MapSchema.js';
export { WORLD_VIEW_CELLS, changedMap, layoutWorld, mapPlacementProblem, mapsWithout } from './hex/MapPlacement.js';
export type { PlacedMap, WorldLayout, WorldMapChange } from './hex/MapPlacement.js';
export { MAX_WAYPOINT_COST, isWaypointCost, waypointOf } from './hex/Waypoint.js';
export type { ClientWaypoint, RoomWaypoint } from './hex/Waypoint.js';
export { MAX_INN_NAME, cleanInn, innOf, innProblems, isTownLike, townNameOf } from './hex/Inn.js';
export type { RoomInn } from './hex/Inn.js';
export { guildHallRoomProblems, guildHallTypeProblems, hasHomes, homePlanKindProblems, isGuildHallType } from './hex/GuildHall.js';
export { INN_AIMS, INN_AIM_LABELS, INN_NOTICE_MS, MAX_INN_AIMS, MAX_INN_BOARD_ROWS, isInnAim, readInnAims, sanitizeInnNotice } from './systems/InnTypes.js';
export type {
  ClientInnMessage, ClientPostInnNoticeMessage, ClientRemoveInnNoticeMessage, ClientRequestInnBoardMessage, InnAim, InnBoardRow, InnNotice, ServerInnBoardMessage,
} from './systems/InnTypes.js';
export {
  MAX_GUILD_ROOMS, MAX_ROOM_REWARD_GOLD, MAX_ROOM_REWARD_ITEMS, MAX_ROOM_REWARD_QUANTITY, ROOM_REWARD_TARGETS, cleanDefendable, defendableProblems, roomRewarding,
} from './hex/DefendableRoom.js';
export type { DefendableRoom, RoomRewardItem, RoomRewardTarget } from './hex/DefendableRoom.js';
export {
  ROOM_EDIT_FIELDS,
  applyWorldEdit,
  diffRoomFields,
  groupRoomUpdates,
  invertWorldEdit,
  isEmptyWorldEdit,
  sameRoomValue,
  canonicalValue,
  withRoomFields,
} from './hex/WorldEdits.js';
export type {
  RoomEditField,
  RoomFields,
  RoomUpdate,
  StartRoomChange,
  WorldEdit,
  WorldEditConflict,
  WorldEditOutcome,
} from './hex/WorldEdits.js';
export { generateWorldMap, getStartingPosition } from './hex/MapData.js';

// Systems
export { UnlockSystem } from './systems/UnlockSystem.js';

// Room entry requirements
export {
  isRoomGateEmpty,
  toRoomRequirements,
  mergeRoomRequirements,
  resolveTileRequirements,
  validateRoomEntry,
  validateRoomEntryAll,
  hostGuildOf,
} from './systems/RoomRequirements.js';
export { collectGates, gateMinLevel, gateQuestIds, passesGate } from './systems/GateIndex.js';
export type { GateRef } from './systems/GateIndex.js';
export { LOCK_QUEST_SPOILER_LEVELS, isSpoilerQuest, parseLockTarget, sameLockTarget } from './systems/RoomLock.js';
export type {
  LockTarget,
  QuestGiverInfo,
  QuestStepState,
  QuestStepInfo,
  RoomLockMember,
  RoomLockRequirement,
  RoomLockInfo,
} from './systems/RoomLock.js';
export { QUEST_CHAIN_DEPTH_CAP, nextQuestStep } from './systems/QuestChain.js';
export type { QuestChainProgress } from './systems/QuestChain.js';
export type {
  RoomGateSource,
  RoomGate,
  RoomEntryGuild,
  RoomEntryRequirements,
  RoomEntryMemberInfo,
  RoomEntryLabels,
  RoomEntryFailureKind,
  RoomEntryFailure,
} from './systems/RoomRequirements.js';

// Character stats
export {
  CLASS_DEFINITIONS,
  CLASS_ICONS,
  UNKNOWN_CLASS_ICON,
  SERVER_ICON,
  inlineIconHtml,
  classIconHtml,
  serverIconHtml,
  CLASS_GLYPHS,
  ALL_CLASS_NAMES,
  CRAFT_SKILL_NAMES,
  getCraftSkillName,
  MAX_GOLD,
  xpForNextLevel,
  xpForCraftLevel,
  calculateMaxHp,
  calculateBaseDamage,
  createCharacter,
  addXp,
  addCraftXp,
  addGold,
} from './systems/CharacterStats.js';
export type {
  ClassName,
  DamageType,
  CharacterState,
  ClassDefinition,
} from './systems/CharacterStats.js';

// Skill types
export {
  SEED_SKILLS,
  SEED_SKILL_SLOT_SCHEDULES,
  migrateLegacySkill,
  canEquipSkill,
  equipSkillInSlot,
  unequipSkillFromSlot,
  createDefaultSkillLoadout,
  reconcileSkillLoadout,
  getSkillById,
  getSkillsForClass,
  getSlotSchedule,
  getUnlockedSkillsForLevel,
  SKILL_TRIGGER_VALUES,
  SKILL_TRIGGER_INFO,
  SKILL_CARD_TYPE_INFO,
  getSkillTrigger,
  getSkillCardType,
  isTimedSkill,
  findAttackSkill,
  isActionSkill,
  resolveActionOrder,
  attackSkillsReplacedBySeed,
  MAX_ACTION_ORDER_LENGTH,
} from './systems/SkillTypes.js';
export type {
  SkillSlotType,
  SkillType,
  SkillId,
  SkillSlot,
  PassiveEffectKind,
  PassiveEffect,
  ActiveEffectKind,
  ActiveEffect,
  SkillDefinition,
  SkillLoadout,
  SkillContent,
  SkillTrigger,
  SkillCardType,
} from './systems/SkillTypes.js';

// Skill option catalog (admin editor + validation)
export {
  SKILL_OPTION_CATALOG,
  SKILL_CONDITION_VALUES,
  ALL_PASSIVE_EFFECT_KINDS,
  ALL_ACTIVE_EFFECT_KINDS,
  validateSkillDefinition,
  ignoresResistances,
} from './systems/SkillOptionCatalog.js';
export type {
  SkillOptionParamSpec,
  SkillOptionDefinition,
} from './systems/SkillOptionCatalog.js';

// Item types
export {
  MAX_STACK,
  RARITY_DROP_RATES,
  EQUIP_SLOTS,
  DISPLAY_EQUIP_SLOTS,
  SEED_ITEMS,
  addItemToInventory,
  removeItemFromInventory,
  equipItem,
  unequipItem,
  destroyItems,
  equipItemForceDestroy,
  computeEquipmentBonuses,
  isTwoHandedEquipped,
  canClassEquipItem,
  getItemsDisplacedByEquip,
  getItemEffectText,
  rollDrops,
  isWholeItemCount,
  itemSellValue,
  MAX_SELL_LINES,
} from './systems/ItemTypes.js';
export type {
  ItemRarity,
  EquipSlot,
  ItemDefinition,
  ItemDrop,
  EquipmentBonuses,
  SellLine,
} from './systems/ItemTypes.js';

export {
  MAX_STATUS_RESIST_PERCENT,
  STATUS_RESIST_FIELDS,
  STATUS_RESIST_LABELS,
  statusResistPercent,
  statusResistFactor,
  statusResistTexts,
} from './systems/StatusResist.js';
export type { StatusResistBonuses, StatusResistField } from './systems/StatusResist.js';

export {
  DAMAGE_TYPES,
  ELEMENTS,
  ELEMENT_LABELS,
  ELEMENT_RESIST_FIELDS,
  ELEMENT_RESIST_LABELS,
  HIGH_ITEM_ELEMENT_RESIST_PERCENT,
  MAX_ELEMENT_RESIST_PERCENT,
  damageFamily,
  elementResistFactor,
  elementResistPercent,
  elementResistTexts,
  isDamageType,
  isElement,
  resistanceFor,
  resistanceMatrix,
  resistanceText,
} from './systems/Elements.js';
export type { Element, ElementResistBonuses, ElementResistField, ResistanceCell, ResistanceRow } from './systems/Elements.js';
export { monsterTraits } from './systems/MonsterTraits.js';
export type { MonsterTraits } from './systems/MonsterTraits.js';

export {
  salvageTable,
  planSalvage,
  maxSalvageCount,
  rollSalvage,
  describeSalvage,
} from './systems/SalvageTypes.js';
export type { SalvageEntry, SalvagePlan } from './systems/SalvageTypes.js';

// Loadouts (saved gear and skill sets)
export {
  MAX_LOADOUTS,
  MAX_LOADOUT_NAME_LENGTH,
  cleanLoadoutName,
  snapshotLoadout,
  isLoadoutInUse,
  sanitizeLoadouts,
  planLoadoutEquipment,
  planLoadoutSkills,
} from './systems/LoadoutTypes.js';
export type {
  GearLoadout,
  LoadoutSkip,
  LoadoutSkipReason,
  LoadoutEquipmentInput,
  LoadoutEquipmentPlan,
  LoadoutSkillInput,
} from './systems/LoadoutTypes.js';

// Item variants (per-copy upgrades, sockets, enchants)
export {
  ITEM_MATERIALS,
  MAX_UPGRADE_LEVEL,
  UPGRADE_STAT_SHARE,
  RESERVED_ITEM_ID_CHARS,
  maxSocketsFor,
  plainVariant,
  isVariantKey,
  baseItemId,
  buildItemKey,
  parseItemKey,
  resolveItemVariant,
  runeKey,
  runeProblems,
  itemTableOf,
  describeVariant,
} from './systems/ItemVariants.js';
export type { ItemMaterial, ItemVariantParts } from './systems/ItemVariants.js';

// Consumables (potion belt, elixirs)
export {
  POTION_BELT_SLOTS,
  POTION_USES_PER_FIGHT,
  POTION_COOLDOWN_SECONDS,
  DEFAULT_POTION_HEAL_BELOW_PERCENT,
  MAX_ELIXIR_MINUTES,
  POTION_KIND_LABELS,
  ELIXIR_BONUS_FIELDS,
  emptyPotionBelt,
  normalizePotionBelt,
  isElixirActive,
  addBonuses,
  describeElixirBonuses,
  describePotion,
  withArticle,
  combatPotionsFor,
} from './systems/ConsumableTypes.js';
export type { PotionEffect, PotionKind, ElixirBonuses, ElixirEffect, ActiveElixir, CombatPotion } from './systems/ConsumableTypes.js';

// Combat scrolls
export { COMBAT_SCROLL_KINDS, COMBAT_SCROLL_LABELS, COMBAT_SCROLL_REFUSAL_TEXT, combatScrollProblems, combatScrollsWork, describeCombatScroll } from './systems/CombatScrolls.js';
export type { CombatScrollEffect, CombatScrollKind, CombatScrollRefusal } from './systems/CombatScrolls.js';
export { useCombatScroll } from './systems/CombatEngine.js';
export type { CombatScrollOutcome, CombatScrollUse } from './systems/CombatEngine.js';

// Game rules (world-wide numbers)
export { GAME_RULES_KEYS, GAME_RULES_SECTIONS, activeEconomy, activeGuildLevels, activeMentoring, activeSoloHelp, changeGameRules, everyGameRule, gameRulesIssues } from './systems/GameRules.js';
export type { GameRules, GameRulesIssue, GameRulesSection } from './systems/GameRules.js';
export { ECONOMY_RULE_INFO, ECONOMY_RULE_KEYS, economyProblems, salePercent } from './systems/Economy.js';
export type { EconomyRules } from './systems/Economy.js';
export type { WholeRuleInfo } from './systems/FieldChecks.js';
export { MAX_SOLO_HELP_PERCENT, SOLO_HELP_FULL_LEVELS, SOLO_HELP_LAST_LEVEL, SOLO_HELP_RULE_INFO, SOLO_HELP_RULE_KEYS, helpedGap, soloHelpPercent, soloHelpProblems } from './systems/SoloHelp.js';
export type { SoloHelpRules } from './systems/SoloHelp.js';
export { MENTORING_RULE_INFO, MENTORING_RULE_KEYS, MENTOR_FIGHT_REACH, mentorXpPercent, mentoringProblems } from './systems/Mentoring.js';
export type { ClientMentoring, ClientSetMentorMessage, MentoringRuleInfo, MentoringRules } from './systems/Mentoring.js';

// Fight modifiers (world events, room effects, boosters)
export {
  REWARD_FIELDS,
  MAX_EVENT_REWARD_PERCENT,
  MAX_BOOSTER_REWARD_PERCENT,
  MAX_MENTOR_XP_PERCENT,
  MAX_EVENT_MONSTER_PERCENT,
  ROOM_EFFECT_STATS,
  MAX_ROOM_EFFECT_PERCENT,
  MAX_ROOM_EFFECT_TOTAL_PERCENT,
  MAX_CLASS_PENALTY_PERCENT,
  MAX_ROOM_FAVOR_PERCENT,
  MAX_ROOM_EFFECTS,
  MAX_ROOM_EFFECT_NAME,
  NO_CONDITIONS,
  combineEventModifiers,
  boosterRewards,
  rewardFactor,
  boostedCoins,
  partyDropFactor,
  isWindowOpen,
  effectsOfRoom,
  boundRoomEffects,
  fightModifiers,
  combatFactors,
  factoredMaxHp,
  rewardPercentProblems,
  roomEffectProblems,
  cleanRoomEffects,
  signedPercent,
  describeRoomEffect,
  describeRewards,
} from './systems/FightModifiers.js';
export type {
  RewardPercents, RewardField, RoomEffect, RoomEffectStat, RoomEffectTarget, RoomEffectsOverride, HourWindow,
  EventModifiers, FightConditions, FightModifiers, CombatFactors, ModifiedFighter,
} from './systems/FightModifiers.js';
export {
  MAX_WORLD_EVENT_NAME,
  MAX_WORLD_EVENT_TEXT,
  MAX_WORLD_EVENT_MINUTES,
  WORLD_EVENT_WEEKDAYS,
  currentOccurrence,
  nextStart,
  activeWorldEvents,
  occurrenceId,
  isWorldEventNotice,
  worldEventNoticeId,
  fightConditions,
  worldEventProblems,
  describeEventModifiers,
} from './systems/WorldEventTypes.js';
export type { WorldEventDefinition, WorldEventSchedule, EventOccurrence, ActiveWorldEvent } from './systems/WorldEventTypes.js';
export {
  DEFAULT_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ANNOUNCE_MINUTES, MAX_BOSS_ICON, MAX_BOSS_NAME, MAX_BOSS_REWARDS, MAX_BOSS_REWARD_XP, MAX_BOSS_SCHEDULES, MAX_BOSS_TEXT,
  announceMinutesOf, bossCountProblem, bossNoticeId, bossRisesText, bossScheduleProblems, bossTimeInSummary, isBossEncounter, schedulesOverlap, shownAppearance,
} from './systems/BossScheduleTypes.js';
export type { BossSchedule, ClientBoss } from './systems/BossScheduleTypes.js';
export { sceneryStyleIndexes, withFeatureIds } from './systems/MapSceneryTypes.js';
export type {
  MapPoint, MapSceneryDefinition, MapSceneryView, PlacedPainter, PlacedView, RiverPiece, RoomPainter, RoomSelector,
  SceneryBand, SceneryBars, SceneryBlot, SceneryColor, SceneryFeature, SceneryGround, SceneryMark, SceneryOffset, SceneryPath,
  SceneryRange, SceneryRiver, SceneryRoom, SceneryRope, SceneryScatter, SceneryShadow, ScenerySheet, ScenerySprite, SceneryStyle,
} from './systems/MapSceneryTypes.js';
export { REED_HEIGHT, RIVER_DETAIL_STEP, placesNear, riverReach, spriteReach } from './systems/MapSceneryReach.js';
export { prepareScenery, unseenScenery, visibleScenery } from './systems/MapSceneryView.js';
export type { PreparedScenery, UnseenScenery } from './systems/MapSceneryView.js';
export { SCENERY_LIMITS, describeMapScenery, mapSceneryProblems } from './systems/MapSceneryRules.js';
export type { PictureCrop, TileTypeLook } from './systems/TileLookTypes.js';
export { TILE_LOOK_LIMITS, describeTileLook, tileLookProblems } from './systems/TileLookRules.js';

// Lore
export {
  LORE_TRIGGER_INFO,
  MAX_LORE_ID,
  MAX_LORE_TITLE,
  MAX_LORE_TEXT,
  MAX_LORE_SERIES,
  MAX_LORE_ORDER,
  MAX_LORE_ICON,
  MAX_LORE_TRIGGERS,
  MAX_LORE_KILLS,
  MAX_LORE_PAGES,
  loreProblems,
  loreCountProblem,
  loreTargetOf,
  loreTriggers,
} from './systems/LoreTypes.js';
export type {
  LoreTrigger, LoreTriggerKind, LoreTriggerInfo, LoreDefinition, CodexLore, LorePage, ClientRequestLoreMessage, ServerLorePageMessage,
} from './systems/LoreTypes.js';

// Dice tables
export {
  DICE_BETS, DICE_BET_IDS, DICE_ROLLS, MAX_DICE_STAKES, diceBetWins, diceLossPer100, dicePays, diceReturn, diceTableProblems, diceWinnings, isDiceBet,
} from './systems/DiceTypes.js';
export type { DiceBet, DiceDay, DiceTable, ClientPlayDiceMessage, ServerDiceResultMessage } from './systems/DiceTypes.js';

// Cosmetics
export {
  COSMETIC_KINDS, COSMETIC_KIND_INFO, isHexColor, MAX_COSMETICS, MAX_COSMETIC_ID, MAX_COSMETIC_NAME, MAX_COSMETIC_DESCRIPTION, MAX_DYE_COLORS,
  cosmeticProblems, cosmeticCountProblem, isCosmeticKind, isSoldCosmetic, lookOf, wornNames,
} from './systems/CosmeticTypes.js';
export type {
  CosmeticKind, CosmeticKindInfo, CosmeticDefinition, PlayerCosmetics, PlayerLook, WornNames, OwnCosmetics, ClientSetCosmeticsMessage, ClientBuyCosmeticMessage,
} from './systems/CosmeticTypes.js';

// Factions
export {
  MAX_FACTIONS, MAX_FACTION_DESCRIPTION, MAX_FACTION_NAME, MAX_FACTION_TIERS, MAX_FACTION_TIER_NAME, MAX_REPUTATION_CHANGES, MAX_STANDING, MIN_FACTION_TIERS,
  applyReputation, netReputation, factionCountProblem, factionProblems, factionTierAt, monsterReputationProblems, reputationChangeProblems, reputationGateProblem,
  reputationRefusal, reputationRequirementProblems, standingWith, titlesEarned,
} from './systems/FactionTypes.js';
export type {
  FactionDefinition, FactionOf, FactionOpponent, FactionTier, FactionUnlock, ReputationChange, ReputationContext, ReputationRequirement, ReputationSource, StandingChange, Standings,
} from './systems/FactionTypes.js';

// Homes
export {
  DEFAULT_HOME_VISITORS, HOME_COLS, HOME_PLAN_KINDS, HOME_ROWS, HOME_VISITORS, HOME_VISITOR_LABELS, MAX_FURNISHING_SIZE, MAX_HOME_PIECES, MAX_HOME_PLANS, MAX_HOME_PLAN_DESCRIPTION,
  MAX_HOME_PLAN_NAME, MAX_HOME_PRICE, MAX_ROOM_HOME_PLANS, countPieces, firstFreeSpot, fitsInHome, furnishingProblems, homePlanCountProblem, homePlanProblems,
  roomHomePlansProblems, spotKey, squaresOf,
} from './systems/HomeTypes.js';
export type {
  ClientClaimHomeMessage, ClientEditHomeMessage, ClientHomeMessage, ClientInviteToHomeMessage, ClientLeaveHomeMessage, ClientRequestHomesMessage,
  ClientSetHomeVisitorsMessage, ClientVisitHomeMessage, FloorPlan, FurnishedFloor, Furnishing, HomeEdit, HomeHereRow, HomePlanDefinition, HomePlanKind, HomeSpot, HomeState, HomeView, HomeVisitors, OwnHome,
  PlacedPiece, ServerHomeInvitedMessage, ServerHomeViewMessage, ServerHomesMessage, SizedPiece,
} from './systems/HomeTypes.js';

// Seasons
export {
  MAX_SEASONS, MAX_SEASON_DAYS, MAX_SEASON_LADDERS, MAX_SEASON_LADDER_NAME, MAX_SEASON_LEVEL, MAX_SEASON_NAME, MAX_SEASON_RANK, MAX_SEASON_REWARDS,
  MAX_SEASON_REWARD_COSMETICS, MAX_SEASON_TEXT, MIN_SEASON_DAYS, PAST_SEASONS_KEPT, SEASON_BOARD_INFO, SEASON_GUILD_MEMBER_DAYS, SEASON_ROWS,
  currentSeasonRun, nextSeasonStart, seasonBracketOf, seasonCountProblem, seasonProblems, seasonRewardAt, seasonsOverlap,
} from './systems/SeasonTypes.js';
export type {
  ClientRequestSeasonMessage, PastSeasonView, SeasonAdminStatus, SeasonBoard, SeasonBoardInfo, SeasonDefinition, SeasonLadder, SeasonLadderView, SeasonPrize,
  SeasonReward, SeasonRow, SeasonSchedule, SeasonView, ServerSeasonMessage,
} from './systems/SeasonTypes.js';

// Arenas
export {
  ARENA_AWAY_DAYS, ARENA_LADDER_ROWS, ARENA_LOGS_KEPT, ARENA_MATCHES_KEPT, ARENA_PROPOSAL_HOURS, ARENA_RECENT_OPPONENTS, ARENA_REWARD_PLACES, ARENA_RULE_INFO, ARENA_RULE_KEYS,
  ARENA_SEASON_MATCHES, ARENA_SEASON_OPPONENTS, ARENA_START_RATING, ARENA_TOURNAMENT_SIZES, MAX_ARENAS, MAX_ARENA_LEVEL, MAX_ARENA_LOG_LINES, MAX_ARENA_NAME,
  MAX_ARENA_REWARD_COSMETICS, MAX_ARENA_ROUND_MINUTES, MAX_ARENA_TEAM, MAX_ARENA_TEXT, MAX_ARENA_TOURNAMENTS, MAX_TOURNAMENT_ROUND_MINUTES, MIN_ARENA_ROUND_MINUTES,
  MIN_ARENA_TEAM, MIN_TOURNAMENT_ROUND_MINUTES, MIN_TOURNAMENT_TEAMS, TOURNAMENT_GAMES, TOURNAMENT_WINS,
  arenaCountProblem, arenaProblems, arenaRewardAt, pairTeams, ratingChange, resolveArenaRules, seedBracket,
} from './systems/ArenaTypes.js';
export type {
  ArenaAdminStatus, ArenaBracketMatchView, ArenaDefinition, ArenaFighter, ArenaLadderRow, ArenaMatchLog, ArenaMatchSummary, ArenaMemberView, ArenaNames, ArenaOutcome,
  ArenaPrize, ArenaReward, ArenaRules, ArenaTeamView, ArenaTournament, ArenaTournamentView, ArenaView, ClientArenaAnswerMessage, ClientArenaEnterTournamentMessage,
  ClientArenaMessage, ClientArenaProposeMessage, ClientArenaUsePositionsMessage, ClientArenaWithdrawMessage, ClientRequestArenaMatchMessage, ClientRequestArenasMessage,
  PairableTeam, ServerArenaMatchMessage, ServerArenasMessage,
} from './systems/ArenaTypes.js';

// Emotes and victory poses
export {
  EMOTE_MOTIONS, EMOTE_MOTION_INFO, EMOTE_USES, MAX_EMOTES, MAX_ROOM_EMOTES, MAX_EMOTE_NAME, MAX_EMOTE_LINE, MAX_EMOTE_ORDER,
  canUseEmote, classPose, classPoseArtId, emoteFitProblem, emoteProblems, emotesFor,
} from './systems/EmoteTypes.js';
export type { ClientSetVictoryPoseMessage, ClientUseEmoteMessage, EmoteDefinition, EmoteMotion, EmoteUse } from './systems/EmoteTypes.js';

// Cutscenes
export {
  CUTSCENE_ART_KINDS,
  CUTSCENE_PLACES,
  CUTSCENE_MOVES,
  CUTSCENE_VEILS,
  CUTSCENE_PLAYER_TOKEN,
  MAX_CUTSCENE_ID,
  MAX_CUTSCENE_NAME,
  MAX_CUTSCENE_ACTOR_NAME,
  MAX_CUTSCENE_ALT,
  MAX_CUTSCENE_LINE,
  MAX_CUTSCENE_STEPS,
  MAX_CUTSCENE_CAST,
  MAX_CUTSCENE_LAYERS,
  MAX_CUTSCENE_TRIGGERS,
  MAX_CUTSCENE_SECONDS,
  DEFAULT_CUTSCENE_SECONDS,
  DEFAULT_CUTSCENE_CAMERA_SECONDS,
  MIN_CUTSCENE_ZOOM,
  MAX_CUTSCENE_ZOOM,
  MIN_CUTSCENE_REPEAT_MINUTES,
  MAX_CUTSCENE_REPEAT_MINUTES,
  MAX_CUTSCENE_JSON,
  MAX_CUTSCENES,
  cutsceneProblems,
  cutsceneCountProblem,
  cutsceneLineText,
  cutsceneArts,
  cutsceneTriggers,
  nextCutsceneStepId,
  withCutsceneStepIds,
} from './systems/CutsceneTypes.js';
export type {
  CutsceneTrigger, CutsceneTriggerKind, CutsceneArt, CutsceneArtKind, CutsceneActor, CutsceneLayer, CutscenePlace, CutsceneMove,
  CutsceneVeil, CutsceneStep, CutsceneStepKind, CutsceneDefinition, CutsceneScript,
  CutsceneShowing, ClientCutscenes, CodexCutscene, CutsceneSaveData, ClientRequestCutsceneMessage, ClientAckCutsceneMessage,
  ClientNpcTalkedMessage, ClientSetCutsceneAutoplayMessage, ServerCutsceneMessage, ServerCutsceneWatchedMessage,
} from './systems/CutsceneTypes.js';
export { CUTSCENE_TRIGGER_INFO, CUTSCENE_STEP_INFO } from './systems/CutsceneCatalog.js';
export type { CutsceneTriggerInfo, CutsceneStepInfo, CutsceneTargetType } from './systems/CutsceneCatalog.js';
export { cutsceneStageAt, EMPTY_CUTSCENE_STAGE } from './systems/CutsceneStage.js';
export type { CutsceneStageState } from './systems/CutsceneStage.js';

// Themes
export {
  THEME_COLORS, THEME_CORNERS, THEME_BUTTONS, THEME_CHAT_SIDES, RESERVED_THEME_IDS,
  MAX_THEMES, MAX_THEME_ID, MAX_THEME_NAME, MAX_THEME_DESCRIPTION, MAX_THEME_CREDIT, MAX_WAITING_THEMES, MAX_THEME_DECLINE_REASON,
  themeProblems, themeDesignProblems, themeCountProblem, themeTextIssue,
} from './systems/ThemeTypes.js';
export type {
  ThemeColor, ThemeColors, ThemeDesign, ThemeDefinition, ThemeSubmission, ThemeSubmissionStatus, OwnThemeSubmission,
  ClientSubmitThemeMessage, ClientWithdrawThemeMessage, ClientRequestThemeSubmissionsMessage, ServerThemeSubmissionsMessage,
} from './systems/ThemeTypes.js';
export { DEFAULT_THEME_COLORS, MAX_PANEL_LUMINANCE, MAX_WINDOW_LUMINANCE, THEME_TOKENS, themeColorIssues, themeColorProblems, themeTokens } from './systems/ThemeTokens.js';
export type { ThemeColorIssue, ThemeToken } from './systems/ThemeTokens.js';

// Inventory views (read-only helpers over inventory + equipment)
export {
  getEquippedCount,
  getUnequippedCount,
  getOwnedCount,
  hasItemEquipped,
  hasUnequipped,
  ownsItem,
  getEquippedItemIds,
  getEquippedBaseIds,
  holdsAnyCopy,
  getOwnedItemIds,
  listUnequippedEntries,
} from './systems/InventoryView.js';

// Monster types
export {
  SEED_MONSTERS,
  MONSTER_TIERS,
  createMonsterInstance,
} from './systems/MonsterTypes.js';
export type {
  Resistance,
  MonsterSkillEntry,
  MonsterDefinition,
  MonsterInstance,
  MonsterTier,
  MonsterLevelSource,
  MonsterEnrage,
} from './systems/MonsterTypes.js';

// Monster skills
export {
  MONSTER_BUFF_MAX_STACKS,
  MONSTER_SKILL_CATALOG,
  getMonsterSkillCastTimeMs,
} from './systems/MonsterSkills.js';
export type {
  MonsterSkillDefinition,
} from './systems/MonsterSkills.js';

// Encounter types
export {
  SEED_ENCOUNTERS,
  resolveEncounter,
  createEncounter,
  createPack,
  pickWeightedEncounter,
} from './systems/EncounterTypes.js';
export type {
  RandomMonsterEntry,
  RolledPack,
  ExplicitPlacement,
  EncounterDefinition,
} from './systems/EncounterTypes.js';

// Zone types
export {
  SEED_ZONES,
  getZone,
} from './systems/ZoneTypes.js';
export type {
  EncounterTableEntry,
  ZoneDefinition,
} from './systems/ZoneTypes.js';

// Dev seed (procedural world generator)
export {
  generateDevWorld,
  DEV_SEED_VERSION,
  DEV_ZONE_PREFIX,
  DEV_SEED_MARKER_ZONE_ID,
  DEV_MIXED_ENCOUNTER_ID,
  DEV_RAID_DUNGEON_ID,
} from './seed/SeedDevWorld.js';
export type {
  DevWorldOutput,
  GenerateOptions as GenerateDevWorldOptions,
} from './seed/SeedDevWorld.js';

// Combat engine
export {
  createPartyCombatState,
  processCombatStep,
  advanceCombat,
  cloneCombatState,
  createRng,
  combatRealElapsedMs,
  combatRealStepMs,
  buildClientCombatSnapshot,
  findTarget,
  applyMonsterResistance,
  effectiveCooldownMs,
  wouldHaveEffect,
} from './systems/CombatEngine.js';
export type {
  TickResult,
  PartyCombatant,
  PartyCombatantInit,
  CombatMonster,
  PartyCombatState,
  CombatSetup,
  CombatEnrage,
  CombatCast,
  PendingCounter,
  PartyBuff,
  InFlightAttack,
  EffectContext,
  DotEffect,
  HotEffect,
  CombatBuff,
  CombatDebuff,
  SunderMark,
} from './systems/CombatEngine.js';

// Duels (players against players)
export { DEFAULT_DUEL_RULES, SUDDEN_DEATH_STEP, SUDDEN_DEATH_STEP_SECONDS, createDuel, stepDuel } from './systems/combat/Duel.js';
export type { Duel, DuelResult, DuelRules, DuelStep } from './systems/combat/Duel.js';
export {
  GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS, changeGuildWarSettings, guildWarProblems, resolveGuildWarSettings,
} from './systems/GuildWarSettings.js';
export type { GuildWarSettingInfo, GuildWarSettings } from './systems/GuildWarSettings.js';
export { GUILD_WAR_HISTORY_PAGE, GUILD_WAR_LOG_KEEP_DAYS, GUILD_WAR_SENDER, MAX_WAR_FIGHTERS } from './systems/GuildWarTypes.js';
export type {
  ClientGuildWarMessage, GuildWarAdminStatus, GuildWarBattleLog, GuildWarHistoryEntry, GuildWarMatchSummary, GuildWarMemberView, GuildWarRoomMark, GuildWarRoomView, GuildWarStanding,
  ServerGuildWarHistoryMessage, ServerGuildWarMessage, WarFighter, WarFighterSlot, WarGuildRef, WarLineup,
} from './systems/GuildWarTypes.js';
export { MAX_MATCH_LOG_LINES, createBracket, createRoomBattle, teamLevels } from './systems/GuildWarBracket.js';
export type { Bracket, BracketEntrant, BracketPairing, RoomBattle, RoomBattleSetup, WarLogLine, WarMatch, WarTeam } from './systems/GuildWarBracket.js';

// Combat scaling (level-relative mitigation, caps, enrage)
export {
  ARMOR_K,
  SKILL_RATING_SCALE,
  MAX_MITIGATION,
  MAX_PERCENT_RESIST,
  LEVEL_GAP_SLOPE,
  GAP_LEVEL_OFFSET,
  LEVEL_GAP_MIN,
  LEVEL_GAP_MAX,
  MAX_ENEMY_DAMAGE_REDUCTION,
  MAX_DODGE,
  FOCUS_MAX_STACKS,
  SUNDER_MAX_STACKS,
  WAR_SONG_MAX_STACKS,
  IGNITE_MAX_STACKS,
  ENRAGE_STEP_SECONDS,
  ENRAGE_STEP_PERCENT,
  ENRAGE_MAX_STACKS,
  ENRAGE_TIER_DEFAULTS,
  ratingMitigation,
  skillRatingMitigation,
  levelGapMultiplier,
  pairScaling,
  percentResistFactor,
  scaleDamage,
  masteryFactor,
  isBossTier,
  resolveEnrage,
  enrageStacksAt,
} from './systems/CombatScaling.js';
export type {
  CombatLevel,
  ResolvedEnrage,
} from './systems/CombatScaling.js';

// Combat timing
export {
  COMBAT_STEP_MS,
  BASE_ACTION_INTERVAL_MS,
  MIN_MONSTER_ACTION_INTERVAL_MS,
  STATUS_PULSE_MS,
  STUN_MS,
  SCORCH_MS,
  MIN_COOLDOWN_MS,
  INTERRUPT_DELAY_MS,
  RUN_AVAILABLE_MS,
  AUTO_RUN_ROOM_MS,
  KILL_BEAT_MS,
  FIRST_ACTION_PLAYER_MS,
  FIRST_ACTION_MONSTER_MS,
  STALEMATE_WINDOW_MS,
  BOSS_STALEMATE_WINDOW_MS,
  LOW_HP_THRESHOLD,
  HEAL_NEEDED_THRESHOLD,
  COMBAT_SEND_MS,
  COMBAT_SNAPSHOT_MS,
  PLAYBACK_DELAY_MS,
  STATE_LOG_TAIL,
} from './systems/CombatTiming.js';
export {
  AUTHORED_PACE,
  COMBAT_PACE,
  paceActionSeconds,
  paceDropChance,
  paceEngineMs,
  paceHitDamage,
  paceKit,
  paceRealMs,
  paceSkillSeconds,
} from './systems/CombatPace.js';
export { averageTries, effectiveDropChance, oddsWithin, triesForOdds } from './systems/DropOdds.js';
export { indexItemSources } from './systems/ItemSources.js';
export type { ItemSource, ItemSourceContent, ItemSourceKind } from './systems/ItemSources.js';
export type { CombatPace } from './systems/CombatPace.js';

// Combat events & client snapshot
export type {
  CombatSide,
  CombatRef,
  CombatResult,
  CombatEventKind,
  CombatEvent,
  ClientCombatEnrage,
  ClientCombatStatus,
  ClientCombatSkill,
  ClientCombatCast,
  ClientCombatUnit,
  ClientCombatSnapshot,
} from './systems/CombatEvents.js';

// Battle types & constants
export type {
  BattleTimerState,
  BattleResult,
  PartyState,
  BattleVisual,
  ServerPartyState,
  ServerPartyRoute,
  ServerBattleState,
  ServerCombatMessage,
  ClientCombatViewMessage,
  ClientCharacterState,
  ClientXpGauge,
  OtherPlayerState,
  RosterChange,
  RosterChanges,
  CombatLineKind,
  CombatLogType,
  CombatLogEntry,
  ServerStateMessage,
  ClientMoveMessage,
  ClientRequestStateMessage,
  ClientEquipItemMessage,
  ClientUnequipItemMessage,
  ClientDestroyItemsMessage,
  ClientEquipItemForceDestroyMessage,
  ServerEquipBlockedMessage,
  ServerMoveBlockedMessage,
  ClientInspectLockMessage,
  ServerLockInfoMessage,
  RouteWarningKind,
  RouteWarning,
  ServerRouteConfirmMessage,
  ClientSetClassMessage,
  ClientResetXpRateMessage,
  ClientEquipSkillMessage,
  ClientUnequipSkillMessage,
  ClientSetActionOrderMessage,
  ClientViewPlayerMessage,
  ClientGoToPlayerMessage,
  ClientShopBuyMessage,
  ClientShopSellMessage,
  ServerLoadoutAppliedMessage,
  ClientCraftQueueMessage,
  ClientCraftCancelMessage,
  ClientUseCombatScrollMessage,
  ClientVoteBoonMessage,
  ClientCraftingState,
  ClientCraftingCatalog,
  ClientCraftingProgress,
  ClientAcceptQuestMessage,
  ClientTurnInQuestMessage,
  ClientAbandonQuestMessage,
  ClientQuestScreenOpenedMessage,
  PlayerProfileMessage,
  ServerMessage,
  ServerErrorCode,
  ServerErrorMessage,
  ClientMessage,
} from './systems/BattleTypes.js';
export {
  RESULT_PAUSE,
  MOVE_DURATION,
  GAME_VERSION,
  ROUTE_WARNING_KINDS,
  PARTIAL_STATE_PARAM,
  NO_TRACKING_PARAM,
  restoreElidedState,
} from './systems/BattleTypes.js';

// Set types
export {
  computeActiveSetBonuses,
  computeGrantedSkillIds,
  mergeSetBonusesIntoEquip,
  getSetInfoForItem,
  getSetsForItem,
  getSetsWithPieces,
  getSetBonusText,
  getSetDisplayName,
  setAppliesToClass,
  getActiveBreakpoint,
  normalizeBreakpoints,
  findSetConflicts,
  migrateLegacySet,
} from './systems/SetTypes.js';
export type {
  SetBonuses,
  SetBreakpoint,
  SetDefinition,
} from './systems/SetTypes.js';
export {
  MAX_SET_LOOK_NAME, SET_EFFECTS, SET_EFFECT_INFO, activeSetLook, getSetTierText, isFaintSetLook, isSetLook, setLookAt, setLookName, setLookProblems, setLooksProblems,
} from './systems/SetLooks.js';
export type { SetEffect, SetEffectInfo, SetLook } from './systems/SetLooks.js';

// Shop types
export type {
  ShopItem,
  ShopCosmetic,
  PricedShopCosmetic,
  ShopService,
  ShopDefinition,
  ShopSummary,
  PricedShop,
  PricedShopItem,
} from './systems/ShopTypes.js';
export { BUYBACK_PERCENT_RANGE, MARKUP_PERCENT_RANGE, markupPrice, pricedShop, shopCosmeticProblems, shopGateProblems, shopGates, shopPriceProblems, shopStandingRefusal, toShopSummary } from './systems/ShopTypes.js';

export type {
  HenchmanDefinition,
  HiredHenchman,
  HenchmanOffer,
} from './systems/HenchmanTypes.js';
export {
  SEED_HENCHMEN,
  HIRE_LEVEL_LIMIT,
  isHireWithinLevelLimit,
  hireLevelLimitText,
  henchmanDisplayNames,
  buildHenchmanCombatant,
} from './systems/HenchmanTypes.js';

// Crafting types
export {
  MAX_CRAFT_QUEUE,
  MAX_STATION_TYPES,
  stationBlock,
  stationProblems,
  makesRune,
  CRAFT_SUCCESS_BY_MARGIN,
  FAILED_CRAFT_XP_SHARE,
  ARTISAN_SUCCESS_CHANCE,
  ARTISAN_MAX_UPGRADE,
  ARTISAN_MAX_SOCKETS,
  ENQUEUE_ERROR_TEXT,
  parseEnhanceChoice,
  jobSuccessChance,
  artisanBlock,
  ENHANCE_ACTIONS,
  ENHANCE_ACTION_LABELS,
  SEED_RECIPES,
  emptyCraftQueue,
  isEnhanceRecipe,
  craftSuccessChance,
  craftXpFor,
  knowsRecipe,
  crafterBlock,
  enhanceBlock,
  canQueueRecipe,
  enqueueRecipe,
  buildJob,
  pushJob,
  jobHeldItems,
  jobOutputs,
  giveToInventory,
  cancelJobAt,
  processCompletions,
  getActiveJobProgress,
  getVisibleRecipes,
  enhanceTargets,
} from './systems/CraftingTypes.js';
export type {
  RecipeIngredient,
  RecipeResult,
  RecipeDefinition,
  CraftJob,
  CraftQueueState,
  EnqueueError,
  EnhanceError,
  EnhanceAction,
  EnhanceSpec,
  EnhanceChoice,
  CrafterContext,
  ItemLookup,
  ItemStack,
  CompletedJobEvent,
  ActiveJobProgress,
  ArtisanOrder,
} from './systems/CraftingTypes.js';

export {
  DEFAULT_MARKET_QUERY, MARKET_KINDS, MARKET_PAGE_SIZE, MARKET_SENDER, MARKET_SORTS, MARKET_STAFF_ROWS, MARKET_STAFF_SORTS, MAX_MARKET_PAGE, marketFee, marketKindOf, marketLowestPrice, marketPriceProblem, marketRulesOf, parseMarketQuery,
} from './systems/MarketTypes.js';
export type {
  ClientMarketListing, ClientMarketListMessage, ClientMarketMessage, MarketAction, MarketKind, MarketListing, MarketQuery, MarketRules, MarketSale, MarketSort, MarketStaffSort, MarketStaffView, MarketView, ServerMarketPageMessage, ServerMarketResultMessage,
} from './systems/MarketTypes.js';

export {
  MAX_COMMISSIONS_OUT,
  MAX_COMMISSIONS_IN,
  COMMISSION_EXPIRY_MS,
  MAX_COMMISSION_TIP,
  commissionJob,
  isCommissionExpired,
} from './systems/CommissionTypes.js';
export type {
  Commission,
  ClientCommission,
  CommissionCrafter,
  ClientCommissionRequestMessage,
  ClientCommissionRespondMessage,
  ClientCommissionWithdrawMessage,
} from './systems/CommissionTypes.js';

// NPC types
export { SEED_NPCS } from './systems/NpcTypes.js';
export type { NpcDefinition } from './systems/NpcTypes.js';

// Design note types (MCP-authored content design context)
export type { DesignNote } from './systems/DesignNoteTypes.js';

// Quest types
export {
  getObjectiveTarget,
  objectivesComplete,
  computeStatus,
  canAcceptQuest,
  acceptableQuestIds,
  nextWeeklyReopening,
  initialProgress,
  objectiveStage,
  questStageCount,
  currentStage,
  isObjectiveOpen,
  nextObjectiveIndex,
  partyRuleMet,
  killCounts,
  isMainQuest,
  questTitle,
  levelCapBinds,
  pendingLevelLimit,
  xpPaused,
  isQuestScreen,
  questScreensWanted,
  QUEST_SCREENS,
  MAIN_QUEST_PREFIX,
  SOLO_QUEST_IN_PARTY_REASON,
  WEEKLY_COOLDOWN_MS,
} from './systems/QuestTypes.js';
export type {
  LevelLimit,
  OpenObjective,
  QuestScreen,
  MainStoryStep,
  MainStoryStepStatus,
  QuestGuide,
  QuestAcceptContext,
  QuestStatus,
  QuestScope,
  QuestRepeat,
  KillObjective,
  HuntObjective,
  CollectObjective,
  VisitObjective,
  ClearObjective,
  QuestObjective,
  QuestPartyRule,
  QuestKill,
  XpReward,
  GoldReward,
  ItemReward,
  QuestReward,
  QuestDefinition,
  QuestProgressEntry,
  CompletedQuestEntry,
  QuestChainView,
  QuestChainNext,
} from './systems/QuestTypes.js';

// Harvest nodes
export {
  DEFAULT_HARVEST_VERB,
  MAX_HARVEST_NAME,
  MAX_HARVEST_VERB,
  MAX_HARVEST_ICON,
  MIN_HARVEST_WAIT_MINUTES,
  MAX_HARVEST_WAIT_MINUTES,
  MAX_HARVEST_LOOT,
  harvestProblems,
  harvestSpotOf,
  harvestRoomKey,
  harvestTypeKey,
  harvestLoot,
  withoutHarvestLoot,
  publicHarvestOf,
} from './systems/HarvestTypes.js';
export type { HarvestNode, HarvestOverride, HarvestSpot, PublicHarvestNode, ClientHarvest } from './systems/HarvestTypes.js';

// Dungeon types
export {
  SEED_DUNGEONS,
  getDungeon,
  isValidFloorFactor,
  DISTINCT_CLASS_LIMITS,
  distinctClassProblems,
  distinctClassRuleText,
  validateDungeonEntry,
  takesPlainCopy,
  rollDungeonRewards,
  rewardAppliesToClass,
} from './systems/DungeonTypes.js';
export type {
  DungeonGridShape,
  DungeonReward,
  DungeonFloor,
  DungeonEntryRequirements,
  DungeonDefinition,
  DungeonRunInfo,
  DungeonRunOutcome,
  DungeonRunResult,
  DungeonLoot,
  DungeonLootItem,
  DungeonEntryItem,
  DungeonEntryMemberInfo,
} from './systems/DungeonTypes.js';
export {
  BOON_CHOICE_MS, DEFAULT_BOON_CHOICES, MAX_BOON_DESCRIPTION, MAX_BOON_NAME, ROGUELIKE_LIMITS,
  addToPot, boonBonusMax, boonBonusesFor, boonProblems, describeBoon, dungeonFloors, floorSources, isPotEmpty, potItemCount, potOf,
  roguelikeProblems, rollFloors, rollOffer, rollTwist, runFloors, sanitizeRoguelikeRun, tallyVotes,
} from './systems/RoguelikeTypes.js';
export type {
  BoonBonuses, BoonOffer, BoonTarget, FloorSource, RoguelikeBand, RoguelikeBoon, RoguelikeRules, RoguelikeRunInfo, RoguelikeRunState, RoguelikeTwist, RolledFloor, RunFloor, RunPot,
} from './systems/RoguelikeTypes.js';

export { MAX_GRID_SIDE, PARTY_GRID, facingRow, gridCells, gridShapeText, isGridShape, monsterGridOf } from './systems/GridShape.js';
export type { GridShape } from './systems/GridShape.js';
export {
  DUNGEON_RECORD_LABELS, DUNGEON_RECORD_METRICS, DUNGEON_RECORD_ROWS, compareRecordValues, dungeonRecordMetrics, isDungeonRecordMetric,
} from './systems/DungeonRecordTypes.js';
export type {
  ClientRequestDungeonRecordsMessage, DungeonRecordBoard, DungeonRecordHolder, DungeonRecordMetric, DungeonRecordRow, ServerDungeonRecordsMessage,
} from './systems/DungeonRecordTypes.js';
export { emptyDamageTally, noteDamage } from './systems/DamageTally.js';
export type { DamageTally } from './systems/DamageTally.js';
export { buildPlayerCombatant, playerBaseStats, withHires } from './systems/PlayerCombatant.js';
export type { PlayerBaseStats, PlayerCombatContent, PlayerCombatSource } from './systems/PlayerCombatant.js';
export {
  DEFAULT_SIM_RUNS, MAX_SIM_RUNS, SIM_FIELDS, SIM_FIELD_LABELS, applySimChanges, createSimBatch, openSimFight, prepareSim, simChangeProblem, simChangeValue, simNameOf, stepSimFight,
} from './systems/FightSim.js';
export type { SimBatch, SimChange, SimContent, SimFight, SimFighterReport, SimPlace, SimReport, SimSetup, SimTargetKind } from './systems/FightSim.js';
export {
  MAX_SIM_LEVEL, encountersAt, firstSkills, freeName, freeSeat, itemOf, missingFrom, newCharacter, placeFor, skillChoices, wearItem,
} from './systems/SimSetup.js';
export type { FightKind, SimPlaceContent } from './systems/SimSetup.js';

// Guild finder, applications, chat moderation and scores
export {
  GUILD_LOG_STAFF, GUILD_MUTE_MINUTES, GUILD_APPLICATION_TTL_MS, MAX_GUILD_APPLICATION_QUEUE, MAX_OPEN_GUILD_APPLICATIONS, STAFF_CLEARABLE_GUILD_FIELDS,
  canRemoveGuildMessage, guildMuteText, waitText, isGuildMuteMinutes, isMuteActive,
} from './systems/GuildTypes.js';
export type { GuildApplicationInfo, GuildMuteInfo, GuildMuteMinutes, OwnGuildApplicationInfo, StaffClearableGuildField } from './systems/GuildTypes.js';
export {
  DEFAULT_GUILD_LIST_QUERY, GUILD_ACTIVITIES, GUILD_FOCUSES, GUILD_FOCUS_LABELS, GUILD_LIST_PAGE_SIZE, GUILD_SIZES, GUILD_SIZE_RANGES, isGuildFocus, parseGuildListQuery,
} from './systems/GuildFinderTypes.js';
export type { GuildActivityFilter, GuildFocus, GuildListQuery, GuildListing, GuildSizeFilter, ServerGuildListMessage } from './systems/GuildFinderTypes.js';
export { GUILD_LEADERBOARD_ROWS, guildWeekEnd, guildWeekStart } from './systems/GuildScoreTypes.js';
export { WEEKLY_AWAY_DAYS, isEmptyWeek, weekSummaryText } from './systems/WeekStats.js';
export type { SavedWeekStats, WeekTotals } from './systems/WeekStats.js';
export type { GuildScoreOrder, GuildScoreRow, GuildScoreTable, ServerGuildLeaderboardMessage } from './systems/GuildScoreTypes.js';
export { CHAT_REMOVED_TEXT, removedChatMessage } from './systems/SocialTypes.js';
export { GIFT_EXPIRY_MS, MAX_GOLD_GIFTS_WAITING } from './systems/SocialTypes.js';
export { RECALL_COOLDOWN_MS } from './systems/BattleTypes.js';
export type { ChatRemover, RemovedChatLine, ServerChatRemovedMessage } from './systems/SocialTypes.js';
export {
  CHAT_REACTIONS, CHAT_REACTION_LABELS, MAX_CHAT_REACTIONS, applyChatReaction, canReactTo, countChatReactions, hasChatReaction, isChatReaction,
} from './systems/ChatReactions.js';
export type { ChatLineReactions, ChatReaction, ChatReactionChange, ChatReactionEmoji, ClientReactChatMessage, ServerChatReactionMessage } from './systems/ChatReactions.js';
export { DEFAULT_PRIVACY, DIRECT_MESSAGE_POLICIES, FRIEND_REQUEST_POLICIES, sanitizePrivacy } from './systems/PrivacyTypes.js';
export type {
  ClientAnswerMessageRequestMessage, ClientPrivacyMessage, ClientRequestPlayerLocationsMessage, ClientSetPrivacyMessage, DirectMessagePolicy,
  FriendRequestPolicy, MessageRequest, PlayerPlace, PrivacySettings, ServerMessageRequestsMessage, ServerPlayerLocationsMessage,
} from './systems/PrivacyTypes.js';
export type { ChatRefusalCount, CurrentGuildText } from './systems/ReportTypes.js';

// Guild bank, events and achievements
export {
  DEFAULT_GUILD_BANK_LIMITS, GUILD_BANK_LOG_CAP, GUILD_BANK_LOG_KEEP_MS, GUILD_BANK_LOG_KINDS, GUILD_BANK_MAX_STACK, GUILD_BANK_SLOTS, NO_GUILD_BANK_LIMIT, guildBankDay, parseGuildBankLimits,
} from './systems/GuildBankTypes.js';
export type { GuildBankLimit, GuildBankLimits, GuildBankLogEntry, GuildBankLogKind, ServerGuildBankMessage } from './systems/GuildBankTypes.js';
export {
  GUILD_EVENT_ANSWERS, GUILD_EVENT_ANSWER_LABELS, GUILD_EVENT_KEEP_MS, GUILD_EVENT_MAX_AHEAD_MS, GUILD_EVENT_MIN_LEAD_MS, GUILD_EVENT_REMINDER_MS, MAX_GUILD_EVENTS,
  MAX_GUILD_EVENT_TITLE, cleanGuildEventTitle, isGuildEventAnswer,
} from './systems/GuildEventTypes.js';
export type { GuildEventAnswer, GuildEventInfo, GuildEventReply } from './systems/GuildEventTypes.js';
export { GUILD_ACHIEVEMENTS } from './systems/GuildAchievementTypes.js';
export type { GuildAchievementDefinition, GuildAchievementMeasure, GuildAchievementView, ServerGuildAchievementsMessage } from './systems/GuildAchievementTypes.js';

// Guild levels and perks
export {
  BASE_GUILD_LIMITS, GUILD_LEVEL_NUMBERS, GUILD_PERK_EFFECTS, GUILD_PERK_ID_PATTERN, MAX_GUILD_LEVEL_STEPS, MAX_GUILD_PERKS, MAX_GUILD_PERK_DESCRIPTION, MAX_GUILD_PERK_ICON,
  MAX_GUILD_PERK_NAME, MAX_GUILD_PERK_REQUIRES, guildLevelAt, guildLevelsProblems, guildLimits, guildPerkNeeds, guildPointsAt, guildPointsLeft,
} from './systems/GuildLevels.js';
export { GUILD_PERK_AMOUNT_KINDS, GUILD_PERK_EFFECT_KINDS, HALL_STYLE_LABEL, guildPerkAmount, guildPerkEffectText, hallStylePerks } from './systems/GuildLevels.js';
export { GUILD_HALL_ACHIEVEMENTS } from './systems/GuildHallTypes.js';
export type {
  ClientEditGuildHallMessage, ClientGuildHall, ClientGuildHallFloorMessage, ClientLayGuildHallFloorMessage, ClientLeaveGuildHallFloorMessage, ClientRequestGuildHallFloorMessage,
  ClientSetGuildHallStyleMessage, GuildHallFloor, GuildHallFurnishing, GuildHallStyle, GuildHallStyles, ServerGuildHallFloorMessage,
} from './systems/GuildHallTypes.js';
export type {
  ClientBuyGuildPerkMessage, ClientRequestGuildProgressMessage, GuildLevelNumberInfo, GuildLevelRules, GuildLevelStep, GuildLimits, GuildPerkAmountKind, GuildPerkDefinition, GuildPerkEffect,
  GuildPerkEffectKind, GuildPerkStanding, GuildPerkView, ServerGuildProgressMessage,
} from './systems/GuildLevels.js';

// Guild types
export { GUILD_ALLIANCE_OFFER_TTL_MS, MAX_GUILD_ALLIANCE_OFFERS_IN, MAX_GUILD_ALLIANCE_OFFERS_OUT } from './systems/GuildAllianceTypes.js';
export type {
  AlliedGuildInfo, ClientAnswerGuildAllianceMessage, ClientEndGuildAllianceMessage, ClientGuildAllianceMessage, ClientOfferGuildAllianceMessage,
  ClientWithdrawGuildAllianceMessage, GuildAllianceInfo, GuildAllianceOfferInfo,
} from './systems/GuildAllianceTypes.js';
export { hasTextDirectionControls, stripTextDirectionControls } from './systems/TextControls.js';
export {
  ASSIGNABLE_GUILD_RANKS, DEFAULT_GUILD_PERMISSIONS, GRANTABLE_GUILD_PERMISSIONS, GUILD_INVITE_TTL_MS, GUILD_LOG_KINDS, GUILD_LOG_KIND_CAP,
  GUILD_PERMISSION_LABELS, GUILD_RANKS, GUILD_RANK_LABELS, MAX_GUILD_DESCRIPTION, MAX_GUILD_MEMBERS, MAX_GUILD_MOTD, MAX_GUILD_TAG, MIN_GUILD_LEVEL,
  cleanGuildDescription, cleanGuildMotd, guildRankAllows, guildRankOf, guildRanksToGive, isAssignableGuildRank, outranks, parseGuildPermissions, parseGuildTag,
} from './systems/GuildTypes.js';
export type {
  AssignableGuildRank, GuildInfo, GuildInviteInfo, GuildJoinRank, GuildLogEntry, GuildLogKind, GuildMemberEntry, GuildPermission, GuildPermissions, GuildRank,
  ClientAcceptGuildInviteMessage, ClientCreateGuildMessage, ClientDeclineGuildInviteMessage, ClientGuildMessage, ClientInviteGuildMessage,
  ClientKickGuildMemberMessage, ClientLeaveGuildMessage, ClientRequestGuildLogMessage, ClientSetGuildInfoMessage, ClientSetGuildPermissionsMessage,
  ClientSetGuildRankMessage, ClientSetGuildTagMessage, ClientTransferGuildLeadershipMessage, ServerGuildLogMessage,
} from './systems/GuildTypes.js';

// Social types
export { MAX_PARTY_SIZE, MAX_HENCHMEN_PER_PARTY, PARTY_INVITE_TTL_MS, isBlockedUser, partyInviteExpiresAt } from './systems/SocialTypes.js';
export { DEFAULT_FINDER_PARTY_SIZE, MAX_FINDER_DUNGEONS, MIN_FINDER_PARTY_SIZE } from './systems/DungeonFinderTypes.js';
export type {
  ClientAnswerDungeonOfferMessage, ClientDungeonFinderMessage, ClientJoinDungeonFinderMessage, ClientLeaveDungeonFinderMessage, ClientReadyDungeonGroupMessage,
  DungeonFinderGroup, DungeonFinderMember, DungeonFinderOffer, DungeonFinderQueued, DungeonFinderSeat, DungeonFinderState,
} from './systems/DungeonFinderTypes.js';
export { PARTY_INVITES_PER_MEMBER, cappedInvites, PARTY_JOIN_REQUEST_TTL_MS, MAX_AUTO_ACCEPT_USERS, sanitizePartyAutoAccept, autoAcceptMatches, isAutoAcceptOn } from './systems/SocialTypes.js';
export { CHAT_BUCKETS, SERVER_CHAT_CAPS, CLIENT_CHAT_CAPS, chatBucket, countChatBuckets, trimChatHistory } from './systems/SocialTypes.js';
export type {
  PlayerListEntry,
  FriendEntry,
  FriendRequest,
  ChatBucket,
  ChatCaps,
  PartyRole,
  PartyGridPosition,
  GamePartyMember,
  GamePartyInfo,
  ChatChannelType,
  ChatMessageKind,
  ChatMessage,
  ChatChannel,
  BlockLevel,
  ClientSocialState,
  ClientSendFriendRequestMessage,
  ClientAcceptFriendRequestMessage,
  ClientDeclineFriendRequestMessage,
  ClientRevokeFriendRequestMessage,
  ClientRemoveFriendMessage,
  ClientCreatePartyMessage,
  ClientInvitePartyMessage,
  ClientLeavePartyMessage,
  ClientKickPartyMemberMessage,
  ClientSetPartyGridPositionMessage,
  ClientHireHenchmanMessage,
  ClientDismissHenchmanMessage,
  ClientPromotePartyLeaderMessage,
  ClientDemotePartyMemberMessage,
  ClientTransferPartyOwnershipMessage,
  ClientAcceptPartyInviteMessage,
  ClientDeclinePartyInviteMessage,
  ClientRevokePartyInviteMessage,
  ClientStopPartyTripMessage,
  ClientRequestPartyJoinMessage,
  ClientWithdrawPartyJoinRequestMessage,
  ClientAcceptPartyJoinRequestMessage,
  ClientDeclinePartyJoinRequestMessage,
  ClientSetPartyAutoAcceptMessage,
  PartyInvite,
  PartyJoinRequest,
  PartyHeadingInfo,
  AutoAcceptRule,
  AutoAcceptKind,
  AutoAcceptFacts,
  PartyAutoAccept,
  ClientSendChatMessage,
  ClientSyncChatMessage,
  ClientBlockUserMessage,
  ClientUnblockUserMessage,
  ClientSetChatPreferencesMessage,
  ClientSetChatSeenMessage,
  ChatPreferences,
  ClientSocialMessage,
  ServerSocialStateMessage,
  ServerChatMessageMessage,
  ServerSyncChatMessage,
  ServerChatSeenMessage,
  TradeStatus,
  TradeOfferItem,
  TradeOffer,
  TradeState,
  ClientProposeTradeMessage,
  ClientCounterTradeMessage,
  ClientConfirmTradeMessage,
  ClientCancelTradeMessage,
  ClientSendGiftMessage,
  ClientAcceptGiftMessage,
  ClientDenyGiftMessage,
  ServerTradeProposedMessage,
  ServerTradeCancelledMessage,
  ServerTradeCompletedMessage,
  MailboxContents,
  MailboxEntry,
} from './systems/SocialTypes.js';

// Invite a friend
export { FRIEND_INVITE_CODE, FRIEND_INVITE_PARAM, FRIEND_INVITE_SLOTS, FRIEND_INVITE_TTL_MS } from './systems/FriendInviteTypes.js';
export type {
  ClientCreateFriendInviteMessage, ClientFriendInviteMessage, ClientRequestFriendInvitesMessage, ClientRevokeFriendInviteMessage,
  FriendInviteLink, FriendInviteLookup, FriendInviteUse, FriendInviteWait, FriendInviteWaitReason, ServerFriendInvitesMessage,
} from './systems/FriendInviteTypes.js';

// Visits to linked worlds
export { GUEST_REFUSALS, WS_CLOSE_AWAY, guestRefusalText, isGuestName } from './systems/WorldVisitTypes.js';
export type {
  AwayInfo, AwayStatus, ClientLeaveVisitMessage, ClientRequestWorldsMessage, ClientVisitWorldMessage, ClientWorldMessage, GuestRefusal, ServerWorldTravelMessage, ServerWorldsMessage, VisitingInfo, VisitingState, WorldRow,
} from './systems/WorldVisitTypes.js';

// Staff tools
export {
  EVERYONE_CONFIRMATION, MAX_AUDIENCE_NAMES, MAX_BROADCAST_TEXT, MAX_GIFT_MESSAGE, MAX_STAFF_GIFT_GOLD, OUTBOUND_CHANNELS, STAFF_SENDER_NAME, VIEW_PARAM, WATCH_PARAM, WS_CLOSE_VIEW_ENDED, cleanStaffText,
} from './systems/StaffTypes.js';
export type {
  AudiencePreview, BroadcastPreview, BroadcastTopic, BroadcastView, GiftBatchView, GiftPreview, NamedRef, OutboundChannel, PlayerInspection, PlayerView, StaffAudience, StaffAudienceFilter, StaffToolOptions,
} from './systems/StaffTypes.js';

// Gift codes
export {
  GIFT_CODE_USES_SHOWN, MAX_GIFT_CODES_PER_SET, MAX_GIFT_CODE_LABEL, MAX_GIFT_CODE_LENGTH, MAX_GIFT_CODE_MS, MAX_GIFT_CODE_USES, MIN_GIFT_CODE_LENGTH, normalizeGiftCode,
} from './systems/GiftCodeTypes.js';
export type { GiftCodeKind, GiftCodeRequest, GiftCodeReward, GiftCodeSetView, GiftCodeStatus } from './systems/GiftCodeTypes.js';

// Notification framework
export { DIGEST_CADENCES, DIGEST_PERIOD_MS, parseDigestCadences } from './systems/DigestCadence.js';
export type { DigestCadence, DigestCadences } from './systems/DigestCadence.js';
export { DIGEST_EVENT_KEY, PUSH_EVENT_PARAM, PUSH_ID_PARAM, parsePushTarget, pushNavigationWithoutEntry } from './systems/PushTarget.js';
export type { PushTarget } from './systems/PushTarget.js';
export {
  ALL_NOTIFICATION_CHANNELS,
  NOTIFICATION_CATEGORY_META,
  NOTIFICATION_EVENT_REGISTRY,
  OPTIONAL_NOTIFICATION_EVENTS,
  getNotificationEventDefinition,
  emptyNotificationPreferences,
  parseNotificationPreferences,
  enabledChannels,
  resolveNotificationNavigation,
} from './systems/NotificationTypes.js';
export type {
  NotificationCategory,
  NotificationChannel,
  NotificationCategoryMeta,
  NotificationEventDefinition,
  NotificationPreferences,
  NotificationEntry,
  WebPushSubscription,
  ClientMarkNotificationReadMessage,
  ClientMarkAllNotificationsReadMessage,
  ClientDismissNotificationMessage,
  ClientClearAllNotificationsMessage,
  ClientSetNotificationPreferencesMessage,
  ClientRegisterPushSubscriptionMessage,
  ClientUnregisterPushSubscriptionMessage,
  ClientSetChatFocusMessage,
  ClientNotificationMessage,
  ServerNotificationMessage,
  NotificationNavigationTarget,
} from './systems/NotificationTypes.js';
export {
  DEFAULT_QUIET_START_MINUTE,
  DEFAULT_QUIET_END_MINUTE,
  isQuietAt,
  isTimeZone,
  parseQuietHours,
} from './systems/QuietHours.js';
export type { QuietHours } from './systems/QuietHours.js';

// Imagery / assets registry
export {
  ASSET_KINDS,
  ASSET_KIND_INFO,
  MANAGED_ASSET_KINDS,
  ASSET_ID_PATTERN,
  isAssetKind,
  isManagedAssetKind,
  isValidAssetId,
  assetFormat,
  assetPublicPath,
  canonicalAssetId,
} from './assets/AssetKinds.js';
export type {
  AssetKind,
  ManagedAssetKind,
  AssetFormat,
  AssetKindInfo,
  AssetIdSource,
  AssetOverrideSource,
  AssetFallback,
} from './assets/AssetKinds.js';

// Monster levels, templates, mastery, away recap, forecasts, dungeon runs
export {
  AOE_DPS_WEIGHT,
  TIER_HP_RATIOS,
  LEVEL_CONS,
  LEVEL_CON_INFO,
  clampMonsterLevel,
  monsterDamagePerSecond,
  deriveMonsterLevel,
  isAuthoredMonsterLevel,
  effectiveMonsterLevel,
  effectiveMonsterTier,
  suggestTierFromHp,
  levelCon,
  monsterLevelCon,
  formatMonsterLevel,
} from './systems/MonsterLevels.js';
export type { LevelCon, LevelConInfo, EffectiveMonsterLevel } from './systems/MonsterLevels.js';
export {
  PARTY_XP_SHARE,
  STARTER_ZONE_LONE_XP_SHARE,
  XP_LEVEL_GAP,
  isHarmlessMonster,
  levelGapXpFactor,
  floorPayFactor,
  floorMonsterXp,
  partyXpShare,
  partyXpBonus,
  packRawXp,
  fightXp,
} from './systems/XpRules.js';
export type { FightXpInput, XpMonster } from './systems/XpRules.js';
export {
  GAUGE_LONG_FIGHT_FACTOR,
  GAUGE_TIMING,
  RoomTally,
  gaugeStrata,
  meanWinPay,
  meanPackXp,
  createPaysXpCheck,
  readRoomGauge,
  usualFightMs,
  roundToTwoFigures,
  holdShownGauge,
} from './systems/XpGauge.js';
export type { GaugeStratum, GaugePayInput, GaugeEntry, ShownGauge } from './systems/XpGauge.js';
export {
  XP_INCOME_SOLO_L1_PER_DAY,
  XP_INCOME_PARTY_L10_PER_DAY,
  XP_INCOME_DOUBLING_LEVELS,
  XP_INCOME_MODEL,
  CLASS_AVERAGE_HP_BASE,
  CLASS_AVERAGE_HP_PER_LEVEL,
  CLASS_AVERAGE_DAMAGE_BASE,
  CLASS_AVERAGE_DAMAGE_PER_LEVEL,
  TRASH_HP_PER_CLASS_DAMAGE,
  TRASH_DPS_PER_CLASS_HP,
  ELITE_HP_MULTIPLIER,
  ELITE_DPS_MULTIPLIER,
  ROLE_MODIFIERS,
  TIER_DEFAULT_ATTACK_INTERVAL,
  REFERENCE_PARTY,
  REFERENCE_PARTY_SIZE,
  REFERENCE_PARTY_STEADY_DPS,
  BOSS_TARGET_SECONDS,
  RAID_TARGET_SECONDS,
  BOSS_DPS_BASE,
  BOSS_DPS_PER_LEVEL,
  RAID_DPS_BASE,
  RAID_DPS_PER_LEVEL,
  REFERENCE_PACK_SIZE,
  REFERENCE_FIGHT_SECONDS,
  FIGHT_OVERHEAD_SECONDS,
  TIER_XP_BONUS,
  GOLD_PER_XP,
  classAverageHp,
  classAverageDamage,
  trashTemplateHp,
  trashTemplateDps,
  templateHp,
  templateDps,
  levelForTemplateDps,
  referencePartyDps,
  bossDpsMultiplier,
  raidDpsMultiplier,
  tierMemberSeconds,
  suggestMonsterStats,
} from './systems/MonsterTemplates.js';
export type { MonsterRole, SuggestedMonsterStats, MonsterRoleModifier } from './systems/MonsterTemplates.js';
export {
  MASTERY_THRESHOLDS,
  MASTERY_BONUS_PER_RANK,
  MASTERY_MAX_RANK,
  MASTERY_TRASH_MOMENT_MIN_RANK,
  masteryRank,
  nextMasteryAt,
  prevMasteryAt,
  masteryBonus,
  isMasteryMoment,
  buildMasteryEntry,
  masteryRanks,
} from './systems/Mastery.js';
export type { MasteryEntry, MasterySummary, MasteryMonsterInfo } from './systems/Mastery.js';
export {
  AWAY_MIN_MS,
  AWAY_TOAST_MAX_MS,
  AWAY_MAX_MOMENTS,
  AWAY_MAX_NOTABLE_ITEMS,
  AWAY_MAX_DUNGEONS,
  AWAY_MAX_RETREATS,
  AWAY_NOTABLE_MIN_RARITY,
  AWAY_MOMENT_PRIORITY,
  awayRarityRank,
  createAwayLedger,
  closeAwayLedger,
  isAwayLedgerWorthRecap,
  awayRecapStyle,
  recordAwayBattle,
  recordAwayItem,
  recordAwayItemsLost,
  recordAwayRetreat,
  recordAwayDungeon,
  recordAwayMastery,
  recordAwayCloseCall,
  recordAwayRouteStopped,
  recordAwayArena,
  awayArenaText,
  recordAwayStanding,
  addAwayMoment,
  mergeAwayLedgers,
  topAwayMoments,
} from './systems/AwayTypes.js';
export type {
  AwayMomentKind,
  AwayMoment,
  AwayDungeonOutcome,
  AwayDungeonEntry,
  AwayRetreatEntry,
  AwayNotableItem,
  AwayMasteryUp,
  AwayCloseCall,
  AwayStanding,
  AwayLedger,
  AwayProgress,
  AwayRecapStyle,
} from './systems/AwayTypes.js';
export {
  AUTO_RETREAT_OPTIONS,
  DEFAULT_COMBAT_PREFS,
  isAutoRetreatPct,
  sanitizeCombatPrefs,
} from './systems/ForecastTypes.js';
export type {
  ForecastTarget,
  ForecastRequestTarget,
  ForecastStatus,
  ForecastReasonCode,
  ForecastReason,
  ForecastStats,
  ForecastFloor,
  ForecastStratum,
  ForecastResult,
  AutoRetreatPct,
  CombatPrefs,
  PartyAutoRetreatInfo,
} from './systems/ForecastTypes.js';
export type { DungeonRunState } from './systems/DungeonTypes.js';
export type {
  ServerForecastMessage,
  ServerBestiaryMessage,
  ClientRequestForecastMessage,
  ClientSetCombatPrefsMessage,
  ClientSetAutoRunMessage,
  ClientStopTravelMessage,
  ClientRequestBestiaryMessage,
  ClientAckRecapMessage,
  ClientAckDungeonResultMessage,
  ClientPresenceMessage,
} from './systems/BattleTypes.js';
export type {
  CodexKind,
  CodexRef,
  CodexSaveData,
  ClientRequestCodexMessage,
  CodexMonsterDrop,
  CodexMonster,
  CodexItem,
  CodexShopStock,
  CodexShopHire,
  CodexShop,
  CodexTable,
  CodexDungeon,
  CodexBossRoom,
  ServerCodexMessage,
} from './systems/CodexTypes.js';
export {
  CODEX_KINDS,
  CODEX_ID_MAX_LENGTH,
  CODEX_RECENT_MAX,
  CODEX_DROP_TALLY_MAX,
  CODEX_CAPS,
  codexTableKey,
  codexRefKey,
  isCodexKind,
  isCodexId,
  parseCodexRefKey,
  isCodexRef,
} from './systems/CodexTypes.js';

// Forecasting (Monte Carlo over the real engine)
export {
  FORECAST_MIN_SIMS,
  FORECAST_MIN_SIMS_PER_STRATUM,
  FORECAST_TARGET_HALF_WIDTH_PCT,
  FORECAST_SIM_BUDGET,
  FORECAST_HORIZON_AFTER_ENRAGE_MS,
  FORECAST_HORIZON_WITHOUT_ENRAGE_MS,
  FORECAST_MAX_REASONS,
  FORECAST_WORST_MIN_SHARE_PCT,
  FORECAST_STALEMATE_REASON_FRACTION,
  FORECAST_NO_HEALER_MEDIAN_MS,
  FORECAST_LEVEL_GAP_REASON,
  FORECAST_OUTLEVEL_REASON,
  FORECAST_NEEDS_GROUP_HUMANS,
  FORECAST_NEEDS_GROUP_WIN_PCT,
  FORECAST_QUIET_WIN_PCT,
  defaultHorizonMs,
  simulateToEnd,
  wilsonInterval,
  killEtaFor,
  summarize,
  seedFromKey,
  partyKey,
  fightKey,
  formatForecastClock,
  nearestShareFraction,
  fightsShareText,
  forecastReasons,
  createForecastJob,
  runForecast,
  tableShares,
  encounterMonsterIds,
  outcomeOf,
  tableMonsterIds,
} from './systems/Forecast.js';
export type {
  SimResult,
  SimOutcome,
  RoomForecastInput,
  DungeonForecastInput,
  BattleForecastInput,
  ForecastInput,
  ForecastJobOptions,
  ForecastJob,
  ForecastReasonInput,
  SummarizeOptions,
  TableShare,
} from './systems/Forecast.js';
export {
  ANALYTICS_VIEWS,
  ANALYTICS_ACTIONS,
  ANALYTICS_FUNNEL,
  ANALYTICS_MILESTONES,
  FRIEND_INVITE_SOURCE,
  ANALYTICS_MAX_EVENTS,
  ANALYTICS_MAX_STRETCH_MS,
  ANALYTICS_VISIT_GAP_MS,
  ANALYTICS_RANGES,
  isAnalyticsView,
  isAnalyticsAction,
} from './systems/AnalyticsTypes.js';
export type {
  AnalyticsView,
  AnalyticsAction,
  AnalyticsFunnelStep,
  AnalyticsMilestone,
  AnalyticsStep,
  AnalyticsDevice,
  AnalyticsEvent,
  AnalyticsBatch,
  AnalyticsRange,
  AnalyticsCount,
  AnalyticsDay,
  AnalyticsViewRow,
  AnalyticsActionRow,
  AnalyticsReturnRate,
  AnalyticsCohort,
  AnalyticsHours,
  AnalyticsLeftRow,
  AnalyticsReport,
  AnalyticsPathCell,
  AnalyticsPathRow,
  AnalyticsStepCount,
  AnalyticsPlayerFilter,
  AnalyticsSplit,
  AnalyticsSplitRow,
  AnalyticsBreaks,
} from './systems/AnalyticsTypes.js';
export {
  FIGHT_RESULTS,
  PARTY_KINDS,
  ITEM_OUTCOMES,
  GAME_EVENTS,
  OUTCOME_ALL,
  OUTCOME_MIN_PLAYERS,
  OUTCOME_MIN_FIGHTS,
  OUTCOME_MIN_CHARACTERS,
  OUTCOME_MIN_SALES,
  IGNORED_ITEM,
  GOLD_FLOWS,
  GOLD_PLACES,
  goldShareTakenOut,
  goldTakenOut,
  wipeRate,
} from './systems/OutcomeTypes.js';
export type {
  FightResult,
  PartyKind,
  ItemOutcome,
  GameEvent,
  OutcomeXpSample,
  OutcomeXpCell,
  OutcomeXpSources,
  OutcomeFightRow,
  OutcomePartyRow,
  OutcomeItemRow,
  OutcomeTotal,
  OutcomeDayRow,
  OutcomeReport,
  GoldReason,
  GoldPlace,
  GoldGain,
  GoldCost,
  OutcomeGoldDay,
  OutcomePurseRow,
  OutcomeMarketDay,
  OutcomePriceRow,
  OutcomeSkillRow,
  OutcomeTogetherDay,
  OutcomeGroups,
} from './systems/OutcomeTypes.js';
export type { LiveOverview, LiveCount, LiveActivity } from './systems/LiveOverviewTypes.js';
export { LIVE_ACTIVITIES } from './systems/LiveOverviewTypes.js';
export { MAX_DEVICE_NOTE } from './systems/SharedDeviceTypes.js';
export type { DeviceReview, DeviceReviewStatus, SharedDeviceGroup } from './systems/SharedDeviceTypes.js';
export { REPORT_REASONS, MAX_REPORT_DETAILS, MAX_REPORT_NOTE, isReportReason } from './systems/ReportTypes.js';
export type { ReportReason, ReportOutcome, ReportedMessage, ReportedGuildEvent, ReportedGuildText, PlayerReport, ClientReportPlayerMessage, ServerReportResultMessage } from './systems/ReportTypes.js';
export { mentionsName, isChatMention } from './systems/ChatMentions.js';
export type { ServerInfo, ServerRole } from './systems/ServerInfoTypes.js';
export { DEFAULT_WORLD_SETTINGS, WORLD_SETTING_LIMITS, worldSettingsProblem } from './systems/WorldPlacesTypes.js';
export type { WorldPlacesCount, WorldPlacesReport, WorldSettings } from './systems/WorldPlacesTypes.js';
export type { ArtworkList, ArtworkRef, ContentNeeds, FileImportResult, ImportedDraft, LinkedImport, LinkedServerStatus, LinkedVersion } from './systems/ContentTransferTypes.js';
