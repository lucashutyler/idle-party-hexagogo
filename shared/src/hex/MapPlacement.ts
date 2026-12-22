import type { WorldMapMeta } from './MapSchema.js';

/** Places on the world view are cells of a square grid this many wide and high, counted from 0. */
export const WORLD_VIEW_CELLS = 20;

/** What an author can say about a map. A placement field left out keeps its value; null clears it. */
export interface WorldMapChange {
  id: string;
  name: string;
  /** Only used for a new map. */
  startTile: { col: number; row: number };
  worldPosition?: { col: number; row: number } | null;
  parentMapId?: string | null;
}

/** The map after `change`, or an error when its place or its outer map can't be used. */
export function changedMap(maps: readonly WorldMapMeta[], change: WorldMapChange): { map: WorldMapMeta } | { error: string } {
  const existing = maps.find(m => m.id === change.id);
  const map: WorldMapMeta = { ...(existing ?? { id: change.id, startTile: change.startTile }), name: change.name };
  if (change.worldPosition === null) delete map.worldPosition;
  else if (change.worldPosition) map.worldPosition = { col: change.worldPosition.col, row: change.worldPosition.row };
  if (change.parentMapId === null || change.parentMapId === '') delete map.parentMapId;
  else if (change.parentMapId) map.parentMapId = change.parentMapId;
  const error = mapPlacementProblem(map, [...maps.filter(m => m.id !== map.id), map]);
  return error ? { error } : { map };
}

/** Why a map can't sit where it says on the world view, or null. */
export function mapPlacementProblem(map: WorldMapMeta, maps: readonly WorldMapMeta[]): string | null {
  const { worldPosition: at, parentMapId } = map;
  if (parentMapId !== undefined) {
    const parent = maps.find(m => m.id === parentMapId);
    if (parentMapId === map.id) return `Map '${map.id}' can't be inside itself.`;
    if (!parent) return `Map '${map.id}' is inside map '${parentMapId}', which does not exist.`;
    if (parent.parentMapId !== undefined) return `Map '${map.id}' is inside '${parentMapId}', which is inside another map. Only one level is allowed.`;
    if (maps.some(m => m.parentMapId === map.id)) return `Map '${map.id}' has maps inside it, so it can't be inside '${parentMapId}'.`;
  }
  if (!at) return null;
  if (![at.col, at.row].every(n => Number.isInteger(n) && n >= 0 && n < WORLD_VIEW_CELLS)) {
    return `Map '${map.id}' world position must be whole numbers from 0 to ${WORLD_VIEW_CELLS - 1}.`;
  }
  if (parentMapId !== undefined) return null;
  const other = maps.find(m => m.id !== map.id && m.parentMapId === undefined && m.worldPosition?.col === at.col && m.worldPosition.row === at.row);
  return other ? `Maps '${map.id}' and '${other.id}' have the same world position (${at.col}, ${at.row}).` : null;
}

/** The other maps once `mapId` is gone: maps inside it stand on their own, without a place that is already taken. */
export function mapsWithout(maps: readonly WorldMapMeta[], mapId: string): WorldMapMeta[] {
  const left = maps.filter(m => m.id !== mapId);
  left.forEach((map, i) => {
    if (map.parentMapId !== mapId) return;
    const { parentMapId: _gone, ...alone } = map;
    left[i] = alone;
    if (mapPlacementProblem(alone, left)) delete alone.worldPosition;
  });
  return left;
}

export interface PlacedMap {
  mapId: string;
  col: number;
  row: number;
  /** Found maps inside this one, in world order. */
  inside: string[];
}

export interface WorldLayout {
  columns: number;
  rows: number;
  places: PlacedMap[];
}

/**
 * Where each found map goes on the world view. Only found maps take part, so empty columns and rows close up
 * and nothing hints at a map that is still unknown. Maps without a place of their own follow below.
 */
export function layoutWorld(maps: readonly WorldMapMeta[], found: ReadonlySet<string>): WorldLayout {
  const shown = maps.filter(m => found.has(m.id));
  const isInside = (m: WorldMapMeta): boolean => m.parentMapId !== undefined && found.has(m.parentMapId);
  const outer = shown.filter(m => !isInside(m));
  const placed = outer.filter(m => m.worldPosition && m.parentMapId === undefined);
  const loose = outer.filter(m => !placed.includes(m));

  const ranks = (values: number[]): Map<number, number> =>
    new Map([...new Set(values)].sort((a, b) => a - b).map((value, i) => [value, i]));
  const cols = ranks(placed.map(m => m.worldPosition!.col));
  const rows = ranks(placed.map(m => m.worldPosition!.row));
  const columns = Math.max(cols.size, Math.min(loose.length, 2), 1);

  const at = (map: WorldMapMeta, col: number, row: number): PlacedMap =>
    ({ mapId: map.id, col, row, inside: shown.filter(m => m.parentMapId === map.id).map(m => m.id) });
  const places = [
    ...placed.map(m => at(m, cols.get(m.worldPosition!.col)!, rows.get(m.worldPosition!.row)!)),
    ...loose.map((m, i) => at(m, i % columns, rows.size + Math.floor(i / columns))),
  ];
  places.sort((a, b) => a.row - b.row || a.col - b.col);
  return { columns, rows: rows.size + Math.ceil(loose.length / columns), places };
}
