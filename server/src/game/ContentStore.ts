import path from 'path';
import crypto from 'crypto';
import type { MonsterDefinition, ItemDefinition, ZoneDefinition, WorldData, WorldTileDefinition, WorldMapMeta, WorldMapChange, EncounterDefinition, EncounterTableEntry, TileTypeDefinition } from '@idle-party-rpg/shared';
import type { SetDefinition } from '@idle-party-rpg/shared';
import type { ShopDefinition } from '@idle-party-rpg/shared';
import { changeGuildWarSettings, changedMap, isGuildHallType, mapsWithout, roomRewarding, zoneMapConflict, isVariantKey, itemTableOf, resolveItemVariant } from '@idle-party-rpg/shared';
import type { HenchmanDefinition } from '@idle-party-rpg/shared';
import type { RecipeDefinition } from '@idle-party-rpg/shared';
import type { NpcDefinition } from '@idle-party-rpg/shared';
import type { QuestDefinition } from '@idle-party-rpg/shared';
import type { DungeonDefinition } from '@idle-party-rpg/shared';
import type { SkillDefinition, SkillSlot } from '@idle-party-rpg/shared';
import { changeGameRules, everyGameRule } from '@idle-party-rpg/shared';
import type { GameRules } from '@idle-party-rpg/shared';
import { bossInRoom, bossRewarding, bossWithEncounter } from './BossContent.js';
import { deletedCosmeticProblem, soldCosmeticProblem } from './CosmeticShops.js';
import { dungeonNeedsEncounter } from './DungeonContent.js';
import { deletedPrizeProblem, givenCosmeticProblem } from './SeasonContent.js';
import type { PrizesInPlay } from './SeasonContent.js';
import { deletedArenaPrizeProblem, deletedArenaProblem, wonCosmeticProblem } from './ArenaContent.js';
import type { ArenaPrizesInPlay } from './ArenaContent.js';
import { emoteRefusal } from './EmoteContent.js';
import { deletedFactionProblem, deletedFactionTitleProblem, factionTitleProblem } from './FactionContent.js';
import { deletedHomePlanProblem } from './HomeContent.js';
import type { ArenaDefinition, FactionDefinition, HomePlanDefinition, SeasonDefinition, BossSchedule, CosmeticDefinition, CutsceneDefinition, DesignNote, EmoteDefinition, LoreDefinition, MapSceneryDefinition, ThemeDefinition, WorldEventDefinition } from '@idle-party-rpg/shared';
import { SEED_MONSTERS, SEED_ITEMS, SEED_ZONES, SEED_ENCOUNTERS, SEED_TILE_TYPES, SEED_RECIPES, SEED_NPCS, SEED_HENCHMEN, SEED_DUNGEONS, SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES, TILE_CONFIGS, migrateLegacySet, migrateLegacySkill, findSetConflicts, DEFAULT_MAP_ID, migrateWorldData } from '@idle-party-rpg/shared';
import { TileType } from '@idle-party-rpg/shared';
import { ACCOUNTS_FILE } from '../auth/AccountStore.js';
import { backUpDataFiles } from './BootBackup.js';
import { findHarvestOf } from './HarvestContent.js';
import { migrateItem } from './migrateItem.js';
import { recipeNeedsType } from './RecipeStations.js';
import { findRecipeTeacher } from './RecipeTeachers.js';
import { UnreadableDataFileError, displayPath, isJsonObject, pathExists, readJsonFile, writeFileAtomic } from './JsonFiles.js';
import { checkSceneryAhead } from './SceneryChecks.js';
import { sceneryNeedsType, sceneryOfMaps, sceneryToKeep } from './SceneryLinks.js';
import { lookNeedsType } from './TileLookLinks.js';
import { MANIFEST_FILE } from './VersionStore.js';

/** Generated definitions merged only where their id is still free. */
export interface SeedDefinitions {
  encounters?: EncounterDefinition[];
  monsters?: MonsterDefinition[];
  dungeons?: DungeonDefinition[];
  cutscenes?: CutsceneDefinition[];
}

export interface SeedUpgrade extends SeedDefinitions {
  zoneTables?: { zoneId: string; encounterTable: EncounterTableEntry[] }[];
  tiles?: WorldTileDefinition[];
}

const DATA_DIR = path.resolve('data');
const MONSTERS_FILE = path.join(DATA_DIR, 'monsters.json');
const ITEMS_FILE = path.join(DATA_DIR, 'items.json');
const ZONES_FILE = path.join(DATA_DIR, 'zones.json');
const WORLD_FILE = path.join(DATA_DIR, 'world.json');
const ENCOUNTERS_FILE = path.join(DATA_DIR, 'encounters.json');
const SETS_FILE = path.join(DATA_DIR, 'sets.json');
const SHOPS_FILE = path.join(DATA_DIR, 'shops.json');
const HENCHMEN_FILE = path.join(DATA_DIR, 'henchmen.json');
const TILE_TYPES_FILE = path.join(DATA_DIR, 'tile-types.json');
const RECIPES_FILE = path.join(DATA_DIR, 'recipes.json');
const NPCS_FILE = path.join(DATA_DIR, 'npcs.json');
const QUESTS_FILE = path.join(DATA_DIR, 'quests.json');
const DUNGEONS_FILE = path.join(DATA_DIR, 'dungeons.json');
const SKILLS_FILE = path.join(DATA_DIR, 'skills.json');
const SKILL_SLOTS_FILE = path.join(DATA_DIR, 'skill-slots.json');
const DESIGN_NOTES_FILE = path.join(DATA_DIR, 'design-notes.json');
const WORLD_EVENTS_FILE = path.join(DATA_DIR, 'world-events.json');
const BOSS_SCHEDULES_FILE = path.join(DATA_DIR, 'boss-schedules', 'schedules.json');
const MAP_SCENERY_FILE = path.join(DATA_DIR, 'map-scenery.json');
const CUTSCENES_FILE = path.join(DATA_DIR, 'cutscenes.json');
const LORE_FILE = path.join(DATA_DIR, 'lore', 'pages.json');
const THEMES_FILE = path.join(DATA_DIR, 'themes.json');
const COSMETICS_FILE = path.join(DATA_DIR, 'cosmetics', 'cosmetics.json');
const SEASONS_FILE = path.join(DATA_DIR, 'seasons', 'seasons.json');
const ARENAS_FILE = path.join(DATA_DIR, 'arenas', 'arenas.json');
const FACTIONS_FILE = path.join(DATA_DIR, 'factions', 'factions.json');
const HOME_PLANS_FILE = path.join(DATA_DIR, 'home-plans', 'home-plans.json');
const EMOTES_FILE = path.join(DATA_DIR, 'emotes', 'emotes.json');
const GAME_RULES_FILE = path.join(DATA_DIR, 'game-rules.json');
const OPTIONAL_CONTENT_FILES = [
  ENCOUNTERS_FILE, SETS_FILE, SHOPS_FILE, HENCHMEN_FILE, TILE_TYPES_FILE, RECIPES_FILE, NPCS_FILE, QUESTS_FILE,
  DUNGEONS_FILE, SKILLS_FILE, SKILL_SLOTS_FILE, DESIGN_NOTES_FILE, WORLD_EVENTS_FILE, MAP_SCENERY_FILE, CUTSCENES_FILE, LORE_FILE, THEMES_FILE, COSMETICS_FILE, EMOTES_FILE, GAME_RULES_FILE, BOSS_SCHEDULES_FILE, SEASONS_FILE, ARENAS_FILE, FACTIONS_FILE, HOME_PLANS_FILE,
];
const CONTENT_FILES = [MONSTERS_FILE, ITEMS_FILE, ZONES_FILE, WORLD_FILE, ...OPTIONAL_CONTENT_FILES];

/**
 * Loads and manages game content from JSON files in data/. Seeds defaults only when no content
 * file exists; a damaged or missing one stops the load. See docs/architecture/persistence.md.
 */
export class ContentStore {
  private monsters = new Map<string, MonsterDefinition>();
  private items = new Map<string, ItemDefinition>();
  private zones = new Map<string, ZoneDefinition>();
  private encounters = new Map<string, EncounterDefinition>();
  private sets = new Map<string, SetDefinition>();
  private shops = new Map<string, ShopDefinition>();
  private henchmen = new Map<string, HenchmanDefinition>();
  private tileTypes = new Map<string, TileTypeDefinition>();
  private recipes = new Map<string, RecipeDefinition>();
  private npcs = new Map<string, NpcDefinition>();
  private quests = new Map<string, QuestDefinition>();
  private questRevision = 0;
  private questCatalog: Readonly<Record<string, QuestDefinition>> | null = null;
  private npcQuestIdList: readonly string[] | null = null;
  private dungeons = new Map<string, DungeonDefinition>();
  private skills = new Map<string, SkillDefinition>();
  private skillSlotSchedules = new Map<string, SkillSlot[]>();
  private designNotes = new Map<string, DesignNote>();
  private worldEvents = new Map<string, WorldEventDefinition>();
  private bossSchedules = new Map<string, BossSchedule>();
  /** By map id. */
  private mapScenery = new Map<string, MapSceneryDefinition>();
  private cutscenes = new Map<string, CutsceneDefinition>();
  private lore = new Map<string, LoreDefinition>();
  private themes = new Map<string, ThemeDefinition>();
  private cosmetics = new Map<string, CosmeticDefinition>();
  private seasons = new Map<string, SeasonDefinition>();
  /** Set by the game loop. The season under way outlives its entry here, so its prizes have to stay too. */
  prizesInPlay: PrizesInPlay = () => new Map();
  private arenas = new Map<string, ArenaDefinition>();
  /** Set by the game loop, as above: a tournament under way outlives its entry here. */
  arenaPrizesInPlay: ArenaPrizesInPlay = () => new Map();
  private factions = new Map<string, FactionDefinition>();
  private homePlans = new Map<string, HomePlanDefinition>();
  private emotes = new Map<string, EmoteDefinition>();
  private gameRules: GameRules = everyGameRule();
  private timedEffects: { epoch: number; found: boolean } | null = null;
  private world: WorldData = {
    startTile: { col: 0, row: 0 },
    maps: [{ id: DEFAULT_MAP_ID, name: 'Overworld', startTile: { col: 0, row: 0 } }],
    defaultMapId: DEFAULT_MAP_ID,
    tiles: [],
  };
  private epoch = 0;
  private changeCount = 0;
  private writtenChangeCount = 0;
  private writeQueue: Promise<void> = Promise.resolve();

