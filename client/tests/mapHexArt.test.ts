import { describe, expect, it } from 'vitest';
import type { BakeRoom } from '../src/ui/MapBaker';
import { legacyGroundOf, legacyWaterTint } from '../src/ui/legacyLooks';
import { crossingRotation as rotationOf, hexArt as artOf } from '../src/ui/mapHexArt';
import { lookBookOf } from '../src/ui/tileLooks';

const looks = lookBookOf();
const hexArt = (of: BakeRoom) => artOf(of, looks, legacyGroundOf(of.mapId));
const crossingRotation = (of: BakeRoom) => rotationOf(of, looks.lookOf(of.type));

function room(type: string, traversable = true, mapId = 'overworld'): BakeRoom {
  return { type, mapId, traversable, neighbors: Array(6).fill(null) } as BakeRoom;
}

describe('hex artwork', () => {
  it.each([0, 1, 2, 3, 4, 5])('puts surf only on water edge %i', i => {
    const beach = room('beach');
    beach.neighbors[i] = room('water', false);
    beach.neighbors[(i + 2) % 6] = room('beach');
    expect(hexArt(beach).shore).toBe(1 << i);
  });

  it('handles headlands, inland sand and frozen shores', () => {
    const beach = room('beach');
    expect(hexArt(beach).shore).toBe(0);
    for (const i of [5, 0, 1]) beach.neighbors[i] = room('water', false);
    expect(hexArt(beach).shore).toBe(35);
    const ice = room('wo_tile_lake_shore');
    ice.neighbors[2] = room('wo_tile_lake_ice', false);
    expect(hexArt(ice).shore).toBe(4);
  });

  it('borrows the prevailing open ground under a dungeon, ignoring blockers', () => {
    const gate = room('dungeon');
    gate.neighbors = [room('lf_lane'), room('lf_towpath'), room('lf_lane'), room('water', false), room('water', false), room('water', false)];
    expect(hexArt(gate)).toEqual({ landmark: true, ground: 'lf_lane', shore: 0 });
  });

  it('uses regional defaults when a landmark is enclosed', () => {
    expect(hexArt(room('dungeon', true, 'wo_whiteout')).ground).toBe('wo_tile_snow_track');
    expect(hexArt(room('bm_tile_herald', true, 'bl_blusters')).ground).toBe('bl_tile_chalk_track');
    expect(legacyWaterTint(room('water', false, 'sq_squelch'))).not.toEqual(legacyWaterTint(room('water', false)));
  });
});

it('aligns a square bridge with opposing edges, leaving forks and buildings upright', () => {
  const bridge = room('ow_tile_root_bridge');
  bridge.neighbors[2] = room('plains');
  bridge.neighbors[5] = room('plains');
  expect(crossingRotation(bridge)).toBeCloseTo(-Math.PI / 2);
  expect(crossingRotation({ ...bridge, type: 'dungeon' })).toBe(0);
  bridge.neighbors[1] = room('plains');
  expect(crossingRotation(bridge)).toBe(0);
});
