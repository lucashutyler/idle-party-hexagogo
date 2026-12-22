import type { ServerStateMessage, WorldLayout, WorldMapMeta, WorldTileDefinition } from '@idle-party-rpg/shared';
import { HEX_SIZE, cubeToPixel, layoutWorld, offsetToCube } from '@idle-party-rpg/shared';
import type { WorldCache } from '../network/WorldCache';
import { mapListEntries } from './MapList';
import type { MapListEntry } from './MapList';

export interface WorldLand extends MapListEntry {
  col: number;
  row: number;
  inside: MapListEntry[];
}

export interface WorldViewModel {
  columns: number;
  lands: WorldLand[];
}

type WorldLookups = Pick<WorldCache, 'roomsFoundByMap' | 'getMaps'>;

/** Built from the Maps list, so a map the player hasn't found is in neither. */
export function worldViewModel(state: ServerStateMessage | null, worldCache: WorldLookups, viewedMapId: string | null): WorldViewModel {
  const entries = new Map(mapListEntries(state, worldCache, viewedMapId).map(entry => [entry.mapId, entry]));
  const known = new Set(worldCache.getMaps().map(m => m.id));
  const unlisted = [...entries.values()].filter(entry => !known.has(entry.mapId))
    .map((entry): WorldMapMeta => ({ id: entry.mapId, name: entry.name, startTile: { col: 0, row: 0 } }));
  const layout: WorldLayout = layoutWorld([...worldCache.getMaps(), ...unlisted], new Set(entries.keys()));
  return {
    columns: layout.columns,
    lands: layout.places.map(place => ({
      ...entries.get(place.mapId)!, col: place.col, row: place.row, inside: place.inside.map(id => entries.get(id)!),
    })),
  };
}

export interface LandShape {
  /** Room centres by colour, scaled to fit the box. */
  byColor: Map<string, { x: number; y: number }[]>;
  hexRadius: number;
}

const MAX_HEX_PX = 9;

/** The rooms given, drawn to fit `width` × `height`; only pass rooms the player has found. */
export function landShape(rooms: readonly Pick<WorldTileDefinition, 'col' | 'row' | 'type'>[], colorOf: (type: string) => string,
  width: number, height: number): LandShape {
  const points = rooms.map(room => ({ ...cubeToPixel(offsetToCube(room)), color: colorOf(room.type) }));
  const byColor: LandShape['byColor'] = new Map();
  if (points.length === 0) return { byColor, hexRadius: 0 };
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const scale = Math.min(MAX_HEX_PX / HEX_SIZE, width / (right - left + HEX_SIZE * 2), height / (bottom - top + HEX_SIZE * 2));
  for (const { x, y, color } of points) {
    const spots = byColor.get(color) ?? [];
    spots.push({ x: width / 2 + (x - (left + right) / 2) * scale, y: height / 2 + (y - (top + bottom) / 2) * scale });
    byColor.set(color, spots);
  }
  return { byColor, hexRadius: HEX_SIZE * scale };
}
