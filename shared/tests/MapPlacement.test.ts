import { describe, expect, it } from 'vitest';
import type { WorldMapMeta } from '../src/index.js';
import { WORLD_VIEW_CELLS, changedMap, layoutWorld, mapPlacementProblem, mapsWithout } from '../src/index.js';

const startTile = { col: 0, row: 0 };
const map = (id: string, extra: Partial<WorldMapMeta> = {}): WorldMapMeta => ({ id, name: id, startTile, ...extra });
const at = (col: number, row: number) => ({ worldPosition: { col, row } });

describe('changedMap', () => {
  const maps = [map('isle', { startTile: { col: 4, row: 5 }, ...at(1, 1) }), map('cave', { parentMapId: 'isle' })];

  it('keeps the start room and the place when a rename leaves them out', () => {
    expect(changedMap(maps, { id: 'isle', name: 'Island', startTile })).toEqual({ map: { ...maps[0], name: 'Island' } });
    expect(changedMap(maps, { id: 'cave', name: 'Hole', startTile })).toEqual({ map: { ...maps[1], name: 'Hole' } });
  });

  it('clears a place and an outer map with null', () => {
    expect(changedMap(maps, { id: 'isle', name: 'isle', startTile, worldPosition: null })).toEqual({ map: map('isle', { startTile: { col: 4, row: 5 } }) });
    expect(changedMap(maps, { id: 'cave', name: 'cave', startTile, parentMapId: null })).toEqual({ map: map('cave') });
  });

  it.each([
    ['a place outside the grid', { worldPosition: { col: WORLD_VIEW_CELLS, row: 0 } }],
    ['a place between cells', { worldPosition: { col: 0.5, row: 0 } }],
    ['a taken place', { worldPosition: { col: 1, row: 1 } }],
    ['an unknown outer map', { parentMapId: 'nowhere' }],
    ['itself', { parentMapId: 'new' }],
    ['a map that is inside another', { parentMapId: 'cave' }],
  ])('refuses %s', (_what, change) => {
    expect(changedMap(maps, { id: 'new', name: 'New', startTile, ...change })).toHaveProperty('error');
  });

  it('refuses to put a map with others inside it inside another', () => {
    expect(changedMap([...maps, map('far')], { id: 'isle', name: 'isle', startTile, parentMapId: 'far' })).toHaveProperty('error');
  });
});

it('a deleted map lets go of the maps inside it', () => {
  const left = mapsWithout([map('isle'), map('cave', { parentMapId: 'isle' })], 'isle');
  expect(left).toEqual([map('cave')]);
  expect(mapPlacementProblem(left[0], left)).toBeNull();
});

it('a map let go of gives up a place another map already has', () => {
  const left = mapsWithout([
    map('isle'), map('cave', { parentMapId: 'isle', ...at(2, 2) }), map('crypt', { parentMapId: 'isle', ...at(2, 2) }),
    map('mine', { parentMapId: 'isle', ...at(3, 3) }), map('far', at(3, 3)),
  ], 'isle');
  expect(left.map(m => mapPlacementProblem(m, left))).toEqual([null, null, null, null]);
  expect(left.filter(m => m.worldPosition).map(m => m.id)).toEqual(['cave', 'far']);
});

describe('layoutWorld', () => {
  const maps = [
    map('north', at(10, 2)), map('west', at(3, 7)), map('hidden', at(5, 4)), map('east', at(15, 7)),
    map('cave', { parentMapId: 'west' }), map('crypt', { parentMapId: 'hidden' }), map('loose'),
  ];
  const layout = (found: string[]) => layoutWorld(maps, new Set(found));
  const spots = (found: string[]) => layout(found).places.map(p => [p.mapId, p.col, p.row]);

  it('keeps found maps in their order on both axes, with maps inside listed under theirs', () => {
    expect(spots(['north', 'west', 'east', 'cave'])).toEqual([['north', 1, 0], ['west', 0, 1], ['east', 2, 1]]);
    expect(layout(['north', 'west', 'east', 'cave']).places[1].inside).toEqual(['cave']);
    expect(layout(['north', 'west', 'east', 'cave']).columns).toBe(3);
  });

  it('leaves no gap where an unknown map is, and never mentions one', () => {
    const shown = layout(['north', 'west']);
    expect(shown.columns).toBe(2);
    expect(shown.rows).toBe(2);
    expect(JSON.stringify(shown)).not.toContain('hidden');
  });

  it('stands a map alone while the map it is inside is unknown', () => {
    const shown = layout(['north', 'crypt']);
    expect(shown.places.map(p => p.mapId)).toEqual(['north', 'crypt']);
    expect(JSON.stringify(shown)).not.toContain('hidden');
  });

  it('puts maps without a place below the others, two or more to a row', () => {
    expect(spots(['north', 'loose'])).toEqual([['north', 0, 0], ['loose', 0, 1]]);
    const all = layoutWorld([map('a'), map('b'), map('c')], new Set(['a', 'b', 'c']));
    expect(all.columns).toBe(2);
    expect(all.places.map(p => [p.col, p.row])).toEqual([[0, 0], [1, 0], [0, 1]]);
  });

  it('gives every map its own cell', () => {
    const cells = spots(maps.map(m => m.id)).map(([, col, row]) => `${col},${row}`);
    expect(new Set(cells).size).toBe(cells.length);
  });

  it('is empty with nothing found', () => {
    expect(layout([])).toEqual({ columns: 1, rows: 0, places: [] });
  });
});
