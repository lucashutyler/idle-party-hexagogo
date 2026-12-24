import { cutsceneTriggers } from '@idle-party-rpg/shared';
import type { CutsceneDefinition, EncounterTableEntry, TileTypeDefinition, ZoneDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

export interface MergeZonesInput {
  into: {
    id: string;
    displayName?: string;
    levelRange?: [number, number];
    encounterTable?: EncounterTableEntry[];
    starterZone?: boolean;
  };
  from: string[];
  /** Default true. */
  pinEncounterTables?: boolean;
}

export interface MergeZonesSummary {
  zone: ZoneDefinition;
  removedZoneIds: string[];
  roomsRepointed: number;
  roomsPinned: number;
  dungeonFloorsPinned: number;
  /** Hunt objectives that named an absorbed zone and now cover the whole merged zone. */
  huntsRepointed: number;
  /** Cutscenes that played on entering an absorbed zone and now play on entering the merged zone. */
  cutscenesRepointed: number;
}

function sameTable(a: readonly EncounterTableEntry[], b: readonly EncounterTableEntry[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry.encounterId === b[i].encounterId && entry.weight === b[i].weight);
}

function cloneTable(table: readonly EncounterTableEntry[]): EncounterTableEntry[] {
  return table.map(entry => ({ ...entry }));
}

function isStarter(zone: ZoneDefinition): boolean {
  return zone.starterZone === true;
}

function inputProblem(input: MergeZonesInput, zoneById: Map<string, ZoneDefinition>): string | null {
  if (!input.into.id) return 'into.id is required.';
  if (input.from.length === 0) return 'from must list at least one zone to absorb.';
  if (input.from.includes(input.into.id)) return `from cannot include the target zone "${input.into.id}".`;
  const duplicates = input.from.filter((id, i) => input.from.indexOf(id) !== i);
  if (duplicates.length > 0) return `from lists zone(s) more than once: ${[...new Set(duplicates)].join(', ')}.`;
  const unknown = input.from.filter(id => !zoneById.has(id));
  if (unknown.length > 0) return `Unknown zone(s) in from: ${unknown.join(', ')}.`;
  if (!zoneById.has(input.into.id) && !input.into.displayName) {
    return `Zone "${input.into.id}" does not exist yet: give into.displayName to create it.`;
  }
  const range = input.into.levelRange;
  if (range && range[0] > range[1]) return 'into.levelRange minimum is above its maximum.';
  return null;
}

function mapProblem(snapshot: ContentSnapshot, involvedIds: ReadonlySet<string>): string | null {
  const zonesByMap = new Map<string, Set<string>>();
  for (const tile of snapshot.world.tiles) {
    if (!involvedIds.has(tile.zone)) continue;
    let zones = zonesByMap.get(tile.mapId);
    if (!zones) { zones = new Set(); zonesByMap.set(tile.mapId, zones); }
    zones.add(tile.zone);
  }
  if (zonesByMap.size <= 1) return null;
  const listing = [...zonesByMap].sort(([a], [b]) => a.localeCompare(b))
    .map(([mapId, zones]) => `map "${mapId}": ${[...zones].sort().join(', ')}`).join('; ');
  return `A zone belongs to exactly one map, and these zones sit on ${zonesByMap.size} maps (${listing}). Merge zones of one map only.`;
}

function starterProblem(involved: readonly ZoneDefinition[], requested: boolean | undefined): string | null {
  const starters = involved.filter(isStarter).map(z => z.id);
  const others = involved.filter(z => !isStarter(z)).map(z => z.id);
  if (starters.length > 0 && others.length > 0) {
    return `Merging would change some rooms' starter status: starter zones ${starters.join(', ')}; non-starter zones ${others.join(', ')}. Merge zones with the same starterZone flag.`;
  }
  if (requested !== undefined && requested !== (starters.length > 0)) {
    return `into.starterZone ${requested} would change the starter status of every room in ${involved.map(z => z.id).join(', ')}.`;
  }
  return null;
}

function repointCutscenes(scenes: readonly CutsceneDefinition[], removed: ReadonlySet<string>, zoneId: string): number {
  let repointed = 0;
  for (const scene of scenes) {
    const triggers = cutsceneTriggers(scene);
    if (!triggers.some(t => t.kind === 'enter_zone' && removed.has(t.zoneId))) continue;
    const others = triggers.filter(t => t.kind !== 'enter_zone' || (t.zoneId !== zoneId && !removed.has(t.zoneId)));
    scene.triggers = [...others, { kind: 'enter_zone', zoneId }];
    repointed++;
  }
  return repointed;
}

function unionRange(zones: readonly ZoneDefinition[]): [number, number] {
  return [Math.min(...zones.map(z => z.levelRange[0])), Math.max(...zones.map(z => z.levelRange[1]))];
}

/**
 * Folds `from` zones into `into` on an in-memory snapshot, keeping every room's fights,
 * starter status and map. Returns an error message without touching the snapshot, or the summary.
 */
export function mergeZonesInSnapshot(
  snapshot: ContentSnapshot,
  input: MergeZonesInput,
  tileTypes: readonly TileTypeDefinition[],
): string | MergeZonesSummary {
  const zoneById = new Map(snapshot.zones.map(z => [z.id, z]));
  const badInput = inputProblem(input, zoneById);
  if (badInput) return badInput;

  const target = zoneById.get(input.into.id);
  const absorbed = input.from.map(id => zoneById.get(id) as ZoneDefinition);
  const involved = target ? [target, ...absorbed] : absorbed;
  const involvedIds = new Set(involved.map(z => z.id));

  const bare = involved.find(z => !Array.isArray(z.encounterTable));
  if (bare) return `Zone "${bare.id}" has no encounterTable. Give it one first.`;
  const badMap = mapProblem(snapshot, involvedIds);
  if (badMap) return badMap;
  const badStarter = starterProblem(involved, input.into.starterZone);
  if (badStarter) return badStarter;

  const mergedTable = cloneTable(input.into.encounterTable ?? target?.encounterTable ?? absorbed[0].encounterTable);
  const zoneTableChanges = (zoneId: string): boolean => {
    const zone = zoneById.get(zoneId);
    return zone !== undefined && involvedIds.has(zoneId) && !sameTable(zone.encounterTable, mergedTable);
  };
  const pin = input.pinEncounterTables ?? true;
  const traversable = new Map(tileTypes.map(t => [t.id, t.traversable]));

  const roomsToPin = pin
    ? snapshot.world.tiles.filter(tile =>
      traversable.get(tile.type) !== false && !tile.encounterTable?.length && zoneTableChanges(tile.zone))
    : [];
  const emptyRoom = roomsToPin.find(tile => zoneById.get(tile.zone)?.encounterTable.length === 0);
  if (emptyRoom) {
    return `Zone "${emptyRoom.zone}" has no encounter table, so its rooms fight the fallback pack; after the merge they would fight the merged zone's table. Give room "${emptyRoom.name}" (${emptyRoom.id}) or the merged zone a matching table first.`;
  }

  const floorPins: { floors: { encounterTable: EncounterTableEntry[] }[]; table: EncounterTableEntry[] }[] = [];
  for (const dungeon of pin ? snapshot.dungeons ?? [] : []) {
    const openFloors = dungeon.floors.filter(floor => !floor.encounterTable?.length);
    if (openFloors.length === 0) continue;
    const entrances = snapshot.world.tiles.filter(tile => tile.dungeonId === dungeon.id);
    if (!entrances.some(tile => zoneTableChanges(tile.zone))) continue;
    const tables = entrances.map(tile => zoneById.get(tile.zone)?.encounterTable ?? []);
    if (tables.some(table => table.length === 0 || !sameTable(table, tables[0]))) {
      return `Dungeon "${dungeon.name}" has floors with no encounter table, which roll their entrance rooms' zone table, and its entrances' zone tables differ or are empty. Give those floors their own tables first.`;
    }
    floorPins.push({ floors: openFloors, table: tables[0] });
  }

  for (const tile of roomsToPin) tile.encounterTable = cloneTable(zoneById.get(tile.zone)?.encounterTable ?? []);
  let dungeonFloorsPinned = 0;
  for (const { floors, table } of floorPins) {
    for (const floor of floors) floor.encounterTable = cloneTable(table);
    dungeonFloorsPinned += floors.length;
  }

  let roomsRepointed = 0;
  for (const tile of snapshot.world.tiles) {
    if (!involvedIds.has(tile.zone) || tile.zone === input.into.id) continue;
    tile.zone = input.into.id;
    roomsRepointed++;
  }

  const zone: ZoneDefinition = {
    ...(target ?? {}),
    id: input.into.id,
    displayName: input.into.displayName ?? target?.displayName ?? '',
    levelRange: input.into.levelRange ?? unionRange(involved),
    encounterTable: mergedTable,
  };
  if (input.into.starterZone !== undefined) zone.starterZone = input.into.starterZone;
  else if (!target && isStarter(absorbed[0])) zone.starterZone = true;

  const removedZoneIds = absorbed.map(z => z.id);
  const removed = new Set(removedZoneIds);
  let huntsRepointed = 0;
  for (const quest of snapshot.quests ?? []) {
    for (const objective of quest.objectives) {
      if (objective.kind !== 'hunt' || !objective.zoneId || !removed.has(objective.zoneId)) continue;
      objective.zoneId = zone.id;
      huntsRepointed++;
    }
  }
  const cutscenesRepointed = repointCutscenes(snapshot.cutscenes ?? [], removed, zone.id);
  const targetIndex = snapshot.zones.findIndex(z => z.id === zone.id);
  if (targetIndex >= 0) snapshot.zones[targetIndex] = zone; else snapshot.zones.push(zone);
  snapshot.zones = snapshot.zones.filter(z => !removed.has(z.id));

  return { zone, removedZoneIds, roomsRepointed, roomsPinned: roomsToPin.length, dungeonFloorsPinned, huntsRepointed, cutscenesRepointed };
}
