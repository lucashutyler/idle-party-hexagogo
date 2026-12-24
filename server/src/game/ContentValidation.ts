import {
  MAX_BOOSTER_REWARD_PERCENT,
  rewardPercentProblems,
  roomEffectProblems,
  tileLookProblems,
  harvestProblems,
  stationProblems,
  runeProblems,
  combatScrollProblems,
  worldEventProblems,
  furnishingProblems,
  guildHallRoomProblems,
  homePlanKindProblems,
  guildHallTypeProblems,
  isGuildHallType,
  themeCountProblem,
  themeProblems,
  ENHANCE_ACTIONS,
  ITEM_MATERIALS,
  MAX_UPGRADE_LEVEL,
  RESERVED_ITEM_ID_CHARS,
  MAIN_QUEST_PREFIX,
  MAX_PARTY_SIZE,
  MAX_STACK,
  MAX_STATUS_RESIST_PERCENT,
  MAX_WAYPOINT_COST,
  MIN_MONSTER_ACTION_INTERVAL_MS,
  MONSTER_SKILL_CATALOG,
  MONSTER_TIERS,
  MAX_GUILD_ROOMS,
  QUEST_SCREENS,
  STATUS_RESIST_FIELDS,
  buildRouteIndex,
  defendableProblems,
  findZonesSpanningMaps,
  gameRulesIssues,
  guildWarProblems,
  isAuthoredMonsterLevel,
  isMainQuest,
  isQuestScreen,
  isTileTraversable,
  innProblems,
  roomHomePlansProblems,
  isWaypointCost,
  suggestTierFromHp,
  migrateLegacySet,
  setLooksProblems,
  migrateLegacySkill,
  objectiveStage,
  questStageCount,
  cosmeticCountProblem,
  cosmeticProblems,
  shopCosmeticProblems,
  shopPriceProblems,
  validateSkillDefinition,
  mapPlacementProblem,
  floorSources,
} from '@idle-party-rpg/shared';
import type { DefendableRoom, DungeonReward, HarvestOverride, RoomEffectsOverride, ItemDefinition, QuestDefinition, QuestObjective, RecipeDefinition, RoomEntryRequirements, StatusResistBonuses, WorldTileDefinition } from '@idle-party-rpg/shared';
import {
  dungeonEntryProblems,
  dungeonFactorProblems,
  dungeonRoguelikeProblems,
  dungeonRecordProblems,
  encounterGridProblems,
  henchmanDamageTypeProblems,
  itemElementResistProblems,
  monsterDamageTypeProblems,
  monsterScalingProblems,
  setElementResistProblems,
  zoneProblems,
  WORLD_GATE_SHAPE_ERROR,
} from '../admin/contentChecks.js';
import { findEmoteIssues } from './EmoteContent.js';
import type { ContentSection } from './ContentSections.js';
import { findBossIssues } from './BossContent.js';
import { findSeasonIssues } from './SeasonContent.js';
import { findArenaIssues } from './ArenaContent.js';
import { findFactionIssues } from './FactionContent.js';
import { findHomePlanIssues, unknownHomePlans } from './HomeContent.js';
import { findCutsceneIssues } from './CutsceneContent.js';
import { findLoreIssues } from './LoreContent.js';
import { keepsRoomReward, unfixableTables } from './BrokenLinks.js';
import { sceneryProblems } from './SceneryChecks.js';
import { harvestInfo } from './HarvestContent.js';
import { withoutUnknownTypes } from './SceneryLinks.js';
import { withoutUnknownLookTypes } from './TileLookLinks.js';
import type { ContentSnapshot } from './VersionStore.js';

const PUBLISH_PROBLEMS_SHOWN = 5;
const MAX_ISSUES = 1000;
const MAX_MISSING_STEPS_SHOWN = 5;

/** The admin-facing reason a draft with content problems can't be published. */
export function formatPublishRefusal(problems: readonly string[]): string {
  const shown = problems.slice(0, PUBLISH_PROBLEMS_SHOWN).join(' ');
  const hidden = problems.length - PUBLISH_PROBLEMS_SHOWN;
  const more = hidden > 0 ? ` (+${hidden} more)` : '';
  return `Can't publish: the draft has ${problems.length} problem(s). ${shown}${more}`;
}

/** One finding, and the entry it is about. */
export interface ContentIssue {
  type: ContentSection;
  id: string;
  message: string;
  /** `removeBrokenLinks` clears it, by dropping a link that leads nowhere. */
  fixable: boolean;
}

/** Findings about the entry last named with `about`. */
class IssueList {
  readonly found: ContentIssue[] = [];
  private type: ContentSection = 'world';
  private id = '';

  about(type: ContentSection, id: string): void {
    this.type = type;
    this.id = id;
  }

  push(...messages: string[]): void {
    for (const message of messages) this.add(message, false);
  }

  brokenLink(message: string, fixable = true): void {
    this.add(message, fixable);
  }

  private add(message: string, fixable: boolean): void {
    if (this.found.length > MAX_ISSUES) return;
    if (this.found.length === MAX_ISSUES) {
      this.found.push({ type: 'world', id: 'world', message: `Only the first ${MAX_ISSUES} problems are listed. Fix these to see the rest.`, fixable: false });
      return;
    }
    this.found.push({ type: this.type, id: this.id, message, fixable });
  }
}

function isCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isStackSize(value: unknown, min = 1): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= MAX_STACK;
}

function rewardQuantityProblems({ minQty, maxQty }: DungeonReward): string[] {
  const problems: string[] = [];
  if (minQty !== undefined && !isStackSize(minQty, 0)) problems.push(`minQty must be a whole number from 0 to ${MAX_STACK}.`);
  if (maxQty !== undefined && !isStackSize(maxQty)) problems.push(`maxQty must be a whole number from 1 to ${MAX_STACK}.`);
  return problems;
}

/** Checks only the fields staged quests, hunts, clears, open steps and party rules added. */
function objectiveShapeProblems(obj: QuestObjective): string[] {
  const problems: string[] = [];
  if (obj.stage !== undefined && !isCount(obj.stage)) problems.push('stage must be a whole number of 1 or more.');
  if (obj.kind === 'open' && !isQuestScreen(obj.screen)) problems.push(`screen must be one of ${QUEST_SCREENS.join(', ')}.`);
  if ((obj.kind === 'hunt' || obj.kind === 'clear') && !isCount(obj.count)) problems.push('count must be a whole number of 1 or more.');
  if (obj.kind === 'hunt') {
    if (obj.tier !== undefined && !MONSTER_TIERS.includes(obj.tier)) problems.push(`tier must be one of ${MONSTER_TIERS.join(', ')}.`);
    if (!obj.monsterIds?.length && obj.tier === undefined && obj.zoneId === undefined) problems.push('needs monsterIds, tier or zoneId.');
  }
  const minPlayers = obj.kind === 'kill' || obj.kind === 'hunt' ? obj.party?.minPlayers : undefined;
  if (minPlayers !== undefined && (!isCount(minPlayers) || minPlayers > MAX_PARTY_SIZE)) {
    problems.push(`party.minPlayers must be a whole number from 1 to ${MAX_PARTY_SIZE}.`);
  }
  return problems;
}

