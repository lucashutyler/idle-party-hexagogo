import { cubeToOffset, getNeighbors } from '@idle-party-rpg/shared';
import type { HexGrid, HexTile } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';
import { hexVariant, isLandmarkType, terrainMaterial } from './mapTerrain';

export interface RoomLookup {
  icon(type: string): string | undefined;
  roomId(col: number, row: number): string | undefined;
}

/** A map's rooms the way `MapBaker` takes them, and the types rare enough to stand out. */
export function bakeRoomsOf(grid: HexGrid, mapId: string, lookup: RoomLookup): { rooms: BakeRoom[]; landmarks: Set<string> } {
  const byTile = new Map<HexTile, BakeRoom>();
  const typeCounts = new Map<string, number>();
  for (const tile of grid.getAllTiles()) {
    if (tile.type === 'void') continue;
    const { col, row } = cubeToOffset(tile.coord);
    const { x, y } = tile.pixelPosition;
    const color = tile.color;
    byTile.set(tile, {
      index: byTile.size,
      mapId,
      col, row, x, y,
      type: tile.type,
      zone: tile.zone,
      guid: lookup.roomId(col, row) ?? '',
      color,
      traversable: tile.isTraversable,
      material: terrainMaterial(color, tile.isTraversable),
      icon: lookup.icon(tile.type) ?? '',
      variant: hexVariant(col, row),
      neighbors: [],
    });
    typeCounts.set(tile.type, (typeCounts.get(tile.type) ?? 0) + 1);
  }
  for (const [tile, room] of byTile) {
    room.neighbors = getNeighbors(tile.coord).map(coord => {
      const nb = grid.getTile(coord);
      return (nb && byTile.get(nb)) ?? null;
    });
  }
  const landmarks = new Set<string>();
  for (const [type, count] of typeCounts) {
    if (isLandmarkType(count, byTile.size)) landmarks.add(type);
  }
  return { rooms: [...byTile.values()], landmarks };
}
