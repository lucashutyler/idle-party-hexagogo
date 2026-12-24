import {
  ELEMENT_RESIST_FIELDS,
  GUILD_PERK_AMOUNT_KINDS,
  GUILD_PERK_EFFECTS,
  HIGH_ITEM_ELEMENT_RESIST_PERCENT,
  areasReachedFrom,
  buildRouteIndex,
  bossScheduleProblems,
  cutsceneProblems,
  ignoresResistances,
  indexItemSources,
  isAuthoredMonsterLevel,
  isGridShape,
  isGuildHallType,
  isRoomGateEmpty,
  isTileTraversable,
  loreProblems,
  prepareScenery,
  resolveTileRequirements,
  unseenScenery,
  tileLookProblems,
  suggestTierFromHp,
  SEED_TILE_TYPES,
  THEME_COLORS,
  activeGuildLevels,
  guildPerkAmount,
  guildPointsAt,
  hallStylePerks,
  isFaintSetLook,
  isSetLook,
  isSoldCosmetic,
  themeProblems,
  seasonProblems,
  arenaProblems,
  activeEconomy,
  activeSoloHelp,
  isBossTier,
  itemSellValue,
  salePercent,
  floorSources,
} from '@idle-party-rpg/shared';
import type { CutsceneDefinition, EncounterTableEntry, GameRules, LoreDefinition, LoreTrigger, RecipeDefinition, SceneryRoom, SetDefinition, SetLook, TileTypeDefinition, ThemeDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import { encounterCountProblems } from '../admin/contentChecks.js';
import type { AssetStore } from './AssetStore.js';
import { Breather } from './Breather.js';
import { bossesWithBigXp, shortBosses } from './BossContent.js';
import type { ContentSection } from './ContentSections.js';
import { givesNothing, isPastSeason, leavesLevelsOut, prizesLost } from './SeasonContent.js';
import type { PrizesInPlay } from './SeasonContent.js';
import { arenaPrizesLost, hasPastTournament } from './ArenaContent.js';
import type { ArenaPrizesInPlay } from './ArenaContent.js';
import { unreachableGates, untouchedFactions } from './FactionContent.js';
import { isFurniture, unusedHomePlans } from './HomeContent.js';
import { sceneryProblems } from './SceneryChecks.js';
import type { ContentSnapshot } from './VersionStore.js';

/** Entries that share one thing worth a look. Advice only: it never blocks a publish or deploy. */
export interface ContentAdvice {
  rule: string;
  type: ContentSection;
  title: string;
  ids: string[];
}

const LISTED_IDS = 20;
const MAX_SCENES_PER_MOMENT = 2;
/** Of 255, on every channel of every colour. */
const LOOKALIKE_STEP = 10;

/** What is live and a deploy could lose. */
export interface LiveLooks {
  prizesInPlay: PrizesInPlay;
  arenaPrizesInPlay: ArenaPrizesInPlay;
  getAllTileTypes(): Readonly<Record<string, TileTypeDefinition>>;
  getAllSets(): Readonly<Record<string, SetDefinition>>;
}

/** Entries nothing uses, gear with no price, monsters that drop nothing and rooms nobody can reach. */
export async function findContentAdvice(snapshot: ContentSnapshot, live?: LiveLooks): Promise<ContentAdvice[]> {
  const { monsters, items, zones, world } = snapshot;
  const { encounters = [], shops = [], npcs = [], quests = [], dungeons = [], recipes = [], henchmen = [], skills = [], sets = [] } = snapshot;
  const cutscenes = (snapshot.cutscenes ?? []).filter(c => cutsceneProblems(c).length === 0);
  const advice: ContentAdvice[] = [];
  const add = (rule: string, type: ContentSection, title: string, entries: readonly { id: string }[]): void => {
    if (entries.length > 0) advice.push({ rule, type, title, ids: entries.map(entry => entry.id) });
  };

  advice.push(...guildPerkAdvice(snapshot.gameRules), ...hallStyleAdvice(snapshot));
  if (activeSoloHelp(snapshot.gameRules) && !monsters.some(m => isAuthoredMonsterLevel(m.level) && !isBossTier(m.tier))) {
    advice.push({ rule: 'solo-help-no-levels', type: 'gameRules', title: 'Solo help is on, but no monster below boss tier has a level set, so it does nothing', ids: ['soloHelp'] });
  }
  add('gear-no-value', 'items', 'Gear with no gold value set, so it sells for 1', items.filter(i => i.equipSlot && i.value === undefined));

  add('item-resist-high', 'items', `Items with more than ${HIGH_ITEM_ELEMENT_RESIST_PERCENT}% resistance to one element, which one piece reaches on its own`,
    items.filter(i => ELEMENT_RESIST_FIELDS.some(field => (i[field] ?? 0) > HIGH_ITEM_ELEMENT_RESIST_PERCENT)));
  add('monster-resist-repeated', 'monsters', 'Monsters with two resistances to one damage type, where only the first counts',
    monsters.filter(m => new Set(m.resistances?.map(r => r.damageType)).size < (m.resistances?.length ?? 0)));
  add('skill-type-ignores-resistances', 'skills', 'Skills with a damage type whose damage ignores resistances, so no weakness adds to it',
    skills.filter(s => s.damageType !== undefined && ignoresResistances(s)));

  const economy = activeEconomy(snapshot.gameRules);
  const bestSalePercent = Math.max(salePercent(economy), ...shops.map(shop => salePercent(economy, shop)));
  const resaleGold = new Map(items.map(item => [item.id, itemSellValue(item, bestSalePercent)]));
  add('shop-price-below-value', 'shops', 'Shops that sell something for less than it sells back for, so players can make gold from nothing',
    shops.filter(s => s.inventory.some(line => typeof line.price === 'number' && line.price < (resaleGold.get(line.itemId) ?? 0))));

  const bosses = (snapshot.bossSchedules ?? []).filter(boss => bossScheduleProblems(boss).length === 0);
  add('boss-short-window', 'bossSchedules', 'Timed bosses that are up for less than 30 minutes, so few players can catch them', shortBosses(bosses));
  add('boss-xp-high', 'bossSchedules', 'Timed bosses whose reward XP is worth more than a level at the boss\'s level', bossesWithBigXp(bosses, monsters, encounters));

  const sources = indexItemSources({ monsters, dungeons, shops, recipes, quests, items, tileTypes: snapshot.tileTypes ?? [], rooms: world.tiles });
  const guildRewards = new Set(world.tiles.flatMap(t => (t.defendable?.items ?? []).map(entry => entry.itemId)));
  const bossRewards = new Set(bosses.flatMap(boss => (boss.rewards ?? []).map(entry => entry.itemId)));
  add('item-no-source', 'items', 'Items nothing gives', items.filter(i => !sources.has(i.id) && !guildRewards.has(i.id) && !bossRewards.has(i.id)));

  const givenBlank = (id: string) => guildRewards.has(id) || bossRewards.has(id) || (sources.get(id) ?? []).some(source => source.kind !== 'recipe');
  add('rune-given-blank', 'items', 'Teleport runes given by something other than a recipe, so those copies lead nowhere', items.filter(i => i.rune && givenBlank(i.id)));

  const tables: (EncounterTableEntry[] | undefined)[] = [
    ...zones.map(z => z.encounterTable),
    ...world.tiles.map(t => t.encounterTable),
    ...dungeons.flatMap(d => floorSources(d).map(f => f.encounterTable)),
  ];
  const foughtIds = new Set([...tables.flatMap(table => (table ?? []).map(entry => entry.encounterId)), ...bosses.map(boss => boss.encounterId)]);
  add('encounter-unused', 'encounters', 'Encounters no zone, room, dungeon or timed boss uses', encounters.filter(e => !foughtIds.has(e.id)));

  add('encounter-count-unusable', 'encounters', 'Encounters with monster counts no fight can use, so the game cuts them down', encounters.filter(e => encounterCountProblems(e).length > 0));

  const monstersIn = (list: typeof encounters) => new Set(list.flatMap(e => [...(e.monsterPool ?? []), ...(e.placements ?? [])].map(entry => entry.monsterId)));
  const metIds = monstersIn(encounters);
  const typeOf = new Map((snapshot.tileTypes ?? []).map(type => [type.id, type]));
  const zoneTables = new Map(zones.map(zone => [zone.id, zone.encounterTable]));
  const fightsIn = (rooms: readonly WorldTileDefinition[]) => {
    const rolled = rooms.flatMap(room => (room.encounterTable?.length ? room.encounterTable : zoneTables.get(room.zone)) ?? []);
    return new Set(rolled.map(entry => entry.encounterId));
  };
  const halls = world.tiles.filter(room => isGuildHallType(typeOf.get(room.type)));
  const hallFights = fightsIn(halls);
  const hallEncounters = encounters.filter(e => hallFights.has(e.id));
  const hallMonsters = monstersIn(hallEncounters);
  const paidFights = new Set([
    ...fightsIn(world.tiles.filter(room => !halls.includes(room))),
    ...dungeons.flatMap(d => floorSources(d).flatMap(f => (f.encounterTable ?? []).map(entry => entry.encounterId))),
    ...bosses.map(boss => boss.encounterId),
  ]);
  for (const dungeon of dungeons) {
    // A floor without a table rolls its entrance zone's.
    if (floorSources(dungeon).every(f => f.encounterTable?.length)) continue;
    for (const room of world.tiles) if (room.dungeonId === dungeon.id) for (const { encounterId } of zoneTables.get(room.zone) ?? []) paidFights.add(encounterId);
  }
  const paidMonsters = monstersIn(encounters.filter(e => paidFights.has(e.id)));
  const onlyInHalls = (id: string) => hallMonsters.has(id) && !paidMonsters.has(id);
  add('monster-no-drops', 'monsters', 'Monsters that drop nothing', monsters.filter(m => !m.passive && !m.drops?.length && !onlyInHalls(m.id)));
  add('monster-unused', 'monsters', 'Monsters no encounter uses', monsters.filter(m => !metIds.has(m.id)));

  const placed = (field: 'shopId' | 'npcId' | 'dungeonId' | 'zone') => new Set(world.tiles.map(t => t[field]));
  const placedNpcs = placed('npcId');
  const placedShops = placed('shopId');
  const placedDungeons = placed('dungeonId');
  const usedZones = placed('zone');
  add('shop-unplaced', 'shops', 'Shops in no room', shops.filter(s => !placedShops.has(s.id)));
  add('npc-unplaced', 'npcs', 'NPCs in no room', npcs.filter(n => !placedNpcs.has(n.id)));
  add('dungeon-unplaced', 'dungeons', 'Dungeons with no entrance room', dungeons.filter(d => !placedDungeons.has(d.id)));
  add('dungeon-grid-unusable', 'dungeons', 'Dungeons with a floor grid that can\'t be used, so it plays as 3x3', dungeons.filter(d => floorSources(d).some(f => !isGridShape(f.gridShape))));
  add('zone-empty', 'zones', 'Zones with no rooms', zones.filter(z => !usedZones.has(z.id)));

  const offered = new Set(npcs.filter(n => placedNpcs.has(n.id)).flatMap(n => n.questIds ?? []));
  add('quest-unoffered', 'quests', 'Quests no NPC in a room offers', quests.filter(q => !offered.has(q.id)));

  const hired = new Set(shops.flatMap(s => s.henchmanIds ?? []));
  add('henchman-unhired', 'henchmen', 'Henchmen no shop offers', henchmen.filter(h => !hired.has(h.id)));
  const taught = new Set([
    ...items.map(i => i.teachesRecipeId),
    ...quests.flatMap(q => q.rewards.map(reward => (reward.kind === 'recipe' ? reward.recipeId : undefined))),
  ]);
  add('recipe-untaught', 'recipes', 'Recipes that must be learned but nothing teaches',
    recipes.filter(r => r.mustLearn && !taught.has(r.id)));

  add('cutscene-no-trigger', 'cutscenes', 'Cutscenes with no trigger, so they never play', cutscenes.filter(c => c.triggers.length === 0));
  add('cutscene-unreachable', 'cutscenes', 'Cutscenes whose NPC or dungeon is in no room', cutscenes.filter(c => c.triggers.some(t =>
    (t.kind === 'npc_talk' && !placedNpcs.has(t.npcId))
    || ((t.kind === 'dungeon_floor' || t.kind === 'dungeon_cleared') && !placedDungeons.has(t.dungeonId)))));
  add('cutscene-crowded', 'cutscenes', `More than ${MAX_SCENES_PER_MOMENT} cutscenes on one moment, so they play one after another`, crowdedCutscenes(cutscenes));

  const { tileTypes = [] } = snapshot;
  const liveTypes = live?.getAllTileTypes();
  add('tile-look-ground', 'tileTypes', 'Tile types whose map look has a ground that isn\'t a field, or takes a field that has a ground of its own', withOddGround(tileTypes));
  add('tile-type-look-lost', 'tileTypes', 'Tile types that have a map look live and none in this version, so deploying it takes the look away',
    tileTypes.filter(type => type.look === undefined && liveTypes?.[type.id]?.look !== undefined));

  const sold = new Set(shops.filter(s => placedShops.has(s.id)).flatMap(s => (s.cosmetics ?? []).map(line => line.cosmeticId)));
  add('cosmetic-unsold', 'cosmetics', 'Dyes and companions no shop in a room sells', (snapshot.cosmetics ?? []).filter(c => isSoldCosmetic(c) && !sold.has(c.id)));

  const seasons = (snapshot.seasons ?? []).filter(season => seasonProblems(season).length === 0);
  add('season-over', 'seasons', 'Seasons whose dates have passed, so they never run again', seasons.filter(season => isPastSeason(season, Date.now())));
  add('season-no-prizes', 'seasons', 'Seasons that give no titles or badges', seasons.filter(givesNothing));
  add('season-level-gap', 'seasons', 'Seasons with levels in none of their player ladders, so XP earned at those levels counts on none', seasons.filter(leavesLevelsOut));
  if (live) add('season-prize-lost', 'cosmetics', 'Prizes of the season under way that this version lacks or sells, so once it is live the winners get nothing they can wear', prizesLost(snapshot, live.prizesInPlay));
  const arenas = (snapshot.arenas ?? []).filter(arena => arenaProblems(arena).length === 0);
  add('arena-tournament-over', 'arenas', 'Arenas with a tournament whose dates have passed, so it never runs again', arenas.filter(arena => hasPastTournament(arena, Date.now())));
  if (live) add('arena-prize-lost', 'cosmetics', 'Prizes of arena tournaments under way that this version lacks or sells, so once it is live the winners get nothing they can wear', arenaPrizesLost(snapshot, live.arenaPrizesInPlay));

  add('faction-untouched', 'factions', 'Factions no quest or monster changes a player\'s standing with', untouchedFactions(snapshot));
  add('home-plan-unused', 'homePlans', 'Home plans no room offers', unusedHomePlans(snapshot));

  const liveSets = live?.getAllSets();
  add('set-look-faint', 'sets', 'Sets with a look whose colour is too dark to show on a card', sets.filter(s => looksOf(s).some(isFaintSetLook)));
  add('set-look-lost', 'sets', 'Sets with fewer looks than they have live, so deploying it takes the look away from a tier',
    sets.filter(s => looksOf(s).length < looksOf(liveSets?.[s.id]).length));

  add('theme-lookalike', 'themes', 'Themes whose colours are nearly the same as another\'s', lookalikeThemes(snapshot.themes ?? []));

  advice.push(...await sceneryAdvice(snapshot));

  const cutOff = roomsCutOff(snapshot);
  add('room-cut-off', 'rooms', 'Rooms no path or door leads to', cutOff);
  add('inn-cut-off', 'rooms', 'Inns no path or door leads to, so nobody can find them', cutOff.filter(room => room.inn));
  const gates = world.tiles.filter(room => room.worldGate);
  add('world-gate-cut-off', 'rooms', 'World gates no path or door leads to, so nobody can find them', cutOff.filter(room => room.worldGate));
  add('world-gate-locked', 'rooms', 'World gates with entry requirements, so players who don\'t meet them can\'t visit another world', gates.filter(room => !isRoomGateEmpty(resolveTileRequirements(room, typeOf.get(room.type)))));
  add('home-cut-off', 'rooms', 'Rooms with homes no path or door leads to, so nobody can move in', cutOff.filter(room => room.homePlanIds && !halls.includes(room)));
  add('hall-cut-off', 'rooms', 'Guild halls no path or door leads to, so no guild can get in', cutOff.filter(room => halls.includes(room)));
  const passiveIds = new Set(monsters.filter(m => m.passive).map(m => m.id));
  const isAllPassive = (e: (typeof encounters)[number]) => {
    const ids = [...monstersIn([e])];
    return ids.length > 0 && ids.every(id => passiveIds.has(id));
  };
  add('hall-encounter-passive', 'encounters', 'Encounters in a guild hall with only passive monsters, so each fight ends after one round and nobody can train', hallEncounters.filter(isAllPassive));
  add('hall-monster-fights', 'monsters', 'Monsters in a guild hall that deal damage, so a party there can lose its training', monsters.filter(m => hallMonsters.has(m.id) && m.damage > 0));
  add('hall-monster-pays', 'monsters', 'Monsters in a guild hall with XP, gold or drops, which nobody gets there', monsters.filter(m => hallMonsters.has(m.id) && (m.xp > 0 || m.goldMax > 0 || (m.drops?.length ?? 0) > 0)));
  const topGuildLevel = 1 + (activeGuildLevels(snapshot.gameRules)?.levels.length ?? 0);
  const needsMore = (reqs: { minGuildLevel?: number } | undefined) => (reqs?.minGuildLevel ?? 1) > topGuildLevel;
  add('hall-plan-too-high', 'homePlans', `Floors for guild halls that need a guild level above ${topGuildLevel}, the highest a guild can reach in this world, so nobody can lay them`,
    (snapshot.homePlans ?? []).filter(plan => plan.kind === 'guild' && (plan.requiredLevel ?? 1) > topGuildLevel));
  add('guild-gate-too-high', 'rooms', `Rooms and doors that need a guild level above ${topGuildLevel}, the highest a guild can reach in this world, so nobody gets in`,
    world.tiles.filter(room => needsMore(resolveTileRequirements(room, typeOf.get(room.type))) || room.transitions?.some(link => needsMore(link.entryRequirements))));

  const lore = await soundLore(snapshot.lore);
  const cutOffIds = new Set(cutOff.map(room => room.id));
  const typesById = new Map((snapshot.tileTypes ?? []).map(type => [type.id, type]));
  const reachable = world.tiles.filter(t => isTileTraversable(t.type, typesById.get(t.type)) && !cutOffIds.has(t.id));
  const foundRooms = new Set(reachable.map(t => t.id));
  const harvestedTypes = new Set(reachable.filter(t => !t.harvest).map(t => t.type));
  const reachableTypes = new Set(reachable.map(t => t.type));
  const canStart = (recipe: RecipeDefinition) => !recipe.stationTypeIds || recipe.stationTypeIds.some(id => reachableTypes.has(id));
  add('recipe-station-nowhere', 'recipes', 'Recipes that start in a kind of room players can\'t get to', recipes.filter(r => !canStart(r)));
  const foughtMonsters = monstersIn(encounters.filter(e => foughtIds.has(e.id) && (paidFights.has(e.id) || !hallFights.has(e.id))));
  const shut = unreachableGates(snapshot.factions, { monsters: monsters.filter(m => foughtMonsters.has(m.id)), quests: quests.filter(q => offered.has(q.id)) }, { quests, shops });
  add('quest-standing-unreachable', 'quests', 'Quests that need more standing with a faction than any quest or kill can give', shut.quests);
  add('shop-standing-unreachable', 'shops', 'Shops with something that needs more standing with a faction than any quest or kill can give', shut.shops);
  const obtainable = indexItemSources({
    monsters: monsters.filter(m => foughtMonsters.has(m.id)), dungeons: dungeons.filter(d => placedDungeons.has(d.id)),
    shops: shops.filter(s => placedShops.has(s.id)), quests: quests.filter(q => offered.has(q.id)), recipes: recipes.filter(canStart), items,
    tileTypes: (snapshot.tileTypes ?? []).filter(type => harvestedTypes.has(type.id)), rooms: reachable,
  });
  const guildPaid = new Set(reachable.flatMap(t => (t.defendable?.items ?? []).map(entry => entry.itemId)));
  add('furniture-unsupplied', 'items', 'Furniture players can\'t get anywhere', items.filter(i => isFurniture(i) && !obtainable.has(i.id) && !bossRewards.has(i.id) && !guildPaid.has(i.id)));
  const canHappen = (trigger: LoreTrigger): boolean => {
    switch (trigger.kind) {
      case 'room': return foundRooms.has(trigger.roomId);
      case 'monster': return foughtMonsters.has(trigger.monsterId);
      case 'item': return obtainable.has(trigger.itemId) || bossRewards.has(trigger.itemId) || guildPaid.has(trigger.itemId);
      case 'quest': return offered.has(trigger.questId);
      case 'dungeon': return placedDungeons.has(trigger.dungeonId);
    }
  };
  add('lore-unreachable', 'lore', 'Lore pages no player can find: nothing they hang on can happen', lore.filter(page => !page.triggers.some(canHappen)));
  add('lore-same-order', 'lore', 'Lore pages with the same place in the same series', sharedPlaces(lore));
  return advice;
}

/** Tolerates a set from before tiers, which has no looks. */
function looksOf(set: SetDefinition | undefined): SetLook[] {
  return (set?.breakpoints ?? []).flatMap(({ look }) => (isSetLook(look) ? [look] : []));
}

function lookalikeThemes(themes: readonly ThemeDefinition[]): ThemeDefinition[] {
  const channels = themes.filter(theme => themeProblems(theme).length === 0).map(theme => ({
    theme,
    values: THEME_COLORS.flatMap(name => [1, 3, 5].map(at => parseInt(theme.colors[name].slice(at, at + 2), 16))),
  }));
  return channels
    .filter(a => channels.some(b => b !== a && a.values.every((value, i) => Math.abs(value - b.values[i]) <= LOOKALIKE_STEP)))
    .map(({ theme }) => theme);
}

/** The sound looks of these types, else the built-in ones. */
function looksById(tileTypes: readonly TileTypeDefinition[]): Map<string, TileTypeDefinition['look']> {
  const authored = new Set(tileTypes.filter(type => type.look).map(type => type.id));
  const sound = tileTypes.filter(({ id, look }) => look && tileLookProblems(id, look).length === 0);
  return new Map([...SEED_TILE_TYPES.filter(type => !authored.has(type.id)), ...sound].map(({ id, look }) => [id, look]));
}

/** A field takes the picture of its ground, but not the ground below that. A stamp's ground is drawn in full. */
function withOddGround(tileTypes: readonly TileTypeDefinition[]): TileTypeDefinition[] {
  const sound = tileTypes.filter(({ id, look }) => look && tileLookProblems(id, look).length === 0);
  const looks = looksById(tileTypes);
  const known = new Set(tileTypes.map(type => type.id));
  return sound.filter(({ look }) => {
    if (!look?.ground || !known.has(look.ground)) return false;
    const ground = looks.get(look.ground);
    return ground?.as !== 'field' || (look.as === 'field' && ground.ground !== undefined);
  });
}

/** Sound entries only: `findContentIssues` reports the rest. */
async function sceneryAdvice({ mapScenery = [], tileTypes = [], world }: ContentSnapshot): Promise<ContentAdvice[]> {
  if (mapScenery.length === 0) return [];
  const types = new Map(tileTypes.map(t => [t.id, t]));
  const maps = new Map(world.maps.map(m => [m.id, m]));
  const roomsOf = new Map(world.maps.map(m => [m.id, [] as SceneryRoom[]]));
  for (const { mapId, col, row, type } of world.tiles) roomsOf.get(mapId)?.push({ col, row, type, walkable: isTileTraversable(type, types.get(type)) });
  const advice: ContentAdvice[] = [];
  const breather = new Breather();
  const looks = looksById(tileTypes);
  for (const scenery of mapScenery) {
    await breather.breathe();
    const map = maps.get(scenery.id);
    if (!map || sceneryProblems(scenery).length > 0) continue;
    const add = (rule: string, title: string, found: readonly string[]) => {
      if (found.length === 0) return;
      const more = found.length > LISTED_IDS ? `, … (+${found.length - LISTED_IDS} more)` : '';
      advice.push({ rule, type: 'mapScenery', title: `${title} on '${map.name}' (${found.slice(0, LISTED_IDS).join(', ')}${more})`, ids: [scenery.id] });
    };
    const rooms = roomsOf.get(map.id)!;
    const { styles, features = [], usualGround } = scenery;
    const prepared = prepareScenery(scenery, rooms);
    const unseen = unseenScenery(prepared);
    add('scenery-feature-lost', 'Scenery pictures nobody can see, because their middle is off the map or too deep in rooms nobody can enter', unseen.features);
    add('scenery-pattern-lost', 'Scenery patterns nobody can see, because they are off the map or too deep in rooms nobody can enter', unseen.placed);
    add('scenery-reveal-never', 'Scenery pictures that wait for a room nobody can find',
      features.filter(f => f.revealAt && !rooms.some(r => r.walkable && r.col === f.revealAt![0] && r.row === f.revealAt![1])).map(f => f.id));
    if (usualGround !== undefined && types.has(usualGround) && looks.get(usualGround)?.as !== 'field') {
      add('scenery-usual-ground', 'Usual ground that isn\'t a field, so landmarks stand on plain color', [usualGround]);
    }
    if (styles.length === 0) continue;
    add('scenery-style-unused', 'Scenery styles that no room players can see gets', unseen.styles.map(i => `styles[${i}]`));
    const isStyled = (_: SceneryRoom, i: number) => prepared.styleOfRoom[i] >= 0;
    const walkable = rooms.filter(room => room.walkable);
    const unstyled = rooms.filter((room, i) => room.walkable && !isStyled(room, i));
    if (unstyled.length < walkable.length) add('scenery-room-unstyled', 'Walkable rooms no scenery style fits', unstyled.map(room => `${room.col},${room.row}`));
  }
  return advice;
}

function guildPerkAdvice(rules: GameRules | undefined): ContentAdvice[] {
  const guildLevels = activeGuildLevels(rules);
  if (!guildLevels) return [];
  const { levels, perks } = guildLevels;
  const levelOf = new Map(perks.map(perk => [perk.id, perk.level]));
  const topPoints = guildPointsAt(guildLevels, levels.length + 1);
  const overLimit = GUILD_PERK_AMOUNT_KINDS.flatMap((kind) => {
    const ofKind = perks.filter(perk => perk.effect.kind === kind);
    const { base, most } = GUILD_PERK_EFFECTS[kind];
    return base + guildPerkAmount(ofKind, kind) > most ? ofKind : [];
  });
  const found = [
    { rule: 'guild-perks-points', title: `Guild perks that cost more together than the ${topPoints} points all levels give`, perks: perks.reduce((sum, perk) => sum + perk.cost, 0) > topPoints ? perks : [] },
    { rule: 'guild-perk-level', title: 'Guild perks with a lower level than a perk they require', perks: perks.filter(perk => perk.requires?.some(id => levelOf.get(id)! > perk.level)) },
    { rule: 'guild-perks-limit', title: 'Guild perks that together pass the most a guild can have, so part of them does nothing', perks: overLimit },
  ];
  return found.filter(advice => advice.perks.length > 0).map(({ rule, title, perks: about }) => ({ rule, type: 'gameRules', title, ids: about.map(perk => perk.id) }));
}

function hallStyleAdvice({ gameRules, tileTypes, world }: ContentSnapshot): ContentAdvice[] {
  const styles = hallStylePerks(activeGuildLevels(gameRules));
  const hallTypes = new Set((tileTypes ?? []).filter(isGuildHallType).map(type => type.id));
  if (styles.length === 0 || world.tiles.some(room => hallTypes.has(room.type))) return [];
  return [{ rule: 'hall-style-no-hall', type: 'gameRules', title: 'Looks for the guild hall in a world without one', ids: styles.map(perk => perk.id) }];
}

/** What a draft names a picture for and does nothing without. */
export async function findMissingArt(snapshot: ContentSnapshot, assets: AssetStore): Promise<ContentAdvice[]> {
  const bare: string[] = [];
  for (const { id } of hallStylePerks(activeGuildLevels(snapshot.gameRules))) if (!(await assets.has('guild-hall', id))) bare.push(id);
  return [
    ...await findMissingSheets(snapshot, assets),
    ...(bare.length > 0 ? [{ rule: 'hall-style-no-art', type: 'gameRules', title: 'Looks for the guild hall with no picture uploaded, so they change nothing', ids: bare } as const] : []),
  ];
}

/** Scenery whose sheet isn't uploaded, so its map keeps its usual look. */
export async function findMissingSheets({ mapScenery = [] }: ContentSnapshot, assets: AssetStore): Promise<ContentAdvice[]> {
  const missing: string[] = [];
  for (const { id, sheet } of mapScenery) if (sheet && !(await assets.has('map-sheet', sheet.art))) missing.push(id);
  return missing.length > 0 ? [{ rule: 'scenery-sheet-missing', type: 'mapScenery', title: 'Map scenery whose sheet isn\'t uploaded, so it isn\'t drawn', ids: missing }] : [];
}

/** Monsters whose level or tier is unset. `findContentInfo` words the same findings for MCP. */
export function findMonsterAdvice({ monsters }: ContentSnapshot): ContentAdvice[] {
  const advice: ContentAdvice[] = [];
  const unleveled = monsters.filter(m => !m.passive && !isAuthoredMonsterLevel(m.level));
  if (unleveled.length > 0) {
    advice.push({ rule: 'monster-no-level', type: 'monsters', title: 'Monsters with no level, so they don\'t scale', ids: unleveled.map(m => m.id) });
  }
  const byTier = new Map<string, string[]>();
  for (const monster of monsters) {
    const suggested = monster.tier === undefined ? suggestTierFromHp(monster) : 'trash';
    if (suggested !== 'trash') byTier.set(suggested, [...(byTier.get(suggested) ?? []), monster.id]);
  }
  for (const [tier, ids] of byTier) {
    advice.push({ rule: `monster-tier-${tier}`, type: 'monsters', title: `Monsters with no tier whose HP fits '${tier}'`, ids });
  }
  return advice;
}

export function formatContentAdvice({ title, ids }: ContentAdvice): string {
  const more = ids.length > LISTED_IDS ? `, … (+${ids.length - LISTED_IDS} more)` : '';
  return `${title} (${ids.length}): ${ids.slice(0, LISTED_IDS).join(', ')}${more}.`;
}

function crowdedCutscenes(cutscenes: readonly CutsceneDefinition[]): CutsceneDefinition[] {
  const byMoment = new Map<string, Set<CutsceneDefinition>>();
  for (const scene of cutscenes) {
    for (const trigger of scene.triggers) {
      const moment = Object.entries(trigger).sort(([a], [b]) => a.localeCompare(b)).join('|');
      byMoment.set(moment, (byMoment.get(moment) ?? new Set()).add(scene));
    }
  }
  const crowded = new Set([...byMoment.values()].filter(scenes => scenes.size > MAX_SCENES_PER_MOMENT).flatMap(scenes => [...scenes]));
  return cutscenes.filter(scene => crowded.has(scene));
}

async function soundLore(pages: readonly LoreDefinition[] = []): Promise<LoreDefinition[]> {
  const breather = new Breather();
  const sound: LoreDefinition[] = [];
  for (const page of pages) {
    await breather.breathe();
    if (loreProblems(page).length === 0) sound.push(page);
  }
  return sound;
}

function sharedPlaces(lore: readonly LoreDefinition[]): LoreDefinition[] {
  const ordered = lore.filter(page => page.order !== undefined);
  const placeOf = (page: LoreDefinition) => `${page.order}:${page.series}`;
  const counts = new Map<string, number>();
  for (const page of ordered) counts.set(placeOf(page), (counts.get(placeOf(page)) ?? 0) + 1);
  return ordered.filter(page => counts.get(placeOf(page))! > 1);
}

function roomsCutOff({ world, tileTypes = [] }: ContentSnapshot): WorldTileDefinition[] {
  const types = new Map(tileTypes.map(t => [t.id, t]));
  const index = buildRouteIndex(world.tiles.map(t => ({
    id: t.id, mapId: t.mapId, col: t.col, row: t.row, transitions: t.transitions,
    traversable: isTileTraversable(t.type, types.get(t.type)),
  })));
  const start = world.tiles.find(t => t.mapId === world.defaultMapId && t.col === world.startTile.col && t.row === world.startTile.row);
  const startArea = start && index.areaOf(start.id);
  if (startArea === undefined) return [];
  const reached = areasReachedFrom(index, startArea);
  return world.tiles.filter(t => {
    const area = index.areaOf(t.id);
    return area !== undefined && !reached.has(area);
  });
}
