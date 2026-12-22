/** 0 is found, in the zone the player is in. 3 is the thickest fog. */
export type FogLevel = 0 | 1 | 2 | 3;

const THICKEST = 3;

export interface FogRoom {
  traversable: boolean;
  explored: boolean;
  zone: string;
  /** Indices into the same list. */
  neighbors: readonly number[];
}

function walkableFog(room: FogRoom, currentZone: string, zoneKnown: (zone: string) => boolean): FogLevel {
  if (room.explored) return room.zone === currentZone ? 0 : 1;
  return zoneKnown(room.zone) ? 2 : THICKEST;
}

/**
 * Fog level per room. A blocked room copies its most revealed walkable neighbour, so coasts open as
 * you explore; deeper blocked rooms fade out one level per ring.
 */
export function computeFogLevels(
  rooms: readonly FogRoom[],
  currentZone: string,
  zoneKnown: (zone: string) => boolean,
): Uint8Array {
  const levels = new Uint8Array(rooms.length).fill(THICKEST);
  const interior: number[] = [];
  rooms.forEach((room, i) => {
    if (room.traversable) levels[i] = walkableFog(room, currentZone, zoneKnown);
  });
  rooms.forEach((room, i) => {
    if (room.traversable) return;
    let best = THICKEST + 1;
    for (const n of room.neighbors) {
      if (rooms[n].traversable && levels[n] < best) best = levels[n];
    }
    if (best <= THICKEST) levels[i] = best;
    else interior.push(i);
  });
  for (let ring = 1; ring <= THICKEST; ring++) {
    for (const i of interior) {
      for (const n of rooms[i].neighbors) {
        if (!rooms[n].traversable && levels[n] + 1 < levels[i]) levels[i] = levels[n] + 1;
      }
    }
  }
  return levels;
}