  /** Bumps on every load, save and replace, so anything derived from content (forecasts) can tell it went stale. */
  get contentEpoch(): number {
    return this.epoch;
  }

  async load(): Promise<void> {
    this.epoch++;
    await backUpDataFiles(DATA_DIR, [...CONTENT_FILES, MANIFEST_FILE, ACCOUNTS_FILE]);
    const exists = await this.tryLoadAll().catch((err: unknown) => {
      if (err instanceof UnreadableDataFileError) {
        console.error(`[ContentStore] ${displayPath(err.file)} is unreadable. Refusing to start so content isn't replaced. Restore it from a backup or from data/versions/<id>.json, then restart.`, err.cause);
      }
      throw err;
    });
    if (!exists) {
      console.log('[ContentStore] No data files found — seeding defaults');
      this.seedDefaults();
      await this.save();
    }
    this.questContentChanged();
    await checkSceneryAhead(this.mapScenery.values());
  }

  async save(): Promise<void> {
    // Synchronous, before the first await: every mutator calls save() right after changing content.
    this.epoch++;
    this.changeCount++;
    await this.persist();
  }

  /** Write content only if a change hasn't reached disk yet (a failed write); waits for writes in flight either way. */
  async persistIfDirty(): Promise<void> {
    await this.writeQueue.catch(() => {});
    if (this.changeCount > this.writtenChangeCount) await this.persist();
  }

  // --- Accessors ---

  getMonster(id: string): MonsterDefinition | undefined {
    return this.monsters.get(id);
  }

  getAllMonsters(): Record<string, MonsterDefinition> {
    const result: Record<string, MonsterDefinition> = {};
    for (const [id, def] of this.monsters) result[id] = def;
    return result;
  }

  /** A plain item, or the resolved definition of a variant key (upgrades, gems, enchant). */
  getItem(id: string): ItemDefinition | undefined {
    const plain = this.items.get(id);
    if (plain || !isVariantKey(id)) return plain;
    return resolveItemVariant(id, baseId => this.items.get(baseId));
  }

  /** An item table for shared helpers that index by id, resolving variant keys on read. */
  itemTable(): Record<string, ItemDefinition> {
    return itemTableOf(id => this.getItem(id));
  }

  getAllItems(): Record<string, ItemDefinition> {
    const result: Record<string, ItemDefinition> = {};
    for (const [id, def] of this.items) result[id] = def;
    return result;
  }

  getZone(id: string): ZoneDefinition | undefined {
    return this.zones.get(id);
  }

  getAllZones(): Record<string, ZoneDefinition> {
    const result: Record<string, ZoneDefinition> = {};
    for (const [id, def] of this.zones) result[id] = def;
    return result;
  }

  getEncounter(id: string): EncounterDefinition | undefined {
    return this.encounters.get(id);
  }

  getAllEncounters(): Record<string, EncounterDefinition> {
    const result: Record<string, EncounterDefinition> = {};
    for (const [id, def] of this.encounters) result[id] = def;
    return result;
  }

  getSet(id: string): SetDefinition | undefined {
    return this.sets.get(id);
  }

  getAllSets(): Record<string, SetDefinition> {
    const result: Record<string, SetDefinition> = {};
    for (const [id, def] of this.sets) result[id] = def;
    return result;
  }

  getShop(id: string): ShopDefinition | undefined {
    return this.shops.get(id);
  }

  getAllShops(): Record<string, ShopDefinition> {
    const result: Record<string, ShopDefinition> = {};
    for (const [id, def] of this.shops) result[id] = def;
    return result;
  }

  getHenchman(id: string): HenchmanDefinition | undefined {
    return this.henchmen.get(id);
  }

  getAllHenchmen(): Record<string, HenchmanDefinition> {
    const result: Record<string, HenchmanDefinition> = {};
    for (const [id, def] of this.henchmen) result[id] = def;
    return result;
  }

  getTileType(id: string): TileTypeDefinition | undefined {
    return this.tileTypes.get(id);
  }

  getAllTileTypes(): Record<string, TileTypeDefinition> {
    const result: Record<string, TileTypeDefinition> = {};
    for (const [id, def] of this.tileTypes) result[id] = def;
    return result;
  }

  getRecipe(id: string): RecipeDefinition | undefined {
    return this.recipes.get(id);
  }

  getAllRecipes(): Record<string, RecipeDefinition> {
    const result: Record<string, RecipeDefinition> = {};
    for (const [id, def] of this.recipes) result[id] = def;
    return result;
  }

  getAllMapScenery(): Record<string, MapSceneryDefinition> {
    return Object.fromEntries(this.mapScenery);
  }

  getMapScenery(mapId: string): MapSceneryDefinition | undefined {
    return this.mapScenery.get(mapId);
  }

  getAllCutscenes(): Record<string, CutsceneDefinition> {
    return Object.fromEntries(this.cutscenes);
  }

  getCutscene(id: string): CutsceneDefinition | undefined {
    return this.cutscenes.get(id);
  }

  getAllLore(): Record<string, LoreDefinition> {
    return Object.fromEntries(this.lore);
  }

  getLore(id: string): LoreDefinition | undefined {
    return this.lore.get(id);
  }

  /** Every section, null where unset. As authored, so it may hold what a check would refuse, or a newer build's sections. */
  getGameRules(): GameRules {
    return this.gameRules;
  }

  getAllThemes(): Record<string, ThemeDefinition> {
    return Object.fromEntries(this.themes);
  }

  getAllCosmetics(): Record<string, CosmeticDefinition> {
    return Object.fromEntries(this.cosmetics);
  }

  getCosmetic(id: string): CosmeticDefinition | undefined {
    return this.cosmetics.get(id);
  }

  cosmeticList(): Iterable<CosmeticDefinition> {
    return this.cosmetics.values();
  }

  hasCosmetics(): boolean {
    return this.cosmetics.size > 0;
  }

  getAllSeasons(): Record<string, SeasonDefinition> {
    return Object.fromEntries(this.seasons);
  }

  seasonList(): Iterable<SeasonDefinition> {
    return this.seasons.values();
  }

  getAllArenas(): Record<string, ArenaDefinition> {
    return Object.fromEntries(this.arenas);
  }

  arenaList(): Iterable<ArenaDefinition> {
    return this.arenas.values();
  }

  getArena(id: string): ArenaDefinition | undefined {
    return this.arenas.get(id);
  }

  getAllFactions(): Record<string, FactionDefinition> {
    return Object.fromEntries(this.factions);
  }

  getFaction(id: string): FactionDefinition | undefined {
    return this.factions.get(id);
  }

  getAllHomePlans(): Record<string, HomePlanDefinition> {
    return Object.fromEntries(this.homePlans);
  }

  getHomePlan(id: string): HomePlanDefinition | undefined {
    return this.homePlans.get(id);
  }

  getAllEmotes(): Record<string, EmoteDefinition> {
    return Object.fromEntries(this.emotes);
  }

  getEmote(id: string): EmoteDefinition | undefined {
    return this.emotes.get(id);
  }

  emoteList(): Iterable<EmoteDefinition> {
    return this.emotes.values();
  }

  getAllBossSchedules(): Record<string, BossSchedule> {
    return Object.fromEntries(this.bossSchedules);
  }

  getAllWorldEvents(): Record<string, WorldEventDefinition> {
    const result: Record<string, WorldEventDefinition> = {};
    for (const [id, def] of this.worldEvents) result[id] = def;
    return result;
  }

  /** Whether any room effect keeps to hours of the day. Cached until content changes. */
  hasTimedRoomEffects(): boolean {
    if (this.timedEffects?.epoch !== this.epoch) {
      const timed = (effects: unknown) => Array.isArray(effects) && effects.some((effect: { window?: unknown } | null) => effect?.window !== undefined);
      const found = [...this.tileTypes.values()].some(t => timed(t.effects)) || this.world.tiles.some(t => timed(t.effects));
      this.timedEffects = { epoch: this.epoch, found };
    }
    return this.timedEffects.found;
  }

  getNpc(id: string): NpcDefinition | undefined {
    return this.npcs.get(id);
  }

  getAllNpcs(): Record<string, NpcDefinition> {
    const result: Record<string, NpcDefinition> = {};
    for (const [id, def] of this.npcs) result[id] = def;
    return result;
  }

  /** Every quest id some NPC offers, deduped. Cached until an NPC or quest changes. */
  getNpcQuestIds(): readonly string[] {
    this.npcQuestIdList ??= [...new Set([...this.npcs.values()].flatMap(npc => npc.questIds ?? []))];
    return this.npcQuestIdList;
  }

  /** Bumped on every NPC or quest change, so per-player quest caches know when to recompute. */
  getQuestRevision(): number {
    return this.questRevision;
  }

