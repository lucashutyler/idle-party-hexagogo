import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { MapSceneryDefinition, MapSceneryView, PlacedView, WorldTileDefinition } from '@idle-party-rpg/shared';
import { mapSceneryView } from '../src/game/MapSceneryView.js';
import { createMapSceneryRoutes } from '../src/game/mapSceneryRoutes.js';
import { COLUMNS, ROAD_ROW, TEST_MAP, TEST_TYPES, roomId, testRooms, testScenery } from './sceneryFixture.js';

function contentWith(scenery: MapSceneryDefinition | undefined, tiles: WorldTileDefinition[] = testRooms()) {
  return {
    contentEpoch: 1,
    scenery,
    getWorld: () => ({ tiles }),
    getTileType: (id: string) => TEST_TYPES.find(t => t.id === id),
    getMapScenery(id: string) { return id === TEST_MAP ? this.scenery : undefined; },
  };
}
type Content = ReturnType<typeof contentWith>;

const upTo = (col: number) => new Set(Array.from({ length: col + 1 }, (_, i) => roomId(i, ROAD_ROW)));
const viewOf = (content: Content, found: ReadonlySet<string>) => mapSceneryView(content as never, TEST_MAP, id => found.has(id));
const seen = (content: Content, found: ReadonlySet<string>): MapSceneryView => viewOf(content, found)!;
const roomKeys = (view: MapSceneryView) => new Set(view.rooms.map(([col, row]) => roomId(col, row)));
const river = (view: MapSceneryView) => view.placed.find((p): p is Extract<PlacedView, { kind: 'river' }> => p.kind === 'river');

const RIVER = { kind: 'river' as const, lines: [[[0, 1], [19, 1]]] as [number, number][][], bands: [[30, '#456']] as [number, string][] };

describe('which rooms a player gets', () => {
  const content = contentWith(testScenery());

  it('sends found rooms and the blocked rooms beside them, and never a walkable room that is not found', () => {
    const rooms = seen(content, upTo(3)).rooms;
    expect(rooms.filter(([, row]) => row === ROAD_ROW).map(([col]) => col)).toEqual([0, 1, 2, 3]);
    expect(Math.max(...rooms.map(([col]) => col))).toBeLessThanOrEqual(5);
    expect(rooms.some(([col, row]) => col === 1 && row === 0)).toBe(true);
  });

  it('keeps an unfound room hidden between found ones', () => {
    const found = new Set([roomId(4, ROAD_ROW), roomId(6, ROAD_ROW)]);
    expect(roomKeys(seen(content, found)).has(roomId(5, ROAD_ROW))).toBe(false);
  });

  it('sends only the styles and sprites in use, without the rule for where a style goes', () => {
    const view = seen(content, upTo(3));
    expect(view.styles).toHaveLength(2);
    expect(view.sheet).toMatchObject({ url: '/map-sheet-artwork/test_sheet.webp', sprites: [{ name: 'tower', cell: 0 }, { name: 'reeds', cell: 2 }] });
    expect(JSON.stringify(view)).not.toMatch(/where|boat|revealAt|tower_1/);
    const styled = contentWith(testScenery({ features: [], styles: [{ where: { rooms: [[15, 2]] }, over: [{ kind: 'sprite', names: ['boat'], x: 0, y: 0, size: 30 }] }] }));
    expect(seen(styled, upTo(3))).toMatchObject({ styles: [], rooms: expect.arrayContaining([[0, 2, -1]]) });
    expect(seen(styled, upTo(3)).sheet).toBeUndefined();
  });

  it('adds only its own surroundings when one more room is found', () => {
    const before = roomKeys(seen(content, upTo(3)));
    const after = roomKeys(seen(content, upTo(4)));
    for (const key of before) expect(after.has(key)).toBe(true);
    const added = [...after].filter(key => !before.has(key)).map(key => Number(key.split('_')[1]));
    expect(added.length).toBeGreaterThan(0);
    for (const col of added) expect(Math.abs(col - 4)).toBeLessThanOrEqual(3);
  });

  it('pays no heed to zones, so walking into another one changes nothing', () => {
    const zoned = contentWith(testScenery(), testRooms().map(room => ({ ...room, zone: `zone_${room.col}` })));
    expect(JSON.stringify(seen(zoned, upTo(3)))).toBe(JSON.stringify(seen(content, upTo(3))));
  });

  it('keeps only the tile types a player can see in keepArt', () => {
    const kept = contentWith(testScenery({ keepArt: { types: ['test_shrine', 'test_marsh'], layer: 'over' } }));
    expect(seen(kept, upTo(3)).keepArt).toEqual({ types: ['test_marsh'], layer: 'over' });
  });

  it('sends the usual ground and tints whatever is found, without types the map lacks', () => {
    const told = contentWith(testScenery({
      usualGround: 'test_road',
      tints: [{ types: ['test_marsh', 'elsewhere_only'], color: '#1238' }, { types: ['elsewhere_only'], color: '#4568' }],
    }));
    const expected = { usualGround: 'test_road', tints: [{ types: ['test_marsh'], color: '#1238' }] };
    expect(seen(told, upTo(0))).toMatchObject(expected);
    expect(seen(told, upTo(8))).toMatchObject(expected);
    expect(seen(content, upTo(0))).not.toHaveProperty('tints');
  });
});

