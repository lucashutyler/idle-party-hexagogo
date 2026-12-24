import crypto from 'crypto';
import { isDeepStrictEqual } from 'node:util';
import { furnishingProblems, homePlanCountProblem, homePlanProblems, roomHomePlansProblems, changeGameRules, changeGuildWarSettings, changedMap, defendableProblems, guildLevelsProblems, innProblems, mapsWithout, roomRewarding, shopPriceProblems } from '@idle-party-rpg/shared';
import type { RoguelikeBoon } from '@idle-party-rpg/shared';
import { WORLD_GATE_SHAPE_ERROR, dungeonRoguelikeProblems } from '../admin/contentChecks.js';
import type { VersionStore, ContentSnapshot } from './VersionStore.js';
import type { ContentStore } from './ContentStore.js';
import type {
  MonsterDefinition,
  ItemDefinition,
  ZoneDefinition,
  EncounterDefinition,
  SetDefinition,
  ShopDefinition,
  TileTypeDefinition,
  RecipeDefinition,
  NpcDefinition,
  QuestDefinition,
  DungeonDefinition,
  HenchmanDefinition,
  SkillDefinition,
  SkillSlot,
  DesignNote,
  BossSchedule,
  SeasonDefinition,
  ArenaDefinition,
  FactionDefinition,
  HomePlanDefinition,
  WorldEventDefinition,
  MapSceneryDefinition,
  SceneryFeature,
  SceneryStyle,
  CutsceneDefinition,
  CutsceneStep,
  LoreDefinition,
  ThemeDefinition,
  CosmeticDefinition,
  EmoteDefinition,
  GameRules,
  WorldTileDefinition,
  WorldMapChange,
  WorldEdit,
  WorldEditConflict,
} from '@idle-party-rpg/shared';
import { arenaCountProblem, arenaProblems, factionCountProblem, factionProblems, monsterReputationProblems, seasonCountProblem, seasonProblems, cosmeticCountProblem, cosmeticProblems, shopCosmeticProblems } from '@idle-party-rpg/shared';
import { bossCountProblem, bossScheduleProblems, setLooksProblems, combatScrollProblems, runeProblems, stationProblems, themeCountProblem, themeProblems, loreCountProblem, loreProblems, cutsceneCountProblem, cutsceneProblems, cutsceneTriggers, nextCutsceneStepId, withCutsceneStepIds, roomEffectProblems, tileLookProblems, guildHallTypeProblems, harvestProblems, worldEventProblems, mapSceneryProblems, withFeatureIds, applyWorldEdit, isEmptyWorldEdit, migrateLegacySet, migrateLegacySkill, findSetConflicts, zoneMapConflict, validateSkillDefinition, attackSkillsReplacedBySeed, SEED_TILE_TYPES, SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES } from '@idle-party-rpg/shared';
import { mergeZonesInSnapshot } from './ZoneMerge.js';
import { recipeNeedsType } from './RecipeStations.js';
import { findRecipeTeacher } from './RecipeTeachers.js';
import { deletedCosmeticProblem, soldCosmeticProblem } from './CosmeticShops.js';
import { deletedPrizeProblem, givenCosmeticProblem } from './SeasonContent.js';
import { deletedArenaPrizeProblem, deletedArenaProblem, wonCosmeticProblem } from './ArenaContent.js';
import { deletedFactionProblem, deletedFactionTitleProblem, factionTitleProblem, questReputationProblems } from './FactionContent.js';
import { emoteEntryProblems, emoteRefusal } from './EmoteContent.js';
import { bossSchedulesOf, cutscenesOf, liveContentOf, loreOf, mapSceneryOf } from './LiveContent.js';
import { removeBrokenLinks } from './BrokenLinks.js';
import type { ContentSection } from './ContentSections.js';
import { checkSceneryAhead } from './SceneryChecks.js';
import { addFeature, changeFeature, removeFeature, setTypeStyle } from './SceneryEdits.js';
import type { FeatureChange } from './SceneryEdits.js';
import { deletedHomePlanProblem } from './HomeContent.js';
import { bossInRoom, bossRewarding, bossWithEncounter } from './BossContent.js';
import { dungeonNeedsEncounter } from './DungeonContent.js';
import { findHarvestOf } from './HarvestContent.js';
import { sceneryNeedsType, sceneryOfMaps } from './SceneryLinks.js';
import { lookNeedsType } from './TileLookLinks.js';
import type { MergeZonesInput, MergeZonesSummary } from './ZoneMerge.js';
import { planTextReplace, REPLACE_TEXT_MIN_FIND_LENGTH } from './TextReplace.js';
import type { ReplaceTextType, TextChange } from './TextReplace.js';

/** Content types editable through the generic (MCP) draft-write surface. Single source of truth — derive z.enum(...) lists from this array, don't hand-copy the literals. */
export const DRAFT_CONTENT_TYPES = [
  'monsters', 'items', 'sets', 'shops', 'henchmen', 'recipes', 'npcs',
  'quests', 'dungeons', 'zones', 'encounters', 'tileTypes',
  'skills', 'designNotes', 'worldEvents', 'bossSchedules', 'mapScenery', 'cutscenes', 'lore', 'themes', 'cosmetics', 'seasons', 'arenas', 'factions', 'homePlans', 'emotes',
] as const;

export type DraftContentType = (typeof DRAFT_CONTENT_TYPES)[number];

export type DraftResult<T> =
  | { success: true; snapshot: ContentSnapshot; entries: T[] }
  | { success: false; status: 404 | 400 | 409; error: string };

export type DraftWorldResult =
  | { success: true; world: ContentSnapshot['world'] }
  | { success: false; status: 404 | 400; error: string };

export type DraftWorldEditResult =
  | { success: true; world: ContentSnapshot['world']; applied: WorldEdit; skipped: number }
  | { success: false; status: 409; error: string; conflicts: WorldEditConflict[]; world: ContentSnapshot['world'] }
  | DraftLoadFailure;

export type DraftSkillSlotsResult =
  | { success: true; skillSlotSchedules: { className: string; slots: SkillSlot[] }[] }
  | { success: false; status: 404 | 400; error: string };

type DraftLoadFailure = { success: false; status: 404 | 400; error: string };

export type DraftSceneryResult = { success: true; scenery: MapSceneryDefinition } | DraftLoadFailure;

export type DraftGameRulesResult = { success: true; gameRules: GameRules } | DraftLoadFailure;

export type DraftBrokenLinksResult = { success: true; removed: number } | DraftLoadFailure;

export type DraftMergeZonesResult = ({ success: true } & MergeZonesSummary) | DraftLoadFailure;

export type DraftCutsceneResult = { success: true; scene: CutsceneDefinition } | DraftLoadFailure;

/** Fields to change on a scene; one left out stays. A null `repeat` makes it play once. */
export interface CutsceneChange {
  name?: unknown;
  triggers?: unknown;
  repeat?: unknown;
  cast?: unknown;
}

export interface ReplaceTextInput {
  find: string;
  replace: string;
  types: readonly ReplaceTextType[];
  dryRun: boolean;
}

export type DraftReplaceTextResult =
  | { success: true; totalMatches: number; changes: TextChange[]; applied: boolean }
  | DraftLoadFailure;

type DraftSeedSkillsResult =
  | { success: true; skills: SkillDefinition[]; skillSlotSchedules: { className: string; slots: SkillSlot[] }[] }
  | DraftLoadFailure;

const draftWriteQueues = new WeakMap<VersionStore, Map<string, Promise<void>>>();

/** Serializes draft writes per version id across every `DraftEditor` sharing a `VersionStore`. */
export function withDraftWriteLock<R>(versions: VersionStore, versionId: string, task: () => Promise<R>): Promise<R> {
  let queues = draftWriteQueues.get(versions);
  if (!queues) {
    queues = new Map();
    draftWriteQueues.set(versions, queues);
  }
  const run = (queues.get(versionId) ?? Promise.resolve()).then(task);
  const tail = run.then(() => undefined, () => undefined);
  queues.set(versionId, tail);
  void tail.then(() => {
    if (queues.get(versionId) === tail) queues.delete(versionId);
  });
  return run;
}

/**
 * Build a `Record<id, entry>` from an array — the shape every admin route responds with.
 * Uses a null-prototype object so a caller-supplied id of "__proto__" (or "constructor"/
 * "prototype") becomes an ordinary own key instead of silently reassigning the object's
 * prototype (which would make the entry invisible to Object.keys/JSON.stringify).
 */
export function toRecord<T extends { id: string }>(arr: T[]): Record<string, T> {
  const record: Record<string, T> = Object.create(null);
  for (const entry of arr) record[entry.id] = entry;
  return record;
}

function noSuchStep(scene: CutsceneDefinition, stepId: string): string {
  return `Cutscene '${scene.id}' has no step '${stepId}'. Its steps: ${scene.steps.map(s => s.id).join(', ')}.`;
}

export type DraftBoonResult = { success: true; boonIds: string[] } | { success: false; status: number; error: string };

function withStepAt(scene: CutsceneDefinition, step: CutsceneStep, afterStepId: string | undefined): string | CutsceneDefinition {
  const steps = [...scene.steps];
  const after = afterStepId ? steps.findIndex(s => s.id === afterStepId) : -1;
  if (afterStepId && after < 0) return noSuchStep(scene, afterStepId);
  steps.splice(afterStepId === undefined ? steps.length : after + 1, 0, step);
  return { ...scene, steps };
}

/**
 * Central place for mutating a DRAFT version's content snapshot. Every admin route's
 * `?versionId=` branch and every MCP write tool go through here so the "load draft →
 * guard → validate → mutate → save" plumbing and the referential-integrity guards live
 * in one place instead of being duplicated per surface (see docs/architecture/mcp.md).
 *
 * Every public method loads the draft once and persists once, holding the draft's write
 * lock (`withDraftWriteLock`) from load to save. Bulk operations
 * (`upsertContentBulk`, `upsertTilesBulk`, `deleteTilesBulk`) load ONCE, apply every
 * entry to the in-memory snapshot, and persist ONCE at the end — a failure partway
 * through aborts without persisting anything (all-or-nothing), rather than the N
 * separate loads/saves a naive per-entry loop would do.
 *
 * Live (non-draft) content edits are unaffected — those still go through `ContentStore`
 * directly from `adminRoutes.ts`.
 */
export class DraftEditor {
  constructor(private versions: VersionStore, private liveContent: () => ContentStore) {}

  // --- Core plumbing ---

  /** Loads a draft snapshot, or an error if the version doesn't exist / isn't a draft. */
  private async loadDraft(versionId: string): Promise<{ snapshot: ContentSnapshot } | { error: string; status: 404 | 400 }> {
    const version = this.versions.get(versionId);
    if (!version) return { error: 'Version not found.', status: 404 };
    if (version.status !== 'draft') return { error: 'Only drafts can be edited.', status: 400 };
    const snapshot = await this.versions.loadSnapshot(versionId);
    return { snapshot };
  }

  /** Runs one load → mutate → save with the draft's write lock held. Every mutating method goes through here. */
  private editDraft<R>(versionId: string, edit: (snapshot: ContentSnapshot) => Promise<R>): Promise<R | DraftLoadFailure> {
    return withDraftWriteLock(this.versions, versionId, async () => {
      const draft = await this.loadDraft(versionId);
      if ('error' in draft) return { success: false, status: draft.status, error: draft.error };
      return edit(draft.snapshot);
    });
  }

  private async persist(versionId: string, snapshot: ContentSnapshot): Promise<void> {
    await this.versions.saveSnapshot(versionId, snapshot);
  }