  /** The quest catalog without the per-call copy `getAllQuests` makes. Cached until a quest changes. */
  getQuestCatalog(): Readonly<Record<string, QuestDefinition>> {
    this.questCatalog ??= Object.freeze(this.getAllQuests());
    return this.questCatalog;
  }

  getQuest(id: string): QuestDefinition | undefined {
    return this.quests.get(id);
  }

  /** The quest that ends the tutorial, or null when none is marked. */
  getTutorialQuestId(): string | null {
    return Object.values(this.getQuestCatalog()).find(quest => quest.endsTutorial === true)?.id ?? null;
  }

  getAllQuests(): Record<string, QuestDefinition> {
    const result: Record<string, QuestDefinition> = {};
    for (const [id, def] of this.quests) result[id] = def;
    return result;
  }

  getDesignNote(id: string): DesignNote | undefined {
    return this.designNotes.get(id);
  }

  getAllDesignNotes(): Record<string, DesignNote> {
    const result: Record<string, DesignNote> = {};
    for (const [id, def] of this.designNotes) result[id] = def;
    return result;
  }

  getDungeon(id: string): DungeonDefinition | undefined {
    return this.dungeons.get(id);
  }

  getAllDungeons(): Record<string, DungeonDefinition> {
    const result: Record<string, DungeonDefinition> = {};
    for (const [id, def] of this.dungeons) result[id] = def;
    return result;
  }

  getSkill(id: string): SkillDefinition | undefined {
    return this.skills.get(id);
  }

  getAllSkills(): Record<string, SkillDefinition> {
    const result: Record<string, SkillDefinition> = {};
    for (const [id, def] of this.skills) result[id] = def;
    return result;
  }

  getSkillSlotSchedule(className: string): SkillSlot[] | undefined {
    return this.skillSlotSchedules.get(className);
  }

  getAllSkillSlotSchedules(): Record<string, SkillSlot[]> {
    const result: Record<string, SkillSlot[]> = {};
    for (const [className, slots] of this.skillSlotSchedules) result[className] = slots;
    return result;
  }

  getWorld(): WorldData {
    return this.world;
  }

  getStartTile(): { col: number; row: number } {
    return this.world.startTile;
  }

  getTileById(id: string): WorldTileDefinition | undefined {
    return this.world.tiles.find(t => t.id === id);
  }

  // --- Tile CRUD ---

  async addOrUpdateTile(tile: WorldTileDefinition): Promise<{ success: boolean; error?: string }> {
    const zoneConflict = zoneMapConflict(this.world.tiles, tile);
    if (zoneConflict) return { success: false, error: zoneConflict };

    // Tiles are unique per (mapId, col, row) — two maps may share a (col, row).
    const idx = this.world.tiles.findIndex(t => t.mapId === tile.mapId && t.col === tile.col && t.row === tile.row);
    if (idx >= 0) {
      // Preserve existing GUID on update
      tile.id = this.world.tiles[idx].id;
      this.world.tiles[idx] = tile;
    } else {
      // New tile — generate a GUID
      tile.id = crypto.randomUUID();
      this.world.tiles.push(tile);
    }
    await this.save();
    return { success: true };
  }

  async deleteTile(mapId: string, col: number, row: number): Promise<{ success: boolean; error?: string }> {
    if (mapId === this.world.defaultMapId && this.world.startTile.col === col && this.world.startTile.row === row) {
      return { success: false, error: 'Cannot delete the start tile. Assign a different start tile first.' };
    }

    const idx = this.world.tiles.findIndex(t => t.mapId === mapId && t.col === col && t.row === row);
    if (idx < 0) {
      return { success: false, error: 'Tile not found.' };
    }

    // Block deletion if another room's transition links to this one (dangling link).
    const victim = this.world.tiles[idx];
    const inbound = this.world.tiles.find(t => t.transitions?.some(tr => tr.tileId === victim.id));
    if (inbound) {
      return { success: false, error: `A transition in "${inbound.name}" links to this room. Remove it first.` };
    }
    const boss = bossInRoom(this.bossSchedules.values(), victim.id);
    if (boss) return { success: false, error: `The timed boss "${boss.name}" rises in this room. Move or delete it first.` };

    this.world.tiles.splice(idx, 1);
    await this.save();
    return { success: true };
  }

  /** Set the global spawn tile (a room on the default map). */
  async setStartTile(col: number, row: number): Promise<{ success: boolean; error?: string }> {
    return this.setMapStartTile(this.world.defaultMapId, col, row);
  }

  /** Set a specific map's start (centering/fallback) tile; also the global spawn for the default map. */
  async setMapStartTile(mapId: string, col: number, row: number): Promise<{ success: boolean; error?: string }> {
    const meta = this.world.maps.find(m => m.id === mapId);
    if (!meta) {
      return { success: false, error: 'Map not found.' };
    }
    const tile = this.world.tiles.find(t => t.mapId === mapId && t.col === col && t.row === row);
    if (!tile) {
      return { success: false, error: 'Tile not found.' };
    }
    const tileTypeDef = this.tileTypes.get(tile.type);
    const isTraversable = tileTypeDef ? tileTypeDef.traversable : (TILE_CONFIGS[tile.type as TileType]?.traversable ?? false);
    if (!isTraversable) {
      return { success: false, error: 'Start tile must be traversable.' };
    }
    if (isGuildHallType(tileTypeDef)) {
      return { success: false, error: "Start tile can't be a guild hall." };
    }
    meta.startTile = { col, row };
    if (mapId === this.world.defaultMapId) {
      this.world.startTile = { col, row };
    }
    await this.save();
    return { success: true };
  }

  /** Changes the guild war settings; null puts one back to its default. */
  async setGuildWarSettings(change: unknown): Promise<{ success: boolean; error?: string }> {
    const changed = changeGuildWarSettings(this.world.guildWar, change);
    if ('error' in changed) return { success: false, error: changed.error };
    this.world.guildWar = changed.settings;
    await this.save();
    return { success: true };
  }

  // --- Map CRUD ---

  getMaps(): WorldMapMeta[] {
    return this.world.maps;
  }

  /** Create or rename a map. New maps start with no tiles; the admin adds rooms tagged with `id`. */
  async addOrUpdateMap(change: WorldMapChange): Promise<{ success: boolean; error?: string }> {
    if (!change.id) {
      return { success: false, error: 'Map id is required.' };
    }
    const changed = changedMap(this.world.maps, change);
    if ('error' in changed) return { success: false, error: changed.error };
    const idx = this.world.maps.findIndex(m => m.id === change.id);
    if (idx >= 0) this.world.maps[idx] = changed.map;
    else this.world.maps.push(changed.map);
    await this.save();
    return { success: true };
  }

  async deleteMap(mapId: string): Promise<{ success: boolean; error?: string }> {
    if (mapId === this.world.defaultMapId) {
      return { success: false, error: 'Cannot delete the default map.' };
    }
    if (this.world.tiles.some(t => t.mapId === mapId)) {
      return { success: false, error: "Delete or move this map's rooms first." };
    }
    const inbound = this.world.tiles.find(t => t.transitions?.some(tr => tr.mapId === mapId));
    if (inbound) {
      return { success: false, error: `A transition in "${inbound.name}" still leads to this map. Remove it first.` };
    }
    const idx = this.world.maps.findIndex(m => m.id === mapId);
    if (idx < 0) {
      return { success: false, error: 'Map not found.' };
    }
    this.world.maps = mapsWithout(this.world.maps, mapId);
    this.mapScenery.delete(mapId);
    await this.save();
    return { success: true };
  }

  // --- Monster CRUD ---

  async addOrUpdateMonster(monster: MonsterDefinition): Promise<void> {
    this.monsters.set(monster.id, monster);
    await this.save();
  }

  async deleteMonster(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.monsters.has(id)) {
      return { success: false, error: 'Monster not found.' };
    }
    this.monsters.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Item CRUD ---

  async addOrUpdateItem(item: ItemDefinition): Promise<void> {
    this.items.set(item.id, item);
    await this.save();
  }

  async deleteItem(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.items.has(id)) {
      return { success: false, error: 'Item not found.' };
    }
    // Check if any monster references this item in its drops
    for (const monster of this.monsters.values()) {
      if (monster.drops?.some(d => d.itemId === id)) {
        return { success: false, error: `Cannot delete: item is referenced in ${monster.name}'s drop table.` };
      }
    }
    for (const item of this.items.values()) {
      if (item.id !== id && item.salvage?.some(e => e.itemId === id)) {
        return { success: false, error: `Cannot delete: ${item.name} is salvaged into this item.` };
      }
    }
    const harvestedFrom = findHarvestOf(id, this.tileTypes.values(), this.world.tiles);
    if (harvestedFrom) return { success: false, error: `Cannot delete: item is harvested from ${harvestedFrom}.` };
    const rewarding = roomRewarding(this.world, id);
    if (rewarding) return { success: false, error: `Cannot delete: item is a guild reward of room ${rewarding.name}.` };
    const boss = bossRewarding(this.bossSchedules.values(), id);
    if (boss) return { success: false, error: `Cannot delete: item is a reward of the timed boss "${boss.name}".` };
    this.items.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Zone CRUD ---

  async addOrUpdateZone(zone: ZoneDefinition): Promise<void> {
    this.zones.set(zone.id, zone);
    await this.save();
  }

