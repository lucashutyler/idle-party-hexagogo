import { describe, expect, it } from 'vitest';
import {
  SCENERY_LIMITS, describeMapScenery, mapSceneryProblems, prepareScenery, sceneryStyleIndexes, spriteReach, visibleScenery, withFeatureIds,
  type MapSceneryDefinition, type PlacedPainter, type RoomPainter, type RoomSelector,
} from '../src/index.js';

const GREY = '#808080';

const ROOM_PAINTERS: Record<RoomPainter['kind'], RoomPainter> = {
  fill: { kind: 'fill', color: '#abc8' },
  path: {
    kind: 'path', look: 'bridge', bands: [[36, GREY], [20, '#fff']], joins: { types: ['test_dock'], grow: -4 }, square: true,
    boards: { colors: [GREY, '#777'], highlight: '#eee', nail: '#222', rail: ['#333', '#999'] },
    posts: { color: '#444', cap: '#aaa' }, paving: { spacing: 12, color: '#333' },
    specks: { shape: 'pebble', count: 12, reach: 20, width: [1, 3], aspect: 0.6, colors: [GREY] }, roots: { colors: ['#321', '#654'] },
  },
  scatter: {
    kind: 'scatter', shape: 'brick', count: 20, box: [44, 48], origin: [-6, 0], width: [2, 9], height: [1, 4], tilt: 0.4,
    colors: [GREY, '#999'], rim: { beyond: 18, color: '#444' }, chance: 0.5,
  },
  bars: { kind: 'bars', angle: 0.7, count: 6, step: 9, offset: [4, -8], length: 82, width: 5, colors: [GREY] },
  blots: { kind: 'blots', items: [[0, 0, 24, 11, 0.3]], color: '#0004', turnByRoom: true },
  edge: { kind: 'edge', toward: { notTypes: [] }, bands: [[0, 8, GREY], [6, 3, '#fff8']], length: 38, fade: true },
  rope: { kind: 'rope', from: [-30, 0], to: [30, 0], bend: [0, 8], strands: [[7, '#543'], [4, '#876']], posts: 'tall', postColors: ['#222', '#555'] },
  masonry: { kind: 'masonry', brick: [18, 8], gap: 0.6, mortar: '#282423', colors: [GREY, '#777'], light: '#fff3', shade: '#0006' },
  sprite: { kind: 'sprite', names: ['reeds'], x: 4, y: -6, size: 40, sizeJitter: 6, jitter: 4, chance: 1, toward: 'blocked' },
};

const PLACED: Record<PlacedPainter['kind'], PlacedPainter> = {
  river: {
    kind: 'river', lines: [[[0, 0], [2.5, 1.25], [6, 3]]], bands: [[65, '#456'], [30, '#789']],
    texture: { type: 'test_water', width: 60, alpha: 0.4 }, banks: { glint: '#fff6', reeds: ['#231', '#574'] }, on: { walkable: false },
  },
  glow: { kind: 'glow', at: [[1, 1]], radius: 132, stops: [[0, '#fff8'], [1, '#fff0']] },
  rings: { kind: 'rings', at: [[1, 1]], radii: [96, 104, 272], squash: 1.02, color: '#fff4', width: 2 },
  gusts: { kind: 'gusts', at: [[1, 1], [2, 2]], colors: ['#fff4', '#fff8'] },
  bars: { kind: 'bars', at: [[1, 1]], count: 3, step: 8, length: 20, width: 4, colors: [GREY] },
  blots: { kind: 'blots', at: [[1, 1]], angle: 1, items: [[0, 0, 4, 4, 0]], color: GREY },
  rope: { kind: 'rope', at: [[1, 1]], angle: 1, from: [-10, 0], to: [10, 0], bend: [0, 3], strands: [[3, GREY]], over: true },
};

