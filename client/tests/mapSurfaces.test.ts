import { describe, expect, it } from 'vitest';
import type { BakeRoom } from '../src/ui/MapBaker';
import { planTowns } from '../src/ui/mapTown';
import { lookBookOf } from '../src/ui/tileLooks';

const looks = lookBookOf();

describe('open terrain', () => {
  it.each([
    ['bl_tile_chalk_track', 'bl_tile_moor_grass'],
    ['lf_lane', 'lf_old_field'], ['lw_tile_road', 'lw_tile_verge'],
    ['sm_tile_caravan_road', 'sm_tile_dune'], ['sm_tile_dune_track', 'sm_tile_dune'],
    ['wo_tile_snow_track', 'wo_tile_snowdrift'],
  ])('uses ground art for %s', (type, texture) => {
    expect(looks.isField(type)).toBe(true);
    expect(looks.pictureOf(type)).toBe(texture);
  });

  it.each(['ow_tile_rope_bridge', 'dungeon', 'bl_tile_windmill'])('preserves %s', type => {
    expect(looks.isField(type)).toBe(false);
    expect(looks.pictureOf(type)).toBe(type);
  });

  it('keeps one fountain per group without changing movement', () => {
    const [a, b, c, lone] = [0, 1, 2, 6].map(col =>
      ({ col, row: 0, type: 'town', neighbors: Array(6).fill(null) }) as BakeRoom);
    a.neighbors[0] = b;
    b.neighbors[3] = a;
    b.neighbors[0] = c;
    c.neighbors[3] = b;
    const towns = planTowns([lone, c, b, a]);
    expect([a, b, c, lone].map(r => towns.get(r)?.square)).toEqual([false, true, false, true]);
    expect(b.neighbors[0]).toBe(c);
  });
});
