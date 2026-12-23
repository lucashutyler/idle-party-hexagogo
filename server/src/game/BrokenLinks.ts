import { arenaProblems, factionProblems, harvestLoot, seasonProblems, tileLookProblems, floorSources } from '@idle-party-rpg/shared';
import type { DefendableRoom, DungeonReward, EncounterTableEntry, HarvestOverride } from '@idle-party-rpg/shared';
import type { ContentSection } from './ContentSections.js';
import { dropUnknownFactionLinks } from './FactionContent.js';
import { sceneryProblems } from './SceneryChecks.js';
import { withoutUnknownTypes } from './SceneryLinks.js';
import { dropUnknownPrizes } from './SeasonContent.js';
import { dropUnknownArenaPrizes } from './ArenaContent.js';
import { withoutUnknownLookTypes } from './TileLookLinks.js';
import type { ContentSnapshot } from './VersionStore.js';

function* encounterTables(snapshot: ContentSnapshot): Iterable<{ type: ContentSection; id: string; table: EncounterTableEntry[] }> {
  for (const zone of snapshot.zones) {
    if (zone.encounterTable) yield { type: 'zones', id: zone.id, table: zone.encounterTable };
  }
  for (const tile of snapshot.world.tiles) {
    if (tile.encounterTable) yield { type: 'rooms', id: tile.id, table: tile.encounterTable };
  }
  for (const dungeon of snapshot.dungeons ?? []) {
    for (const floor of floorSources(dungeon)) {
      if (floor.encounterTable) yield { type: 'dungeons', id: dungeon.id, table: floor.encounterTable };
    }
  }
}

/** Encounter tables with no working entry: emptying one would quietly put other fights there, so a person has to choose. */
export function unfixableTables(snapshot: ContentSnapshot): ReadonlySet<EncounterTableEntry[]> {
  const known = new Set((snapshot.encounters ?? []).map(e => e.id));
  const stuck = new Set<EncounterTableEntry[]>();
  for (const { table } of encounterTables(snapshot)) {
    if (table.length > 0 && !table.some(entry => known.has(entry.encounterId))) stuck.add(table);
  }
  return stuck;
}

/** Whether a room's guild reward still has something in it without its unknown items. */
export function keepsRoomReward({ gold, items = [] }: DefendableRoom, known: ReadonlySet<string>): boolean {
  return gold !== undefined || items.some(entry => known.has(entry.itemId));
}

/**
 * Drops the links that point at nothing from a snapshot, or from one entry of it, and returns how many. Never touches a
 * gate, a prerequisite, an objective or an ingredient: without one, content would open up or change meaning.
 */