  /**
   * Bulk-merge generated content (used by the dev seed). Adds the given
   * zones + tiles to the in-memory maps and persists once at the end —
   * much cheaper than 1000 individual `addOrUpdateTile` calls. Skips
   * any tile whose (mapId, col, row) already has a tile so a partial re-seed
   * doesn't clobber existing content. Encounters and monsters are only added
   * when their id is free.
   */
  async mergeSeedContent(
    zones: ZoneDefinition[],
    tiles: WorldTileDefinition[],
    extras: SeedDefinitions = {},
  ): Promise<void> {
    for (const z of zones) this.zones.set(z.id, z);
    const occupied = new Set(this.world.tiles.map(t => `${t.mapId}:${t.col},${t.row}`));
    for (const t of tiles) {
      const key = `${t.mapId}:${t.col},${t.row}`;
      if (occupied.has(key)) continue;
      this.world.tiles.push(t);
      occupied.add(key);
    }
    this.addMissingSeedDefinitions(extras);
    await this.save();
  }

  /**
   * Apply a seed upgrade in one save: add definitions whose ids are missing, replace the listed zone
   * tables, and overwrite the listed tiles in place (keeping each live room's GUID). Deciding what is
   * safe to replace is the caller's job. Returns the change count.
   */
  async upgradeSeedContent(upgrade: SeedUpgrade): Promise<number> {
    let changes = this.addMissingSeedDefinitions(upgrade);
    for (const { zoneId, encounterTable } of upgrade.zoneTables ?? []) {
      const live = this.zones.get(zoneId);
      if (!live) continue;
      this.zones.set(zoneId, { ...live, encounterTable: encounterTable.map(e => ({ ...e })) });
      changes++;
    }
    for (const tile of upgrade.tiles ?? []) {
      const idx = this.world.tiles.findIndex(t => t.mapId === tile.mapId && t.col === tile.col && t.row === tile.row);
      if (idx < 0) continue;
      this.world.tiles[idx] = { ...tile, id: this.world.tiles[idx].id };
      changes++;
    }
    if (changes > 0) await this.save();
    return changes;
  }

  async deleteZone(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.zones.has(id)) {
      return { success: false, error: 'Zone not found.' };
    }
    // Check if any world tile references this zone
    const referencingTile = this.world.tiles.find(t => t.zone === id);
    if (referencingTile) {
      return { success: false, error: `Cannot delete: zone is used by tile "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).` };
    }
    this.zones.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Encounter CRUD ---

  async addOrUpdateEncounter(encounter: EncounterDefinition): Promise<void> {
    this.encounters.set(encounter.id, encounter);
    await this.save();
  }

  async deleteEncounter(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.encounters.has(id)) {
      return { success: false, error: 'Encounter not found.' };
    }
    // Check if any zone or tile references this encounter
    for (const zone of this.zones.values()) {
      if (zone.encounterTable.some(e => e.encounterId === id)) {
        return { success: false, error: `Cannot delete: encounter is referenced by zone "${zone.displayName}".` };
      }
    }
    for (const tile of this.world.tiles) {
      if (tile.encounterTable?.some(e => e.encounterId === id)) {
        return { success: false, error: `Cannot delete: encounter is referenced by tile "${tile.name}" at (${tile.col}, ${tile.row}).` };
      }
    }
    const boss = bossWithEncounter(this.bossSchedules.values(), id);
    if (boss) return { success: false, error: `Cannot delete: encounter is fought by the timed boss "${boss.name}".` };
    const needed = dungeonNeedsEncounter(this.dungeons.values(), id);
    if (needed) return { success: false, error: needed };
    this.encounters.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Set CRUD ---

  /**
   * Add or update a set. Returns { success, error } — fails if the set conflicts with
   * existing sets (same item in two sets that share a class).
   */
  async addOrUpdateSet(set: SetDefinition): Promise<{ success: boolean; error?: string }> {
    const migrated = migrateLegacySet(set);
    const existing = Array.from(this.sets.values()).map(s => migrateLegacySet(s));
    const errors = findSetConflicts(migrated, existing);
    if (errors.length > 0) {
      return { success: false, error: errors.join(' ') };
    }
    this.sets.set(migrated.id, migrated);
    await this.save();
    return { success: true };
  }

  async deleteSet(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.sets.has(id)) {
      return { success: false, error: 'Set not found.' };
    }
    this.sets.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Shop CRUD ---

  async addOrUpdateShop(shop: ShopDefinition): Promise<void> {
    this.shops.set(shop.id, shop);
    await this.save();
  }

  async deleteShop(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.shops.has(id)) {
      return { success: false, error: 'Shop not found.' };
    }
    // Check if any world tile references this shop
    const referencingTile = this.world.tiles.find(t => t.shopId === id);
    if (referencingTile) {
      return { success: false, error: `Cannot delete: shop is used by room "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).` };
    }
    this.shops.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Henchman CRUD ---

  async addOrUpdateHenchman(henchman: HenchmanDefinition): Promise<void> {
    this.henchmen.set(henchman.id, henchman);
    await this.save();
  }