function scenery(over: Partial<MapSceneryDefinition> = {}): MapSceneryDefinition {
  return {
    id: 'test_map',
    sheet: {
      art: 'test_sheet', columns: 2, rows: 1,
      sprites: [{ name: 'reeds' }, { name: 'tower', glow: { color: '#fd8', fadeTo: '#fd80', radius: 0.6 }, pad: { color: '#0004', dy: 0.3, rx: 0.4, ry: 0.1, tilt: 0 }, shadowDy: 0.2 }],
    },
    shadow: { color: '#0006', dx: 4, dy: 0.3, rx: 0.4, ry: 0.1, tilt: -0.2 },
    shores: false,
    softWaterEdges: true,
    keepArt: { types: ['test_tower'], layer: 'over' },
    usualGround: 'test_marsh',
    tints: [{ types: ['test_water'], color: '#28596b66' }],
    styles: [
      { where: { types: ['test_road'], area: { cols: [0, 9] } }, ground: { type: 'test_marsh', wash: '#fff2', crop: [0.1, 0.1, 0.5, 0.9] }, paint: [ROOM_PAINTERS.path], over: [ROOM_PAINTERS.sprite] },
      { ground: { type: 'test_marsh' } },
    ],
    placed: Object.values(PLACED),
    features: [{ id: 'tower_1', sprite: 'tower', at: [3.5, 2.25], size: 215, revealAt: [3, 2] }],
    ...over,
  };
}

const withPainter = (painter: unknown) => scenery({ styles: [{ paint: [painter as RoomPainter] }] });
const withPlaced = (painter: unknown) => scenery({ placed: [painter as PlacedPainter] });

interface Leaf { path: (string | number)[]; value: number }
function numbers(value: unknown, path: (string | number)[] = []): Leaf[] {
  if (typeof value === 'number') return [{ path, value }];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => numbers(inner, [...path, Array.isArray(value) ? Number(key) : key]));
}
function setAt<T>(root: T, path: (string | number)[], value: unknown): T {
  const copy = structuredClone(root);
  let node = copy as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  node[path.at(-1)!] = value;
  return copy;
}

