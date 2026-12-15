import { describe, expect, it } from 'vitest';
import type { BakeRoom } from '../src/ui/MapBaker';
import { exposedMoor, trackMasks } from '../src/ui/mapTracks';

function tile(col: number, type = 'bl_tile_chalk_track'): BakeRoom {
  return { col, row: 0, type, neighbors: Array(6).fill(null) } as BakeRoom;
}

function join(a: BakeRoom, b: BakeRoom, d: number) {
  a.neighbors[d] = b;
  b.neighbors[(d + 3) % 6] = a;
}

describe('track masks', () => {
  it('pairs all six exits with their opposites and leaves the gameplay graph alone', () => {
    const center = tile(0);
    const spokes = Array.from({ length: 6 }, (_, i) => tile(i + 1));
    spokes.forEach((n, d) => join(center, n, d));
    const masks = trackMasks([center, ...spokes]);
    expect(masks.get(center)).toBe(63);
    spokes.forEach((n, d) => expect(masks.get(n)).toBe(1 << ((d + 3) % 6)));
    expect(center.neighbors).toEqual(spokes);
  });

  it.each([0, 1, 2, 3, 4, 5])('keeps a triangle connected at rotation %i', dir => {
    const a = tile(0), b = tile(1), c = tile(2);
    join(a, b, dir);
    join(a, c, (dir + 1) % 6);
    join(b, c, (dir + 2) % 6);
    const masks = trackMasks([a, b, c]);
    const degrees = [a, b, c].map(room => room.neighbors.filter((neighbor, d) => {
      if (!neighbor) return false;
      const linked = !!(masks.get(room)! & (1 << d));
      expect(linked).toBe(!!(masks.get(neighbor)! & (1 << ((d + 3) % 6))));
      return linked;
    }).length);
    expect(degrees.sort()).toEqual([1, 1, 2]);
  });

  it('only removes the redundant side of a triangle and preserves straight runs', () => {
    const [a, b, c, d] = [0, 1, 2, 3].map(i => tile(i));
    join(a, b, 0);
    join(a, c, 1);
    join(b, c, 2);
    join(b, d, 0);
    const masks = trackMasks([a, b, c, d]);
    expect(masks.get(b)! & 9).toBe(9);
    expect([...masks.values()].reduce((n, m) => n + m.toString(2).split('1').length - 1, 0)).toBe(6);
    expect(trackMasks([d, c, a, b])).toEqual(masks);
    expect(a.neighbors[1]).toBe(c);
  });

  it('keeps clearings, landmarks and unrelated surfaces separate', () => {
    const a = tile(0), b = tile(1, 'town'), c = tile(2, 'lf_lane');
    join(a, b, 0);
    join(a, c, 1);
    const masks = trackMasks([a, b, c]);
    expect(masks.get(a)).toBe(0);
    expect(masks.has(b)).toBe(false);
    expect(exposedMoor('bl_tile_boxing_green')).toBe(false);
    expect(exposedMoor('bl_tile_moor_grass')).toBe(true);
  });
});