function questStageProblems(quest: QuestDefinition): string[] {
  const problems: string[] = [];
  const steps = questStageCount(quest);
  const used = new Set(quest.objectives.map(objectiveStage));
  for (let step = 1; steps > 1 && step <= steps && problems.length < MAX_MISSING_STEPS_SHOWN; step++) {
    if (!used.has(step)) problems.push(`has no objective for step ${step} of ${steps}; number stages 1, 2, 3 without gaps.`);
  }
  if ((quest.stageTexts?.length ?? 0) > steps) problems.push(`has ${quest.stageTexts?.length} stageTexts for ${steps} step(s).`);
  return problems;
}

/** For each quest, the quest with the highest level among it and everything it needs. */
function highestLevelNeeded(quests: readonly QuestDefinition[]): ReadonlyMap<string, QuestDefinition> {
  const neededBy = new Map<string, QuestDefinition[]>();
  for (const quest of quests) {
    for (const preId of quest.prerequisiteQuestIds ?? []) {
      const dependents = neededBy.get(preId);
      if (dependents) dependents.push(quest);
      else neededBy.set(preId, [quest]);
    }
  }
  const highest = new Map<string, QuestDefinition>();
  for (const source of [...quests].sort((a, b) => (b.requiredLevel ?? 0) - (a.requiredLevel ?? 0))) {
    if (highest.has(source.id)) continue;
    highest.set(source.id, source);
    const reached = [source];
    for (const quest of reached) {
      for (const dependent of neededBy.get(quest.id) ?? []) {
        if (highest.has(dependent.id)) continue;
        highest.set(dependent.id, source);
        reached.push(dependent);
      }
    }
  }
  return highest;
}

/** A level limit must sit on a quest every player can find and finish before the limit stops them. */
function questLevelCapProblems(
  quest: QuestDefinition,
  highest: ReadonlyMap<string, QuestDefinition>,
  offeredIds: ReadonlySet<string>,
): string[] {
  const cap = quest.levelCap;
  if (cap === undefined) return [];
  if (!isCount(cap) || cap < 2) return ['levelCap must be a whole number of 2 or more.'];
  const problems: string[] = [];
  if ((quest.repeat ?? 'once') !== 'once') problems.push('has a levelCap, so it must be a one-time quest.');
  if (!isMainQuest(quest)) problems.push(`has a levelCap, so its name must start with '${MAIN_QUEST_PREFIX}': players are pointed to it as a main-story quest.`);
  if (!offeredIds.has(quest.id)) problems.push('has a levelCap but no NPC standing in a room offers it.');
  const needed = (quest.requiredLevel ?? 0) > cap ? quest : highest.get(quest.id) ?? quest;
  if ((needed.requiredLevel ?? 0) > cap) {
    const which = needed === quest ? 'requires' : `needs quest '${needed.id}', which requires`;
    problems.push(`has levelCap ${cap} but ${which} level ${needed.requiredLevel}: a player stopped at ${cap} could never finish it.`);
  }
  return problems;
}

function tutorialEndProblems(quest: QuestDefinition, offeredIds: ReadonlySet<string>, otherId: string | undefined): string[] {
  if (quest.endsTutorial === undefined) return [];
  if (quest.endsTutorial !== true) return ['endsTutorial must be true, or left out.'];
  const problems: string[] = [];
  if ((quest.repeat ?? 'once') !== 'once') problems.push('has endsTutorial, so it must be a one-time quest.');
  if (!offeredIds.has(quest.id)) problems.push('has endsTutorial but no NPC standing in a room offers it.');
  if (otherId !== undefined) problems.push(`has endsTutorial, but so does quest '${otherId}': only one quest can end the tutorial.`);
  return problems;
}

function statusResistProblems(bonuses: StatusResistBonuses | undefined): string[] {
  const problems: string[] = [];
  for (const field of STATUS_RESIST_FIELDS) {
    const value = bonuses?.[field];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || value < 0 || value > MAX_STATUS_RESIST_PERCENT) {
      problems.push(`${field} must be a whole number from 0 to ${MAX_STATUS_RESIST_PERCENT}.`);
    }
  }
  return problems;
}

function salvageProblems(item: ItemDefinition, itemIds: ReadonlySet<string>): string[] {
  if (item.salvage === undefined) return [];
  if (!Array.isArray(item.salvage)) return ['salvage must be a list.'];
  const problems: string[] = [];
  item.salvage.forEach((entry, index) => {
    if (!itemIds.has(entry.itemId)) problems.push(`salvage references unknown item '${entry.itemId}' (index ${index}).`);
    if (entry.itemId === item.id) problems.push(`salvage can't give the item itself (index ${index}).`);
    if (!Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > MAX_STACK) {
      problems.push(`salvage quantity must be a whole number from 1 to ${MAX_STACK} (index ${index}).`);
    }
    if (entry.chance !== undefined && !(typeof entry.chance === 'number' && entry.chance > 0 && entry.chance <= 1)) {
      problems.push(`salvage chance must be above 0 and at most 1 (index ${index}).`);
    }
  });
  return problems;
}

/** Why a scroll or quest can't teach this recipe, or null. */
function taughtRecipeProblem(recipeId: string, recipes: ReadonlyMap<string, RecipeDefinition>): string | null {
  const recipe = recipes.get(recipeId);
  if (!recipe) return `references unknown recipe '${recipeId}'.`;
  return recipe.mustLearn ? null : `teaches recipe '${recipeId}', which nobody has to learn; set mustLearn on it.`;
}

/**
 * Run every referential-integrity check against a draft's content snapshot.
 * Collects every problem found (no early return) so an AI-authored batch of
 * content gets a complete report before a human ever reviews it.
 */
export function findContentProblems(snapshot: ContentSnapshot): string[] {
  return findContentIssues(snapshot).map(issue => issue.message);
}