  async deleteHenchman(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.henchmen.has(id)) {
      return { success: false, error: 'Henchman not found.' };
    }
    for (const shop of this.shops.values()) {
      if (shop.henchmanIds?.includes(id)) {
        return { success: false, error: `Cannot delete: henchman is offered by shop "${shop.name}".` };
      }
    }
    this.henchmen.delete(id);
    await this.save();
    return { success: true };
  }

  // --- NPC CRUD ---

  async addOrUpdateNpc(npc: NpcDefinition): Promise<void> {
    this.npcs.set(npc.id, npc);
    this.questContentChanged();
    await this.save();
  }

  async deleteNpc(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.npcs.has(id)) {
      return { success: false, error: 'NPC not found.' };
    }
    const referencingTile = this.world.tiles.find(t => t.npcId === id);
    if (referencingTile) {
      return { success: false, error: `Cannot delete: NPC is placed in room "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).` };
    }
    this.npcs.delete(id);
    this.questContentChanged();
    await this.save();
    return { success: true };
  }

  // --- Quest CRUD ---

  async addOrUpdateQuest(quest: QuestDefinition): Promise<void> {
    this.quests.set(quest.id, quest);
    this.questContentChanged();
    await this.save();
  }

  async deleteQuest(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.quests.has(id)) {
      return { success: false, error: 'Quest not found.' };
    }
    // Block delete if any NPC offers this quest
    for (const npc of this.npcs.values()) {
      if (npc.questIds?.includes(id)) {
        return { success: false, error: `Cannot delete: quest is offered by NPC "${npc.name}".` };
      }
    }
    // Block delete if any other quest depends on this one
    for (const q of this.quests.values()) {
      if (q.prerequisiteQuestIds?.includes(id)) {
        return { success: false, error: `Cannot delete: quest is a prerequisite of "${q.name}".` };
      }
    }
    this.quests.delete(id);
    this.questContentChanged();
    await this.save();
    return { success: true };
  }

  // --- Design Note CRUD ---

  async addOrUpdateDesignNote(note: DesignNote): Promise<void> {
    this.designNotes.set(note.id, note);
    await this.save();
  }

  async deleteDesignNote(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.designNotes.has(id)) {
      return { success: false, error: 'Design note not found.' };
    }
    this.designNotes.delete(id);
    await this.save();
    return { success: true };
  }

  // --- World event CRUD ---

  async addOrUpdateMapScenery(scenery: MapSceneryDefinition): Promise<{ success: boolean; error?: string }> {
    if (!this.world.maps.some(m => m.id === scenery.id)) return { success: false, error: 'Map not found.' };
    this.mapScenery.set(scenery.id, scenery);
    await this.save();
    return { success: true };
  }

  async deleteMapScenery(mapId: string): Promise<{ success: boolean; error?: string }> {
    if (!this.mapScenery.delete(mapId)) return { success: false, error: 'This map has no scenery.' };
    await this.save();
    return { success: true };
  }

  async addOrUpdateWorldEvent(event: WorldEventDefinition): Promise<void> {
    this.worldEvents.set(event.id, event);
    await this.save();
  }

  async deleteWorldEvent(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.worldEvents.has(id)) {
      return { success: false, error: 'World event not found.' };
    }
    this.worldEvents.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Timed boss CRUD ---

  async addOrUpdateBossSchedule(boss: BossSchedule): Promise<void> {
    this.bossSchedules.set(boss.id, boss);
    await this.save();
  }

  async deleteBossSchedule(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.bossSchedules.delete(id)) return { success: false, error: 'Timed boss not found.' };
    await this.save();
    return { success: true };
  }

  // --- Cutscene CRUD ---

  async addOrUpdateCutscene(scene: CutsceneDefinition): Promise<void> {
    this.cutscenes.set(scene.id, scene);
    await this.save();
  }

  async deleteCutscene(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.cutscenes.delete(id)) return { success: false, error: 'Cutscene not found.' };
    await this.save();
    return { success: true };
  }

  // --- Lore CRUD ---

  async addOrUpdateLore(page: LoreDefinition): Promise<void> {
    this.lore.set(page.id, page);
    await this.save();
  }

  async deleteLore(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.lore.delete(id)) return { success: false, error: 'Lore page not found.' };
    await this.save();
    return { success: true };
  }

  // --- Game rules ---

  /** Changes the sections given; null turns one off. */
  async setGameRules(patch: unknown): Promise<{ success: boolean; error?: string }> {
    const change = changeGameRules(this.gameRules, patch);
    if ('error' in change) return { success: false, error: change.error };
    this.gameRules = { ...this.gameRules, ...change.changed };
    await this.save();
    return { success: true };
  }

  // --- Theme CRUD ---

  async addOrUpdateTheme(theme: ThemeDefinition): Promise<void> {
    this.themes.set(theme.id, theme);
    await this.save();
  }

  async deleteTheme(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.themes.delete(id)) return { success: false, error: 'Theme not found.' };
    await this.save();
    return { success: true };
  }

  // --- Cosmetic CRUD ---

  async addOrUpdateCosmetic(cosmetic: CosmeticDefinition): Promise<{ success: boolean; error?: string }> {
    const error = soldCosmeticProblem(cosmetic, this.shops.values()) ?? factionTitleProblem(cosmetic, this.factions.values()) ?? givenCosmeticProblem(cosmetic, [...this.seasons.values()], this.prizesInPlay)
      ?? wonCosmeticProblem(cosmetic, [...this.arenas.values()], this.arenaPrizesInPlay);
    if (error) return { success: false, error };
    this.cosmetics.set(cosmetic.id, cosmetic);
    await this.save();
    return { success: true };
  }

  async deleteCosmetic(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.cosmetics.has(id)) return { success: false, error: 'Cosmetic not found.' };
    const error = deletedCosmeticProblem(id, this.shops.values()) ?? deletedFactionTitleProblem(id, this.factions.values()) ?? deletedPrizeProblem(id, [...this.seasons.values()], this.prizesInPlay)
      ?? deletedArenaPrizeProblem(id, [...this.arenas.values()], this.arenaPrizesInPlay);
    if (error) return { success: false, error };
    this.cosmetics.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Season CRUD ---

  async addOrUpdateSeason(season: SeasonDefinition): Promise<void> {
    this.seasons.set(season.id, season);
    await this.save();
  }

  async deleteSeason(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.seasons.delete(id)) return { success: false, error: 'Season not found.' };
    await this.save();
    return { success: true };
  }

  // --- Arena CRUD ---

  async addOrUpdateArena(arena: ArenaDefinition): Promise<void> {
    this.arenas.set(arena.id, arena);
    await this.save();
  }

  async deleteArena(id: string): Promise<{ success: boolean; error?: string }> {
    const error = this.arenas.has(id) ? deletedArenaProblem(id, this.seasons.values()) : 'Arena not found.';
    if (error) return { success: false, error };
    this.arenas.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Faction CRUD ---

  async addOrUpdateFaction(faction: FactionDefinition): Promise<void> {
    this.factions.set(faction.id, faction);
    await this.save();
  }

  async deleteFaction(id: string): Promise<{ success: boolean; error?: string }> {
    const error = !this.factions.has(id) ? 'Faction not found.' : deletedFactionProblem(id, {
      factions: [...this.factions.values()], monsters: [...this.monsters.values()], quests: [...this.quests.values()], shops: [...this.shops.values()],
    });
    if (error) return { success: false, error };
    this.factions.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Home plan CRUD ---

  async addOrUpdateHomePlan(plan: HomePlanDefinition): Promise<void> {
    this.homePlans.set(plan.id, plan);
    await this.save();
  }

  async deleteHomePlan(id: string): Promise<{ success: boolean; error?: string }> {
    const error = this.homePlans.has(id) ? deletedHomePlanProblem(id, this.world.tiles) : 'Home plan not found.';
    if (error) return { success: false, error };
    this.homePlans.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Emote CRUD ---

  async addOrUpdateEmote(emote: EmoteDefinition): Promise<{ success: boolean; error?: string }> {
    const error = emoteRefusal(emote, this.emotes.values());
    if (error) return { success: false, error };
    this.emotes.set(emote.id, emote);
    await this.save();
    return { success: true };
  }

  async deleteEmote(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.emotes.delete(id)) return { success: false, error: 'Emote not found.' };
    await this.save();
    return { success: true };
  }

  // --- Tile Type CRUD ---

  async addOrUpdateTileType(def: TileTypeDefinition): Promise<void> {
    this.tileTypes.set(def.id, def);
    await this.save();
  }

  // --- Recipe CRUD ---

  async addOrUpdateRecipe(recipe: RecipeDefinition): Promise<void> {
    this.recipes.set(recipe.id, recipe);
    await this.save();
  }

  async deleteRecipe(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.recipes.has(id)) {
      return { success: false, error: 'Recipe not found.' };
    }
    for (const shop of this.shops.values()) {
      if (shop.services?.some(s => s.recipeId === id)) {
        return { success: false, error: `Cannot delete: recipe is a service of shop "${shop.name}".` };
      }
    }
    const taughtBy = findRecipeTeacher(id, this.items.values(), this.quests.values());
    if (taughtBy) return { success: false, error: `Cannot delete: recipe is taught by ${taughtBy}.` };
    this.recipes.delete(id);
    await this.save();
    return { success: true };
  }

  async deleteTileType(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.tileTypes.has(id)) {
      return { success: false, error: 'Tile type not found.' };
    }
    // Check if any world tile uses this type
    const referencingTile = this.world.tiles.find(t => t.type === id);
    if (referencingTile) {
      return { success: false, error: `Cannot delete: tile type is used by room "${referencingTile.name}" at (${referencingTile.col}, ${referencingTile.row}).` };
    }
    const needed = recipeNeedsType(this.recipes.values(), id) ?? sceneryNeedsType([...this.mapScenery.values()], id, this.world) ?? lookNeedsType(this.tileTypes.values(), id);
    if (needed) return { success: false, error: needed };
    this.tileTypes.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Dungeon CRUD ---

  async addOrUpdateDungeon(dungeon: DungeonDefinition): Promise<void> {
    this.dungeons.set(dungeon.id, dungeon);
    await this.save();
  }

  async deleteDungeon(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.dungeons.has(id)) {
      return { success: false, error: 'Dungeon not found.' };
    }
    this.dungeons.delete(id);
    await this.save();
    return { success: true };
  }

  // --- Skill CRUD ---

  async addOrUpdateSkill(skill: SkillDefinition): Promise<void> {
    this.skills.set(skill.id, skill);
    await this.save();
  }

  async deleteSkill(id: string): Promise<{ success: boolean; error?: string }> {
    if (!this.skills.has(id)) {
      return { success: false, error: 'Skill not found.' };
    }
    // Block delete if any item grants this skill
    for (const item of this.items.values()) {
      if (item.grantedSkillIds?.includes(id)) {
        return { success: false, error: `Cannot delete: skill is granted by item "${item.name}".` };
      }
    }
    // Block delete if any set breakpoint grants this skill
    for (const set of this.sets.values()) {
      if (set.breakpoints?.some(bp => bp.bonuses.grantedSkillIds?.includes(id))) {
        return { success: false, error: `Cannot delete: skill is granted by set "${set.name}".` };
      }
    }
    // Block delete if any henchman's fixed loadout uses this skill
    for (const henchman of this.henchmen.values()) {
      if (henchman.skillIds.includes(id)) {
        return { success: false, error: `Cannot delete: skill is used by henchman "${henchman.name}".` };
      }
    }
    this.skills.delete(id);
    await this.save();
    return { success: true };
  }

  async setSkillSlotSchedule(className: string, slots: SkillSlot[]): Promise<void> {
    this.skillSlotSchedules.set(className, slots);
    await this.save();
  }

  // --- Snapshot ---

  /** Export current live state as a ContentSnapshot. */
  toSnapshot(): { monsters: MonsterDefinition[]; items: ItemDefinition[]; zones: ZoneDefinition[]; encounters: EncounterDefinition[]; sets: SetDefinition[]; shops: ShopDefinition[]; henchmen: HenchmanDefinition[]; tileTypes: TileTypeDefinition[]; recipes: RecipeDefinition[]; npcs: NpcDefinition[]; quests: QuestDefinition[]; dungeons: DungeonDefinition[]; skills: SkillDefinition[]; skillSlotSchedules: { className: string; slots: SkillSlot[] }[]; designNotes: DesignNote[]; worldEvents: WorldEventDefinition[]; bossSchedules: BossSchedule[]; mapScenery: MapSceneryDefinition[]; cutscenes: CutsceneDefinition[]; lore: LoreDefinition[]; themes: ThemeDefinition[]; cosmetics: CosmeticDefinition[]; seasons: SeasonDefinition[]; arenas: ArenaDefinition[]; factions: FactionDefinition[]; homePlans: HomePlanDefinition[]; emotes: EmoteDefinition[]; gameRules: GameRules; world: WorldData } {
    return {
      monsters: Array.from(this.monsters.values()),
      items: Array.from(this.items.values()),
      zones: Array.from(this.zones.values()),
      encounters: Array.from(this.encounters.values()),
      sets: Array.from(this.sets.values()),
      shops: Array.from(this.shops.values()),
      henchmen: Array.from(this.henchmen.values()),
      tileTypes: Array.from(this.tileTypes.values()),
      recipes: Array.from(this.recipes.values()),
      npcs: Array.from(this.npcs.values()),
      quests: Array.from(this.quests.values()),
      dungeons: Array.from(this.dungeons.values()),
      skills: Array.from(this.skills.values()),
      skillSlotSchedules: this.skillSlotSchedulesToArray(),
      designNotes: Array.from(this.designNotes.values()),
      worldEvents: Array.from(this.worldEvents.values()),
      bossSchedules: Array.from(this.bossSchedules.values()),
      mapScenery: Array.from(this.mapScenery.values()),
      cutscenes: Array.from(this.cutscenes.values()),
      lore: Array.from(this.lore.values()),
      themes: Array.from(this.themes.values()),
      cosmetics: Array.from(this.cosmetics.values()),
      seasons: Array.from(this.seasons.values()),
      arenas: Array.from(this.arenas.values()),
      factions: Array.from(this.factions.values()),
      homePlans: Array.from(this.homePlans.values()),
      emotes: Array.from(this.emotes.values()),
      gameRules: everyGameRule(this.gameRules),
      world: JSON.parse(JSON.stringify(this.world)),
    };
  }

  /** Bulk-replace all content from a snapshot (used for deploy). */
  async replaceAll(snapshot: { monsters: MonsterDefinition[]; items: ItemDefinition[]; zones: ZoneDefinition[]; encounters?: EncounterDefinition[]; sets?: SetDefinition[]; shops?: ShopDefinition[]; henchmen?: HenchmanDefinition[]; tileTypes?: TileTypeDefinition[]; recipes?: RecipeDefinition[]; npcs?: NpcDefinition[]; quests?: QuestDefinition[]; dungeons?: DungeonDefinition[]; skills?: SkillDefinition[]; skillSlotSchedules?: { className: string; slots: SkillSlot[] }[]; designNotes?: DesignNote[]; worldEvents?: WorldEventDefinition[]; bossSchedules?: BossSchedule[]; mapScenery?: MapSceneryDefinition[]; cutscenes?: CutsceneDefinition[]; lore?: LoreDefinition[]; themes?: ThemeDefinition[]; cosmetics?: CosmeticDefinition[]; seasons?: SeasonDefinition[]; arenas?: ArenaDefinition[]; factions?: FactionDefinition[]; homePlans?: HomePlanDefinition[]; emotes?: EmoteDefinition[]; gameRules?: GameRules; world: WorldData }): Promise<void> {
    this.epoch++;
    this.monsters.clear();
    for (const m of snapshot.monsters) this.monsters.set(m.id, m);

    this.items.clear();
    for (const i of snapshot.items) this.items.set(i.id, i);

    this.zones.clear();
    for (const z of snapshot.zones) this.zones.set(z.id, z);

    this.encounters.clear();
    if (snapshot.encounters) {
      for (const e of snapshot.encounters) this.encounters.set(e.id, e);
    }

    this.sets.clear();
    if (snapshot.sets) {
      for (const s of snapshot.sets) this.sets.set(s.id, migrateLegacySet(s));
    }

    this.shops.clear();
    if (snapshot.shops) {
      for (const s of snapshot.shops) this.shops.set(s.id, s);
    }

    if (snapshot.tileTypes && snapshot.tileTypes.length > 0) {
      this.tileTypes.clear();
      for (const t of snapshot.tileTypes) this.tileTypes.set(t.id, t);
    }
    // Old snapshots predate tile types — keep existing tile types intact

    if (snapshot.recipes) {
      this.recipes.clear();
      for (const r of snapshot.recipes) this.recipes.set(r.id, r);
    }
    // Old snapshots predate recipes — keep existing intact

    this.npcs.clear();
    if (snapshot.npcs) {
      for (const n of snapshot.npcs) this.npcs.set(n.id, n);
    }

    this.quests.clear();
    if (snapshot.quests) {
      for (const q of snapshot.quests) this.quests.set(q.id, q);
    }
    this.questContentChanged();

    this.dungeons.clear();
    if (snapshot.dungeons) {
      for (const d of snapshot.dungeons) this.dungeons.set(d.id, d);
    }

    if (snapshot.skills !== undefined) {
      this.skills.clear();
      for (const s of snapshot.skills) this.skills.set(s.id, migrateLegacySkill(s));
    }
    // Old snapshots predate skills (key absent) — keep existing skills intact; an
    // empty array means the snapshot genuinely has none and should clear them.

    if (snapshot.henchmen !== undefined) {
      this.henchmen.clear();
      for (const h of snapshot.henchmen) this.henchmen.set(h.id, h);
    }
    // keep-when-absent: an absent `henchmen` key keeps live henchmen; `[]` clears them.

    if (snapshot.skillSlotSchedules !== undefined) {
      this.skillSlotSchedules.clear();
      for (const entry of snapshot.skillSlotSchedules) this.skillSlotSchedules.set(entry.className, entry.slots);
    }
    // Old snapshots predate skill slot schedules (key absent) — keep existing intact.

    if (snapshot.designNotes) {
      this.designNotes.clear();
      for (const n of snapshot.designNotes) this.designNotes.set(n.id, n);
    }
    // Old snapshots predate design notes — keep existing intact.

    if (snapshot.worldEvents) {
      this.worldEvents.clear();
      for (const e of snapshot.worldEvents) this.worldEvents.set(e.id, e);
    }
    // keep-when-absent: an absent `worldEvents` key keeps live events; `[]` clears them.
    if (snapshot.bossSchedules) this.bossSchedules = new Map(snapshot.bossSchedules.map(boss => [boss.id, boss]));
    // keep-when-absent: an absent `bossSchedules` key keeps live timed bosses; `[]` clears them.

    if (snapshot.cutscenes) {
      this.cutscenes.clear();
      for (const c of snapshot.cutscenes) this.cutscenes.set(c.id, c);
    }
    // keep-when-absent: an absent `cutscenes` key keeps live scenes; `[]` clears them.

    if (snapshot.lore) {
      this.lore.clear();
      for (const page of snapshot.lore) this.lore.set(page.id, page);
    }
    // keep-when-absent: an absent `lore` key keeps live pages; `[]` clears them.
    if (snapshot.themes) this.themes = new Map(snapshot.themes.map(theme => [theme.id, theme]));
    // keep-when-absent: an absent `themes` key keeps live themes; `[]` clears them.
    if (snapshot.cosmetics) this.cosmetics = new Map(snapshot.cosmetics.map(cosmetic => [cosmetic.id, cosmetic]));
    // keep-when-absent: an absent `cosmetics` key keeps live cosmetics; `[]` clears them.
    if (snapshot.seasons) this.seasons = new Map(snapshot.seasons.map(season => [season.id, season]));
    // keep-when-absent: an absent `seasons` key keeps live seasons; `[]` clears them.
    if (snapshot.arenas) this.arenas = new Map(snapshot.arenas.map(arena => [arena.id, arena]));
    // keep-when-absent: an absent `arenas` key keeps live arenas; `[]` clears them.
    if (snapshot.factions) this.factions = new Map(snapshot.factions.map(faction => [faction.id, faction]));
    // keep-when-absent: an absent `factions` key keeps live factions; `[]` clears them.
    if (snapshot.homePlans) this.homePlans = new Map(snapshot.homePlans.map(plan => [plan.id, plan]));
    // keep-when-absent: an absent `homePlans` key keeps live home plans; `[]` clears them.
    if (snapshot.emotes) this.emotes = new Map(snapshot.emotes.map(emote => [emote.id, emote]));
    // keep-when-absent: an absent `emotes` key keeps live emotes; `[]` clears them.
    // keep-when-absent, section by section: null turns one off.
    this.gameRules = { ...this.gameRules, ...snapshot.gameRules };

    this.world = snapshot.world;
    // Normalize legacy snapshots (no mapId / maps) into the multi-map shape.
    migrateWorldData(this.world);

    // keep-when-absent, except for what names a map or tile type that is gone.
    const scenery = snapshot.mapScenery ? sceneryOfMaps(snapshot.mapScenery, this.world)
      : sceneryToKeep([...this.mapScenery.values()], this.world, this.tileTypes.values());
    this.mapScenery = new Map(scenery.map(s => [s.id, s]));

    // Safety net: ensure every tile has a GUID
    for (const tile of this.world.tiles) {
      if (!tile.id) {
        tile.id = crypto.randomUUID();
      }
    }

    // Migrate old-format encounter tables if needed
    this.migrateEncounterTables();

    // Migrate items if needed
    this.migrateItems();

    await this.save();
    console.log(`[ContentStore] Replaced all content: ${this.monsters.size} monsters, ${this.items.size} items, ${this.zones.size} zones, ${this.encounters.size} encounters, ${this.sets.size} sets, ${this.shops.size} shops, ${this.henchmen.size} henchmen, ${this.dungeons.size} dungeons, ${this.world.tiles.length} tiles`);
  }

  // --- Private ---

  /** Serializes now and queues the write, so writes land in the order of the changes they hold. */
  private persist(): Promise<void> {
    const changes = this.changeCount;
    const files = this.serializeFiles();
    const write = async () => {
      await writeAll(files);
      this.writtenChangeCount = Math.max(this.writtenChangeCount, changes);
    };
    this.writeQueue = this.writeQueue.then(write, write);
    return this.writeQueue;
  }

  private serializeFiles(): [string, string][] {
    const json = (value: unknown) => JSON.stringify(value, null, 2);
    return [
      [MONSTERS_FILE, json(Array.from(this.monsters.values()))],
      [ITEMS_FILE, json(Array.from(this.items.values()))],
      [ZONES_FILE, json(Array.from(this.zones.values()))],
      [WORLD_FILE, json(this.world)],
      [ENCOUNTERS_FILE, json(Array.from(this.encounters.values()))],
      [SETS_FILE, json(Array.from(this.sets.values()))],
      [SHOPS_FILE, json(Array.from(this.shops.values()))],
      [HENCHMEN_FILE, json(Array.from(this.henchmen.values()))],
      [TILE_TYPES_FILE, json(Array.from(this.tileTypes.values()))],
      [RECIPES_FILE, json(Array.from(this.recipes.values()))],
      [NPCS_FILE, json(Array.from(this.npcs.values()))],
      [QUESTS_FILE, json(Array.from(this.quests.values()))],
      [DUNGEONS_FILE, json(Array.from(this.dungeons.values()))],
      [SKILLS_FILE, json(Array.from(this.skills.values()))],
      [SKILL_SLOTS_FILE, json(this.skillSlotSchedulesToArray())],
      [DESIGN_NOTES_FILE, json(Array.from(this.designNotes.values()))],
      [WORLD_EVENTS_FILE, json(Array.from(this.worldEvents.values()))],
      [BOSS_SCHEDULES_FILE, json(Array.from(this.bossSchedules.values()))],
      [MAP_SCENERY_FILE, json(Array.from(this.mapScenery.values()))],
      [CUTSCENES_FILE, json(Array.from(this.cutscenes.values()))],
      [LORE_FILE, json(Array.from(this.lore.values()))],
      [THEMES_FILE, json(Array.from(this.themes.values()))],
      [COSMETICS_FILE, json(Array.from(this.cosmetics.values()))],
      [SEASONS_FILE, json(Array.from(this.seasons.values()))],
      [ARENAS_FILE, json(Array.from(this.arenas.values()))],
      [FACTIONS_FILE, json(Array.from(this.factions.values()))],
      [HOME_PLANS_FILE, json(Array.from(this.homePlans.values()))],
      [EMOTES_FILE, json(Array.from(this.emotes.values()))],
      [GAME_RULES_FILE, json(this.gameRules)],
    ];
  }

  private addMissingSeedDefinitions(defs: SeedDefinitions): number {
    let added = 0;
    for (const monster of defs.monsters ?? []) {
      if (this.monsters.has(monster.id)) continue;
      this.monsters.set(monster.id, { ...monster, drops: monster.drops?.filter(d => this.items.has(d.itemId)) });
      added++;
    }
    for (const encounter of defs.encounters ?? []) {
      if (this.encounters.has(encounter.id)) continue;
      this.encounters.set(encounter.id, encounter);
      added++;
    }
    for (const dungeon of defs.dungeons ?? []) {
      if (this.dungeons.has(dungeon.id)) continue;
      this.dungeons.set(dungeon.id, dungeon);
      added++;
    }
    for (const scene of defs.cutscenes ?? []) {
      if (this.cutscenes.has(scene.id)) continue;
      this.cutscenes.set(scene.id, scene);
      added++;
    }
    return added;
  }

  /** Serialize the per-class slot schedules as an array (snapshot/file shape). */
  private skillSlotSchedulesToArray(): { className: string; slots: SkillSlot[] }[] {
    return Array.from(this.skillSlotSchedules.entries()).map(([className, slots]) => ({ className, slots }));
  }

  /** False when no content file exists. Throws {@link UnreadableDataFileError} rather than load or seed around a damaged or missing file. */
  private async tryLoadAll(): Promise<boolean> {
    const [monstersArr, itemsArr, zonesArr, world] = await Promise.all([
      readContentList<MonsterDefinition>(MONSTERS_FILE),
      readContentList<ItemDefinition>(ITEMS_FILE),
      readContentList<ZoneDefinition>(ZONES_FILE),
      readWorldFile(WORLD_FILE),
    ]);
    if (!monstersArr || !itemsArr || !zonesArr || !world) {
      const core: [string, unknown][] = [[MONSTERS_FILE, monstersArr], [ITEMS_FILE, itemsArr], [ZONES_FILE, zonesArr], [WORLD_FILE, world]];
      const missing = core.filter(([, value]) => value === undefined).map(([file]) => file);
      if (missing.length === core.length && !(await anyPathExists(OPTIONAL_CONTENT_FILES))) return false;
      throw new UnreadableDataFileError(missing[0], new Error('it is missing while other content files exist'));
    }

    for (const m of monstersArr) this.monsters.set(m.id, m);
    for (const i of itemsArr) this.items.set(i.id, i);
    for (const z of zonesArr) this.zones.set(z.id, z);
    this.world = world;

    const [encountersArr, setsArr, shopsArr, henchmenArr, tileTypesArr, recipesArr, npcsArr, questsArr, dungeonsArr, designNotesArr, skillsArr, slotsArr, worldEventsArr, mapSceneryArr, cutscenesArr, loreArr, themesArr, cosmeticsArr, emotesArr, gameRules, bossSchedulesArr, seasonsArr, arenasArr, factionsArr, homePlansArr] = await Promise.all([
      readContentList<EncounterDefinition>(ENCOUNTERS_FILE),
      readContentList<SetDefinition>(SETS_FILE),
      readContentList<ShopDefinition>(SHOPS_FILE),
      readContentList<HenchmanDefinition>(HENCHMEN_FILE),
      readContentList<TileTypeDefinition>(TILE_TYPES_FILE),
      readContentList<RecipeDefinition>(RECIPES_FILE),
      readContentList<NpcDefinition>(NPCS_FILE),
      readContentList<QuestDefinition>(QUESTS_FILE),
      readContentList<DungeonDefinition>(DUNGEONS_FILE),
      readContentList<DesignNote>(DESIGN_NOTES_FILE),
      readContentList<SkillDefinition>(SKILLS_FILE),
      readContentList<{ className: string; slots: SkillSlot[] }>(SKILL_SLOTS_FILE),
      readContentList<WorldEventDefinition>(WORLD_EVENTS_FILE),
      readContentList<MapSceneryDefinition>(MAP_SCENERY_FILE),
      readContentList<CutsceneDefinition>(CUTSCENES_FILE),
      readContentList<LoreDefinition>(LORE_FILE),
      readContentList<ThemeDefinition>(THEMES_FILE),
      readContentList<CosmeticDefinition>(COSMETICS_FILE),
      readContentList<EmoteDefinition>(EMOTES_FILE),
      readGameRules(GAME_RULES_FILE),
      readContentList<BossSchedule>(BOSS_SCHEDULES_FILE),
      readContentList<SeasonDefinition>(SEASONS_FILE),
      readContentList<ArenaDefinition>(ARENAS_FILE),
      readContentList<FactionDefinition>(FACTIONS_FILE),
      readContentList<HomePlanDefinition>(HOME_PLANS_FILE),
    ]);

    for (const e of encountersArr ?? []) this.encounters.set(e.id, e);
    for (const s of setsArr ?? []) this.sets.set(s.id, migrateLegacySet(s));
    for (const s of shopsArr ?? []) this.shops.set(s.id, s);

    let henchmenSeeded = false;
    if (henchmenArr) {
      for (const h of henchmenArr) this.henchmen.set(h.id, h);
    } else if (process.env.NODE_ENV !== 'production') {
      for (const h of Object.values(SEED_HENCHMEN)) this.henchmen.set(h.id, h);
      henchmenSeeded = true;
    }

    const tileTypesSeeded = !tileTypesArr;
    for (const t of tileTypesArr ?? SEED_TILE_TYPES) this.tileTypes.set(t.id, t);

    const recipesSeeded = !recipesArr;
    for (const r of recipesArr ?? Object.values(SEED_RECIPES)) this.recipes.set(r.id, r);

    for (const n of npcsArr ?? []) this.npcs.set(n.id, n);
    for (const q of questsArr ?? []) this.quests.set(q.id, q);
    for (const d of dungeonsArr ?? []) this.dungeons.set(d.id, d);
    for (const n of designNotesArr ?? []) this.designNotes.set(n.id, n);
    for (const e of worldEventsArr ?? []) this.worldEvents.set(e.id, e);
    for (const b of bossSchedulesArr ?? []) this.bossSchedules.set(b.id, b);
    for (const s of mapSceneryArr ?? []) this.mapScenery.set(s.id, s);
    for (const c of cutscenesArr ?? []) this.cutscenes.set(c.id, c);
    for (const page of loreArr ?? []) this.lore.set(page.id, page);
    for (const t of themesArr ?? []) this.themes.set(t.id, t);
    for (const c of cosmeticsArr ?? []) this.cosmetics.set(c.id, c);
    for (const season of seasonsArr ?? []) this.seasons.set(season.id, season);
    for (const arena of arenasArr ?? []) this.arenas.set(arena.id, arena);
    for (const faction of factionsArr ?? []) this.factions.set(faction.id, faction);
    for (const plan of homePlansArr ?? []) this.homePlans.set(plan.id, plan);
    for (const e of emotesArr ?? []) this.emotes.set(e.id, e);
    this.gameRules = { ...everyGameRule(), ...gameRules };

    const skillsSeeded = !skillsArr;
    if (skillsArr) {
      for (const s of skillsArr) this.skills.set(s.id, migrateLegacySkill(s));
    } else {
      for (const s of Object.values(SEED_SKILLS)) this.skills.set(s.id, s);
    }

    const skillSlotsSeeded = !slotsArr;
    if (slotsArr) {
      for (const entry of slotsArr) this.skillSlotSchedules.set(entry.className, entry.slots);
    } else {
      for (const [className, slots] of Object.entries(SEED_SKILL_SLOT_SCHEDULES)) this.skillSlotSchedules.set(className, slots);
    }

    // Migrate: assign GUIDs to any tiles missing an id
    let migrated = 0;
    for (const tile of this.world.tiles) {
      if (!tile.id) {
        tile.id = crypto.randomUUID();
        migrated++;
      }
    }
    if (migrated > 0) {
      console.log(`[ContentStore] Assigned GUIDs to ${migrated} tiles (migration)`);
    }

    // Normalize legacy single-map worlds into the multi-map shape (mapId / maps / defaultMapId)
    const worldMigrated = migrateWorldData(this.world);

    // Migrate old-format encounter tables (monsterId → encounterId)
    const encountersMigrated = this.migrateEncounterTables();

    // Migrate items: twoHanded → twohanded slot, remove dodge, classRestriction→array, add value
    const itemsMigrated = this.migrateItems();

    if (migrated > 0 || worldMigrated || encountersMigrated || itemsMigrated || henchmenSeeded || tileTypesSeeded || recipesSeeded || skillsSeeded || skillSlotsSeeded) {
      await this.save();
    }

    console.log(`[ContentStore] Loaded ${this.monsters.size} monsters, ${this.items.size} items, ${this.zones.size} zones, ${this.encounters.size} encounters, ${this.dungeons.size} dungeons, ${this.world.tiles.length} tiles`);
    return true;
  }

  /**
   * Migrate old-format encounter tables ({ monsterId, weight, minCount, maxCount })
   * to new format ({ encounterId, weight }), auto-creating encounter definitions.
   * Returns true if any migration occurred.
   */
  private migrateEncounterTables(): boolean {
    let migrated = false;

    // Helper: detect old-format entry (has monsterId field)
    const isOldFormat = (entry: unknown): boolean => {
      return isJsonObject(entry) && 'monsterId' in entry && !('encounterId' in entry);
    };

    // Helper: get or create an encounter definition for an old-format entry
    const getOrCreateEncounter = (entry: { monsterId: string; weight: number; minCount: number; maxCount: number }): string => {
      const encId = `auto_${entry.monsterId}`;
      if (!this.encounters.has(encId)) {
        const monsterDef = this.monsters.get(entry.monsterId);
        const name = monsterDef ? `${monsterDef.name}s` : entry.monsterId;
        this.encounters.set(encId, {
          id: encId,
          name,
          type: 'random',
          monsterPool: [{ monsterId: entry.monsterId, min: entry.minCount, max: entry.maxCount }],
          roomMax: 9,
        });
      }
      return encId;
    };

    // Migrate zone encounter tables
    for (const zone of this.zones.values()) {
      if (Array.isArray(zone.encounterTable) && zone.encounterTable.length > 0 && isOldFormat(zone.encounterTable[0])) {
        const oldTable = zone.encounterTable as unknown as { monsterId: string; weight: number; minCount: number; maxCount: number }[];
        const newTable: EncounterTableEntry[] = oldTable.map(entry => ({
          encounterId: getOrCreateEncounter(entry),
          weight: entry.weight,
        }));
        zone.encounterTable = newTable;
        migrated = true;
      }
    }

    // Migrate tile encounter tables
    for (const tile of this.world.tiles) {
      if (Array.isArray(tile.encounterTable) && tile.encounterTable.length > 0 && isOldFormat(tile.encounterTable[0])) {
        const oldTable = tile.encounterTable as unknown as { monsterId: string; weight: number; minCount: number; maxCount: number }[];
        const newTable: EncounterTableEntry[] = oldTable.map(entry => ({
          encounterId: getOrCreateEncounter(entry),
          weight: entry.weight,
        }));
        tile.encounterTable = newTable;
        migrated = true;
      }
    }

    if (migrated) {
      console.log(`[ContentStore] Migrated encounter tables to new format, created ${this.encounters.size} encounter definitions`);
    }

    return migrated;
  }

  private migrateItems(): boolean {
    let migrated = false;
    for (const [id, item] of this.items) {
      const next = migrateItem(item);
      if (next === item) continue;
      this.items.set(id, next);
      migrated = true;
    }
    if (migrated) {
      console.log('[ContentStore] Migrated items to new format');
    }

    return migrated;
  }

  private questContentChanged(): void {
    this.questRevision++;
    this.questCatalog = null;
    this.npcQuestIdList = null;
  }

  private seedDefaults(): void {
    // Monsters
    for (const m of Object.values(SEED_MONSTERS)) {
      this.monsters.set(m.id, m);
    }

    // Items
    for (const i of Object.values(SEED_ITEMS)) {
      this.items.set(i.id, i);
    }

    // Zones
    for (const z of Object.values(SEED_ZONES)) {
      this.zones.set(z.id, z);
    }

    // Encounters
    for (const e of Object.values(SEED_ENCOUNTERS)) {
      this.encounters.set(e.id, e);
    }

    // Tile Types
    for (const t of SEED_TILE_TYPES) {
      this.tileTypes.set(t.id, t);
    }

    // Recipes
    for (const r of Object.values(SEED_RECIPES)) {
      this.recipes.set(r.id, r);
    }

    // NPCs — dev only. Production deploys boot with no NPCs; admins create them.
    if (process.env.NODE_ENV !== 'production') {
      for (const n of Object.values(SEED_NPCS)) {
        this.npcs.set(n.id, n);
      }
    }

    // Henchmen — dev only. Production deploys boot with no henchmen; admins create them.
    if (process.env.NODE_ENV !== 'production') {
      for (const h of Object.values(SEED_HENCHMEN)) {
        this.henchmen.set(h.id, h);
      }
    }

    // Dungeons
    for (const d of Object.values(SEED_DUNGEONS)) {
      this.dungeons.set(d.id, d);
    }

    // Skills + per-class slot schedules
    for (const s of Object.values(SEED_SKILLS)) {
      this.skills.set(s.id, s);
    }
    for (const [className, slots] of Object.entries(SEED_SKILL_SLOT_SCHEDULES)) {
      this.skillSlotSchedules.set(className, slots);
    }

    // World — Hatchetmill (village), Darkwood (forest), Crystal Caves (dungeon)
    //
    // Layout (offset coords, flat-top hexagons):
    //
    //   Hatchetmill (center):
    //     (2,2) = Town Square (start tile, plains)
    //     (1,2) = Blacksmith (town)
    //     (3,2) = General Store (town)
    //     (2,1) = Healer's Hut (town)
    //     (1,1) = Dirt Road (plains)
    //     (3,1) = Village Green (plains)
    //     (2,3) = Old Well (plains)
    //
    //   Darkwood (east of Hatchetmill):
    //     (4,2) = Woodland Edge (plains)
    //     (5,2) = Forest Path (forest)
    //     (5,1) = Thick Trees (forest)
    //     (4,1) = Mossy Clearing (forest)
    //     (4,3) = Overgrown Trail (plains)
    //
    //   Crystal Caves (south of Darkwood):
    //     (5,3) = Cave Entrance (dungeon)
    //     (6,3) = Glittering Tunnel (dungeon)
    //     (6,2) = Crystal Chamber (dungeon)

    this.world = {
      startTile: { col: 2, row: 2 },
      maps: [{ id: DEFAULT_MAP_ID, name: 'Overworld', startTile: { col: 2, row: 2 } }],
      defaultMapId: DEFAULT_MAP_ID,
      tiles: [
        // Hatchetmill
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 2, row: 2, type: TileType.Plains, zone: 'hatchetmill', name: 'Town Square' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 1, row: 2, type: TileType.Town, zone: 'hatchetmill', name: 'Blacksmith' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 3, row: 2, type: TileType.Town, zone: 'hatchetmill', name: 'General Store' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 2, row: 1, type: TileType.Town, zone: 'hatchetmill', name: "Healer's Hut" },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 1, row: 1, type: TileType.Plains, zone: 'hatchetmill', name: 'Dirt Road' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 3, row: 1, type: TileType.Plains, zone: 'hatchetmill', name: 'Village Green' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 2, row: 3, type: TileType.Plains, zone: 'hatchetmill', name: 'Old Well' },

        // Darkwood
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 4, row: 2, type: TileType.Plains, zone: 'darkwood', name: 'Woodland Edge' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 5, row: 2, type: TileType.Forest, zone: 'darkwood', name: 'Forest Path' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 5, row: 1, type: TileType.Forest, zone: 'darkwood', name: 'Thick Trees' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 4, row: 1, type: TileType.Forest, zone: 'darkwood', name: 'Mossy Clearing' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 4, row: 3, type: TileType.Plains, zone: 'darkwood', name: 'Overgrown Trail' },

        // Crystal Caves
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 5, row: 3, type: TileType.Dungeon, zone: 'crystal_caves', name: 'Cave Entrance', dungeonId: 'crystal_caves_trial' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 6, row: 3, type: TileType.Dungeon, zone: 'crystal_caves', name: 'Glittering Tunnel' },
        { id: crypto.randomUUID(), mapId: DEFAULT_MAP_ID, col: 6, row: 2, type: TileType.Dungeon, zone: 'crystal_caves', name: 'Crystal Chamber' },
      ],
    };

    console.log(`[ContentStore] Seeded ${this.monsters.size} monsters, ${this.items.size} items, ${this.zones.size} zones, ${this.encounters.size} encounters, ${this.dungeons.size} dungeons, ${this.world.tiles.length} tiles`);
  }
}

