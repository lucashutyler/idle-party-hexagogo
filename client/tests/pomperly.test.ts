import { describe, expect, it } from 'vitest';
import { cubeToOffset, getNeighbors, offsetToCube } from '@idle-party-rpg/shared';
import { hexVariant } from '../src/ui/mapTerrain';
import { buildingIndex, onAvenue } from '../src/ui/pomperly';
import { hexArt as artOf } from '../src/ui/mapHexArt';
import { lookBookOf } from '../src/ui/tileLooks';
import type { BakeRoom } from '../src/ui/MapBaker';

const hexArt = (room: BakeRoom) => artOf(room, lookBookOf());

function tile(type: string, col = 0, row = 0): BakeRoom {
  return { mapId: 'pm_pomperly', col, row, type, variant: hexVariant(col, row), neighbors: Array(6).fill(null) } as BakeRoom;
}

describe('Pomperly city blocks', () => {
  it.each(['pm_tile_slate_roof', 'pm_tile_lilac_roof'])('keeps neighboring %s elevations distinct', type => {
    const used = new Set<number>();
    for (let col = 0; col < 12; col++) for (let row = 0; row < 12; row++) {
      const room = tile(type, col, row);
      const index = buildingIndex(room);
      used.add(index);
      expect(hexArt(room).ground).toBe('pm_tile_limestone');
      for (const adjacent of getNeighbors(offsetToCube(room))) {
        const n = cubeToOffset(adjacent);
        expect(buildingIndex(tile(type, n.col, n.row))).not.toBe(index);
      }
    }
    expect(used.size).toBe(type === 'pm_tile_slate_roof' ? 6 : 3);
  });

  it('only bridges the gap between consecutive sections of carpet', () => {
    const road = tile('pm_tile_limestone');
    road.neighbors[2] = tile('pm_tile_processional');
    expect(onAvenue(road)).toBe(false);
    road.neighbors[5] = tile('pm_tile_processional');
    expect(onAvenue(road)).toBe(true);
  });

  it('keeps buried wall sections free of decorative entrances', () => {
    const wall = tile('pm_tile_drain_wall');
    expect(hexArt(wall).landmark).toBe(false);
    wall.neighbors[5] = { ...tile('pm_tile_drain_walk'), traversable: true };
    expect(hexArt(wall).landmark).toBe(true);
  });
});