/** `findContentProblems` with the entry each problem is about. */
export function findContentIssues(snapshot: ContentSnapshot): ContentIssue[] {
  const problems = new IssueList();
  const stuckTables = unfixableTables(snapshot);

  const monsterIds = new Set(snapshot.monsters.map(m => m.id));
  const itemIds = new Set(snapshot.items.map(i => i.id));
  const runeIds = new Set(snapshot.items.filter(i => i.rune).map(i => i.id));
  const zoneIds = new Set(snapshot.zones.map(z => z.id));
  const encounterIds = new Set((snapshot.encounters ?? []).map(e => e.id));
  const shopIds = new Set((snapshot.shops ?? []).map(s => s.id));
  const henchmanIds = new Set((snapshot.henchmen ?? []).map(h => h.id));
  const npcIds = new Set((snapshot.npcs ?? []).map(n => n.id));
  const questIds = new Set((snapshot.quests ?? []).map(q => q.id));
  const dungeonIds = new Set((snapshot.dungeons ?? []).map(d => d.id));
  const tileTypes = new Map((snapshot.tileTypes ?? []).map(t => [t.id, t]));
  const tileTypeIds = new Set(tileTypes.keys());
  const skillIds = new Set((snapshot.skills ?? []).map(s => s.id));
  const mapIds = new Set(snapshot.world.maps.map(m => m.id));
  const tileById = new Map(snapshot.world.tiles.map(t => [t.id, t]));

  /** Why nobody can hand in, wear or use up this item; null when they can. */
  const wantedItemProblem = (id: string): string | null => {
    if (!itemIds.has(id)) return `references unknown item '${id}'`;
    return runeIds.has(id) ? `asks for teleport rune '${id}', which nobody can ever have: each crafted copy belongs to one room` : null;
  };

  /** Referential + range checks for a room/transition entry gate. */
  const checkRoomRequirements = (reqs: RoomEntryRequirements | undefined, label: string): void => {
    if (!reqs) return;
    const itemProblem = reqs.requiredItemId ? wantedItemProblem(reqs.requiredItemId) : null;
    if (itemProblem) problems.push(`${label} entryRequirements.requiredItemId ${itemProblem}.`);
    (reqs.requiredQuestIds ?? []).forEach((questId, index) => {
      if (!questIds.has(questId)) {
        problems.push(`${label} entryRequirements.requiredQuestIds references unknown quest '${questId}' (index ${index}).`);
      }
    });
    if (reqs.minLevel !== undefined && (!Number.isFinite(reqs.minLevel) || reqs.minLevel < 1)) {
      problems.push(`${label} entryRequirements.minLevel must be at least 1.`);
    }
    if (reqs.minGuildLevel !== undefined && (!Number.isInteger(reqs.minGuildLevel) || reqs.minGuildLevel < 1)) {
      problems.push(`${label} entryRequirements.minGuildLevel must be a whole number of at least 1.`);
    }
  };

  const checkEffects = (effects: RoomEffectsOverride | undefined, label: string): void => {
    if (effects === undefined || effects === 'none') return;
    const shape = roomEffectProblems(effects);
    problems.push(...shape.map(problem => `${label} ${problem}`));
    if (shape.length > 0) return;
    for (const { target } of effects) {
      if (target.kind !== 'monster_ids') continue;
      for (const id of target.monsterIds) if (!monsterIds.has(id)) problems.push(`${label} effects reference unknown monster '${id}'.`);
    }
  };

  const checkHarvest = (harvest: HarvestOverride | undefined, label: string): void => {
    if (harvest === undefined || harvest === 'none') return;
    const shape = harvestProblems(harvest);
    problems.push(...shape.map(problem => `${label} ${problem}`));
    if (shape.length > 0) return;
    const fixable = harvest.loot.some(entry => itemIds.has(entry.itemId));
    for (const { itemId } of harvest.loot) {
      if (!itemIds.has(itemId)) problems.brokenLink(`${label} harvest gives unknown item '${itemId}'.`, fixable);
    }
  };

  const checkDefendable = (tile: WorldTileDefinition, defendable: DefendableRoom): void => {
    const label = `Room '${tile.name}' (${tile.id})`;
    const shape = defendableProblems(defendable);
    problems.push(...shape.map(problem => `${label} ${problem}`));
    if (!isTileTraversable(tile.type, tileTypes.get(tile.type))) problems.push(`${label} is defendable but can't be walked into.`);
    if (shape.length > 0) return;
    const fixable = keepsRoomReward(defendable, itemIds);
    for (const { itemId } of defendable.items ?? []) {
      if (!itemIds.has(itemId)) problems.brokenLink(`${label} guild reward references unknown item '${itemId}'.`, fixable);
    }
  };

  // --- World events ---
  for (const scenery of snapshot.mapScenery ?? []) {
    problems.about('mapScenery', scenery.id);
    const label = `Scenery of map '${scenery.id}'`;
    if (!mapIds.has(scenery.id)) problems.brokenLink(`${label} is for a map that doesn't exist.`);
    const wrong = sceneryProblems(scenery);
    problems.push(...wrong.map(problem => `${label}: ${problem}`));
    // Deploying a version without tile types keeps the live ones.
    if (wrong.length > 0 || tileTypes.size === 0) continue;
    for (const { path, type } of withoutUnknownTypes(scenery, tileTypeIds).unknown) {
      problems.brokenLink(`${label}: ${path} references unknown tile type '${type}'.`);
    }
  }

  for (const event of snapshot.worldEvents ?? []) {
    problems.about('worldEvents', event.id);
    problems.push(...worldEventProblems(event).map(problem => `World event '${event.id}' ${problem}`));
  }

  // --- Themes ---
  const themes = snapshot.themes ?? [];
  themes.forEach((theme, index) => {
    const id = String(theme?.id ?? `#${index}`);
    problems.about('themes', id);
    problems.push(...themeProblems(theme).map(problem => `Theme '${id}': ${problem}`));
  });
  const tooManyThemes = themeCountProblem(themes.length);
  if (tooManyThemes) problems.push(tooManyThemes);

  // --- Cosmetics ---
  const cosmetics = snapshot.cosmetics ?? [];
  cosmetics.forEach((cosmetic, index) => {
    const id = String(cosmetic?.id ?? `#${index}`);
    problems.about('cosmetics', id);
    problems.push(...cosmeticProblems(cosmetic).map(problem => `Cosmetic '${id}': ${problem}`));
  });
  const tooManyCosmetics = cosmeticCountProblem(cosmetics.length);
  if (tooManyCosmetics) problems.push(tooManyCosmetics);

  // --- Seasons ---
  for (const { id, message, fixable } of findSeasonIssues(snapshot)) {
    problems.about('seasons', id);
    if (fixable) problems.brokenLink(message);
    else problems.push(message);
  }

  // --- Arenas ---
  for (const { id, message, fixable } of findArenaIssues(snapshot)) {
    problems.about('arenas', id);
    if (fixable) problems.brokenLink(message);
    else problems.push(message);
  }

  // --- Factions, and the monsters, quests and shops that name them ---
  for (const { type, id, message, fixable } of findFactionIssues(snapshot)) {
    problems.about(type, id);
    if (fixable) problems.brokenLink(message);
    else problems.push(message);
  }

  // --- Home plans ---
  for (const { id, message } of findHomePlanIssues(snapshot.homePlans)) {
    problems.about('homePlans', id);
    problems.push(message);
  }

  // --- Emotes ---
  for (const { id, message } of findEmoteIssues(snapshot.emotes ?? [])) {
    problems.about('emotes', id);
    problems.push(message);
  }

  // --- Cutscenes ---
  for (const { id, message } of findCutsceneIssues(snapshot)) {
    problems.about('cutscenes', id);
    problems.push(message);
  }

  // --- Lore ---
  for (const { id, message } of findLoreIssues(snapshot)) {
    problems.about('lore', id);
    problems.push(message);
  }

  // --- Timed bosses ---
  for (const { id, message, fixable } of findBossIssues(snapshot)) {
    problems.about('bossSchedules', id);
    if (fixable) problems.brokenLink(message);
    else problems.push(message);
  }

  // --- Zones ---
  for (const zone of snapshot.zones) {
    problems.about('zones', zone.id);
    problems.push(...zoneProblems(zone));
    if (!Array.isArray(zone.encounterTable)) problems.push(`Zone '${zone.id}' has no encounterTable.`);
    (zone.encounterTable ?? []).forEach((entry, index) => {
      if (!encounterIds.has(entry.encounterId)) {
        problems.brokenLink(`Zone '${zone.id}' encounter table references unknown encounter '${entry.encounterId}' (index ${index}).`, !stuckTables.has(zone.encounterTable));
      }
    });
  }

  const homePlanOf = new Map((snapshot.homePlans ?? []).map(plan => [plan?.id, plan]));
  const homePlanIds = new Set(homePlanOf.keys());
  // --- Tiles: encounter table, zone/type/shop/npc/dungeon, entry gates, mapId ---
  for (const tile of snapshot.world.tiles) {
    problems.about('rooms', tile.id);
    (tile.encounterTable ?? []).forEach((entry, index) => {
      if (!encounterIds.has(entry.encounterId)) {
        problems.brokenLink(`Room '${tile.name}' (${tile.id}) encounter table references unknown encounter '${entry.encounterId}' (index ${index}).`, !stuckTables.has(tile.encounterTable!));
      }
    });
    if (!zoneIds.has(tile.zone)) {
      problems.push(`Room '${tile.name}' (${tile.id}) references unknown zone '${tile.zone}'.`);
    }
    if (!tileTypeIds.has(tile.type)) {
      problems.push(`Room '${tile.name}' (${tile.id}) references unknown tile type '${tile.type}'.`);
    }
    if (tile.shopId && !shopIds.has(tile.shopId)) {
      problems.brokenLink(`Room '${tile.name}' (${tile.id}) references unknown shop '${tile.shopId}'.`);
    }
    if (tile.npcId && !npcIds.has(tile.npcId)) {
      problems.brokenLink(`Room '${tile.name}' (${tile.id}) references unknown NPC '${tile.npcId}'.`);
    }
    if (tile.dungeonId && !dungeonIds.has(tile.dungeonId)) {
      problems.brokenLink(`Room '${tile.name}' (${tile.id}) references unknown dungeon '${tile.dungeonId}'.`);
    }
    const gateProblem = tile.requiredItemId ? wantedItemProblem(tile.requiredItemId) : null;
    if (gateProblem) problems.push(`Room '${tile.name}' (${tile.id}) requiredItemId ${gateProblem}.`);
    if (!mapIds.has(tile.mapId)) {
      problems.push(`Room '${tile.name}' (${tile.id}) references unknown map '${tile.mapId}'.`);
    }
    checkRoomRequirements(tile.entryRequirements, `Room '${tile.name}' (${tile.id})`);
    checkEffects(tile.effects, `Room '${tile.name}' (${tile.id})`);
    checkHarvest(tile.harvest, `Room '${tile.name}' (${tile.id})`);
    if (tile.waypoint) {
      if (!isWaypointCost(tile.waypoint.cost)) {
        problems.push(`Room '${tile.name}' (${tile.id}) waypoint cost must be a whole number from 0 to ${MAX_WAYPOINT_COST}.`);
      }
      if (!isTileTraversable(tile.type, tileTypes.get(tile.type))) {
        problems.push(`Room '${tile.name}' (${tile.id}) is a waypoint but can't be walked into.`);
      }
    }
    if (tile.inn) {
      problems.push(...innProblems(tile.inn).map(problem => `Room '${tile.name}' (${tile.id}) ${problem}`));
      if (!isTileTraversable(tile.type, tileTypes.get(tile.type))) {
        problems.push(`Room '${tile.name}' (${tile.id}) is an inn but can't be walked into.`);
      }
    }
    if (tile.worldGate !== undefined) {
      if (tile.worldGate !== true) problems.push(`Room '${tile.name}' (${tile.id}) ${WORLD_GATE_SHAPE_ERROR}`);
      if (!isTileTraversable(tile.type, tileTypes.get(tile.type))) problems.push(`Room '${tile.name}' (${tile.id}) is a world gate but can't be walked into.`);
    }
    if (tile.homePlanIds !== undefined) {
      problems.push(...roomHomePlansProblems(tile.homePlanIds).map(problem => `Room '${tile.name}' (${tile.id}) ${problem}`));
      for (const id of unknownHomePlans(tile, homePlanIds)) problems.brokenLink(`Room '${tile.name}' (${tile.id}) references unknown home plan '${id}'.`);
      if (!isTileTraversable(tile.type, tileTypes.get(tile.type))) problems.push(`Room '${tile.name}' (${tile.id}) has home plans but can't be walked into.`);
      problems.push(...homePlanKindProblems(tile, isGuildHallType(tileTypes.get(tile.type)), id => homePlanOf.get(id)).map(problem => `Room '${tile.name}' (${tile.id}) ${problem}`));
    }
    if (tile.defendable) checkDefendable(tile, tile.defendable);
    if (isGuildHallType(tileTypes.get(tile.type))) {
      problems.push(...guildHallRoomProblems(tile, snapshot.world).map(problem => `Room '${tile.name}' (${tile.id}) ${problem}`));
    }
    (tile.transitions ?? []).forEach((transition, index) => {
      const target = tileById.get(transition.tileId);
      if (!target || target.mapId !== transition.mapId) {
        problems.brokenLink(`Room '${tile.name}' (${tile.id}) transition ${index} targets unknown room '${transition.tileId}' on map '${transition.mapId}'.`);
      }
      checkRoomRequirements(transition.entryRequirements, `Room '${tile.name}' (${tile.id}) transition ${index}`);
    });
  }

  // --- Encounters ---
  for (const encounter of snapshot.encounters ?? []) {
    problems.about('encounters', encounter.id);
    problems.push(...encounterGridProblems(encounter));
    (encounter.monsterPool ?? []).forEach((entry, index) => {
      if (!monsterIds.has(entry.monsterId)) {
        problems.push(`Encounter '${encounter.id}' monster pool references unknown monster '${entry.monsterId}' (index ${index}).`);
      }
    });
    (encounter.placements ?? []).forEach((entry, index) => {
      if (!monsterIds.has(entry.monsterId)) {
        problems.push(`Encounter '${encounter.id}' placements reference unknown monster '${entry.monsterId}' (index ${index}).`);
      }
    });
  }

  // --- Monsters ---
  const minAttackInterval = MIN_MONSTER_ACTION_INTERVAL_MS / 1000;
  for (const monster of snapshot.monsters) {
    problems.about('monsters', monster.id);
    (monster.drops ?? []).forEach((drop, index) => {
      if (!itemIds.has(drop.itemId)) {
        problems.brokenLink(`Monster '${monster.id}' drops reference unknown item '${drop.itemId}' (index ${index}).`);
      }
    });
    if (monster.attackInterval !== undefined && !isNumberAtLeast(monster.attackInterval, minAttackInterval)) {
      problems.push(`Monster '${monster.id}' attackInterval must be a number of seconds, at least ${minAttackInterval} (got ${String(monster.attackInterval)}).`);
    }
    (monster.skills ?? []).forEach((entry, index) => {
      const label = `Monster '${monster.id}' skill ${index}`;
      if (!MONSTER_SKILL_CATALOG[entry.skillId]) {
        problems.push(`${label} references unknown monster skill '${entry.skillId}' (known: ${Object.keys(MONSTER_SKILL_CATALOG).join(', ')}).`);
      }
      if (!isNumberAtLeast(entry.value, 0)) {
        problems.push(`${label} value must be a number, 0 or more (got ${String(entry.value)}).`);
      }
      if (!isNumberAtLeast(entry.cooldown, 0)) {
        problems.push(`${label} cooldown must be a number of seconds, 0 or more (got ${String(entry.cooldown)}).`);
      }
      if (entry.castTime !== undefined && !isNumberAtLeast(entry.castTime, 0)) {
        problems.push(`${label} castTime must be a number of seconds, 0 or more (got ${String(entry.castTime)}).`);
      }
    });
    problems.push(...monsterScalingProblems(monster), ...monsterDamageTypeProblems(monster));
  }

  // --- Skills ---
  for (const skill of snapshot.skills ?? []) {
    problems.about('skills', skill.id);
    for (const error of validateSkillDefinition(migrateLegacySkill(skill))) {
      problems.push(`Skill '${skill.id}': ${error}`);
    }
  }
  const attackByClass = new Map<string, string>();
  for (const skill of snapshot.skills ?? []) {
    problems.about('skills', skill.id);
    if (skill.type !== 'attack') continue;
    const other = attackByClass.get(skill.className);
    if (other) problems.push(`Skill '${skill.id}': ${skill.className} already has an attack skill ('${other}').`);
    else attackByClass.set(skill.className, skill.id);
  }

  // --- Dungeons ---
  for (const dungeon of snapshot.dungeons ?? []) {
    problems.about('dungeons', dungeon.id);
    problems.push(...dungeonFactorProblems(dungeon), ...dungeonEntryProblems(dungeon), ...dungeonRecordProblems(dungeon), ...dungeonRoguelikeProblems(dungeon));
    floorSources(dungeon).forEach((floor, index) => {
      const label = 'floorNumber' in floor
        ? `Dungeon '${dungeon.id}' floor ${index} (floorNumber ${floor.floorNumber})`
        : `Dungeon '${dungeon.id}' roguelike band for floors ${floor.fromFloor} to ${floor.toFloor}`;
      if ('floorNumber' in floor && !Array.isArray(floor.encounterTable)) problems.push(`${label} has no encounterTable.`);
      (floor.encounterTable ?? []).forEach((entry, entryIndex) => {
        if (!encounterIds.has(entry.encounterId)) {
          problems.brokenLink(`${label} encounter table references unknown encounter '${entry.encounterId}' (index ${entryIndex}).`, !stuckTables.has(floor.encounterTable));
        }
      });
      (floor.rewards ?? []).forEach((reward, rewardIndex) => {
        if (!itemIds.has(reward.itemId)) {
          problems.brokenLink(`${label} reward ${rewardIndex} references unknown item '${reward.itemId}'.`);
        }
        for (const problem of rewardQuantityProblems(reward)) problems.push(`${label} reward ${rewardIndex} ${problem}`);
      });
      if ('twists' in floor) for (const twist of floor.twists ?? []) checkEffects(twist.effects, `${label} twist '${twist.name}'`);
    });
    const gateItem = dungeon.entryRequirements?.requiredItemId;
    const gateProblem = gateItem ? wantedItemProblem(gateItem) : null;
    if (gateProblem) problems.push(`Dungeon '${dungeon.id}' entryRequirements.requiredItemId ${gateProblem}.`);
    (dungeon.firstClearRewards ?? []).forEach((reward, index) => {
      if (!itemIds.has(reward.itemId)) {
        problems.brokenLink(`Dungeon '${dungeon.id}' firstClearRewards ${index} references unknown item '${reward.itemId}'.`);
      }
      for (const problem of rewardQuantityProblems(reward)) problems.push(`Dungeon '${dungeon.id}' firstClearRewards ${index} ${problem}`);
    });
  }

  // --- Tile types ---
  for (const tileType of snapshot.tileTypes ?? []) {
    problems.about('tileTypes', tileType.id);
    const gateProblem = tileType.requiredItemId ? wantedItemProblem(tileType.requiredItemId) : null;
    if (gateProblem) problems.push(`Tile type '${tileType.id}' requiredItemId ${gateProblem}.`);
    checkRoomRequirements(tileType.entryRequirements, `Tile type '${tileType.id}'`);
    checkEffects(tileType.effects, `Tile type '${tileType.id}'`);
    checkHarvest(tileType.harvest, `Tile type '${tileType.id}'`);
    problems.push(...guildHallTypeProblems(tileType).map(problem => `Tile type '${tileType.id}' ${problem}`));
    if (tileType.look === undefined) continue;
    const wrong = tileLookProblems(tileType.id, tileType.look);
    problems.push(...wrong.map(problem => `Tile type '${tileType.id}' ${problem}`));
    if (wrong.length > 0) continue;
    for (const { path, type } of withoutUnknownLookTypes(tileType.look, tileTypeIds).unknown) {
      problems.brokenLink(`Tile type '${tileType.id}' ${path} references unknown tile type '${type}'.`);
    }
  }

  // --- Shops ---
  const cosmeticsById = new Map(cosmetics.map(cosmetic => [cosmetic?.id, cosmetic]));
  for (const shop of snapshot.shops ?? []) {
    problems.about('shops', shop.id);
    problems.push(...shopPriceProblems(shop).map(problem => `Shop '${shop.id}' ${problem}`));
    if (Array.isArray(shop.cosmetics)) {
      for (const cosmeticId of shop.cosmetics.map(line => line?.cosmeticId)) {
        const [problem] = shopCosmeticProblems({ ...shop, cosmetics: [{ cosmeticId, price: 1 }] }, id => cosmeticsById.get(id));
        if (problem) problems[cosmeticsById.has(cosmeticId) ? 'push' : 'brokenLink'](`Shop '${shop.id}' ${problem}`);
      }
    }
    shop.inventory.forEach((entry, index) => {
      if (!itemIds.has(entry.itemId)) {
        problems.brokenLink(`Shop '${shop.id}' inventory references unknown item '${entry.itemId}' (index ${index}).`);
      }
    });
    // keep-when-absent: an absent `henchmen` key means unknown, not empty.
    if (snapshot.henchmen !== undefined) {
      (shop.henchmanIds ?? []).forEach((hid, index) => {
        if (!henchmanIds.has(hid)) {
          problems.brokenLink(`Shop '${shop.id}' henchmanIds references unknown henchman '${hid}' (index ${index}).`);
        }
      });
    }
  }

  // --- Zones ---
  for (const { zone, mapIds } of findZonesSpanningMaps(snapshot.world.tiles)) {
    problems.about('zones', zone);
    problems.push(`Zone '${zone}' spans ${mapIds.length} maps (${mapIds.join(', ')}). A zone must belong to exactly one map — split it so each map has its own zone.`);
  }

  // --- Henchmen ---
  for (const henchman of snapshot.henchmen ?? []) {
    problems.about('henchmen', henchman.id);
    problems.push(...henchmanDamageTypeProblems(henchman));
  }
  if (snapshot.skills !== undefined) {
    for (const henchman of snapshot.henchmen ?? []) {
      problems.about('henchmen', henchman.id);
      henchman.skillIds.forEach((skillId, index) => {
        if (!skillIds.has(skillId)) {
          problems.push(`Henchman '${henchman.id}' skillIds references unknown skill '${skillId}' (index ${index}).`);
        }
      });
    }
  }

  // --- Recipes ---
  for (const recipe of snapshot.recipes ?? []) {
    problems.about('recipes', recipe.id);
    recipe.ingredients.forEach((ing, index) => {
      const problem = wantedItemProblem(ing.itemId);
      if (problem) problems.push(`Recipe '${recipe.id}' ingredient ${problem} (index ${index}).`);
    });
    if (recipe.result && !itemIds.has(recipe.result.itemId)) {
      problems.push(`Recipe '${recipe.id}' result references unknown item '${recipe.result.itemId}'.`);
    }
    if (!recipe.result && !recipe.enhance) {
      problems.push(`Recipe '${recipe.id}' needs a result item or an enhancement.`);
    }
    if (recipe.result && recipe.enhance) {
      problems.push(`Recipe '${recipe.id}' has both a result item and an enhancement; pick one.`);
    }
    if (recipe.enhance && !ENHANCE_ACTIONS.includes(recipe.enhance.action)) {
      problems.push(`Recipe '${recipe.id}' has an unknown enhancement '${recipe.enhance.action}'.`);
    }
    if (recipe.enhance?.action === 'upgrade') {
      const level = recipe.enhance.toLevel;
      if (!Number.isInteger(level) || (level ?? 0) < 1 || (level ?? 0) > MAX_UPGRADE_LEVEL) {
        problems.push(`Recipe '${recipe.id}' upgrade needs a target level from 1 to ${MAX_UPGRADE_LEVEL}.`);
      }
    }
    for (const material of recipe.enhance?.materials ?? []) {
      if (!ITEM_MATERIALS.includes(material)) problems.push(`Recipe '${recipe.id}' names an unknown material '${material}'.`);
    }
    const stations = recipe.stationTypeIds ?? [];
    const wrongStations = stationProblems(recipe.stationTypeIds);
    problems.push(...wrongStations.map(problem => `Recipe '${recipe.id}' ${problem}`));
    // Deploying a version without tile types keeps the live ones.
    if (wrongStations.length > 0 || tileTypes.size === 0) continue;
    const fixable = stations.some(id => tileTypeIds.has(id));
    for (const id of stations) {
      if (!tileTypeIds.has(id)) problems.brokenLink(`Recipe '${recipe.id}' stationTypeIds references unknown tile type '${id}'.`, fixable);
      else if (!isTileTraversable(id, tileTypes.get(id))) problems.push(`Recipe '${recipe.id}' has to be started in tile type '${id}', which can't be walked into.`);
    }
  }

  // --- Shop services ---
  const recipeById = new Map((snapshot.recipes ?? []).map(r => [r.id, r]));
  for (const shop of snapshot.shops ?? []) {
    problems.about('shops', shop.id);
    (shop.services ?? []).forEach((service, index) => {
      const recipe = recipeById.get(service.recipeId);
      if (!recipe) problems.brokenLink(`Shop '${shop.id}' service ${index} references unknown recipe '${service.recipeId}'.`);
      else if (!recipe.enhance) problems.push(`Shop '${shop.id}' service ${index} needs an enhancement recipe, not '${service.recipeId}'.`);
      if (!(service.price >= 0)) problems.push(`Shop '${shop.id}' service ${index} needs a price of 0 or more.`);
    });
  }

  // --- Quests ---
  for (const quest of snapshot.quests ?? []) {
    problems.about('quests', quest.id);
    quest.objectives.forEach((obj, index) => {
      const collectProblem = obj.kind === 'collect' ? wantedItemProblem(obj.itemId) : null;
      if (collectProblem) {
        problems.push(`Quest '${quest.id}' objective ${index} (collect) ${collectProblem}.`);
      } else if (obj.kind === 'kill' && !monsterIds.has(obj.monsterId)) {
        problems.push(`Quest '${quest.id}' objective ${index} (kill) references unknown monster '${obj.monsterId}'.`);
      } else if (obj.kind === 'visit' && !tileById.has(obj.tileId)) {
        problems.push(`Quest '${quest.id}' objective ${index} (visit) references unknown room '${obj.tileId}'.`);
      } else if (obj.kind === 'clear' && !dungeonIds.has(obj.dungeonId)) {
        problems.push(`Quest '${quest.id}' objective ${index} (clear) references unknown dungeon '${obj.dungeonId}'.`);
      } else if (obj.kind === 'hunt') {
        for (const monsterId of obj.monsterIds ?? []) {
          if (!monsterIds.has(monsterId)) problems.push(`Quest '${quest.id}' objective ${index} (hunt) references unknown monster '${monsterId}'.`);
        }
        if (obj.zoneId !== undefined && !zoneIds.has(obj.zoneId)) {
          problems.push(`Quest '${quest.id}' objective ${index} (hunt) references unknown zone '${obj.zoneId}'.`);
        }
      }
      for (const problem of objectiveShapeProblems(obj)) problems.push(`Quest '${quest.id}' objective ${index} (${obj.kind}) ${problem}`);
    });
    for (const problem of questStageProblems(quest)) problems.push(`Quest '${quest.id}' ${problem}`);
    quest.rewards.forEach((reward, index) => {
      if (reward.kind === 'item' && !itemIds.has(reward.itemId)) {
        problems.push(`Quest '${quest.id}' reward ${index} (item) references unknown item '${reward.itemId}'.`);
      }
      if (reward.kind === 'item' && !isStackSize(reward.quantity)) {
        problems.push(`Quest '${quest.id}' reward ${index} (item) quantity must be a whole number from 1 to ${MAX_STACK}.`);
      }
      if (reward.kind === 'recipe') {
        const problem = taughtRecipeProblem(reward.recipeId, recipeById);
        if (problem) problems.push(`Quest '${quest.id}' reward ${index} (recipe) ${problem}`);
      }
    });
  }

  // --- NPCs ---
  for (const npc of snapshot.npcs ?? []) {
    problems.about('npcs', npc.id);
    (npc.questIds ?? []).forEach((qid, index) => {
      if (!questIds.has(qid)) {
        problems.brokenLink(`NPC '${npc.id}' questIds references unknown quest '${qid}' (index ${index}).`);
      }
    });
  }

  // --- Quest prerequisites + cycle detection ---
  for (const quest of snapshot.quests ?? []) {
    problems.about('quests', quest.id);
    (quest.prerequisiteQuestIds ?? []).forEach((preId, index) => {
      if (!questIds.has(preId)) {
        problems.push(`Quest '${quest.id}' prerequisiteQuestIds references unknown quest '${preId}' (index ${index}).`);
      }
    });
  }
  const placedNpcIds = new Set((snapshot.world?.tiles ?? []).map(tile => tile.npcId));
  const offeredIds = new Set((snapshot.npcs ?? []).filter(npc => placedNpcIds.has(npc.id)).flatMap(npc => npc.questIds ?? []));
  const highest = highestLevelNeeded(snapshot.quests ?? []);
  const tutorialEndId = (snapshot.quests ?? []).find(quest => quest.endsTutorial === true)?.id;
  for (const quest of snapshot.quests ?? []) {
    problems.about('quests', quest.id);
    for (const problem of questLevelCapProblems(quest, highest, offeredIds)) problems.push(`Quest '${quest.id}' ${problem}`);
    for (const problem of tutorialEndProblems(quest, offeredIds, tutorialEndId === quest.id ? undefined : tutorialEndId)) problems.push(`Quest '${quest.id}' ${problem}`);
  }
  for (const cycle of findQuestCycles(snapshot.quests ?? [])) {
    problems.about('quests', cycle[0]);
    problems.push(`Quest '${cycle[0]}' has a circular prerequisite chain: ${cycle.join(' -> ')}.`);
  }

  // --- Sets ---
  for (const rawSet of snapshot.sets ?? []) {
    const set = migrateLegacySet(rawSet);
    problems.about('sets', set.id);
    set.itemIds.forEach((itemId, index) => {
      if (!itemIds.has(itemId)) {
        problems.push(`Set '${set.id}' itemIds references unknown item '${itemId}' (index ${index}).`);
      }
    });
    problems.push(...setElementResistProblems(set), ...setLooksProblems(rawSet));
    set.breakpoints.forEach((bp, bpIndex) => {
      for (const problem of statusResistProblems(bp.bonuses)) problems.push(`Set '${set.id}' breakpoint ${bpIndex} ${problem}`);
      (bp.bonuses.grantedSkillIds ?? []).forEach((skillId, skillIndex) => {
        if (!skillIds.has(skillId)) {
          problems.brokenLink(`Set '${set.id}' breakpoint ${bpIndex} (piecesRequired ${bp.piecesRequired}) grantedSkillIds references unknown skill '${skillId}' (index ${skillIndex}).`, snapshot.skills !== undefined);
        }
      });
    });
  }

  // --- Items ---
  for (const item of snapshot.items) {
    problems.about('items', item.id);
    (item.grantedSkillIds ?? []).forEach((skillId, index) => {
      if (!skillIds.has(skillId)) {
        problems.brokenLink(`Item '${item.id}' grantedSkillIds references unknown skill '${skillId}' (index ${index}).`, snapshot.skills !== undefined);
      }
    });
    const reserved = RESERVED_ITEM_ID_CHARS.find(ch => item.id.includes(ch));
    if (reserved) problems.push(`Item id '${item.id}' can't contain '${reserved}'; it marks upgraded and socketed copies.`);
    if (item.material && !ITEM_MATERIALS.includes(item.material)) {
      problems.push(`Item '${item.id}' has an unknown material '${item.material}'.`);
    }
    if (item.potion && item.elixir) problems.push(`Item '${item.id}' can't be both a combat potion and an elixir.`);
    problems.push(...itemElementResistProblems(item));
    for (const problem of statusResistProblems(item)) problems.push(`Item '${item.id}' ${problem}`);
    for (const problem of statusResistProblems(item.elixir?.bonuses)) problems.push(`Item '${item.id}' elixir ${problem}`);
    for (const problem of rewardPercentProblems(item.elixir?.bonuses, MAX_BOOSTER_REWARD_PERCENT)) problems.push(`Item '${item.id}' elixir ${problem}`);
    for (const problem of salvageProblems(item, itemIds)) problems.push(`Item '${item.id}' ${problem}`);
    if (item.teachesRecipeId !== undefined) {
      const problem = taughtRecipeProblem(item.teachesRecipeId, recipeById);
      if (problem) problems.push(`Item '${item.id}' teachesRecipeId ${problem}`);
    }
    const uses = [item.potion, item.elixir, item.teachesRecipeId, item.portal].filter(Boolean).length;
    if (uses > 1 && !(item.potion && item.elixir && uses === 2)) problems.push(`Item '${item.id}' can have only one use: a potion, an elixir, a recipe scroll or a town portal.`);
    for (const problem of [...runeProblems(item), ...combatScrollProblems(item), ...furnishingProblems(item)]) problems.push(`Item '${item.id}' ${problem}`);
    if (item.equipSlot && (item.teachesRecipeId || item.portal)) problems.push(`Item '${item.id}' can't be both gear and a scroll.`);
  }

  // --- Guild war settings ---
  problems.about('guildWar', 'guildWar');
  const guildRooms = snapshot.world.tiles.filter(tile => tile.defendable).length;
  if (guildRooms > MAX_GUILD_ROOMS) problems.push(`There are ${guildRooms} guild rooms, and the most is ${MAX_GUILD_ROOMS}.`);
  problems.push(...guildWarProblems(snapshot.world.guildWar).map(problem => `Guild war settings: ${problem}`));

  // --- Game rules ---
  for (const { section, message } of gameRulesIssues(snapshot.gameRules)) {
    problems.about('gameRules', section);
    problems.push(message);
  }

  // --- World start tiles ---
  problems.about('world', 'world');
  const placeOf = (mapId: string, { col, row }: { col: number; row: number }) => `${mapId}:${col},${row}`;
  const places = new Set(snapshot.world.tiles.map(tile => placeOf(tile.mapId, tile)));
  if (!places.has(placeOf(snapshot.world.defaultMapId, snapshot.world.startTile))) {
    problems.push(
      `World start tile (${snapshot.world.startTile.col}, ${snapshot.world.startTile.row}) on default map '${snapshot.world.defaultMapId}' does not resolve to any room.`,
    );
  }
  for (const map of snapshot.world.maps) {
    problems.about('maps', map.id);
    if (!places.has(placeOf(map.id, map.startTile))) {
      problems.push(`Map '${map.id}' start tile (${map.startTile.col}, ${map.startTile.row}) does not resolve to any room.`);
    }
    const placement = mapPlacementProblem(map, snapshot.world.maps);
    if (placement) problems.push(placement);
  }

  return problems.found;
}

