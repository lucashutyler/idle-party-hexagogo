import { describe, expect, it } from 'vitest';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import type { BakeRoom } from '../src/ui/MapBaker';
import { crossingRotation as rotationOf, hexArt as artOf } from '../src/ui/mapHexArt';
import { lookBookOf } from '../src/ui/tileLooks';

const OWN: Record<string, TileTypeLook> = {
  test_lane: { as: 'field' },
  test_towpath: { as: 'field' },
  test_ice: { as: 'field' },
  test_ice_edge: { as: 'field', ground: 'test_ice', shore: { types: ['test_ice'] } },
  test_bridge: { turn: 'along' },
};
const looks = lookBookOf(type => (OWN[type] ? { id: type, look: OWN[type] } as TileTypeDefinition : undefined));
const hexArt = (of: BakeRoom, usual?: string) => artOf(of, looks, usual);
const crossingRotation = (of: BakeRoom) => rotationOf(of, looks.lookOf(of.type));

function room(type: string, traversable = true): BakeRoom {
  return { type, mapId: 'test_map', traversable, neighbors: Array(6).fill(null) } as BakeRoom;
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
    const ice = room('test_ice_edge');
    ice.neighbors[2] = room('test_ice', false);
    expect(hexArt(ice).shore).toBe(4);
  });

  it('borrows the prevailing open ground under a dungeon, ignoring blockers', () => {
    const gate = room('dungeon');
    gate.neighbors = [room('test_lane'), room('test_towpath'), room('test_lane'), room('water', false), room('water', false), room('water', false)];
    expect(hexArt(gate)).toEqual({ landmark: true, ground: 'test_lane', shore: 0 });
  });

  it('uses the ground of the map when a landmark is enclosed', () => {
    expect(hexArt(room('dungeon'), 'test_lane').ground).toBe('test_lane');
  });
});

it('aligns a square bridge with opposing edges, leaving forks and buildings upright', () => {
  const bridge = room('test_bridge');
  bridge.neighbors[2] = room('plains');
  bridge.neighbors[5] = room('plains');
  expect(crossingRotation(bridge)).toBeCloseTo(-Math.PI / 2);
  expect(crossingRotation({ ...bridge, type: 'dungeon' })).toBe(0);
  bridge.neighbors[1] = room('plains');
  expect(crossingRotation(bridge)).toBe(0);
});