describe('what stands and flows on the map', () => {
  it('shows a picture once its room is in view', () => {
    const content = contentWith(testScenery());
    expect(seen(content, upTo(3)).features).toEqual([{ sprite: 'tower', at: [2, 2], size: 90 }]);
    expect(seen(content, upTo(15)).features.map(f => f.sprite)).toEqual(['tower', 'boat']);
  });

  it('holds a picture back until the room it waits for is found, and for ever when there is no such room', () => {
    const at: [number, number] = [1, 1.5];
    const content = contentWith(testScenery({ features: [
      { id: 'a', sprite: 'tower', at, size: 40, revealAt: [5, ROAD_ROW] },
      { id: 'b', sprite: 'boat', at, size: 40, revealAt: [50, 50] },
    ] }));
    expect(seen(content, upTo(4)).features).toEqual([]);
    expect(seen(content, upTo(COLUMNS - 1)).features).toEqual([{ sprite: 'tower', at, size: 40 }]);
  });

  it('gives a picture off the edge of the map to the room beside it, and hides one further out', () => {
    const content = contentWith(testScenery({ features: [
      { id: 'a', sprite: 'tower', at: [-1, 2], size: 40 }, { id: 'b', sprite: 'boat', at: [-4, 2], size: 40 },
    ] }));
    expect(seen(content, upTo(3)).features.map(f => f.sprite)).toEqual(['tower']);
  });

  it('cuts a river one step past the last room in view', () => {
    const content = contentWith(testScenery({ placed: [RIVER] }));
    const view = seen(content, upTo(3));
    const farthestRoom = Math.max(...view.rooms.map(([col]) => col));
    const [piece, ...others] = river(view)!.lines;
    expect(others).toEqual([]);
    expect(piece.from).toBe(0);
    const farthestPoint = Math.max(...piece.points.map(([col]) => col));
    expect(farthestPoint).toBeGreaterThan(3);
    expect(farthestPoint).toBeLessThan(farthestRoom + 1.3);
  });

  it('leaves the points already sent where they were when more of the river is found', () => {
    const content = contentWith(testScenery({ placed: [RIVER] }));
    const middle = new Set([roomId(9, ROAD_ROW), roomId(10, ROAD_ROW)]);
    const [piece] = river(seen(content, middle))!.lines;
    const [whole] = river(seen(content, upTo(COLUMNS - 1)))!.lines;
    expect(piece.from).toBeGreaterThan(0);
    const start = whole.points.findIndex(([col]) => col === piece.points[0][0]);
    expect(whole.points.slice(start, start + piece.points.length)).toEqual(piece.points);
    expect(piece.from).toBeCloseTo(piece.points[0][0] * 60, 1);
  });

  it('sends only the visible points of a pattern, and drops the pattern when none is left', () => {
    const glow = (at: [number, number][]) => ({ kind: 'glow' as const, at, radius: 60, stops: [[0, '#fff'], [1, '#fff0']] as [number, string][] });
    const content = contentWith(testScenery({ placed: [glow([[1, 2], [15, 2]]), glow([[16, 2]])] }));
    expect(seen(content, upTo(3)).placed).toMatchObject([{ kind: 'glow', at: [[1, 2]] }]);
  });

  it('turns `on` into the visible rooms it fits, and drops the pattern when there are none', () => {
    const content = contentWith(testScenery({ placed: [{ ...RIVER, on: { types: ['test_road'] } }, { ...RIVER, on: { rooms: [[15, 2]] } }] }));
    const view = seen(content, upTo(3));
    expect(view.placed).toHaveLength(1);
    const on = view.placed[0].on as number[];
    expect(on.map(i => view.rooms[i].slice(0, 2))).toEqual([[0, 2], [1, 2], [2, 2], [3, 2]]);
  });
});

