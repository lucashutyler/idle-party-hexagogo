import { cutsceneTriggers, loreTriggers } from '@idle-party-rpg/shared';
import type { CutsceneDefinition, LoreDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import type { ContentSnapshot } from './VersionStore.js';

/** The part of live content an older version, saved before cutscenes or lore existed, borrows from. */
export interface LiveContent {
  cutscenes?: CutsceneDefinition[];
  lore?: LoreDefinition[];
  world: { tiles: readonly WorldTileDefinition[] };
}

export function liveContentOf(content: ContentStore): LiveContent {
  return { cutscenes: Object.values(content.getAllCutscenes()), lore: Object.values(content.getAllLore()), world: content.getWorld() };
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

/** The snapshot as checks should see it, so an older version still answers for the live scenes and pages it keeps. */
export function withLiveContent(snapshot: ContentSnapshot, live: LiveContent): ContentSnapshot {
  return { ...snapshot, cutscenes: cutscenesOf(snapshot, live), lore: loreOf(snapshot, live) };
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