  /** Drops links that point at nothing, across the draft or from one entry. */
  removeBrokenLinks(versionId: string, only?: { type: ContentSection; id: string }): Promise<DraftBrokenLinksResult> {
    return this.editDraft<DraftBrokenLinksResult>(versionId, async snapshot => {
      await checkSceneryAhead(snapshot.mapScenery);
      const own = snapshot.tileTypes;
      const kept = this.tileTypesOf(snapshot);
      snapshot.tileTypes = structuredClone(kept);
      const ownBosses = snapshot.bossSchedules;
      const bosses = this.bossesFor(snapshot);
      snapshot.bossSchedules = structuredClone(bosses);
      const ownSeasons = snapshot.seasons;
      const seasons = this.seasonsOf(snapshot);
      snapshot.seasons = structuredClone(seasons);
      const ownArenas = snapshot.arenas;
      const arenas = this.arenasOf(snapshot);
      snapshot.arenas = structuredClone(arenas);
      const ownFactions = snapshot.factions;
      const factions = this.factionsOf(snapshot);
      snapshot.factions = structuredClone(factions);
      const ownHomePlans = snapshot.homePlans;
      snapshot.homePlans = this.homePlansOf(snapshot);
      const ownCosmetics = snapshot.cosmetics;
      this.cosmeticsOf(snapshot);
      const removed = removeBrokenLinks(snapshot, only);
      if (!own?.length && isDeepStrictEqual(snapshot.tileTypes, kept)) snapshot.tileTypes = own;
      if (!ownBosses && isDeepStrictEqual(snapshot.bossSchedules, bosses)) delete snapshot.bossSchedules;
      if (!ownSeasons && isDeepStrictEqual(snapshot.seasons, seasons)) delete snapshot.seasons;
      if (!ownArenas && isDeepStrictEqual(snapshot.arenas, arenas)) delete snapshot.arenas;
      if (!ownFactions && isDeepStrictEqual(snapshot.factions, factions)) delete snapshot.factions;
      if (!ownHomePlans) delete snapshot.homePlans;
      if (!ownCosmetics) delete snapshot.cosmetics;
      if (removed > 0) await this.persist(versionId, snapshot);
      return { success: true, removed };
    });
  }

  // --- Monster CRUD ---

  private upsertMonsterCore(snapshot: ContentSnapshot, monster: MonsterDefinition): string | null {
    const problems = monsterReputationProblems(monster.reputation);
    if (problems.length > 0) return `Monster '${monster.id}' ${problems.join(' ')}`;
    const idx = snapshot.monsters.findIndex(m => m.id === monster.id);
    if (idx >= 0) snapshot.monsters[idx] = monster; else snapshot.monsters.push(monster);
    return null;
  }

