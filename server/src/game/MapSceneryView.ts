import { isTileTraversable, prepareScenery, visibleScenery } from '@idle-party-rpg/shared';
import type { MapSceneryView, PreparedScenery } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

type SceneryContent = Pick<ContentStore, 'contentEpoch' | 'getWorld' | 'getTileType' | 'getMapScenery'>;
interface PreparedMap { roomIds: readonly string[]; scenery?: PreparedScenery }

const preparedMaps = new WeakMap<SceneryContent, { epoch: number; maps: Map<string, PreparedMap> }>();

/**
 * What one player may see of a map's scenery: undefined when they have found no room there, null when the map has none.
 * See docs/architecture/content.md → What players get.
 */
export function mapSceneryView(content: SceneryContent, mapId: string, isFound: (roomId: string) => boolean): MapSceneryView | null | undefined {
  const map = preparedMap(content, mapId);
  if (!map) return undefined;
  const found = map.roomIds.map(isFound);
  if (!found.includes(true)) return undefined;
  return map.scenery ? visibleScenery(map.scenery, found) : null;
}

function preparedMap(content: SceneryContent, mapId: string): PreparedMap | undefined {
  let known = preparedMaps.get(content);
  if (!known || known.epoch !== content.contentEpoch) {
    known = { epoch: content.contentEpoch, maps: new Map() };
    preparedMaps.set(content, known);
  }
  let map = known.maps.get(mapId);
  if (!map) {
    map = prepareMap(content, mapId);
    if (map) known.maps.set(mapId, map);
  }
  return map;
}

function prepareMap(content: SceneryContent, mapId: string): PreparedMap | undefined {
  const tiles = content.getWorld().tiles.filter(tile => tile.mapId === mapId);
  if (tiles.length === 0) return undefined;
  const roomIds = tiles.map(tile => tile.id);
  const def = content.getMapScenery(mapId);
  if (!def) return { roomIds };
  const rooms = tiles.map(({ col, row, type }) => ({ col, row, type, walkable: isTileTraversable(type, content.getTileType(type)) }));
  return { roomIds, scenery: prepareScenery(def, rooms) };
}