it('picks up a content change', () => {
  const content = contentWith(undefined);
  expect(viewOf(content, upTo(1))).toBeNull();
  content.scenery = testScenery();
  content.contentEpoch++;
  expect(viewOf(content, upTo(1))?.styles.length).toBeGreaterThan(0);
});

it('answers a big map with the largest river quickly', () => {
  const side = 100;
  const tiles = Array.from({ length: side * side }, (_, i) => ({ ...testRooms()[0], id: `r${i}`, col: i % side, row: Math.floor(i / side), type: i % 2 ? 'test_road' : 'test_marsh' }));
  const content = contentWith(testScenery({ placed: [{ ...RIVER, lines: [[[0, 0], [99, 99], [0, 99], [99, 0]]] }] }), tiles);
  mapSceneryView(content as never, TEST_MAP, () => true);
  const start = performance.now();
  mapSceneryView(content as never, TEST_MAP, () => true);
  expect(performance.now() - start).toBeLessThan(250);
});

describe('GET /:mapId/scenery', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>(resolve => { if (server) server.close(() => resolve()); else resolve(); }));

  async function start(found: ReadonlySet<string> | null, scenery: MapSceneryDefinition | null = testScenery()) {
    const app = express();
    app.use('/api/maps', createMapSceneryRoutes({
      requireAuth: (req, _res, next) => { Object.assign(req, { session: { username: 'tester' } }); next(); },
      sessionOf: () => found && ({ isTileIdUnlocked: (id: string) => found.has(id) }),
      contentStore: () => contentWith(scenery ?? undefined) as never,
      assetStore: { stat: async (kind: string, id: string) => ({ url: `/${kind}/${id}?v=7` }) } as never,
    }));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    const { port } = server!.address() as AddressInfo;
    return (mapId: string) => fetch(`http://127.0.0.1:${port}/api/maps/${encodeURIComponent(mapId)}/scenery`);
  }

  it('sends the view with a sheet address that changes with the file', async () => {
    const get = await start(upTo(3));
    const res = await get(TEST_MAP);
    expect(res.status).toBe(200);
    expect((await res.json()).scenery).toMatchObject({ mapId: TEST_MAP, sheet: { url: '/map-sheet/test_sheet?v=7' } });
  });

  it('answers the same for a map never visited, a made-up one and no game', async () => {
    const get = await start(new Set(['room_elsewhere']));
    const [unvisited, madeUp, proto] = await Promise.all([get(TEST_MAP), get('no_such_map'), get('__proto__')]);
    expect([unvisited.status, madeUp.status, proto.status]).toEqual([404, 404, 404]);
    expect(await unvisited.text()).toBe(await madeUp.text());
  });

  it('answers null for a visited map without scenery', async () => {
    const get = await start(upTo(1), null);
    const res = await get(TEST_MAP);
    expect([res.status, await res.json()]).toEqual([200, { scenery: null }]);
  });

  it('stops at 60 requests a minute', async () => {
    const get = await start(null);
    const answers = await Promise.all(Array.from({ length: 61 }, () => get(TEST_MAP)));
    expect(answers.filter(res => res.status === 429)).toHaveLength(1);
  });
});