/** All files written together, so one failure can't leave another write of the same file still running. */
async function writeAll(files: readonly [string, string][]): Promise<void> {
  const results = await Promise.allSettled(files.map(([file, json]) => writeFileAtomic(file, json, { fsync: true })));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) throw failure.reason;
}

async function anyPathExists(files: readonly string[]): Promise<boolean> {
  return (await Promise.all(files.map(pathExists))).some(Boolean);
}

async function readContentList<T>(file: string): Promise<T[] | undefined> {
  const value = await readJsonFile<unknown>(file);
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new UnreadableDataFileError(file, new Error('it holds something other than a list'));
  return objectEntries(file, value) as T[];
}

async function readGameRules(file: string): Promise<GameRules | undefined> {
  const value = await readJsonFile<unknown>(file);
  if (value === undefined) return undefined;
  if (!isJsonObject(value)) throw new UnreadableDataFileError(file, new Error('it holds something other than an object'));
  return value;
}

async function readWorldFile(file: string): Promise<WorldData | undefined> {
  const value = await readJsonFile<unknown>(file);
  if (value === undefined) return undefined;
  if (!isJsonObject(value) || !Array.isArray(value.tiles)) {
    throw new UnreadableDataFileError(file, new Error('it holds something other than a world with a list of tiles'));
  }
  return { ...value, tiles: objectEntries(file, value.tiles) } as unknown as WorldData;
}

function objectEntries(file: string, entries: unknown[]): Record<string, unknown>[] {
  const objects = entries.filter(isJsonObject);
  if (objects.length < entries.length) {
    console.warn(`[ContentStore] Skipped ${entries.length - objects.length} entries in ${displayPath(file)} that aren't objects`);
  }
  return objects;
}