describe('mapSceneryProblems', () => {
  it('accepts an entry that uses every field', () => {
    expect(mapSceneryProblems(scenery())).toEqual([]);
  });

  it.each<[string, Partial<Record<keyof MapSceneryDefinition, unknown>>, string]>([
    ['a usual ground that is no id', { usualGround: 5 }, 'usualGround must be a tile type id'],
    ['a tint without types', { tints: [{ color: '#fff' }] }, 'tints[0].types is missing'],
    ['a tint that is code', { tints: [{ types: ['test_water'], color: 'url(x)' }] }, 'tints[0].color must be a color'],
    ['too many tints', { tints: Array(9).fill({ types: ['test_water'], color: '#fff8' }) }, 'tints must be a list of 0 to 8'],
  ])('refuses %s', (_what, over, message) => {
    expect(mapSceneryProblems(scenery(over as Partial<MapSceneryDefinition>)).join(' ')).toContain(message);
  });

  it.each(Object.values(ROOM_PAINTERS).map(p => [p.kind, p] as const))('accepts the room painter %s and refuses an unknown field in it', (_kind, painter) => {
    expect(mapSceneryProblems(withPainter(painter))).toEqual([]);
    expect(mapSceneryProblems(withPainter({ ...painter, sparkle: 1 }))[0]).toContain('styles[0].paint[0].sparkle is not a field here');
  });

  it.each(Object.values(PLACED).map(p => [p.kind, p] as const))('accepts the placed painter %s and refuses an unknown field in it', (_kind, painter) => {
    expect(mapSceneryProblems(withPlaced(painter))).toEqual([]);
    expect(mapSceneryProblems(withPlaced({ ...painter, sparkle: 1 }))[0]).toContain('placed[0].sparkle is not a field here');
  });

  const everything = scenery({ styles: [...Object.values(ROOM_PAINTERS).map(p => ({ where: { rooms: [[1, 2]] as [number, number][] }, paint: [p] })), scenery().styles[0]] });

  it.each(numbers(everything).map(leaf => [leaf.path.join('.'), leaf] as const))('refuses a huge, infinite or non-number value at %s', (_name, { path }) => {
    for (const bad of [1e9, -1e9, Infinity, NaN, '5', null]) {
      expect(mapSceneryProblems(setAt(everything, path, bad)), String(bad)).not.toEqual([]);
    }
  });

  it('refuses zero and tiny values where they would loop or draw without end', () => {
    const steps: [MapSceneryDefinition, (string | number)[], number][] = [
      [withPainter(ROOM_PAINTERS.bars), ['styles', 0, 'paint', 0, 'step'], 2],
      [withPainter(ROOM_PAINTERS.path), ['styles', 0, 'paint', 0, 'paving', 'spacing'], 8],
    ];
    for (const [def, path, fine] of steps) {
      for (const bad of [0, 0.0001, 1.9]) expect(mapSceneryProblems(setAt(def, path, bad))).not.toEqual([]);
      expect(mapSceneryProblems(setAt(def, path, fine))).toEqual([]);
    }
  });

  it.each(['red', '#12', '#12345', 'url(#a)', '#ggg', 'rgba(0,0,0,1)', '#fff;'])('refuses the color %s', color => {
    expect(mapSceneryProblems(withPainter({ kind: 'fill', color }))[0]).toContain('must be a color');
  });

  it('refuses prototype names as sprites, tile types and painter kinds', () => {
    for (const bad of ['__proto__', 'constructor', 'toString']) {
      expect(mapSceneryProblems(withPainter({ kind: bad }))).not.toEqual([]);
      expect(mapSceneryProblems(scenery({ styles: [{ ground: { type: bad } }] }))).not.toEqual([]);
      expect(mapSceneryProblems(withPainter({ ...ROOM_PAINTERS.sprite, names: [bad] }))).not.toEqual([]);
    }
    expect(mapSceneryProblems(JSON.parse('{"id":"test_map","styles":[],"__proto__":{"a":1}}'))[0]).toContain('__proto__ is not a field here');
  });

  it('refuses values that are not an entry at all', () => {
    for (const bad of [null, undefined, 5, 'x', [], {}, { id: 'test_map' }, { id: 'test_map', styles: {} }]) {
      expect(mapSceneryProblems(bad as never)).not.toEqual([]);
    }
  });

  it('refuses a selector that would match every room by accident', () => {
    for (const where of [{}, { types: [] }, { area: {} }, { rooms: [] }]) {
      expect(mapSceneryProblems(scenery({ styles: [{ where } as never] }))).not.toEqual([]);
    }
  });

  it('lets only the last style go without where', () => {
    expect(mapSceneryProblems(scenery({ styles: [{}, { where: { walkable: true } }] }))[0]).toContain('styles[0] has no where');
  });

  it('checks sprites against the sheet', () => {
    expect(mapSceneryProblems(scenery({ sheet: undefined }))).toEqual(['needs a sheet, because it uses sprites.']);
    expect(mapSceneryProblems(scenery({ features: [{ id: 'a', sprite: 'boat', at: [0, 0], size: 40 }] }))[0]).toContain("'boat' is not on the sheet");
    const sheet = scenery().sheet!;
    expect(mapSceneryProblems(scenery({ sheet: { ...sheet, columns: 1 } }))[0]).toContain('names 2 sprites for 1 cells');
    expect(mapSceneryProblems(scenery({ sheet: { ...sheet, sprites: [...sheet.sprites, { name: 'reeds' }], rows: 2 } }))[0]).toContain("'reeds' twice");
    expect(mapSceneryProblems(scenery({ sheet: { ...sheet, art: '../secrets' } }))[0]).toContain('sheet.art');
  });

  it('limits what one room and one map can draw', () => {
    const scatter = { kind: 'scatter', shape: 'dash', count: 60, reach: 20, width: [1, 2], colors: [GREY], toward: 'blocked' };
    expect(mapSceneryProblems(withPainter(scatter))[0]).toContain('scatters 360 items');
    const river = { ...PLACED.river, lines: [[[0, 0], [500, 500]]] };
    expect(mapSceneryProblems(withPlaced(river))[0]).toContain('rooms long');
    const at = Array.from({ length: 300 }, (_, i) => [i % 40, i % 30]);
    expect(mapSceneryProblems(withPlaced({ ...PLACED.bars, at, count: 60 }))[0]).toContain('shapes in all');
    const pile = Array.from({ length: 41 }, (_, i) => ({ id: `t${i}`, sprite: 'tower', at: [5, 5] as [number, number], size: 80 }));
    expect(mapSceneryProblems(scenery({ features: pile }))[0]).toContain('on top of each other');
    const elsewhere = Array.from({ length: 60 }, (_, i) => ({ id: `e${i}`, sprite: 'tower', at: [60 + i * 2, 5] as [number, number], size: 80 }));
    expect(mapSceneryProblems(scenery({ features: [...elsewhere, ...pile, ...pile.map(({ id, ...f }) => ({ ...f, id: `${id}_more` }))] }))[0]).toContain("near 't40'");
    expect(mapSceneryProblems(scenery({ features: [...elsewhere, ...pile.slice(1)] }))).toEqual([]);
    const long = Array.from({ length: SCENERY_LIMITS.features + 1 }, (_, i) => ({ id: `t${i}`, sprite: 'tower', at: [i, 5] as [number, number], size: 80 }));
    expect(mapSceneryProblems(scenery({ features: long }))[0]).toContain('features must be a list of 0 to 200');
  });

  it('limits how much river detail falls in one room, but not one river through many', () => {
    const wide = { ...PLACED.river, bands: [[400, '#456']], texture: undefined };
    const winding = Array.from({ length: 300 }, (_, i) => [10 + i % 2, 10]);
    expect(mapSceneryProblems(withPlaced({ ...wide, lines: [winding] }))[0]).toContain('glints and reeds in one room');
    expect(mapSceneryProblems(withPlaced({ ...wide, lines: [winding], banks: undefined }))).toEqual([]);
    expect(mapSceneryProblems(withPlaced({ ...wide, lines: [[[0, 5], [300, 5]]] }))).toEqual([]);
    const shared = Array.from({ length: 12 }, () => [[10, 10], [14, 10]]);
    expect(mapSceneryProblems(withPlaced({ ...wide, lines: shared }))[0]).toContain('glints and reeds in one room');
  });

  it('counts light, ground and shadow when pictures crowd a room', () => {
    const at = (i: number): [number, number] => [(i % 14) * 1.45, Math.floor(i / 14) * 1.25];
    const features = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, sprite: 'tower', at: at(i), size: 256 }));
    const sheet = { art: 'test_sheet', columns: 1, rows: 1 };
    const pad = { color: '#0004', dy: 2, rx: 2, ry: 2, tilt: 0 };
    const spread = (sprite: object) => mapSceneryProblems({ id: 'test_map', styles: [], sheet: { ...sheet, sprites: [{ name: 'tower', ...sprite }] }, features });
    expect(spread({})).toEqual([]);
    expect(spread({ pad })[0]).toContain('on top of each other');
    expect(spread({ glow: { color: '#fff', radius: 2 } })[0]).toContain('on top of each other');
  });

  it('refuses an entry over 64 KB and lists at most 20 problems', () => {
    const types = Array.from({ length: 60 }, (_, i) => `t${i}`.padEnd(90, 'x'));
    const styles = Array.from({ length: 12 }, () => ({ where: { types } }));
    expect(mapSceneryProblems(scenery({ styles }))[0]).toContain('the limit is 64 KB');
    const bad = Array.from({ length: 80 }, () => ({ paint: 5 }) as never);
    expect(mapSceneryProblems(scenery({ styles: bad })).length).toBeLessThanOrEqual(20);
  });
});

