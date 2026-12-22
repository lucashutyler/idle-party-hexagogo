import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

export const TOWN_ROOM_TYPE = 'town';

const portalContent = new WeakMap<ContentStore, { epoch: number; exists: boolean }>();

/** Whether this world has any portal scroll at all, once per content change. */
export function hasPortalItems(content: ContentStore): boolean {
  const known = portalContent.get(content);
  if (known && known.epoch === content.contentEpoch) return known.exists;
  const exists = Object.values(content.getAllItems()).some(item => item.portal);
  portalContent.set(content, { epoch: content.contentEpoch, exists });
  return exists;
}

function isOpenRoom(content: ContentStore, room: WorldTileDefinition | undefined): room is WorldTileDefinition {
  return !!room && content.getAllTileTypes()[room.type]?.traversable !== false;
}

/** The bound town room, or the world's start room when nothing is bound or the bound room is no longer a town. */
export function portalDestination(content: ContentStore, boundRoomId: string | null): WorldTileDefinition | undefined {
  const bound = boundRoomId ? content.getTileById(boundRoomId) : undefined;
  if (bound?.type === TOWN_ROOM_TYPE && isOpenRoom(content, bound)) return bound;
  const world = content.getWorld();
  const { col, row } = content.getStartTile();
  const start = world.tiles.find(t => t.mapId === world.defaultMapId && t.col === col && t.row === row);
  return isOpenRoom(content, start) ? start : undefined;
}
