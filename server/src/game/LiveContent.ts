import { cutsceneTriggers, loreTriggers } from '@idle-party-rpg/shared';
import type { BossSchedule, CutsceneDefinition, LoreDefinition, MapSceneryDefinition, TileTypeDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { sceneryToKeep } from './SceneryLinks.js';
import type { ContentSnapshot } from './VersionStore.js';

/** The part of live content an older version, saved before cutscenes, lore, timed bosses or map scenery existed, borrows from. */
export interface LiveContent {
  cutscenes?: CutsceneDefinition[];
  lore?: LoreDefinition[];
  bossSchedules?: BossSchedule[];
  mapScenery?: MapSceneryDefinition[];
  tileTypes?: TileTypeDefinition[];
  world: { tiles: readonly WorldTileDefinition[] };
}

export function liveContentOf(content: ContentStore): LiveContent {
  return {
    cutscenes: Object.values(content.getAllCutscenes()),
    lore: Object.values(content.getAllLore()),
    bossSchedules: Object.values(content.getAllBossSchedules()),
    mapScenery: Object.values(content.getAllMapScenery()),
    tileTypes: Object.values(content.getAllTileTypes()),
    world: content.getWorld(),
  };
}

/** The scenes that would be live after deploying the snapshot: its own, or a copy of the live ones when it has no such key. */
export function cutscenesOf(snapshot: ContentSnapshot, live: LiveContent): CutsceneDefinition[] | undefined {
  if (snapshot.cutscenes || !live.cutscenes) return snapshot.cutscenes;
  const scenes = structuredClone(live.cutscenes);
  const roomIdOf = roomIdsIn(snapshot, live);
  for (const trigger of scenes.flatMap(cutsceneTriggers)) {
    if (trigger.kind === 'enter_room') trigger.roomId = roomIdOf(trigger.roomId);
  }
  return scenes;
}

/** Like `cutscenesOf`, for lore pages. */
export function loreOf(snapshot: ContentSnapshot, live: LiveContent): LoreDefinition[] | undefined {
  if (snapshot.lore || !live.lore) return snapshot.lore;
  const pages = structuredClone(live.lore);
  const roomIdOf = roomIdsIn(snapshot, live);
  for (const trigger of pages.flatMap(loreTriggers)) {
    if (trigger.kind === 'room') trigger.roomId = roomIdOf(trigger.roomId);
  }
  return pages;
}

/** Like `cutscenesOf`, for timed bosses. */
export function bossSchedulesOf(snapshot: ContentSnapshot, live: LiveContent): BossSchedule[] | undefined {
  if (snapshot.bossSchedules || !live.bossSchedules) return snapshot.bossSchedules;
  const roomIdOf = roomIdsIn(snapshot, live);
  return structuredClone(live.bossSchedules).map(boss => ({ ...boss, tileId: roomIdOf(boss.tileId) }));
}

/** Like `cutscenesOf`, for map scenery. The live entries themselves, so don't edit them in place. */
export function mapSceneryOf(snapshot: ContentSnapshot, live: LiveContent): MapSceneryDefinition[] {
  const tileTypes = snapshot.tileTypes?.length ? snapshot.tileTypes : live.tileTypes;
  return snapshot.mapScenery ?? sceneryToKeep(live.mapScenery ?? [], snapshot.world, tileTypes ?? []);
}

/** Turns a live room id into the snapshot's own id for the same place, or leaves it as it is. */
function roomIdsIn(snapshot: ContentSnapshot, live: LiveContent): (roomId: string) => string {
  const position = (tile: WorldTileDefinition) => `${tile.mapId}:${tile.col},${tile.row}`;
  let positionOf: Map<string, string> | undefined;
  let idAt: Map<string, string> | undefined;
  return roomId => {
    positionOf ??= new Map(live.world.tiles.map(tile => [tile.id, position(tile)]));
    idAt ??= new Map(snapshot.world.tiles.map(tile => [position(tile), tile.id]));
    return idAt.get(positionOf.get(roomId) ?? '') ?? roomId;
  };
}