const MAX_LISTED_IDS = 20;

/** Advisory findings that don't block publishing (unauthored levels, tier hints). */
export function findContentInfo(snapshot: ContentSnapshot): string[] {
  const info: string[] = [];
  const unleveled = snapshot.monsters.filter(m => !m.passive && !isAuthoredMonsterLevel(m.level)).map(m => m.id);
  if (unleveled.length > 0) {
    const listed = unleveled.slice(0, MAX_LISTED_IDS).join(', ');
    const more = unleveled.length > MAX_LISTED_IDS ? `, … (+${unleveled.length - MAX_LISTED_IDS} more)` : '';
    info.push(`No level scaling for ${unleveled.length} monster${unleveled.length === 1 ? '' : 's'} with no level set: ${listed}${more}. Set a level (1–200) to make a monster scale against player levels.`);
  }
  for (const monster of snapshot.monsters) {
    if (monster.tier !== undefined) continue;
    const suggested = suggestTierFromHp(monster);
    if (suggested !== 'trash') {
      info.push(`Monster '${monster.id}' has no tier, but its HP is in the '${suggested}' range for its damage — consider tier '${suggested}' (tiers are never set automatically).`);
    }
  }
  info.push(...waypointInfo(snapshot), ...harvestInfo(snapshot));
  return info;
}

