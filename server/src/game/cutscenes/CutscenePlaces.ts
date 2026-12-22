import type { WorldGrids } from '../WorldGrids.js';

export interface PlayerPlace {
  roomId: string;
  zoneId: string;
  mapId: string;
}

/** Whether the player has stood in another room of the place's map or zone. */
export function hasEnteredElsewhere(grids: WorldGrids, enteredIds: Iterable<string>, place: PlayerPlace, area: 'map' | 'zone'): boolean {
  const grid = grids.get(place.mapId);
  if (!grid) return false;
  for (const id of enteredIds) {
    if (id === place.roomId) continue;
    const room = grid.getTileById(id);
    if (room && (area === 'map' || room.zone === place.zoneId)) return true;
  }
  return false;
}

/**
 * For saves that never recorded it: a win finds every neighbour, so a found room with one still unfound was never won in,
 * and was probably never entered. A room added beside a cleared one is a wrong guess, which at worst plays its scene late.
 */
export function roomsNeverWonIn(grids: WorldGrids, foundIds: readonly string[], currentRoomId: string | undefined): string[] {
  const found = new Set(foundIds);
  return grids.mapIds().flatMap(mapId => {
    const grid = grids.getOrThrow(mapId);
    return foundIds.filter(id => {
      const room = id === currentRoomId ? undefined : grid.getTileById(id);
      return !!room && grid.getAllNeighbors(room.coord).some(next => next.isTraversable && !found.has(next.id));
    });
  });
}
