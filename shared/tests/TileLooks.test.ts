import { describe, expect, it } from 'vitest';
import { SEED_TILE_TYPES, TILE_LOOK_LIMITS, describeTileLook, tileLookProblems } from '../src/index.js';
import type { TileTypeLook } from '../src/index.js';

const problems = (look: unknown) => tileLookProblems('test_marsh', look as TileTypeLook);

const FULL_FIELD: TileTypeLook = {
  as: 'field', ground: 'test_moss', crop: [0.25, 0, 0.5, 1], mixed: true, wash: '#e6d9bc78',
  specks: { shape: 'dash', count: 110, box: [80, 70], width: [0.6, 2.6], height: [0.4, 1.4], colors: ['#413c392e', '#fff9e475'] },
  scraps: { chance: 0.3, size: 10, cuts: [[0.5, 0.5, 0.2, 0.2]] },
  light: { tint: '#788595ce', shade: '#21354c38', streaks: ['#f9dfb636', '#daf6ff70'] },
  shore: { types: ['water'], color: '#368cb5', surf: true }, turn: 'across',
};

describe('tile looks', () => {
  it.each<TileTypeLook>([
    {}, FULL_FIELD, { as: 'stamp' }, { as: 'stamp', ground: 'test_moss', varied: true }, { as: 'stamp', size: 64 },
    { as: 'field', specks: { ...FULL_FIELD.specks!, shape: 'brick', count: TILE_LOOK_LIMITS.specks / 2 } },
    { varied: true, turn: 'along', light: { tint: '#fff', shade: '#000' } },
  ])('accepts %j', look => expect(problems(look)).toEqual([]));

  it.each<[string, unknown, string]>([
    ['an unknown field', { sparkle: 1 }, 'look.sparkle is not a field here'],
    ['something else than an object', 'field', 'look must be an object'],
    ['a kind of its own', { as: 'carpet' }, "look.as must be 'field' or 'stamp'"],
    ['its own ground', { as: 'field', ground: 'test_marsh' }, 'look.ground must be another tile type'],
    ['ground without a kind', { ground: 'test_moss' }, "ground, which needs as: 'field' or 'stamp'"],
    ['a wash on a stamp', { as: 'stamp', wash: '#fff' }, 'wash, which only'],
    ['a shore on a whole picture', { shore: { types: ['water'] } }, 'shore, which only'],
    ['light on a stamp', { as: 'stamp', light: { tint: '#fff', shade: '#000' } }, "light, which a stamp can't have"],
    ['a varied field', { as: 'field', varied: true }, "varied, which a field can't have"],
    ['a size without a stamp', { as: 'field', size: 40 }, "size, which only as: 'stamp'"],
    ['a size that would be random', { as: 'stamp', size: 40, varied: true }, 'size and varied'],
    ['a crop beside the picture', { as: 'field', crop: [0.8, 0, 0.5, 1] }, 'look.crop leaves the picture'],
    ['a cutting beside the picture', { as: 'field', scraps: { chance: 1, size: 9, cuts: [[0, 0.9, 0.2, 0.2]] } }, 'look.scraps.cuts[0] leaves the picture'],
    ['too many specks', { as: 'field', specks: { ...FULL_FIELD.specks, count: TILE_LOOK_LIMITS.specks + 1 } }, 'look.specks.count'],
    ['cracks that count twice', { as: 'field', specks: { ...FULL_FIELD.specks, shape: 'crack', count: TILE_LOOK_LIMITS.specks / 2 + 1 } }, 'draws 152 shapes a room; the limit is 150'],
    ['specks without a place', { as: 'field', specks: { ...FULL_FIELD.specks, box: undefined } }, 'must give reach or box'],
    ['a color that is code', { as: 'field', wash: 'url(x)' }, 'look.wash must be a color'],
  ])('refuses %s', (_what, look, message) => expect(problems(look).join(' ')).toContain(message));

  it('refuses a look that is too large, or no plain data', () => {
    expect(problems({ as: 'field', shore: { types: Array(60).fill('x'.repeat(100)) } })[0]).toContain('the limit is 4 KB');
    const loop: Record<string, unknown> = {};
    loop.as = loop;
    expect(problems(loop)).toEqual(['look must be plain data.']);
  });

  it('describes every field it takes', () => {
    const { fields } = describeTileLook();
    expect(Object.keys(fields).sort()).toEqual([...Object.keys(FULL_FIELD), 'varied', 'size'].sort());
    for (const text of Object.values(fields)) expect(text).toMatch(/^optional, /);
  });

  it('gives the built-in types sound looks that name built-in types only', () => {
    const ids = new Set(SEED_TILE_TYPES.map(type => type.id));
    for (const { id, look } of SEED_TILE_TYPES) {
      if (!look) continue;
      expect(tileLookProblems(id, look), id).toEqual([]);
      for (const type of [look.ground, ...look.shore?.types ?? []]) if (type) expect(ids.has(type), type).toBe(true);
    }
  });
});