function isNumberAtLeast(value: unknown, min: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min;
}

function waypointInfo(snapshot: ContentSnapshot): string[] {
  const { world } = snapshot;
  const waypoints = world.tiles.filter(t => t.waypoint);
  if (waypoints.length === 0) return [];
  const info: string[] = [];
  if (waypoints.length === 1) info.push(`Room '${waypoints[0].name}' is the only waypoint. Players need at least two to travel between.`);

  const types = new Map((snapshot.tileTypes ?? []).map(t => [t.id, t]));
  const index = buildRouteIndex(world.tiles.map(t => ({ ...t, traversable: isTileTraversable(t.type, types.get(t.type)) })));
  const start = world.tiles.find(t => t.mapId === world.defaultMapId && t.col === world.startTile.col && t.row === world.startTile.row);
  const startArea = start && index.areaOf(start.id);
  if (startArea === undefined) return info;
  const reached = new Set([startArea]);
  for (const area of reached) {
    for (const door of index.doorsOfArea(area)) reached.add(index.areaOf(door.toTileId)!);
  }
  for (const room of waypoints) {
    const area = index.areaOf(room.id);
    if (area !== undefined && !reached.has(area)) info.push(`Waypoint '${room.name}' (${room.id}) can't be reached from the start room, so nobody can find it.`);
  }
  return info;
}

/**
 * Walks every quest's prerequisites once and returns each circle found, as `a, b, a`. A circle that shares a quest with
 * another may show only once that one is fixed. No recursion: a chain can be thousands of quests long.
 */
function findQuestCycles(quests: readonly QuestDefinition[]): string[][] {
  const needs = new Map(quests.map(q => [q.id, q.prerequisiteQuestIds ?? []]));
  const done = new Set<string>();
  const cycles: string[][] = [];
  for (const { id: startId } of quests) {
    if (done.has(startId)) continue;
    const path = [{ id: startId, next: 0 }];
    const onPath = new Set([startId]);
    while (path.length > 0) {
      const step = path[path.length - 1];
      const preId = needs.get(step.id)![step.next++];
      if (preId === undefined) {
        path.pop();
        onPath.delete(step.id);
        done.add(step.id);
      } else if (onPath.has(preId)) {
        const ids = path.map(({ id }) => id);
        cycles.push([...ids.slice(ids.indexOf(preId)), preId]);
        for (const id of ids) done.add(id);
        break;
      } else if (needs.has(preId) && !done.has(preId)) {
        path.push({ id: preId, next: 0 });
        onPath.add(preId);
      }
    }
  }
  return cycles;
}