export function removeBrokenLinks(snapshot: ContentSnapshot, only?: { type: ContentSection; id: string }): number {
  let removed = 0;
  const wanted = (type: ContentSection, id: string) => !only || (only.type === type && only.id === id);
  const keep = <T>(list: T[] | undefined, works: (entry: T) => boolean): void => {
    if (!list) return;
    const kept = list.filter(works);
    removed += list.length - kept.length;
    if (kept.length < list.length) list.splice(0, list.length, ...kept);
  };
  const ids = (list: readonly { id: string }[] | undefined) => new Set((list ?? []).map(entry => entry.id));

  const items = ids(snapshot.items);
  const encounters = ids(snapshot.encounters);
  const shops = ids(snapshot.shops);
  const npcs = ids(snapshot.npcs);
  const quests = ids(snapshot.quests);
  const dungeons = ids(snapshot.dungeons);
  const recipes = ids(snapshot.recipes);
  const skills = snapshot.skills && ids(snapshot.skills);
  const henchmen = snapshot.henchmen && ids(snapshot.henchmen);
  const cosmetics = snapshot.cosmetics && ids(snapshot.cosmetics);
  const factions = snapshot.factions && ids(snapshot.factions);
  const homePlans = snapshot.homePlans && ids(snapshot.homePlans);
  const mapOfRoom = new Map(snapshot.world.tiles.map(t => [t.id, t.mapId]));

  const stuck = unfixableTables(snapshot);
  for (const { type, id, table } of encounterTables(snapshot)) {
    if (wanted(type, id) && !stuck.has(table)) keep(table, entry => encounters.has(entry.encounterId));
  }

  // A node with no working entry is left for a person: an empty one can't be saved.
  const keepLoot = (place: { harvest?: HarvestOverride }): void => {
    const loot = harvestLoot(place) as DungeonReward[];
    if (loot.some(entry => items.has(entry.itemId))) keep(loot, entry => items.has(entry.itemId));
  };
  for (const type of snapshot.tileTypes ?? []) if (wanted('tileTypes', type.id)) keepLoot(type);
  for (const tile of snapshot.world.tiles) {
    if (!wanted('rooms', tile.id)) continue;
    if (tile.shopId && !shops.has(tile.shopId)) { delete tile.shopId; removed++; }
    if (tile.npcId && !npcs.has(tile.npcId)) { delete tile.npcId; removed++; }
    if (tile.dungeonId && !dungeons.has(tile.dungeonId)) { delete tile.dungeonId; removed++; }
    if (homePlans) keep(tile.homePlanIds, id => homePlans.has(id));
    if (tile.homePlanIds?.length === 0) delete tile.homePlanIds;
    keepLoot(tile);
    keep(tile.transitions, link => mapOfRoom.has(link.tileId) && mapOfRoom.get(link.tileId) === link.mapId);
    if (tile.transitions?.length === 0) delete tile.transitions;
    if (tile.defendable && keepsRoomReward(tile.defendable, items)) {
      keep(tile.defendable.items, entry => items.has(entry.itemId));
      if (tile.defendable.items?.length === 0) delete tile.defendable.items;
    }
  }
  for (const monster of snapshot.monsters) {
    if (!wanted('monsters', monster.id)) continue;
    keep(monster.drops, drop => items.has(drop.itemId));
    if (factions) keep(monster.reputation, change => factions.has(change.factionId));
    if (monster.reputation?.length === 0) delete monster.reputation;
  }
  for (const quest of (factions && snapshot.quests) ?? []) {
    if (wanted('quests', quest.id)) keep(quest.rewards, reward => reward.kind !== 'reputation' || factions!.has(reward.factionId));
  }
  for (const faction of snapshot.factions ?? []) {
    if (wanted('factions', faction.id) && factionProblems(faction).length === 0) removed += dropUnknownFactionLinks(faction, factions!, cosmetics);
  }
  for (const dungeon of snapshot.dungeons ?? []) {
    if (!wanted('dungeons', dungeon.id)) continue;
    for (const floor of floorSources(dungeon)) keep(floor.rewards, reward => items.has(reward.itemId));
    keep(dungeon.firstClearRewards, reward => items.has(reward.itemId));
  }
  for (const shop of snapshot.shops ?? []) {
    if (!wanted('shops', shop.id)) continue;
    keep(shop.inventory, entry => items.has(entry.itemId));
    if (henchmen) keep(shop.henchmanIds, id => henchmen.has(id));
    keep(shop.services, service => recipes.has(service.recipeId));
    if (cosmetics) keep(shop.cosmetics, line => cosmetics.has(line.cosmeticId));
  }
  for (const boss of snapshot.bossSchedules ?? []) {
    if (wanted('bossSchedules', boss.id)) keep(boss.rewards, reward => items.has(reward.itemId));
  }
  for (const season of (cosmetics && snapshot.seasons) ?? []) {
    if (wanted('seasons', season.id) && seasonProblems(season).length === 0) removed += dropUnknownPrizes(season, cosmetics!);
  }
  for (const arena of (cosmetics && snapshot.arenas) ?? []) {
    if (wanted('arenas', arena.id) && arenaProblems(arena).length === 0) removed += dropUnknownArenaPrizes(arena, cosmetics!);
  }
  for (const npc of snapshot.npcs ?? []) {
    if (wanted('npcs', npc.id)) keep(npc.questIds, id => quests.has(id));
  }
  if (skills) {
    for (const item of snapshot.items) {
      if (wanted('items', item.id)) keep(item.grantedSkillIds, id => skills.has(id));
    }
    for (const set of snapshot.sets ?? []) {
      if (!wanted('sets', set.id)) continue;
      const { bonuses } = set as { bonuses?: { grantedSkillIds?: string[] } };
      for (const tier of [bonuses, ...(set.breakpoints ?? []).map(bp => bp.bonuses)]) keep(tier?.grantedSkillIds, id => skills.has(id));
    }
  }
  const maps = ids(snapshot.world.maps);
  keep(snapshot.mapScenery, entry => maps.has(entry.id) || !wanted('mapScenery', entry.id));
  if (snapshot.tileTypes?.length) {
    const tileTypes = ids(snapshot.tileTypes);
    // With no known type left the list stays for a person: without one, the recipe could be started anywhere.
    for (const recipe of snapshot.recipes ?? []) {
      if (wanted('recipes', recipe.id) && recipe.stationTypeIds?.some(id => tileTypes.has(id))) keep(recipe.stationTypeIds, id => tileTypes.has(id));
    }
    snapshot.mapScenery = snapshot.mapScenery?.map(entry => {
      if (!wanted('mapScenery', entry.id) || sceneryProblems(entry).length > 0) return entry;
      const { def, unknown } = withoutUnknownTypes(entry, tileTypes);
      removed += unknown.length;
      return unknown.length > 0 ? def : entry;
    });
    snapshot.tileTypes = snapshot.tileTypes.map(entry => {
      if (!entry.look || !wanted('tileTypes', entry.id) || tileLookProblems(entry.id, entry.look).length > 0) return entry;
      const { look, unknown } = withoutUnknownLookTypes(entry.look, tileTypes);
      removed += unknown.length;
      return unknown.length > 0 ? { ...entry, look } : entry;
    });
  }
  return removed;
}