  upsertMonster(versionId: string, monster: MonsterDefinition): Promise<DraftResult<MonsterDefinition>> {
    return this.editDraft<DraftResult<MonsterDefinition>>(versionId, async snapshot => {
      const err = this.upsertMonsterCore(snapshot, monster);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.monsters };
    });
  }

  // No referential guard on delete — mirrors ContentStore.deleteMonster (nothing in the
  // schema references a monster by id directly; encounters reference via monsterPool,
  // which validate_draft flags rather than blocking deletion outright).
  private deleteMonsterCore(snapshot: ContentSnapshot, id: string): string | null {
    const idx = snapshot.monsters.findIndex(m => m.id === id);
    if (idx < 0) return 'Monster not found.';
    snapshot.monsters.splice(idx, 1);
    return null;
  }

  deleteMonster(versionId: string, id: string): Promise<DraftResult<MonsterDefinition>> {
    return this.editDraft<DraftResult<MonsterDefinition>>(versionId, async snapshot => {
      const err = this.deleteMonsterCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.monsters };
    });
  }

  // --- Item CRUD ---

  private upsertItemCore(snapshot: ContentSnapshot, item: ItemDefinition): string | null {
    const wrongUse = [...runeProblems(item), ...combatScrollProblems(item), ...furnishingProblems(item)];
    if (wrongUse.length > 0) return `Item '${item.id}' ${wrongUse.join(' ')}`;
    const grantedSkillIds = item.grantedSkillIds ?? [];
    if (grantedSkillIds.length > 0) {
      // Snapshots that predate skills have no skills key — materialize live skills into
      // the snapshot (not just for validation) so the draft ships a real catalog on deploy.
      if (snapshot.skills === undefined) {
        snapshot.skills = Object.values(this.liveContent().getAllSkills());
      }
      const draftSkillIds = new Set(snapshot.skills.map(s => s.id));
      const unknownGrants = grantedSkillIds.filter(sid => !draftSkillIds.has(sid));
      if (unknownGrants.length > 0) {
        return `Unknown skill id(s) in grantedSkillIds: ${unknownGrants.join(', ')}`;
      }
    }
    const idx = snapshot.items.findIndex(i => i.id === item.id);
    if (idx >= 0) snapshot.items[idx] = item; else snapshot.items.push(item);
    return null;
  }

  upsertItem(versionId: string, item: ItemDefinition): Promise<DraftResult<ItemDefinition>> {
    return this.editDraft<DraftResult<ItemDefinition>>(versionId, async snapshot => {
      const err = this.upsertItemCore(snapshot, item);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.items };
    });
  }

  private deleteItemCore(snapshot: ContentSnapshot, id: string): string | null {
    const idx = snapshot.items.findIndex(i => i.id === id);
    if (idx < 0) return 'Item not found.';
    const referencingMonster = snapshot.monsters.find(m => m.drops?.some(d => d.itemId === id));
    if (referencingMonster) return `Cannot delete: item is referenced in ${referencingMonster.name}'s drop table.`;
    const salvagedFrom = snapshot.items.find(i => i.id !== id && i.salvage?.some(e => e.itemId === id));
    if (salvagedFrom) return `Cannot delete: ${salvagedFrom.name} is salvaged into this item.`;
    const harvestedFrom = findHarvestOf(id, this.tileTypesOf(snapshot), snapshot.world.tiles);
    if (harvestedFrom) return `Cannot delete: item is harvested from ${harvestedFrom}.`;
    const rewarding = roomRewarding(snapshot.world, id);
    if (rewarding) return `Cannot delete: item is a guild reward of room ${rewarding.name}.`;
    const boss = bossRewarding(this.bossesFor(snapshot), id);
    if (boss) return `Cannot delete: item is a reward of the timed boss "${boss.name}".`;
    snapshot.items.splice(idx, 1);
    return null;
  }

  deleteItem(versionId: string, id: string): Promise<DraftResult<ItemDefinition>> {
    return this.editDraft<DraftResult<ItemDefinition>>(versionId, async snapshot => {
      const err = this.deleteItemCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.items };
    });
  }

  // --- Set CRUD ---

  private upsertSetCore(snapshot: ContentSnapshot, raw: SetDefinition): string | null {
    if (!snapshot.sets) snapshot.sets = [];
    const lookProblems = setLooksProblems(raw);
    if (lookProblems.length > 0) return lookProblems.join(' ');
    const set = migrateLegacySet(raw);

    const setGrantIds: string[] = [];
    for (const bp of set.breakpoints ?? []) {
      for (const sid of bp.bonuses.grantedSkillIds ?? []) {
        if (!setGrantIds.includes(sid)) setGrantIds.push(sid);
      }
    }
    if (setGrantIds.length > 0) {
      if (snapshot.skills === undefined) {
        snapshot.skills = Object.values(this.liveContent().getAllSkills());
      }
      const draftSkillIds = new Set(snapshot.skills.map(s => s.id));
      const unknownGrants = setGrantIds.filter(sid => !draftSkillIds.has(sid));
      if (unknownGrants.length > 0) {
        return `Unknown skill id(s) in grantedSkillIds: ${unknownGrants.join(', ')}`;
      }
    }

    const existingMigrated = snapshot.sets.filter(s => s.id !== set.id).map(s => migrateLegacySet(s));
    const conflictErrors = findSetConflicts(set, existingMigrated);
    if (conflictErrors.length > 0) return conflictErrors.join(' ');

    const idx = snapshot.sets.findIndex(s => s.id === set.id);
    if (idx >= 0) snapshot.sets[idx] = set; else snapshot.sets.push(set);
    return null;
  }

  upsertSet(versionId: string, raw: SetDefinition): Promise<DraftResult<SetDefinition>> {
    return this.editDraft<DraftResult<SetDefinition>>(versionId, async snapshot => {
      const err = this.upsertSetCore(snapshot, raw);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.sets ?? [] };
    });
  }

  // No referential guard on delete — mirrors ContentStore.deleteSet.
  private deleteSetCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.sets) snapshot.sets = [];
    const idx = snapshot.sets.findIndex(s => s.id === id);
    if (idx < 0) return 'Set not found.';
    snapshot.sets.splice(idx, 1);
    return null;
  }

  deleteSet(versionId: string, id: string): Promise<DraftResult<SetDefinition>> {
    return this.editDraft<DraftResult<SetDefinition>>(versionId, async snapshot => {
      const err = this.deleteSetCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.sets ?? [] };
    });
  }

  // --- Shop CRUD ---

  private upsertShopCore(snapshot: ContentSnapshot, shop: ShopDefinition): string | null {
    const problems = shopPriceProblems(shop);
    if (problems.length === 0 && shop.cosmetics) {
      const known = new Map((snapshot.cosmetics ?? Object.values(this.liveContent().getAllCosmetics())).map(c => [c.id, c]));
      problems.push(...shopCosmeticProblems(shop, id => known.get(id)));
    }
    if (problems.length > 0) return `Shop '${shop.id}' ${problems.join(' ')}`;
    if (!snapshot.shops) snapshot.shops = [];
    const idx = snapshot.shops.findIndex(s => s.id === shop.id);
    if (idx >= 0) snapshot.shops[idx] = shop; else snapshot.shops.push(shop);
    return null;
  }

  upsertShop(versionId: string, shop: ShopDefinition): Promise<DraftResult<ShopDefinition>> {
    return this.editDraft<DraftResult<ShopDefinition>>(versionId, async snapshot => {
      const err = this.upsertShopCore(snapshot, shop);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.shops ?? [] };
    });
  }

  private deleteShopCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.shops) snapshot.shops = [];
    const idx = snapshot.shops.findIndex(s => s.id === id);
    if (idx < 0) return 'Shop not found.';
    // Mirrors ContentStore.deleteShop's tile-reference guard.
    const referencingTile = snapshot.world.tiles.find(t => t.shopId === id);
    if (referencingTile) return `Cannot delete: shop is used by room "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).`;
    snapshot.shops.splice(idx, 1);
    return null;
  }

  deleteShop(versionId: string, id: string): Promise<DraftResult<ShopDefinition>> {
    return this.editDraft<DraftResult<ShopDefinition>>(versionId, async snapshot => {
      const err = this.deleteShopCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.shops ?? [] };
    });
  }

  // --- Henchman CRUD ---

  private upsertHenchmanCore(snapshot: ContentSnapshot, henchman: HenchmanDefinition): string | null {
    if (snapshot.henchmen === undefined) {
      snapshot.henchmen = Object.values(this.liveContent().getAllHenchmen());
    }
    const idx = snapshot.henchmen.findIndex(h => h.id === henchman.id);
    if (idx >= 0) snapshot.henchmen[idx] = henchman; else snapshot.henchmen.push(henchman);
    return null;
  }

  upsertHenchman(versionId: string, henchman: HenchmanDefinition): Promise<DraftResult<HenchmanDefinition>> {
    return this.editDraft<DraftResult<HenchmanDefinition>>(versionId, async snapshot => {
      this.upsertHenchmanCore(snapshot, henchman);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.henchmen ?? [] };
    });
  }

  private deleteHenchmanCore(snapshot: ContentSnapshot, id: string): string | null {
    if (snapshot.henchmen === undefined) {
      snapshot.henchmen = Object.values(this.liveContent().getAllHenchmen());
    }
    const idx = snapshot.henchmen.findIndex(h => h.id === id);
    if (idx < 0) return 'Henchman not found.';
    // Mirrors ContentStore.deleteHenchman's shop-reference guard.
    const offeringShop = (snapshot.shops ?? []).find(s => s.henchmanIds?.includes(id));
    if (offeringShop) return `Cannot delete: henchman is offered by shop "${offeringShop.name}".`;
    snapshot.henchmen.splice(idx, 1);
    return null;
  }

  deleteHenchman(versionId: string, id: string): Promise<DraftResult<HenchmanDefinition>> {
    return this.editDraft<DraftResult<HenchmanDefinition>>(versionId, async snapshot => {
      const err = this.deleteHenchmanCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.henchmen ?? [] };
    });
  }

  // --- Recipe CRUD ---

  private upsertRecipeCore(snapshot: ContentSnapshot, recipe: RecipeDefinition): string | null {
    const problems = stationProblems(recipe.stationTypeIds);
    if (problems.length > 0) return problems.join(' ');
    if (!snapshot.recipes) snapshot.recipes = [];
    const idx = snapshot.recipes.findIndex(r => r.id === recipe.id);
    if (idx >= 0) snapshot.recipes[idx] = recipe; else snapshot.recipes.push(recipe);
    return null;
  }

  upsertRecipe(versionId: string, recipe: RecipeDefinition): Promise<DraftResult<RecipeDefinition>> {
    return this.editDraft<DraftResult<RecipeDefinition>>(versionId, async snapshot => {
      const err = this.upsertRecipeCore(snapshot, recipe);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.recipes ?? [] };
    });
  }

  private deleteRecipeCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.recipes) snapshot.recipes = [];
    const idx = snapshot.recipes.findIndex(r => r.id === id);
    if (idx < 0) return 'Recipe not found.';
    const shop = snapshot.shops?.find(s => s.services?.some(service => service.recipeId === id));
    if (shop) return `Cannot delete: recipe is a service of shop "${shop.name}".`;
    const taughtBy = findRecipeTeacher(id, snapshot.items, snapshot.quests ?? []);
    if (taughtBy) return `Cannot delete: recipe is taught by ${taughtBy}.`;
    snapshot.recipes.splice(idx, 1);
    return null;
  }

  deleteRecipe(versionId: string, id: string): Promise<DraftResult<RecipeDefinition>> {
    return this.editDraft<DraftResult<RecipeDefinition>>(versionId, async snapshot => {
      const err = this.deleteRecipeCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.recipes ?? [] };
    });
  }

  // --- NPC CRUD ---

  private upsertNpcCore(snapshot: ContentSnapshot, npc: NpcDefinition): string | null {
    if (!snapshot.npcs) snapshot.npcs = [];
    const idx = snapshot.npcs.findIndex(n => n.id === npc.id);
    if (idx >= 0) snapshot.npcs[idx] = npc; else snapshot.npcs.push(npc);
    return null;
  }

  upsertNpc(versionId: string, npc: NpcDefinition): Promise<DraftResult<NpcDefinition>> {
    return this.editDraft<DraftResult<NpcDefinition>>(versionId, async snapshot => {
      this.upsertNpcCore(snapshot, npc);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.npcs ?? [] };
    });
  }

  private deleteNpcCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.npcs) snapshot.npcs = [];
    const idx = snapshot.npcs.findIndex(n => n.id === id);
    if (idx < 0) return 'NPC not found.';
    const referencingTile = snapshot.world.tiles.find(t => t.npcId === id);
    if (referencingTile) return `Cannot delete: NPC is placed in room "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).`;
    snapshot.npcs.splice(idx, 1);
    return null;
  }

  deleteNpc(versionId: string, id: string): Promise<DraftResult<NpcDefinition>> {
    return this.editDraft<DraftResult<NpcDefinition>>(versionId, async snapshot => {
      const err = this.deleteNpcCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.npcs ?? [] };
    });
  }

  // --- Quest CRUD ---

  private upsertQuestCore(snapshot: ContentSnapshot, quest: QuestDefinition): string | null {
    const problems = questReputationProblems(quest);
    if (problems.length > 0) return `Quest '${quest.id}' ${problems.join(' ')}`;
    if (!snapshot.quests) snapshot.quests = [];
    const idx = snapshot.quests.findIndex(q => q.id === quest.id);
    if (idx >= 0) snapshot.quests[idx] = quest; else snapshot.quests.push(quest);
    return null;
  }

  upsertQuest(versionId: string, quest: QuestDefinition): Promise<DraftResult<QuestDefinition>> {
    return this.editDraft<DraftResult<QuestDefinition>>(versionId, async snapshot => {
      const err = this.upsertQuestCore(snapshot, quest);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.quests ?? [] };
    });
  }

  private deleteQuestCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.quests) snapshot.quests = [];
    const idx = snapshot.quests.findIndex(q => q.id === id);
    if (idx < 0) return 'Quest not found.';
    const offeringNpc = (snapshot.npcs ?? []).find(n => n.questIds?.includes(id));
    if (offeringNpc) return `Cannot delete: quest is offered by NPC "${offeringNpc.name}".`;
    const dependent = snapshot.quests.find(q => q.prerequisiteQuestIds?.includes(id));
    if (dependent) return `Cannot delete: quest is a prerequisite of "${dependent.name}".`;
    snapshot.quests.splice(idx, 1);
    return null;
  }

  deleteQuest(versionId: string, id: string): Promise<DraftResult<QuestDefinition>> {
    return this.editDraft<DraftResult<QuestDefinition>>(versionId, async snapshot => {
      const err = this.deleteQuestCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.quests ?? [] };
    });
  }

  // --- Dungeon CRUD ---

  private upsertDungeonCore(snapshot: ContentSnapshot, dungeon: DungeonDefinition): string | null {
    if (dungeon.roguelike && !dungeon.floors) dungeon.floors = [];
    const problems = dungeonRoguelikeProblems(dungeon);
    if (problems.length > 0) return problems.join(' ');
    const bare = (dungeon.floors ?? []).findIndex(floor => !Array.isArray(floor?.encounterTable));
    if (bare >= 0) return `Dungeon '${dungeon.id}' floor ${bare} (floorNumber ${dungeon.floors[bare]?.floorNumber}) needs an encounterTable: a list of {encounterId, weight}.`;
    if (!snapshot.dungeons) snapshot.dungeons = [];
    const idx = snapshot.dungeons.findIndex(d => d.id === dungeon.id);
    if (idx >= 0) snapshot.dungeons[idx] = dungeon; else snapshot.dungeons.push(dungeon);
    return null;
  }

  upsertDungeon(versionId: string, dungeon: DungeonDefinition): Promise<DraftResult<DungeonDefinition>> {
    return this.editDraft<DraftResult<DungeonDefinition>>(versionId, async snapshot => {
      const err = this.upsertDungeonCore(snapshot, dungeon);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.dungeons ?? [] };
    });
  }

  /** Adds a boon to a roguelike dungeon, replaces the one with its id where it stands, or takes one out. Returns the boon ids in order. */
  editDungeonBoon(versionId: string, dungeonId: string, edit: { boon: RoguelikeBoon } | { removeBoonId: string }): Promise<DraftBoonResult> {
    return this.editDraft<DraftBoonResult>(versionId, async snapshot => {
      const refuse = (error: string): DraftBoonResult => ({ success: false, status: 400, error });
      const dungeon = snapshot.dungeons?.find(d => d.id === dungeonId);
      if (!dungeon) return refuse(`Dungeon '${dungeonId}' not found in this draft.`);
      if (!dungeon.roguelike) return refuse(`Dungeon '${dungeonId}' has fixed floors, so it has no boons. Save it with a roguelike part first.`);
      const { boons } = dungeon.roguelike;
      const id = 'boon' in edit ? edit.boon.id : edit.removeBoonId;
      const at = boons.findIndex(boon => boon.id === id);
      if ('removeBoonId' in edit && at < 0) return refuse(`Dungeon '${dungeonId}' has no boon '${id}'. It has: ${boons.map(boon => boon.id).join(', ')}.`);
      const changed = 'boon' in edit
        ? at < 0 ? [...boons, edit.boon] : boons.map((boon, i) => (i === at ? edit.boon : boon))
        : boons.filter((_, i) => i !== at);
      const err = this.upsertDungeonCore(snapshot, { ...dungeon, roguelike: { ...dungeon.roguelike, boons: changed } });
      if (err) return refuse(err);
      await this.persist(versionId, snapshot);
      return { success: true, boonIds: changed.map(boon => boon.id) };
    });
  }

  // No referential guard on delete — mirrors ContentStore.deleteDungeon.
  private deleteDungeonCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.dungeons) snapshot.dungeons = [];
    const idx = snapshot.dungeons.findIndex(d => d.id === id);
    if (idx < 0) return 'Dungeon not found.';
    snapshot.dungeons.splice(idx, 1);
    return null;
  }

  deleteDungeon(versionId: string, id: string): Promise<DraftResult<DungeonDefinition>> {
    return this.editDraft<DraftResult<DungeonDefinition>>(versionId, async snapshot => {
      const err = this.deleteDungeonCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.dungeons ?? [] };
    });
  }

  // --- Zone CRUD ---

  private upsertZoneCore(snapshot: ContentSnapshot, zone: ZoneDefinition): string | null {
    if (!Array.isArray(zone.encounterTable)) return `Zone '${zone.id}' needs an encounterTable: a list of {encounterId, weight}.`;
    const idx = snapshot.zones.findIndex(z => z.id === zone.id);
    if (idx >= 0) snapshot.zones[idx] = zone; else snapshot.zones.push(zone);
    return null;
  }

  upsertZone(versionId: string, zone: ZoneDefinition): Promise<DraftResult<ZoneDefinition>> {
    return this.editDraft<DraftResult<ZoneDefinition>>(versionId, async snapshot => {
      const err = this.upsertZoneCore(snapshot, zone);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.zones };
    });
  }

  private deleteZoneCore(snapshot: ContentSnapshot, id: string): string | null {
    const idx = snapshot.zones.findIndex(z => z.id === id);
    if (idx < 0) return 'Zone not found.';
    const referencingTile = snapshot.world.tiles.find(t => t.zone === id);
    if (referencingTile) return `Cannot delete: zone is used by tile "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).`;
    snapshot.zones.splice(idx, 1);
    return null;
  }

  deleteZone(versionId: string, id: string): Promise<DraftResult<ZoneDefinition>> {
    return this.editDraft<DraftResult<ZoneDefinition>>(versionId, async snapshot => {
      const err = this.deleteZoneCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.zones };
    });
  }

  // --- Encounter CRUD ---

  private upsertEncounterCore(snapshot: ContentSnapshot, encounter: EncounterDefinition): string | null {
    if (!snapshot.encounters) snapshot.encounters = [];
    const idx = snapshot.encounters.findIndex(e => e.id === encounter.id);
    if (idx >= 0) snapshot.encounters[idx] = encounter; else snapshot.encounters.push(encounter);
    return null;
  }

  upsertEncounter(versionId: string, encounter: EncounterDefinition): Promise<DraftResult<EncounterDefinition>> {
    return this.editDraft<DraftResult<EncounterDefinition>>(versionId, async snapshot => {
      this.upsertEncounterCore(snapshot, encounter);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.encounters ?? [] };
    });
  }

  private deleteEncounterCore(snapshot: ContentSnapshot, id: string): string | null {
    if (!snapshot.encounters) snapshot.encounters = [];
    for (const zone of snapshot.zones) {
      if (zone.encounterTable?.some(e => e.encounterId === id)) {
        return `Cannot delete: encounter is referenced by zone "${zone.displayName}".`;
      }
    }
    for (const tile of snapshot.world.tiles) {
      if (tile.encounterTable?.some(e => e.encounterId === id)) {
        return `Cannot delete: encounter is referenced by tile "${tile.name}" at (${tile.col}, ${tile.row}).`;
      }
    }
    const boss = bossWithEncounter(this.bossesFor(snapshot), id);
    if (boss) return `Cannot delete: encounter is fought by the timed boss "${boss.name}".`;
    const needed = dungeonNeedsEncounter(snapshot.dungeons ?? [], id);
    if (needed) return needed;
    snapshot.encounters = snapshot.encounters.filter(e => e.id !== id);
    return null;
  }

  deleteEncounter(versionId: string, id: string): Promise<DraftResult<EncounterDefinition>> {
    return this.editDraft<DraftResult<EncounterDefinition>>(versionId, async snapshot => {
      const err = this.deleteEncounterCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.encounters ?? [] };
    });
  }

  // --- Tile Type CRUD ---

  /** Deploying a version without tile types keeps the live ones. */
  private tileTypesOf(snapshot: ContentSnapshot): TileTypeDefinition[] {
    return snapshot.tileTypes?.length ? snapshot.tileTypes : Object.values(this.liveContent().getAllTileTypes());
  }

  private upsertTileTypeCore(snapshot: ContentSnapshot, tileType: TileTypeDefinition): string | null {
    const problems = [...roomEffectProblems(tileType.effects), ...harvestProblems(tileType.harvest)];
    if (tileType.look !== undefined) problems.push(...tileLookProblems(tileType.id, tileType.look));
    problems.push(...guildHallTypeProblems(tileType));
    if (problems.length > 0) return problems.join(' ');
    snapshot.tileTypes = this.tileTypesOf(snapshot);
    const idx = snapshot.tileTypes.findIndex(t => t.id === tileType.id);
    if (idx >= 0) snapshot.tileTypes[idx] = tileType; else snapshot.tileTypes.push(tileType);
    return null;
  }

  /** `keepsLook` leaves the stored look as it is. */
  upsertTileType(versionId: string, tileType: TileTypeDefinition, keepsLook = false): Promise<DraftResult<TileTypeDefinition>> {
    return this.editDraft<DraftResult<TileTypeDefinition>>(versionId, async snapshot => {
      const look = keepsLook ? this.tileTypesOf(snapshot).find(t => t.id === tileType.id)?.look : tileType.look;
      const err = this.upsertTileTypeCore(snapshot, { ...tileType, look });
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.tileTypes ?? [] };
    });
  }

  private deleteTileTypeCore(snapshot: ContentSnapshot, id: string): string | null {
    snapshot.tileTypes = this.tileTypesOf(snapshot);
    const referencingTile = snapshot.world.tiles.find(t => t.type === id);
    if (referencingTile) return `Cannot delete: tile type is used by room "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).`;
    const needed = recipeNeedsType(snapshot.recipes ?? [], id)
      ?? sceneryNeedsType(mapSceneryOf(snapshot, liveContentOf(this.liveContent())), id, snapshot.world)
      ?? lookNeedsType(snapshot.tileTypes, id);
    if (needed) return needed;
    snapshot.tileTypes = snapshot.tileTypes.filter(t => t.id !== id);
    return null;
  }

  deleteTileType(versionId: string, id: string): Promise<DraftResult<TileTypeDefinition>> {
    return this.editDraft<DraftResult<TileTypeDefinition>>(versionId, async snapshot => {
      await checkSceneryAhead(snapshot.mapScenery);
      const err = this.deleteTileTypeCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.tileTypes ?? [] };
    });
  }

  /** Restore seed tile types (adds any missing defaults; never removes custom ones). */
  seedTileTypes(versionId: string): Promise<DraftResult<TileTypeDefinition>> {
    return this.editDraft<DraftResult<TileTypeDefinition>>(versionId, async snapshot => {
      snapshot.tileTypes = this.tileTypesOf(snapshot);
      const existingIds = new Set(snapshot.tileTypes.map(t => t.id));
      for (const seed of SEED_TILE_TYPES) {
        if (!existingIds.has(seed.id)) snapshot.tileTypes.push(seed);
      }
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.tileTypes };
    });
  }

  // --- Skill CRUD ---

  private upsertSkillCore(snapshot: ContentSnapshot, raw: SkillDefinition): string | null {
    const skill = migrateLegacySkill(raw);
    if (snapshot.skills === undefined) {
      snapshot.skills = Object.values(this.liveContent().getAllSkills());
    }
    const errors = validateSkillDefinition(skill, {
      skills: Object.fromEntries(snapshot.skills.map(s => [s.id, s])),
      slotSchedules: {},
    });
    if (errors.length > 0) return errors.join(' ');
    const idx = snapshot.skills.findIndex(s => s.id === skill.id);
    if (idx >= 0) snapshot.skills[idx] = skill; else snapshot.skills.push(skill);
    return null;
  }

  upsertSkill(versionId: string, raw: SkillDefinition): Promise<DraftResult<SkillDefinition>> {
    return this.editDraft<DraftResult<SkillDefinition>>(versionId, async snapshot => {
      const err = this.upsertSkillCore(snapshot, raw);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.skills ?? [] };
    });
  }

  private deleteSkillCore(snapshot: ContentSnapshot, id: string): string | null {
    if (snapshot.skills === undefined) {
      snapshot.skills = Object.values(this.liveContent().getAllSkills());
    }
    const idx = snapshot.skills.findIndex(s => s.id === id);
    if (idx < 0) return 'Skill not found.';
    const referencingItem = snapshot.items.find(i => i.grantedSkillIds?.includes(id));
    if (referencingItem) return `Cannot delete: skill is granted by item "${referencingItem.name}".`;
    const referencingSet = (snapshot.sets ?? []).find(s => migrateLegacySet(s).breakpoints?.some(bp => bp.bonuses.grantedSkillIds?.includes(id)));
    if (referencingSet) return `Cannot delete: skill is granted by set "${referencingSet.name}".`;
    const referencingHenchman = (snapshot.henchmen ?? []).find(h => h.skillIds.includes(id));
    if (referencingHenchman) return `Cannot delete: skill is used by henchman "${referencingHenchman.name}".`;
    snapshot.skills.splice(idx, 1);
    return null;
  }

  deleteSkill(versionId: string, id: string): Promise<DraftResult<SkillDefinition>> {
    return this.editDraft<DraftResult<SkillDefinition>>(versionId, async snapshot => {
      const err = this.deleteSkillCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.skills ?? [] };
    });
  }

  setSkillSlotSchedule(versionId: string, className: string, slots: SkillSlot[]): Promise<DraftSkillSlotsResult> {
    return this.editDraft<DraftSkillSlotsResult>(versionId, async snapshot => {
      if (snapshot.skillSlotSchedules === undefined) {
        snapshot.skillSlotSchedules = Object.entries(this.liveContent().getAllSkillSlotSchedules()).map(([cn, sl]) => ({ className: cn, slots: sl }));
      }
      const idx = snapshot.skillSlotSchedules.findIndex(e => e.className === className);
      if (idx >= 0) snapshot.skillSlotSchedules[idx] = { className, slots };
      else snapshot.skillSlotSchedules.push({ className, slots });
      await this.persist(versionId, snapshot);
      return { success: true, skillSlotSchedules: snapshot.skillSlotSchedules };
    });
  }

  /** Restore seed skills + slot schedules (overwrites seed ids, keeps custom skills except an attack the seed's replaces). */
  seedSkills(versionId: string): Promise<DraftSeedSkillsResult> {
    return this.editDraft<DraftSeedSkillsResult>(versionId, async snapshot => {
      if (snapshot.skills === undefined) {
        snapshot.skills = Object.values(this.liveContent().getAllSkills());
      }
      for (const id of attackSkillsReplacedBySeed(snapshot.skills, SEED_SKILLS)) {
        const err = this.deleteSkillCore(snapshot, id);
        if (err) return { success: false, status: 400, error: err };
      }
      for (const seed of Object.values(SEED_SKILLS)) {
        const idx = snapshot.skills.findIndex(s => s.id === seed.id);
        if (idx >= 0) snapshot.skills[idx] = seed; else snapshot.skills.push(seed);
      }
      snapshot.skillSlotSchedules = Object.entries(SEED_SKILL_SLOT_SCHEDULES).map(([className, slots]) => ({ className, slots }));
      await this.persist(versionId, snapshot);
      return { success: true, skills: snapshot.skills, skillSlotSchedules: snapshot.skillSlotSchedules };
    });
  }

  // --- World Event CRUD ---

  /** An old draft without the key would keep the live events on deploy, so its first edit starts from them. */
  private worldEventsOf(snapshot: ContentSnapshot): WorldEventDefinition[] {
    snapshot.worldEvents ??= Object.values(this.liveContent().getAllWorldEvents());
    return snapshot.worldEvents;
  }

  private upsertWorldEventCore(snapshot: ContentSnapshot, event: WorldEventDefinition): string | null {
    const problems = worldEventProblems(event);
    if (problems.length > 0) return problems.join(' ');
    const events = this.worldEventsOf(snapshot);
    const idx = events.findIndex(e => e.id === event.id);
    if (idx >= 0) events[idx] = event; else events.push(event);
    return null;
  }

  upsertWorldEvent(versionId: string, event: WorldEventDefinition): Promise<DraftResult<WorldEventDefinition>> {
    return this.editDraft<DraftResult<WorldEventDefinition>>(versionId, async snapshot => {
      const err = this.upsertWorldEventCore(snapshot, event);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.worldEvents ?? [] };
    });
  }

  deleteWorldEvent(versionId: string, id: string): Promise<DraftResult<WorldEventDefinition>> {
    return this.editDraft<DraftResult<WorldEventDefinition>>(versionId, async snapshot => {
      const events = this.worldEventsOf(snapshot);
      const idx = events.findIndex(e => e.id === id);
      if (idx < 0) return { success: false, status: 400, error: 'World event not found.' };
      events.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: events };
    });
  }

  // --- Timed boss CRUD ---

  /** What the draft would deploy with, without adding the key to it. */
  private bossesFor(snapshot: ContentSnapshot): BossSchedule[] {
    return snapshot.bossSchedules ?? bossSchedulesOf(snapshot, liveContentOf(this.liveContent())) ?? [];
  }

  private upsertBossScheduleCore(snapshot: ContentSnapshot, boss: BossSchedule): string | null {
    const problems = bossScheduleProblems(boss);
    if (problems.length > 0) return `Timed boss '${boss.id}': ${problems.join(' ')}`;
    const bosses = snapshot.bossSchedules ??= this.bossesFor(snapshot);
    const idx = bosses.findIndex(b => b.id === boss.id);
    const tooMany = idx < 0 ? bossCountProblem(bosses.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) bosses[idx] = boss; else bosses.push(boss);
    return null;
  }

  upsertBossSchedule(versionId: string, boss: BossSchedule): Promise<DraftResult<BossSchedule>> {
    return this.editDraft<DraftResult<BossSchedule>>(versionId, async snapshot => {
      const err = this.upsertBossScheduleCore(snapshot, boss);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.bossSchedules ?? [] };
    });
  }

  deleteBossSchedule(versionId: string, id: string): Promise<DraftResult<BossSchedule>> {
    return this.editDraft<DraftResult<BossSchedule>>(versionId, async snapshot => {
      const bosses = this.bossesFor(snapshot);
      const kept = bosses.filter(b => b.id !== id);
      if (kept.length === bosses.length) return { success: false, status: 400, error: 'Timed boss not found.' };
      snapshot.bossSchedules = kept;
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: kept };
    });
  }

  // --- Map scenery ---

  /** An old draft without the key would keep the live scenery on deploy, so its first edit starts from that. */
  private mapSceneryOf(snapshot: ContentSnapshot): MapSceneryDefinition[] {
    snapshot.mapScenery ??= mapSceneryOf(snapshot, liveContentOf(this.liveContent()));
    return snapshot.mapScenery;
  }

  private upsertMapSceneryCore(snapshot: ContentSnapshot, raw: MapSceneryDefinition): string | null {
    const scenery = withFeatureIds(raw);
    const problems = mapSceneryProblems(scenery);
    if (problems.length > 0) return problems.join(' ');
    if (!snapshot.world.maps.some(m => m.id === scenery.id)) return `Map '${scenery.id}' not found. The id of a scenery entry is the id of its map.`;
    const entries = this.mapSceneryOf(snapshot);
    const idx = entries.findIndex(e => e.id === scenery.id);
    if (idx >= 0) entries[idx] = scenery; else entries.push(scenery);
    return null;
  }

  upsertMapScenery(versionId: string, scenery: MapSceneryDefinition): Promise<DraftResult<MapSceneryDefinition>> {
    return this.editDraft<DraftResult<MapSceneryDefinition>>(versionId, async snapshot => {
      const err = this.upsertMapSceneryCore(snapshot, scenery);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.mapSceneryOf(snapshot) };
    });
  }

  deleteMapScenery(versionId: string, mapId: string): Promise<DraftResult<MapSceneryDefinition>> {
    return this.editDraft<DraftResult<MapSceneryDefinition>>(versionId, async snapshot => {
      const entries = this.mapSceneryOf(snapshot);
      const idx = entries.findIndex(e => e.id === mapId);
      if (idx < 0) return { success: false, status: 400, error: 'This map has no scenery.' };
      entries.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries };
    });
  }

  addSceneryFeature(versionId: string, mapId: string, feature: Omit<SceneryFeature, 'id'> & { id?: string }, before?: string | null): Promise<DraftSceneryResult> {
    return this.editMapScenery(versionId, mapId, def => addFeature(def, feature, before));
  }

  changeSceneryFeature(versionId: string, mapId: string, id: string, change: FeatureChange): Promise<DraftSceneryResult> {
    return this.editMapScenery(versionId, mapId, def => changeFeature(def, id, change));
  }

  removeSceneryFeature(versionId: string, mapId: string, id: string): Promise<DraftSceneryResult> {
    return this.editMapScenery(versionId, mapId, def => removeFeature(def, id));
  }

  /** Null takes the style away. A map without scenery gets an entry with just this style. */
  setSceneryTypeStyle(versionId: string, mapId: string, type: string, style: Omit<SceneryStyle, 'where'> | null): Promise<DraftSceneryResult> {
    return this.editMapScenery(versionId, mapId, def => setTypeStyle(def, type, style), style ? { id: mapId, styles: [] } : undefined);
  }

  private editMapScenery(
    versionId: string, mapId: string, edit: (def: MapSceneryDefinition) => MapSceneryDefinition | string, blank?: MapSceneryDefinition,
  ): Promise<DraftSceneryResult> {
    return this.editDraft<DraftSceneryResult>(versionId, async snapshot => {
      const def = this.mapSceneryOf(snapshot).find(e => e.id === mapId) ?? blank;
      if (!def) return { success: false, status: 400, error: `Map '${mapId}' has no scenery in this draft. Create it first with an entry of type mapScenery.` };
      const edited = edit(def);
      const err = typeof edited === 'string' ? edited : this.upsertMapSceneryCore(snapshot, edited);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, scenery: this.mapSceneryOf(snapshot).find(e => e.id === mapId)! };
    });
  }

  // --- Game rules ---

  /** The rules that would be live after deploying the snapshot. */
  gameRulesOf(snapshot: ContentSnapshot): GameRules {
    return { ...this.liveContent().getGameRules(), ...snapshot.gameRules };
  }

  /** Changes the sections given; null turns one off. A section the draft doesn't hold still follows the live one. */
  setGameRules(versionId: string, patch: unknown): Promise<DraftGameRulesResult> {
    return this.editDraft<DraftGameRulesResult>(versionId, async snapshot => {
      const change = changeGameRules(this.gameRulesOf(snapshot), patch);
      if ('error' in change) return { success: false, status: 400, error: change.error };
      snapshot.gameRules = { ...snapshot.gameRules, ...change.changed };
      await this.persist(versionId, snapshot);
      return { success: true, gameRules: this.gameRulesOf(snapshot) };
    });
  }

  // --- Theme CRUD ---

  private themesOf(snapshot: ContentSnapshot): ThemeDefinition[] {
    snapshot.themes ??= Object.values(this.liveContent().getAllThemes());
    return snapshot.themes;
  }

  private upsertThemeCore(snapshot: ContentSnapshot, theme: ThemeDefinition): string | null {
    const problems = themeProblems(theme);
    if (problems.length > 0) return `Theme '${theme.id}': ${problems.join(' ')}`;
    const themes = this.themesOf(snapshot);
    const idx = themes.findIndex(t => t.id === theme.id);
    const tooMany = idx < 0 ? themeCountProblem(themes.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) themes[idx] = theme; else themes.push(theme);
    return null;
  }

  /** With `onlyNew`, a theme the draft already has is refused, so staff edits to it stay. */
  upsertTheme(versionId: string, theme: ThemeDefinition, { onlyNew = false } = {}): Promise<DraftResult<ThemeDefinition>> {
    return this.editDraft<DraftResult<ThemeDefinition>>(versionId, async snapshot => {
      if (onlyNew && this.themesOf(snapshot).some(t => t.id === theme.id)) return { success: false, status: 409, error: 'That draft already has this theme.' };
      const err = this.upsertThemeCore(snapshot, theme);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.themesOf(snapshot) };
    });
  }

  deleteTheme(versionId: string, id: string): Promise<DraftResult<ThemeDefinition>> {
    return this.editDraft<DraftResult<ThemeDefinition>>(versionId, async snapshot => {
      const themes = this.themesOf(snapshot);
      const idx = themes.findIndex(t => t.id === id);
      if (idx < 0) return { success: false, status: 400, error: 'Theme not found.' };
      themes.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: themes };
    });
  }

  // --- Cosmetic CRUD ---

  private cosmeticsOf(snapshot: ContentSnapshot): CosmeticDefinition[] {
    snapshot.cosmetics ??= Object.values(this.liveContent().getAllCosmetics());
    return snapshot.cosmetics;
  }

  private upsertCosmeticCore(snapshot: ContentSnapshot, cosmetic: CosmeticDefinition): string | null {
    const problems = cosmeticProblems(cosmetic);
    if (problems.length > 0) return `Cosmetic '${cosmetic.id}': ${problems.join(' ')}`;
    const cosmetics = this.cosmeticsOf(snapshot);
    const idx = cosmetics.findIndex(c => c.id === cosmetic.id);
    const refusal = soldCosmeticProblem(cosmetic, snapshot.shops ?? []) ?? factionTitleProblem(cosmetic, this.factionsOf(snapshot)) ?? givenCosmeticProblem(cosmetic, this.seasonsOf(snapshot)) ?? wonCosmeticProblem(cosmetic, this.arenasOf(snapshot)) ?? (idx < 0 ? cosmeticCountProblem(cosmetics.length + 1) : null);
    if (refusal) return refusal;
    if (idx >= 0) cosmetics[idx] = cosmetic; else cosmetics.push(cosmetic);
    return null;
  }

  upsertCosmetic(versionId: string, cosmetic: CosmeticDefinition): Promise<DraftResult<CosmeticDefinition>> {
    return this.editDraft<DraftResult<CosmeticDefinition>>(versionId, async snapshot => {
      const err = this.upsertCosmeticCore(snapshot, cosmetic);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.cosmeticsOf(snapshot) };
    });
  }

  deleteCosmetic(versionId: string, id: string): Promise<DraftResult<CosmeticDefinition>> {
    return this.editDraft<DraftResult<CosmeticDefinition>>(versionId, async snapshot => {
      const cosmetics = this.cosmeticsOf(snapshot);
      const idx = cosmetics.findIndex(c => c.id === id);
      const err = idx < 0 ? 'Cosmetic not found.' : deletedCosmeticProblem(id, snapshot.shops ?? []) ?? deletedFactionTitleProblem(id, this.factionsOf(snapshot)) ?? deletedPrizeProblem(id, this.seasonsOf(snapshot)) ?? deletedArenaPrizeProblem(id, this.arenasOf(snapshot));
      if (err) return { success: false, status: 400, error: err };
      cosmetics.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: cosmetics };
    });
  }

  // --- Season CRUD ---

  /** The draft's own, or the live ones a deploy would keep. */
  private seasonsOf(snapshot: ContentSnapshot): SeasonDefinition[] {
    return snapshot.seasons ?? Object.values(this.liveContent().getAllSeasons());
  }

  private upsertSeasonCore(snapshot: ContentSnapshot, season: SeasonDefinition): string | null {
    const problems = seasonProblems(season);
    if (problems.length > 0) return `Season '${season.id}': ${problems.join(' ')}`;
    const seasons = snapshot.seasons ??= this.seasonsOf(snapshot);
    const idx = seasons.findIndex(s => s.id === season.id);
    const tooMany = idx < 0 ? seasonCountProblem(seasons.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) seasons[idx] = season; else seasons.push(season);
    return null;
  }

  upsertSeason(versionId: string, season: SeasonDefinition): Promise<DraftResult<SeasonDefinition>> {
    return this.editDraft<DraftResult<SeasonDefinition>>(versionId, async snapshot => {
      const err = this.upsertSeasonCore(snapshot, season);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.seasonsOf(snapshot) };
    });
  }

  deleteSeason(versionId: string, id: string): Promise<DraftResult<SeasonDefinition>> {
    return this.editDraft<DraftResult<SeasonDefinition>>(versionId, async snapshot => {
      const seasons = this.seasonsOf(snapshot);
      const kept = seasons.filter(season => season.id !== id);
      if (kept.length === seasons.length) return { success: false, status: 400, error: 'Season not found.' };
      snapshot.seasons = kept;
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: kept };
    });
  }

  // --- Arena CRUD ---

  /** The draft's own, or the live ones a deploy would keep. */
  private arenasOf(snapshot: ContentSnapshot): ArenaDefinition[] {
    return snapshot.arenas ?? Object.values(this.liveContent().getAllArenas());
  }

  private upsertArenaCore(snapshot: ContentSnapshot, arena: ArenaDefinition): string | null {
    const problems = arenaProblems(arena);
    if (problems.length > 0) return `Arena '${arena.id}': ${problems.join(' ')}`;
    const arenas = snapshot.arenas ??= this.arenasOf(snapshot);
    const idx = arenas.findIndex(a => a.id === arena.id);
    const tooMany = idx < 0 ? arenaCountProblem(arenas.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) arenas[idx] = arena; else arenas.push(arena);
    return null;
  }

  upsertArena(versionId: string, arena: ArenaDefinition): Promise<DraftResult<ArenaDefinition>> {
    return this.editDraft<DraftResult<ArenaDefinition>>(versionId, async snapshot => {
      const err = this.upsertArenaCore(snapshot, arena);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.arenasOf(snapshot) };
    });
  }

  deleteArena(versionId: string, id: string): Promise<DraftResult<ArenaDefinition>> {
    return this.editDraft<DraftResult<ArenaDefinition>>(versionId, async snapshot => {
      const arenas = this.arenasOf(snapshot);
      const kept = arenas.filter(arena => arena.id !== id);
      const err = kept.length === arenas.length ? 'Arena not found.' : deletedArenaProblem(id, this.seasonsOf(snapshot));
      if (err) return { success: false, status: 400, error: err };
      snapshot.arenas = kept;
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: kept };
    });
  }

  // --- Faction CRUD ---

  /** The draft's own, or the live ones a deploy would keep. */
  private factionsOf(snapshot: ContentSnapshot): FactionDefinition[] {
    return snapshot.factions ?? Object.values(this.liveContent().getAllFactions());
  }

  private upsertFactionCore(snapshot: ContentSnapshot, faction: FactionDefinition): string | null {
    const problems = factionProblems(faction);
    if (problems.length > 0) return `Faction '${faction.id}': ${problems.join(' ')}`;
    const factions = snapshot.factions ??= this.factionsOf(snapshot);
    const idx = factions.findIndex(f => f.id === faction.id);
    const tooMany = idx < 0 ? factionCountProblem(factions.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) factions[idx] = faction; else factions.push(faction);
    return null;
  }

  upsertFaction(versionId: string, faction: FactionDefinition): Promise<DraftResult<FactionDefinition>> {
    return this.editDraft<DraftResult<FactionDefinition>>(versionId, async snapshot => {
      const err = this.upsertFactionCore(snapshot, faction);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.factionsOf(snapshot) };
    });
  }

  deleteFaction(versionId: string, id: string): Promise<DraftResult<FactionDefinition>> {
    return this.editDraft<DraftResult<FactionDefinition>>(versionId, async snapshot => {
      const factions = this.factionsOf(snapshot);
      const kept = factions.filter(faction => faction.id !== id);
      const { monsters, quests, shops } = snapshot;
      const err = kept.length === factions.length ? 'Faction not found.' : deletedFactionProblem(id, { factions, monsters, quests, shops });
      if (err) return { success: false, status: 400, error: err };
      snapshot.factions = kept;
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: kept };
    });
  }

  // --- Home plan CRUD ---

  /** The draft's own, or the live ones a deploy would keep. */
  private homePlansOf(snapshot: ContentSnapshot): HomePlanDefinition[] {
    return snapshot.homePlans ?? Object.values(this.liveContent().getAllHomePlans());
  }

  private upsertHomePlanCore(snapshot: ContentSnapshot, plan: HomePlanDefinition): string | null {
    const problems = homePlanProblems(plan);
    if (problems.length > 0) return `Home plan '${plan.id}': ${problems.join(' ')}`;
    const plans = snapshot.homePlans ??= this.homePlansOf(snapshot);
    const idx = plans.findIndex(p => p.id === plan.id);
    const tooMany = idx < 0 ? homePlanCountProblem(plans.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) plans[idx] = plan; else plans.push(plan);
    return null;
  }

  upsertHomePlan(versionId: string, plan: HomePlanDefinition): Promise<DraftResult<HomePlanDefinition>> {
    return this.editDraft<DraftResult<HomePlanDefinition>>(versionId, async snapshot => {
      const err = this.upsertHomePlanCore(snapshot, plan);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.homePlansOf(snapshot) };
    });
  }

  deleteHomePlan(versionId: string, id: string): Promise<DraftResult<HomePlanDefinition>> {
    return this.editDraft<DraftResult<HomePlanDefinition>>(versionId, async snapshot => {
      const plans = this.homePlansOf(snapshot);
      const kept = plans.filter(plan => plan.id !== id);
      const err = kept.length === plans.length ? 'Home plan not found.' : deletedHomePlanProblem(id, snapshot.world.tiles);
      if (err) return { success: false, status: 400, error: err };
      snapshot.homePlans = kept;
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: kept };
    });
  }

  // --- Emote CRUD ---

  private emotesOf(snapshot: ContentSnapshot): EmoteDefinition[] {
    snapshot.emotes ??= Object.values(this.liveContent().getAllEmotes());
    return snapshot.emotes;
  }

  private upsertEmoteCore(snapshot: ContentSnapshot, emote: EmoteDefinition): string | null {
    const emotes = this.emotesOf(snapshot);
    const refusal = emoteRefusal(emote, emotes);
    if (refusal) return `Emote '${emote.id}': ${refusal}`;
    const idx = emotes.findIndex(e => e.id === emote.id);
    if (idx >= 0) emotes[idx] = emote; else emotes.push(emote);
    return null;
  }

  upsertEmote(versionId: string, emote: EmoteDefinition): Promise<DraftResult<EmoteDefinition>> {
    return this.editDraft<DraftResult<EmoteDefinition>>(versionId, async snapshot => {
      const err = this.upsertEmoteCore(snapshot, emote);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.emotesOf(snapshot) };
    });
  }

  deleteEmote(versionId: string, id: string): Promise<DraftResult<EmoteDefinition>> {
    return this.editDraft<DraftResult<EmoteDefinition>>(versionId, async snapshot => {
      const emotes = this.emotesOf(snapshot);
      const idx = emotes.findIndex(e => e.id === id);
      if (idx < 0) return { success: false, status: 400, error: 'Emote not found.' };
      emotes.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: emotes };
    });
  }

  // --- Cutscene CRUD ---

  /** Like `worldEventsOf`, with room triggers pointed at the draft's own rooms. */
  private cutscenesOf(snapshot: ContentSnapshot): CutsceneDefinition[] {
    snapshot.cutscenes ??= cutscenesOf(snapshot, liveContentOf(this.liveContent())) ?? [];
    return snapshot.cutscenes;
  }

  private upsertCutsceneCore(snapshot: ContentSnapshot, raw: CutsceneDefinition): string | null {
    const scene = withCutsceneStepIds(raw);
    const problems = cutsceneProblems(scene);
    if (problems.length > 0) return `Cutscene '${scene.id}': ${problems.join(' ')}`;
    const scenes = this.cutscenesOf(snapshot);
    const idx = scenes.findIndex(c => c.id === scene.id);
    const tooMany = idx < 0 ? cutsceneCountProblem(scenes.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) scenes[idx] = scene; else scenes.push(scene);
    return null;
  }

  upsertCutscene(versionId: string, scene: CutsceneDefinition): Promise<DraftResult<CutsceneDefinition>> {
    return this.editDraft<DraftResult<CutsceneDefinition>>(versionId, async snapshot => {
      const err = this.upsertCutsceneCore(snapshot, scene);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.cutscenes ?? [] };
    });
  }

  deleteCutscene(versionId: string, id: string): Promise<DraftResult<CutsceneDefinition>> {
    return this.editDraft<DraftResult<CutsceneDefinition>>(versionId, async snapshot => {
      const scenes = this.cutscenesOf(snapshot);
      const idx = scenes.findIndex(c => c.id === id);
      if (idx < 0) return { success: false, status: 400, error: 'Cutscene not found.' };
      scenes.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: scenes };
    });
  }

  // --- Lore CRUD ---

  /** Like `cutscenesOf`, for lore pages. */
  private loreOf(snapshot: ContentSnapshot): LoreDefinition[] {
    snapshot.lore ??= loreOf(snapshot, liveContentOf(this.liveContent())) ?? [];
    return snapshot.lore;
  }

  private upsertLoreCore(snapshot: ContentSnapshot, page: LoreDefinition): string | null {
    const problems = loreProblems(page);
    if (problems.length > 0) return `Lore page '${page.id}': ${problems.join(' ')}`;
    const pages = this.loreOf(snapshot);
    const idx = pages.findIndex(p => p.id === page.id);
    const tooMany = idx < 0 ? loreCountProblem(pages.length + 1) : null;
    if (tooMany) return tooMany;
    if (idx >= 0) pages[idx] = page; else pages.push(page);
    return null;
  }

  upsertLore(versionId: string, page: LoreDefinition): Promise<DraftResult<LoreDefinition>> {
    return this.editDraft<DraftResult<LoreDefinition>>(versionId, async snapshot => {
      const err = this.upsertLoreCore(snapshot, page);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.lore ?? [] };
    });
  }

  deleteLore(versionId: string, id: string): Promise<DraftResult<LoreDefinition>> {
    return this.editDraft<DraftResult<LoreDefinition>>(versionId, async snapshot => {
      const pages = this.loreOf(snapshot);
      const idx = pages.findIndex(p => p.id === id);
      if (idx < 0) return { success: false, status: 400, error: 'Lore page not found.' };
      pages.splice(idx, 1);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: pages };
    });
  }

  /** Runs one change to a scene and saves the result if it is still sound. `change` returns an error or the new scene. */
  private editCutscene(versionId: string, id: string, change: (scene: CutsceneDefinition) => string | object): Promise<DraftCutsceneResult> {
    return this.editDraft<DraftCutsceneResult>(versionId, async snapshot => {
      const refuse = (error: string): DraftCutsceneResult => ({ success: false, status: 400, error });
      const scene = this.cutscenesOf(snapshot).find(c => c.id === id);
      if (!scene) return refuse(`Cutscene '${id}' not found in this draft.`);
      if (!Array.isArray(scene.steps)) return refuse(`Cutscene '${id}' is damaged: ${cutsceneProblems(scene).join(' ')} Replace it whole.`);
      const changed = change(scene);
      if (typeof changed === 'string') return refuse(changed);
      const err = this.upsertCutsceneCore(snapshot, changed as CutsceneDefinition);
      if (err) return refuse(err);
      await this.persist(versionId, snapshot);
      return { success: true, scene: changed as CutsceneDefinition };
    });
  }

  updateCutscene(versionId: string, id: string, set: CutsceneChange): Promise<DraftCutsceneResult> {
    return this.editCutscene(versionId, id, scene => {
      const given = Object.entries(set).filter(([, value]) => value !== undefined);
      if (given.length === 0) return 'Nothing to change: give name, triggers, repeat or cast.';
      const { repeat, ...changed } = { ...scene, ...Object.fromEntries(given) } as CutsceneDefinition;
      return repeat === null || repeat === undefined ? changed : { ...changed, repeat };
    });
  }

  /** Replaces the step with the same id where it stands, or adds a new one after `afterStepId` ('' = first, absent = last). */
  async upsertCutsceneStep(
    versionId: string, id: string, input: Record<string, unknown>, afterStepId?: string,
  ): Promise<DraftCutsceneResult & { stepId?: string }> {
    let stepId = '';
    const result = await this.editCutscene(versionId, id, scene => {
      const step = { ...input, id: input.id ?? nextCutsceneStepId(scene.steps) } as unknown as CutsceneStep;
      stepId = step.id;
      if (!scene.steps.some(s => s.id === step.id)) return withStepAt(scene, step, afterStepId);
      if (afterStepId !== undefined) {
        return `Step '${step.id}' already exists, so it is replaced where it stands. Leave out afterStepId, or use move_cutscene_step to move it.`;
      }
      return { ...scene, steps: scene.steps.map(s => (s.id === step.id ? step : s)) };
    });
    return result.success ? { ...result, stepId } : result;
  }

  moveCutsceneStep(versionId: string, id: string, stepId: string, afterStepId: string): Promise<DraftCutsceneResult> {
    return this.editCutscene(versionId, id, scene => {
      const step = scene.steps.find(s => s.id === stepId);
      if (!step) return noSuchStep(scene, stepId);
      if (stepId === afterStepId) return 'A step can\'t go after itself.';
      return withStepAt({ ...scene, steps: scene.steps.filter(s => s !== step) }, step, afterStepId);
    });
  }

  deleteCutsceneStep(versionId: string, id: string, stepId: string): Promise<DraftCutsceneResult> {
    return this.editCutscene(versionId, id, scene => {
      const steps = scene.steps.filter(s => s.id !== stepId);
      return steps.length === scene.steps.length ? noSuchStep(scene, stepId) : { ...scene, steps };
    });
  }

  // --- Design Note CRUD ---

  /** The draft's own, or the live ones a deploy would keep. */
  private designNotesOf(snapshot: ContentSnapshot): DesignNote[] {
    return snapshot.designNotes ?? Object.values(this.liveContent().getAllDesignNotes());
  }

  private upsertDesignNoteCore(snapshot: ContentSnapshot, note: DesignNote): string | null {
    const notes = snapshot.designNotes = this.designNotesOf(snapshot);
    const idx = notes.findIndex(n => n.id === note.id);
    if (idx >= 0) notes[idx] = note; else notes.push(note);
    return null;
  }

  upsertDesignNote(versionId: string, note: DesignNote): Promise<DraftResult<DesignNote>> {
    return this.editDraft<DraftResult<DesignNote>>(versionId, async snapshot => {
      this.upsertDesignNoteCore(snapshot, note);
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.designNotes ?? [] };
    });
  }

  private deleteDesignNoteCore(snapshot: ContentSnapshot, id: string): string | null {
    const notes = snapshot.designNotes = this.designNotesOf(snapshot);
    const idx = notes.findIndex(n => n.id === id);
    if (idx < 0) return 'Design note not found.';
    notes.splice(idx, 1);
    return null;
  }

  deleteDesignNote(versionId: string, id: string): Promise<DraftResult<DesignNote>> {
    return this.editDraft<DraftResult<DesignNote>>(versionId, async snapshot => {
      const err = this.deleteDesignNoteCore(snapshot, id);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: snapshot.designNotes ?? [] };
    });
  }

  // --- World: tiles ---

  private upsertTileCore(snapshot: ContentSnapshot, input: Omit<WorldTileDefinition, 'id'> & { id?: string }): string | null {
    const zoneConflict = zoneMapConflict(snapshot.world.tiles, input);
    if (zoneConflict) return zoneConflict;
    const wrongInn = innProblems(input.inn);
    if (wrongInn.length > 0) return wrongInn.join(' ');
    if (input.worldGate !== undefined && input.worldGate !== true) return WORLD_GATE_SHAPE_ERROR;
    const wrongHomes = roomHomePlansProblems(input.homePlanIds);
    if (wrongHomes.length > 0) return wrongHomes.join(' ');
    const effectProblems = input.effects === 'none' ? [] : roomEffectProblems(input.effects);
    if (effectProblems.length > 0) return effectProblems.join(' ');
    const wrongHarvest = input.harvest === 'none' ? [] : harvestProblems(input.harvest);
    if (wrongHarvest.length > 0) return wrongHarvest.join(' ');
    const rewardProblems = defendableProblems(input.defendable);
    if (rewardProblems.length > 0) return rewardProblems.join(' ');

    const idx = snapshot.world.tiles.findIndex(t => t.mapId === input.mapId && t.col === input.col && t.row === input.row);
    if (idx >= 0) {
      // Preserve the existing GUID on update.
      snapshot.world.tiles[idx] = { ...input, id: snapshot.world.tiles[idx].id };
    } else {
      snapshot.world.tiles.push({ ...input, id: crypto.randomUUID() });
    }
    return null;
  }

  upsertTile(versionId: string, input: Omit<WorldTileDefinition, 'id'> & { id?: string }): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      const err = this.upsertTileCore(snapshot, input);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  /** Create-or-update several tiles in one load+save. Used by the MCP `upsert_tiles` tool. */
  upsertTilesBulk(versionId: string, inputs: (Omit<WorldTileDefinition, 'id'> & { id?: string })[]): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      for (const input of inputs) {
        const err = this.upsertTileCore(snapshot, input);
        if (err) return { success: false, status: 400, error: err };
      }
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  private deleteTileCore(snapshot: ContentSnapshot, mapId: string, col: number, row: number): string | null {
    const { startTile } = snapshot.world;
    if (mapId === snapshot.world.defaultMapId && startTile.col === col && startTile.row === row) {
      return 'Cannot delete the start tile.';
    }
    const idx = snapshot.world.tiles.findIndex(t => t.mapId === mapId && t.col === col && t.row === row);
    if (idx < 0) return 'Tile not found.';
    const inbound = snapshot.world.tiles.find(t => t.transitions?.some(tr => tr.tileId === snapshot.world.tiles[idx].id));
    if (inbound) return `A transition in "${inbound.name}" links to this room. Remove it first.`;
    const boss = bossInRoom(this.bossesFor(snapshot), snapshot.world.tiles[idx].id);
    if (boss) return `The timed boss "${boss.name}" rises in this room. Move or delete it first.`;
    snapshot.world.tiles.splice(idx, 1);
    return null;
  }

  deleteTile(versionId: string, mapId: string, col: number, row: number): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      const err = this.deleteTileCore(snapshot, mapId, col, row);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  /**
   * Delete several tiles in one load+save. Used by the MCP `delete_tiles` tool.
   * All-or-nothing: aborts without persisting on the first tile that can't be deleted.
   */
  deleteTilesBulk(versionId: string, refs: { mapId: string; col: number; row: number }[]): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      for (const ref of refs) {
        const err = this.deleteTileCore(snapshot, ref.mapId, ref.col, ref.row);
        if (err) return { success: false, status: 400, error: err };
      }
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  /** Applies one Map Editor edit, all or nothing. Refuses with 409 where the draft changed underneath, unless `force`. */
  applyWorldEdit(versionId: string, edit: WorldEdit, force = false): Promise<DraftWorldEditResult> {
    return this.editDraft<DraftWorldEditResult>(versionId, async snapshot => {
      const { world } = snapshot;
      const before = world.tiles.map(tile => tile.id);
      const outcome = applyWorldEdit(world, edit, { newId: () => crypto.randomUUID(), force });
      if (!outcome.ok) {
        return 'conflicts' in outcome
          ? { success: false, status: 409, error: 'These rooms were changed by someone else.', conflicts: outcome.conflicts, world }
          : { success: false, status: 400, error: outcome.error };
      }
      const rooms = new Set(world.tiles.map(tile => tile.id));
      const deleted = new Set(before.filter(id => !rooms.has(id)));
      const boss = deleted.size > 0 ? this.bossesFor(snapshot).find(({ tileId }) => deleted.has(tileId)) : undefined;
      if (boss) return { success: false, status: 400, error: `The timed boss "${boss.name}" rises in a room this edit deletes. Move or delete it first.` };
      if (!isEmptyWorldEdit(outcome.applied)) await this.persist(versionId, snapshot);
      return { success: true, world, applied: outcome.applied, skipped: outcome.skipped };
    });
  }

  /** `mapId` defaults to the draft's own default map when omitted (mirrors the live route). */
  setStartTile(versionId: string, mapId: string | undefined, col: number, row: number): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      mapId = mapId || snapshot.world.defaultMapId;
      const tile = snapshot.world.tiles.find(t => t.mapId === mapId && t.col === col && t.row === row);
      if (!tile) return { success: false, status: 400, error: 'Tile not found.' };
      const meta = snapshot.world.maps.find(m => m.id === mapId);
      if (meta) meta.startTile = { col, row };
      if (mapId === snapshot.world.defaultMapId) snapshot.world.startTile = { col, row };
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  /** Changes the guild war settings; null puts one back to its default. */
  setGuildWarSettings(versionId: string, change: unknown): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      const changed = changeGuildWarSettings(snapshot.world.guildWar, change);
      if ('error' in changed) return { success: false, status: 400, error: changed.error };
      snapshot.world.guildWar = changed.settings;
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  // --- World: maps ---

  upsertMap(versionId: string, change: WorldMapChange): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      const changed = changedMap(snapshot.world.maps, change);
      if ('error' in changed) return { success: false, status: 400, error: changed.error };
      const idx = snapshot.world.maps.findIndex(m => m.id === change.id);
      if (idx >= 0) snapshot.world.maps[idx] = changed.map;
      else snapshot.world.maps.push(changed.map);
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  deleteMap(versionId: string, mapId: string): Promise<DraftWorldResult> {
    return this.editDraft<DraftWorldResult>(versionId, async snapshot => {
      if (mapId === snapshot.world.defaultMapId) return { success: false, status: 400, error: 'Cannot delete the default map.' };
      if (snapshot.world.tiles.some(t => t.mapId === mapId)) return { success: false, status: 400, error: "Delete or move this map's rooms first." };
      const inbound = snapshot.world.tiles.find(t => t.transitions?.some(tr => tr.mapId === mapId));
      if (inbound) return { success: false, status: 400, error: `A transition in "${inbound.name}" still leads to this map. Remove it first.` };
      snapshot.world.maps = mapsWithout(snapshot.world.maps, mapId);
      snapshot.mapScenery = sceneryOfMaps(this.mapSceneryOf(snapshot), snapshot.world);
      await this.persist(versionId, snapshot);
      return { success: true, world: snapshot.world };
    });
  }

  // --- Zone merge and text replace (MCP write tools) ---

  /** Folds zones into one, keeping every room's fights, starter status and map. See docs/architecture/content.md → Merging zones. */
  mergeZones(versionId: string, input: MergeZonesInput): Promise<DraftMergeZonesResult> {
    return this.editDraft<DraftMergeZonesResult>(versionId, async snapshot => {
      const tileTypes = snapshot.tileTypes?.length ? snapshot.tileTypes : Object.values(this.liveContent().getAllTileTypes());
      const kept = cutscenesOf(snapshot, liveContentOf(this.liveContent()));
      if (kept?.some(scene => cutsceneTriggers(scene).some(t => t.kind === 'enter_zone' && input.from.includes(t.zoneId)))) snapshot.cutscenes = kept;
      const outcome = mergeZonesInSnapshot(snapshot, input, tileTypes);
      if (typeof outcome === 'string') return { success: false, status: 400, error: outcome };
      await this.persist(versionId, snapshot);
      return { success: true, ...outcome };
    });
  }

  /** Exact, case-sensitive replace across player-facing text. Persists only when `dryRun` is false. */
  replaceText(versionId: string, input: ReplaceTextInput): Promise<DraftReplaceTextResult> {
    return this.editDraft<DraftReplaceTextResult>(versionId, async snapshot => {
      const { find, replace, types, dryRun } = input;
      if (find.length < REPLACE_TEXT_MIN_FIND_LENGTH) {
        return { success: false, status: 400, error: `find must be at least ${REPLACE_TEXT_MIN_FIND_LENGTH} characters.` };
      }
      if (find === replace) return { success: false, status: 400, error: 'find and replace are the same.' };
      const borrowed = (['cutscenes', 'lore', 'themes', 'cosmetics', 'bossSchedules', 'seasons', 'arenas', 'factions', 'homePlans', 'emotes'] as const).filter(type => snapshot[type] === undefined && types.includes(type));
      if (borrowed.includes('cutscenes')) this.cutscenesOf(snapshot);
      if (borrowed.includes('lore')) this.loreOf(snapshot);
      if (borrowed.includes('themes')) snapshot.themes = structuredClone(this.themesOf(snapshot));
      if (borrowed.includes('cosmetics')) snapshot.cosmetics = structuredClone(this.cosmeticsOf(snapshot));
      if (borrowed.includes('emotes')) snapshot.emotes = structuredClone(this.emotesOf(snapshot));
      if (borrowed.includes('bossSchedules')) snapshot.bossSchedules = this.bossesFor(snapshot);
      if (borrowed.includes('seasons')) snapshot.seasons = structuredClone(this.seasonsOf(snapshot));
      if (borrowed.includes('arenas')) snapshot.arenas = structuredClone(this.arenasOf(snapshot));
      if (borrowed.includes('factions')) snapshot.factions = structuredClone(this.factionsOf(snapshot));
      if (borrowed.includes('homePlans')) snapshot.homePlans = structuredClone(this.homePlansOf(snapshot));
      const borrowsPerks = types.includes('guildPerks') && snapshot.gameRules?.guildLevels === undefined;
      if (borrowsPerks) snapshot.gameRules = { ...snapshot.gameRules, guildLevels: structuredClone(this.gameRulesOf(snapshot).guildLevels) };
      const plan = planTextReplace(snapshot, find, replace, types);
      for (const type of borrowed) if (!plan.changes.some(c => c.type === type)) delete snapshot[type];
      if (borrowsPerks && !plan.changes.some(c => c.type === 'guildPerks')) delete snapshot.gameRules!.guildLevels;
      if (dryRun || plan.changes.length === 0) {
        return { success: true, totalMatches: plan.totalMatches, changes: plan.changes, applied: false };
      }
      plan.apply();
      const err = this.changedSkillProblems(snapshot, plan.changes) ?? this.changedCutsceneProblems(snapshot, plan.changes)
        ?? this.changedLoreProblems(snapshot, plan.changes) ?? this.changedThemeProblems(snapshot, plan.changes)
        ?? this.changedSeasonProblems(snapshot, plan.changes) ?? this.changedArenaProblems(snapshot, plan.changes) ?? this.changedFactionProblems(snapshot, plan.changes) ?? this.changedHomePlanProblems(snapshot, plan.changes) ?? this.changedCosmeticProblems(snapshot, plan.changes) ?? this.changedEmoteProblems(snapshot, plan.changes) ?? this.changedBossProblems(snapshot, plan.changes) ?? this.changedSetProblems(snapshot, plan.changes)
        ?? this.changedHarvestProblems(snapshot, plan.changes) ?? this.changedInnProblems(snapshot, plan.changes) ?? this.changedGuildPerkProblems(snapshot, plan.changes) ?? this.changedDungeonProblems(snapshot, plan.changes);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, totalMatches: plan.totalMatches, changes: plan.changes, applied: true };
    });
  }

  private changedSkillProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'skills').map(c => c.id));
    if (changedIds.size === 0) return null;
    const skills = snapshot.skills ?? [];
    const content = { skills: Object.fromEntries(skills.map(s => [s.id, s])), slotSchedules: {} };
    for (const skill of skills) {
      if (!changedIds.has(skill.id)) continue;
      const errors = validateSkillDefinition(migrateLegacySkill(skill), content);
      if (errors.length > 0) return `Skill "${skill.id}" would fail validation: ${errors.join(' ')}`;
    }
    return null;
  }

  private changedGuildPerkProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const problems = changes.some(c => c.type === 'guildPerks') ? guildLevelsProblems(snapshot.gameRules?.guildLevels) : [];
    return problems.length > 0 ? `Guild levels would fail validation: ${problems.join(' ')}` : null;
  }

  private changedCutsceneProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'cutscenes').map(c => c.id));
    for (const scene of snapshot.cutscenes ?? []) {
      const problems = changedIds.has(scene.id) ? cutsceneProblems(scene) : [];
      if (problems.length > 0) return `Cutscene '${scene.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedSetProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'sets').map(c => c.id));
    const problems = (snapshot.sets ?? []).flatMap(set => (changedIds.has(set.id) ? setLooksProblems(set) : []));
    return problems.length > 0 ? problems.join(' ') : null;
  }

  private changedHarvestProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changed = new Set(changes.filter(c => c.field.startsWith('harvest.')).map(c => `${c.type}:${c.id}`));
    const places = [
      ...snapshot.world.tiles.map(room => ({ key: `rooms:${room.id}`, label: `Room '${room.name}' (${room.id})`, harvest: room.harvest })),
      ...(snapshot.tileTypes ?? []).map(type => ({ key: `tileTypes:${type.id}`, label: `Tile type '${type.id}'`, harvest: type.harvest })),
    ];
    for (const { key, label, harvest } of places) {
      const problems = changed.has(key) ? harvestProblems(harvest) : [];
      if (problems.length > 0) return `${label} would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedInnProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'rooms' && c.field === 'inn.name').map(c => c.id));
    for (const room of snapshot.world.tiles) {
      const problems = changedIds.has(room.id) ? innProblems(room.inn) : [];
      if (problems.length > 0) return `Room '${room.name}' (${room.id}) would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedLoreProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'lore').map(c => c.id));
    for (const page of snapshot.lore ?? []) {
      const problems = changedIds.has(page.id) ? loreProblems(page) : [];
      if (problems.length > 0) return `Lore page '${page.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedArenaProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'arenas').map(c => c.id));
    for (const arena of snapshot.arenas ?? []) {
      const problems = changedIds.has(arena.id) ? arenaProblems(arena) : [];
      if (problems.length > 0) return `Arena '${arena.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedSeasonProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'seasons').map(c => c.id));
    for (const season of snapshot.seasons ?? []) {
      const problems = changedIds.has(season.id) ? seasonProblems(season) : [];
      if (problems.length > 0) return `Season '${season.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedFactionProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'factions').map(c => c.id));
    for (const faction of snapshot.factions ?? []) {
      const problems = changedIds.has(faction.id) ? factionProblems(faction) : [];
      if (problems.length > 0) return `Faction '${faction.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedHomePlanProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'homePlans').map(c => c.id));
    for (const plan of snapshot.homePlans ?? []) {
      const problems = changedIds.has(plan.id) ? homePlanProblems(plan) : [];
      if (problems.length > 0) return `Home plan '${plan.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedEmoteProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'emotes').map(c => c.id));
    for (const emote of snapshot.emotes ?? []) {
      const problems = changedIds.has(emote.id) ? emoteEntryProblems(emote) : [];
      if (problems.length > 0) return `Emote '${emote.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedCosmeticProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'cosmetics').map(c => c.id));
    for (const cosmetic of snapshot.cosmetics ?? []) {
      const problems = changedIds.has(cosmetic.id) ? cosmeticProblems(cosmetic) : [];
      if (problems.length > 0) return `Cosmetic '${cosmetic.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedBossProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'bossSchedules').map(c => c.id));
    for (const boss of snapshot.bossSchedules ?? []) {
      const problems = changedIds.has(boss.id) ? bossScheduleProblems(boss) : [];
      if (problems.length > 0) return `Timed boss '${boss.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedThemeProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'themes').map(c => c.id));
    for (const theme of snapshot.themes ?? []) {
      const problems = changedIds.has(theme.id) ? themeProblems(theme) : [];
      if (problems.length > 0) return `Theme '${theme.id}' would fail validation: ${problems.join(' ')}`;
    }
    return null;
  }

  private changedDungeonProblems(snapshot: ContentSnapshot, changes: readonly TextChange[]): string | null {
    const changedIds = new Set(changes.filter(c => c.type === 'dungeons').map(c => c.id));
    const problems = (snapshot.dungeons ?? []).flatMap(dungeon => (changedIds.has(dungeon.id) ? dungeonRoguelikeProblems(dungeon) : []));
    return problems.length > 0 ? `Would fail validation: ${problems.join(' ')}` : null;
  }

  // --- Generic dispatch (MCP write tools) ---

  /** Reads a type's array off an already-loaded snapshot (defaulting absent optional arrays to [], cutscenes, lore, themes, cosmetics, seasons, arenas, factions, home plans, emotes, design notes, timed bosses and scenery to what is live). */
  getContentArray(type: DraftContentType, snapshot: ContentSnapshot): unknown[] {
    switch (type) {
      case 'monsters': return snapshot.monsters;
      case 'items': return snapshot.items;
      case 'zones': return snapshot.zones;
      case 'sets': return snapshot.sets ?? [];
      case 'shops': return snapshot.shops ?? [];
      case 'henchmen': return snapshot.henchmen ?? [];
      case 'recipes': return snapshot.recipes ?? [];
      case 'npcs': return snapshot.npcs ?? [];
      case 'quests': return snapshot.quests ?? [];
      case 'dungeons': return snapshot.dungeons ?? [];
      case 'encounters': return snapshot.encounters ?? [];
      case 'tileTypes': return snapshot.tileTypes ?? [];
      case 'skills': return snapshot.skills ?? [];
      case 'designNotes': return this.designNotesOf(snapshot);
      case 'worldEvents': return snapshot.worldEvents ?? [];
      case 'bossSchedules': return this.bossesFor(snapshot);
      case 'mapScenery': return this.mapSceneryOf(snapshot);
      case 'cutscenes': return cutscenesOf(snapshot, liveContentOf(this.liveContent())) ?? [];
      case 'lore': return loreOf(snapshot, liveContentOf(this.liveContent())) ?? [];
      case 'themes': return snapshot.themes ?? Object.values(this.liveContent().getAllThemes());
      case 'cosmetics': return snapshot.cosmetics ?? Object.values(this.liveContent().getAllCosmetics());
      case 'seasons': return this.seasonsOf(snapshot);
      case 'arenas': return this.arenasOf(snapshot);
      case 'factions': return this.factionsOf(snapshot);
      case 'homePlans': return this.homePlansOf(snapshot);
      case 'emotes': return snapshot.emotes ?? Object.values(this.liveContent().getAllEmotes());
    }
  }

  /** Validates + mutates an already-loaded snapshot in place. Returns an error message, or null on success. */
  private upsertCoreByType(type: DraftContentType, snapshot: ContentSnapshot, entry: unknown): string | null {
    const e = entry as Record<string, unknown>;
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id) {
      return 'Entry must be an object with a non-empty string "id".';
    }
    switch (type) {
      case 'monsters': return this.upsertMonsterCore(snapshot, entry as MonsterDefinition);
      case 'items': return this.upsertItemCore(snapshot, entry as ItemDefinition);
      case 'sets': return this.upsertSetCore(snapshot, entry as SetDefinition);
      case 'shops': return this.upsertShopCore(snapshot, entry as ShopDefinition);
      case 'henchmen': return this.upsertHenchmanCore(snapshot, entry as HenchmanDefinition);
      case 'recipes': return this.upsertRecipeCore(snapshot, entry as RecipeDefinition);
      case 'npcs': return this.upsertNpcCore(snapshot, entry as NpcDefinition);
      case 'quests': return this.upsertQuestCore(snapshot, entry as QuestDefinition);
      case 'dungeons': return this.upsertDungeonCore(snapshot, entry as DungeonDefinition);
      case 'zones': return this.upsertZoneCore(snapshot, entry as ZoneDefinition);
      case 'encounters': return this.upsertEncounterCore(snapshot, entry as EncounterDefinition);
      case 'tileTypes': return this.upsertTileTypeCore(snapshot, entry as TileTypeDefinition);
      case 'skills': return this.upsertSkillCore(snapshot, entry as SkillDefinition);
      case 'designNotes': return this.upsertDesignNoteCore(snapshot, entry as DesignNote);
      case 'worldEvents': return this.upsertWorldEventCore(snapshot, entry as WorldEventDefinition);
      case 'bossSchedules': return this.upsertBossScheduleCore(snapshot, entry as BossSchedule);
      case 'mapScenery': return this.upsertMapSceneryCore(snapshot, entry as MapSceneryDefinition);
      case 'cutscenes': return this.upsertCutsceneCore(snapshot, entry as CutsceneDefinition);
      case 'lore': return this.upsertLoreCore(snapshot, entry as LoreDefinition);
      case 'themes': return this.upsertThemeCore(snapshot, entry as ThemeDefinition);
      case 'cosmetics': return this.upsertCosmeticCore(snapshot, entry as CosmeticDefinition);
      case 'seasons': return this.upsertSeasonCore(snapshot, entry as SeasonDefinition);
      case 'arenas': return this.upsertArenaCore(snapshot, entry as ArenaDefinition);
      case 'factions': return this.upsertFactionCore(snapshot, entry as FactionDefinition);
      case 'homePlans': return this.upsertHomePlanCore(snapshot, entry as HomePlanDefinition);
      case 'emotes': return this.upsertEmoteCore(snapshot, entry as EmoteDefinition);
    }
  }

  /** Create-or-update one entry of `type` in a draft. Used by the MCP `upsert_content` tool. */
  upsertContent(type: DraftContentType, versionId: string, entry: unknown): Promise<DraftResult<unknown>> {
    return this.editDraft<DraftResult<unknown>>(versionId, async snapshot => {
      const err = this.upsertCoreByType(type, snapshot, entry);
      if (err) return { success: false, status: 400, error: err };
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.getContentArray(type, snapshot) };
    });
  }

  /**
   * Create-or-update several entries of `type` in ONE load + ONE save. Used by
   * `upsert_content_bulk` and the `/bulk` admin routes. All-or-nothing: if any entry
   * fails validation, nothing is persisted — fix the bad entry and resubmit the whole
   * batch (upserts are idempotent by id, so re-submitting already-applied entries is safe).
   */
  upsertContentBulk(type: DraftContentType, versionId: string, entries: unknown[]): Promise<DraftResult<unknown>> {
    return this.editDraft<DraftResult<unknown>>(versionId, async snapshot => {
      for (const entry of entries) {
        const err = this.upsertCoreByType(type, snapshot, entry);
        if (err) return { success: false, status: 400, error: err };
      }
      await this.persist(versionId, snapshot);
      return { success: true, snapshot, entries: this.getContentArray(type, snapshot) };
    });
  }

  /** Delete one entry of `type` from a draft by id. Used by the MCP `delete_content` tool. */
  async deleteContent(type: DraftContentType, versionId: string, id: string): Promise<DraftResult<unknown>> {
    switch (type) {
      case 'monsters': return this.deleteMonster(versionId, id);
      case 'items': return this.deleteItem(versionId, id);
      case 'sets': return this.deleteSet(versionId, id);
      case 'shops': return this.deleteShop(versionId, id);
      case 'henchmen': return this.deleteHenchman(versionId, id);
      case 'recipes': return this.deleteRecipe(versionId, id);
      case 'npcs': return this.deleteNpc(versionId, id);
      case 'quests': return this.deleteQuest(versionId, id);
      case 'dungeons': return this.deleteDungeon(versionId, id);
      case 'zones': return this.deleteZone(versionId, id);
      case 'encounters': return this.deleteEncounter(versionId, id);
      case 'tileTypes': return this.deleteTileType(versionId, id);
      case 'skills': return this.deleteSkill(versionId, id);
      case 'designNotes': return this.deleteDesignNote(versionId, id);
      case 'worldEvents': return this.deleteWorldEvent(versionId, id);
      case 'bossSchedules': return this.deleteBossSchedule(versionId, id);
      case 'mapScenery': return this.deleteMapScenery(versionId, id);
      case 'cutscenes': return this.deleteCutscene(versionId, id);
      case 'lore': return this.deleteLore(versionId, id);
      case 'themes': return this.deleteTheme(versionId, id);
      case 'cosmetics': return this.deleteCosmetic(versionId, id);
      case 'seasons': return this.deleteSeason(versionId, id);
      case 'arenas': return this.deleteArena(versionId, id);
      case 'factions': return this.deleteFaction(versionId, id);
      case 'homePlans': return this.deleteHomePlan(versionId, id);
      case 'emotes': return this.deleteEmote(versionId, id);
    }
  }
}