describe('style matching', () => {
  const room = { col: 4, row: 2, type: 'test_road', walkable: true };

  it('needs every part of a selector to fit', () => {
    const fits = (where: RoomSelector) => sceneryStyleIndexes([{ where }], [room])[0] === 0;
    expect(fits({ types: ['test_road'], walkable: true, area: { cols: [4, 5], rows: [0, 2] }, rooms: [[4, 2]] })).toBe(true);
    expect(fits({ types: ['test_road'], walkable: false })).toBe(false);
    expect(fits({ area: { rows: [3, 9] } })).toBe(false);
    expect(fits({ rooms: [[2, 4], [4, 3]] })).toBe(false);
  });

  it('styles the largest map there can be quickly', () => {
    const types = Array.from({ length: 60 }, (_, i) => `t${i}`);
    const rooms = Array.from({ length: 100_000 }, (_, i) => ({ ...room, col: i % 400, row: Math.floor(i / 400) }));
    const started = performance.now();
    expect(sceneryStyleIndexes(Array.from({ length: SCENERY_LIMITS.styles }, () => ({ where: { types } })), rooms).every(index => index === -1)).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('takes the first style that fits, or none', () => {
    const styles = [{ where: { types: ['other'] } }, { where: { walkable: true } }, {}];
    expect(sceneryStyleIndexes(styles, [room, { ...room, walkable: false }])).toEqual([1, 2]);
    expect(sceneryStyleIndexes(styles.slice(0, 1), [room])).toEqual([-1]);
  });
});

describe('withFeatureIds', () => {
  it('names features without an id and keeps the ids that are there', () => {
    const at: [number, number] = [0, 0];
    const def = { features: [{ sprite: 'tower', at, size: 40 }, { id: 'tower_1', sprite: 'tower', at, size: 40 }, { sprite: 'tower', at, size: 40 }] };
    expect(withFeatureIds(def).features.map(f => (f as { id?: string }).id)).toEqual(['tower_2', 'tower_1', 'tower_3']);
  });

  it('shortens a long sprite name so that the id is allowed, and keeps ids apart', () => {
    const longs = ['b', 'c'].map(end => 'a'.repeat(39) + end);
    const features = [...longs, longs[0], 'a'.repeat(39)].map(sprite => ({ sprite, at: [0, 0] as [number, number], size: 40 }));
    const def = withFeatureIds({
      id: 'test_map', styles: [], sheet: { art: 'test_sheet', columns: 4, rows: 1, sprites: [...longs, 'a'.repeat(39)].map(name => ({ name })) }, features,
    });
    expect(new Set(def.features.map(f => (f as { id?: string }).id)).size).toBe(4);
    expect(mapSceneryProblems(def as never)).toEqual([]);
  });

  it('leaves anything malformed for the checks', () => {
    for (const bad of [null, 5, {}, { features: 5 }, { features: [null, 5, {}] }]) expect(() => withFeatureIds(bad)).not.toThrow();
  });
});

describe('stretched pictures, light, ripples and brickwork', () => {
  const sprite = { name: 'boat', cell: 0 };
  const ripples = { color: '#fff', width: 1, dy: 0.4, radii: [0.3, 0.6], squash: 0.3, tilt: 0 };
  const entry = (over: object): MapSceneryDefinition => ({
    id: 'test_map', styles: [], sheet: { art: 'test_sheet', columns: 1, rows: 1, sprites: [{ name: 'boat', glow: { color: '#fff', radius: 0.5, dy: -0.2 }, ripples }] },
    features: [{ id: 'boat_1', sprite: 'boat', at: [1, 1], size: 60, height: 30 }], ...over,
  });
  const wall = (over: object = {}) => entry({ styles: [{ paint: [{ kind: 'masonry', brick: [18, 8], gap: 0.6, mortar: '#222', colors: ['#444', '#555'], light: '#fff3', shade: '#0003', ...over }] }] });

  it('accepts them, and refuses what is out of range by name', () => {
    expect(mapSceneryProblems(entry({}))).toEqual([]);
    expect(mapSceneryProblems(wall())).toEqual([]);
    expect(mapSceneryProblems(entry({ features: [{ id: 'boat_1', sprite: 'boat', at: [1, 1], size: 60, height: 4 }] }))).toEqual(['features[0].height must be a number from 8 to 256.']);
    expect(mapSceneryProblems(wall({ gap: 9 }))[0]).toContain('styles[0].paint[0].gap');
  });

  it('refuses bricks so small that a room would take too many shapes', () => {
    expect(mapSceneryProblems(wall({ brick: [6, 3] })).join()).toMatch(/shapes|600/);
  });

  it('reaches as far as the farthest of its parts, by width and by height', () => {
    expect(spriteReach(sprite, undefined, 60)).toBe(30);
    expect(spriteReach(sprite, undefined, 60, 120)).toBe(60);
    expect(spriteReach({ ...sprite, glow: { color: '#fff', radius: 0.5, dy: -0.5 } }, undefined, 100, 40)).toBeCloseTo(70);
    expect(spriteReach({ ...sprite, ripples: { ...ripples, width: 2 } }, undefined, 100, 50)).toBeCloseTo(0.4 * 50 + 60 + 1);
  });

  it('sends a height to players only where there is one', () => {
    const rooms = [{ col: 1, row: 1, type: 'test_yard', walkable: true }];
    const features = [{ id: 'a', sprite: 'boat', at: [1, 1], size: 60, height: 30 }, { id: 'b', sprite: 'boat', at: [1, 1], size: 60 }];
    expect(visibleScenery(prepareScenery(entry({ features }), rooms), [true]).features).toEqual([
      { sprite: 'boat', at: [1, 1], size: 60, height: 30 }, { sprite: 'boat', at: [1, 1], size: 60 },
    ]);
  });
});

it('describes every painter kind', () => {
  const doc = describeMapScenery();
  expect(Object.keys(doc.roomPainters).sort()).toEqual(Object.keys(ROOM_PAINTERS).sort());
  expect(Object.keys(doc.placedPainters).sort()).toEqual(Object.keys(PLACED).sort());
});
