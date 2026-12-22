import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapSceneryView, RoomPainter } from '@idle-party-rpg/shared';
import { MapBaker } from '../src/ui/MapBaker';
import type { BakeRoom } from '../src/ui/MapBaker';
import { SceneryLayer, planChanged } from '../src/ui/scenery/SceneryLayer';
import { lookBookOf } from '../src/ui/tileLooks';
import { FakeImage, WHOLE_MAP, bakeAll, linkRooms, patchAll, recordCanvases } from './bakeRecorder';
import type { RoomSpec } from './bakeRecorder';

const SHEET_URL = '/map-sheet-artwork/test_sheet.webp';
const TREE = '#010203';
const OVER = '#030201';

const everyRoom = (rooms: readonly BakeRoom[], style = 0): MapSceneryView['rooms'] => rooms.map(({ col, row }) => [col, row, style]);

function viewOf(rooms: readonly BakeRoom[], over: Partial<MapSceneryView> = {}): MapSceneryView {
  return { mapId: 'test_map', rooms: everyRoom(rooms), styles: [{ paint: [{ kind: 'fill', color: '#abcdef' }] }], placed: [], features: [], ...over };
}

function withTree(rooms: readonly BakeRoom[], over: Partial<MapSceneryView> = {}): MapSceneryView {
  return viewOf(rooms, {
    sheet: { url: SHEET_URL, columns: 4, rows: 2, sprites: [{ name: 'tree', cell: 5, pad: { color: TREE, dy: 0.3, rx: 0.3, ry: 0.1, tilt: 0 } }] },
    features: [{ sprite: 'tree', at: [0, 0], size: 40 }],
    ...over,
  });
}

const row = (count: number, over: Partial<RoomSpec> = {}): RoomSpec[] => Array.from({ length: count }, (_, col) => ({ col, row: 0, ...over }));

describe('MapBaker with scenery', () => {
  let log: string[];
  const fills = (color: string) => log.filter(line => line.endsWith(`.fillStyle = ${color}`)).length;

  beforeEach(() => { log = recordCanvases(); });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function bakerFor(rooms: BakeRoom[], found: (room: BakeRoom) => boolean = () => true, onArtReady = () => {}): MapBaker {
    const baker = new MapBaker(onArtReady);
    baker.setRooms(rooms, new Set(), found, true);
    return baker;
  }

  function plainCalls(specs: RoomSpec[]): string {
    const calls = recordCanvases();
    bakeAll(bakerFor(linkRooms(specs)));
    log = recordCanvases();
    return calls.join('\n');
  }

  it('draws a plain map until the sheet is in, and for good when it is missing', async () => {
    const plain = plainCalls(row(4));
    const rooms = linkRooms(row(4));
    const baker = bakerFor(rooms);
    baker.setScenery(withTree(rooms));
    bakeAll(baker);
    expect(log.join('\n')).toBe(plain);

    FakeImage.named(SHEET_URL).onerror?.();
    expect(baker.hasPendingArt).toBe(false);
    log.length = 0;
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(0);

    baker.forgetFailedArt();
    baker.setRooms(rooms, new Set(), () => true, false);
    await FakeImage.all.at(-1)!.arrive();
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(4);
  });

  describe('when the sheet fails', () => {
    const sheets = () => FakeImage.all.filter(image => image.src === SHEET_URL);
    let baker: MapBaker;
    let rooms: BakeRoom[];
    beforeEach(() => {
      vi.useFakeTimers();
      rooms = linkRooms(row(3));
      baker = bakerFor(rooms);
      baker.setScenery(withTree(rooms));
      sheets()[0].onerror?.();
    });
    afterEach(() => { vi.useRealTimers(); });

    const drawsNow = async () => {
      await sheets().at(-1)!.arrive();
      bakeAll(baker);
      return fills('#abcdef') === 3;
    };

    it('asks again by itself, waiting longer each time, and stops in the end', async () => {
      const waits = [5, 20, 60, 300];
      waits.forEach((seconds, i) => {
        vi.advanceTimersByTime(seconds * 1000 - 1);
        expect(sheets()).toHaveLength(i + 1);
        vi.advanceTimersByTime(1);
        expect(sheets()).toHaveLength(i + 2);
        sheets().at(-1)!.onerror?.();
      });
      vi.advanceTimersByTime(3_600_000);
      expect(sheets()).toHaveLength(5);
      baker.retrySheet();
      expect(await drawsNow()).toBe(true);
      baker.retrySheet();
      expect(sheets()).toHaveLength(6);
    });

    it('still draws the tints of the map', () => {
      baker.setScenery(withTree(rooms, { tints: [{ types: ['plains'], color: '#fedcba' }] }));
      sheets().at(-1)!.onerror?.();
      log.length = 0;
      bakeAll(baker);
      expect(fills('#abcdef')).toBe(0);
      expect(fills('#fedcba')).toBe(3);
    });

    it('asks again after a find', async () => {
      baker.setScenery(withTree(rooms));
      expect(sheets()).toHaveLength(2);
      expect(await drawsNow()).toBe(true);
    });

    it('asks again when the map is shown again', async () => {
      baker.setRooms(linkRooms(row(2), 'other_map'), new Set(), () => true, true);
      vi.advanceTimersByTime(60_000);
      expect(sheets()).toHaveLength(1);
      baker.setRooms(rooms, new Set(), () => true, true);
      baker.setScenery(withTree(rooms));
      expect(sheets()).toHaveLength(2);
      expect(await drawsNow()).toBe(true);
    });

    it('stops asking once the map is gone', () => {
      baker.stop();
      vi.advanceTimersByTime(60_000);
      expect(sheets()).toHaveLength(1);
    });
  });

  it('asks for ground pictures with the sheet, and draws nothing in flat color meanwhile', async () => {
    const rooms = linkRooms(row(4));
    const onArtReady = vi.fn();
    const baker = bakerFor(rooms, undefined, onArtReady);
    const view = withTree(rooms, { styles: [{ ground: { type: 'test_moss', wash: '#abcdef' } }, { ground: { type: 'test_lost', wash: '#abcdef' } }] });
    baker.setScenery(view);
    bakeAll(baker);
    await FakeImage.named(SHEET_URL).arrive();
    expect(baker.hasPendingArt).toBe(false);
    FakeImage.named('test_moss').arrive();
    await Promise.resolve();
    await Promise.resolve();
    expect(baker.hasPendingArt).toBe(true);
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(4);

    baker.setScenery({ ...view, rooms: everyRoom(rooms, 1) });
    expect(baker.hasPendingArt).toBe(false);
    FakeImage.named('test_lost').onerror?.();
    expect(baker.hasPendingArt).toBe(true);
  });

  describe('what a map says for rooms without a style', () => {
    const TINT = '#fedcba';
    const dirty = (baker: MapBaker) => [...(baker as unknown as { dirtyRooms: Set<BakeRoom> }).dirtyRooms].map(room => room.index);

    it('tints rooms out of sight and rooms no style fits, by the first tint for their type', () => {
      const rooms = linkRooms([...row(3), { col: 3, row: 0, type: 'water' }, { col: 4, row: 0, type: 'water' }, { col: 5, row: 0, type: 'water' }]);
      const baker = bakerFor(rooms);
      const listed: MapSceneryView['rooms'] = [[0, 0, 0], [1, 0, -1], [3, 0, 0], [4, 0, -1]];
      baker.setScenery(viewOf(rooms, { rooms: listed, tints: [{ types: ['water'], color: TINT }, { types: ['water', 'plains'], color: '#112233' }] }));
      expect(dirty(baker)).toEqual([0, 1, 2, 3, 4, 5]);
      bakeAll(baker);
      expect([fills('#abcdef'), fills(TINT), fills('#112233')]).toEqual([2, 2, 2]);
      baker.setScenery(viewOf(rooms, { rooms: listed, tints: [{ types: ['water'], color: TINT }] }));
      expect(dirty(baker)).toEqual([0, 1, 2]);
    });

    it('puts enclosed landmarks on the usual ground it names, once its picture is in', async () => {
      const rooms = linkRooms([{ col: 0, row: 0, type: 'dungeon' }, { col: 5, row: 0 }]);
      const baker = bakerFor(rooms);
      baker.requestArt(WHOLE_MAP);
      await FakeImage.named('plains').arrive();
      bakeAll(baker);
      const view = viewOf(rooms, { rooms: [], usualGround: 'beach' });
      baker.setScenery(view);
      expect(dirty(baker)).toEqual([]);
      await FakeImage.named('beach').arrive();
      expect(dirty(baker)).toEqual([0]);
      patchAll(baker);
      const { layouts } = baker as unknown as { layouts: Map<BakeRoom, { ground?: string }> };
      expect(layouts.get(rooms[0])!.ground).toBe('beach');
      baker.setRooms(rooms, new Set(), () => true, false);
      expect((baker as unknown as { layouts: typeof layouts }).layouts.get(rooms[0])!.ground).toBe('beach');
      baker.setScenery(null);
      expect(dirty(baker)).toContain(0);
      expect((baker as unknown as { layouts: typeof layouts }).layouts.get(rooms[0])!.ground).toBe('plains');
    });
  });

  it('draws without waiting when no picture is used', () => {
    const rooms = linkRooms(row(3));
    const onArtReady = vi.fn();
    const baker = bakerFor(rooms, undefined, onArtReady);
    bakeAll(baker);
    baker.setScenery(viewOf(rooms));
    expect(onArtReady).toHaveBeenCalled();
    patchAll(baker);
    expect(fills('#abcdef')).toBeGreaterThanOrEqual(3);
  });

  it('goes back to the plain map when the scenery is gone, and ignores that of another map', () => {
    const plain = plainCalls(row(4));
    const rooms = linkRooms(row(4));
    const baker = bakerFor(rooms);
    baker.setScenery({ ...viewOf(rooms), mapId: 'other_map' });
    bakeAll(baker);
    expect(log.join('\n')).toBe(plain);
    baker.setScenery(viewOf(rooms));
    patchAll(baker);
    log.length = 0;
    baker.setScenery(null);
    expect(baker.hasPendingArt).toBe(true);
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(0);
  });

  it('gives a room that is not listed nothing at all, even from a picture that reaches into it', async () => {
    const rooms = linkRooms(row(2));
    const baker = bakerFor(rooms);
    baker.setScenery(withTree(rooms, { rooms: [[0, 0, 0]], features: [{ sprite: 'tree', at: [0.5, 0.2], size: 200 }] }));
    await FakeImage.named(SHEET_URL).arrive();
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(1);
    expect(fills(TREE)).toBe(1);
  });

  it('cuts sprites from their cell of the sheet', async () => {
    const rooms = linkRooms(row(1));
    const baker = bakerFor(rooms);
    baker.setScenery(withTree(rooms));
    await FakeImage.named(SHEET_URL).arrive();
    bakeAll(baker);
    expect(log.some(line => line.endsWith(`drawImage(image ${SHEET_URL}, 64, 128, 64, 128, -20, -20, 40, 40)`))).toBe(true);
  });

  it('draws a wide feature with raised light and rings on the water', async () => {
    const rooms = linkRooms(row(1));
    const baker = bakerFor(rooms);
    baker.setScenery(withTree(rooms, {
      sheet: { url: SHEET_URL, columns: 1, rows: 1, sprites: [{
        name: 'tree', cell: 0, glow: { color: '#ffffff', radius: 0.5, dy: -0.25 },
        ripples: { color: '#a1b2c3', width: 2, dy: 0.5, radii: [0.25, 0.5], squash: 0.5, tilt: 0 },
        pad: { color: TREE, dy: 0.5, rx: 0.5, ry: 0.25, tilt: 0 },
      }] },
      features: [{ sprite: 'tree', at: [0, 0], size: 80, height: 40 }],
    }));
    await FakeImage.named(SHEET_URL).arrive();
    log.length = 0;
    bakeAll(baker);
    const drawn = log.slice(log.findIndex(line => line.includes('createRadial'))).filter(line => /createRadialGradient|ellipse|drawImage\(image/.test(line)).map(line => line.replace(/^[^.]*\./, '').replace(/ = .*/, ''));
    expect(drawn).toEqual([
      'createRadialGradient(0, -10, 0, 0, -10, 40)',
      'ellipse(0, 20, 20, 5, 0, 0, 6.283185)', 'ellipse(0, 20, 40, 10, 0, 0, 6.283185)', 'ellipse(0, 20, 40, 10, 0, 0, 6.283185)',
      `drawImage(image ${SHEET_URL}, 0, 0, 256, 256, -40, -20, 80, 40)`,
    ]);
  });

  it('repaints a room when only the height of a feature changes', () => {
    const rooms = linkRooms(row(1));
    const layer = (height?: number) => new SceneryLayer(withTree(rooms, { features: [{ sprite: 'tree', at: [0, 0], size: 40, ...(height ? { height } : {}) }] }), rooms, null, lookBookOf());
    expect(planChanged(layer(), layer(60), rooms[0])).toBe(true);
    expect(planChanged(layer(), layer(40), rooms[0])).toBe(false);
  });

  it('keeps a room\'s own artwork on top of scenery', async () => {
    const rooms = linkRooms([{ col: 0, row: 0, guid: 'own' }]);
    const baker = bakerFor(rooms);
    baker.setScenery(viewOf(rooms));
    baker.requestArt(WHOLE_MAP);
    await FakeImage.named('/tile-artwork/own').arrive();
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(0);
    expect(log.some(line => line.includes('drawImage(image') && line.includes('own'))).toBe(true);
  });

  it.each(['under', 'over'] as const)('draws in the documented order with kept art %s', async layer => {
    const rooms = linkRooms([{ col: 0, row: 0, type: 'dungeon', icon: '🏰' }]);
    const baker = bakerFor(rooms);
    baker.setScenery(withTree(rooms, {
      keepArt: { types: ['dungeon'], layer },
      styles: [{ ground: { type: 'test_moss', wash: '#111111' }, paint: [{ kind: 'fill', color: '#222222' }], over: [{ kind: 'fill', color: '#444444' }] }],
      placed: [
        { kind: 'blots', at: [[0, 0]], items: [[0, 0, 5, 5, 0]], color: '#333333' },
        { kind: 'blots', at: [[0, 0]], items: [[0, 0, 5, 5, 0]], color: OVER, over: true },
      ],
    }));
    await FakeImage.named(SHEET_URL).arrive();
    baker.requestArt(WHOLE_MAP);
    await FakeImage.named('test_moss').arrive();
    FakeImage.named('dungeon').onerror?.();
    log.length = 0;
    bakeAll(baker);
    const marks: [string, string][] = [
      ['ground', '#111111'], ['paint', '#222222'], ['own', 'fillText'], ['placed', '#333333'], ['feature', TREE], ['over', '#444444'], ['placed over', OVER],
    ];
    const order = log.flatMap(line => marks.filter(([, mark]) => line.includes(mark)).map(([name]) => name));
    expect(order).toEqual(layer === 'under'
      ? ['ground', 'paint', 'own', 'placed', 'feature', 'over', 'placed over']
      : ['ground', 'paint', 'placed', 'feature', 'over', 'placed over', 'own']);
  });

  it('repaints only the rooms that a find changed', () => {
    const rooms = linkRooms(Array.from({ length: 60 }, (_, i) => ({ col: i % 10, row: Math.floor(i / 10) })));
    const baker = bakerFor(rooms);
    const some = viewOf(rooms, { rooms: everyRoom(rooms.slice(0, 20)) });
    baker.setScenery(some);
    bakeAll(baker);
    const dirty = () => [...(baker as unknown as { dirtyRooms: Set<BakeRoom> }).dirtyRooms].map(room => room.index);

    baker.setScenery(structuredClone(some));
    expect(dirty()).toEqual([]);
    baker.setScenery({ ...some, rooms: everyRoom(rooms.slice(0, 22)) });
    expect(dirty()).toEqual([20, 21]);
    expect(baker.shouldRebakeForArt()).toBe(false);
    baker.setScenery(viewOf(rooms));
    expect(baker.shouldRebakeForArt()).toBe(true);
  });

  it('repaints a room when a picture comes to stand in it, and not when only the numbering of styles moves', () => {
    const rooms = linkRooms(row(10));
    const fill: RoomPainter[] = [{ kind: 'fill', color: '#abcdef' }];
    const before = new SceneryLayer(viewOf(rooms, { styles: [{ paint: fill }] }), rooms, null, lookBookOf());
    const renumbered = new SceneryLayer(viewOf(rooms, { styles: [{}, { paint: fill }], rooms: everyRoom(rooms, 1) }), rooms, null, lookBookOf());
    expect(rooms.filter(room => planChanged(before, renumbered, room))).toEqual([]);
    const lit = new SceneryLayer(viewOf(rooms, {
      placed: [{ kind: 'glow', at: [[5, 0.5]], radius: 25, stops: [[0, '#fff'], [1, '#fff0']] }],
    }), rooms, null, lookBookOf());
    expect(rooms.filter(room => planChanged(before, lit, room)).map(room => room.col)).toEqual([4, 5, 6]);
  });

  it('keeps a river as it was in rooms away from where it grew', () => {
    const rooms = linkRooms(row(20));
    const course = (from: number, to: number): MapSceneryView['placed'] => [{
      kind: 'river', bands: [[30, '#123456']], banks: { glint: '#ffffff', reeds: ['#111111', '#222222'] },
      lines: [{ from: from * 60, points: Array.from({ length: (to - from) * 2 + 1 }, (_, i) => [from + i / 2, 0.25]) }],
    }];
    const before = new SceneryLayer(viewOf(rooms, { placed: course(4, 10) }), rooms, null, lookBookOf());
    const after = new SceneryLayer(viewOf(rooms, { placed: course(2, 10) }), rooms, null, lookBookOf());
    expect(rooms.filter(room => planChanged(before, after, room)).map(room => room.col)).toEqual([1, 2, 3, 4, 5]);
  });

  it('limits a pattern to its rooms and skips kinds it does not know', () => {
    const rooms = linkRooms(row(3));
    const baker = bakerFor(rooms);
    baker.setScenery(viewOf(rooms, {
      styles: [{ paint: [{ kind: 'sparkle' } as never, { kind: 'fill', color: '#abcdef' }] }],
      placed: [
        { kind: 'sparkle', at: [[0, 0]] } as never,
        { kind: 'rings', at: [[1, 0.5]], radii: [90], squash: 1, color: '#987654', width: 2, on: [2] },
      ],
    }));
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(3);
    expect(log.filter(line => line.endsWith('strokeStyle = #987654'))).toHaveLength(1);
  });

  it('leaves out shores, and banks and foam, only where both rooms are seen', () => {
    const specs: RoomSpec[] = [{ col: 0, row: 0, type: 'beach' }, { col: 0, row: 1, type: 'water' }, { col: 0, row: 2, type: 'water' }];
    const shoreline = (over: Partial<MapSceneryView>) => {
      const rooms = linkRooms(specs);
      const baker = bakerFor(rooms);
      baker.setScenery(viewOf(rooms, { styles: [{ ground: { type: 'plains' } }], ...over }));
      FakeImage.all.forEach(image => image.onerror?.());
      log.length = 0;
      bakeAll(baker);
      const bankCorners = (line: string | undefined) => /lineTo\((36|76), 97\.6/.exec(line ?? '')?.[1];
      const bank = log.some((line, i) => bankCorners(line) !== undefined && bankCorners(log[i + 1]) !== undefined);
      return { shore: log.some(line => line.includes('#71c0c78c')), bank };
    };
    expect(shoreline({})).toEqual({ shore: true, bank: false });
    expect(shoreline({ shores: false })).toEqual({ shore: false, bank: true });
    expect(shoreline({ shores: false, softWaterEdges: true })).toEqual({ shore: false, bank: false });
    expect(shoreline({ shores: false, softWaterEdges: true, rooms: [[0, 0, 0]] })).toEqual({ shore: false, bank: true });
  });

  it('loads the pictures its styles and rivers need, and repaints once they are in', async () => {
    const rooms = linkRooms(row(6));
    const baker = bakerFor(rooms);
    baker.setScenery(viewOf(rooms, { rooms: everyRoom(rooms, -1) }));
    baker.setScenery(viewOf(rooms, {
      rooms: rooms.map(({ col, row: r }) => [col, r, col === 5 ? 0 : -1]),
      styles: [{ ground: { type: 'test_moss', crop: [0, 0, 0.5, 0.5] } }],
      placed: [{ kind: 'river', bands: [[20, '#123456']], texture: { type: 'test_ripple', width: 10, alpha: 0.5 }, lines: [{ from: 0, points: [[0, 0], [0.1, 0]] }] }],
    }));
    bakeAll(baker);
    const dirty = (baker as unknown as { dirtyRooms: Set<BakeRoom> }).dirtyRooms;
    await FakeImage.named('test_ripple').arrive();
    expect([...dirty]).toEqual([]);
    await FakeImage.named('test_moss').arrive();
    expect([...dirty].map(room => room.col).sort()).toEqual([0, 5]);
    log.length = 0;
    patchAll(baker);
    expect(log.some(line => line.includes('createPattern(image') && line.includes('test_ripple'))).toBe(true);
  });

  it('checks the time after every room of a patch, and ends up with the same drawing', () => {
    const specs = Array.from({ length: 9 }, (_, i) => ({ col: i % 3, row: Math.floor(i / 3) }));
    const patched = (budget: number) => {
      const calls = recordCanvases();
      const rooms = linkRooms(specs);
      const baker = bakerFor(rooms);
      bakeAll(baker);
      calls.length = 0;
      baker.setScenery(viewOf(rooms, { rooms: [[1, 1, 0]] }));
      let slices = 1;
      while (!baker.stepArt(budget)) slices++;
      return { slices, draws: calls.filter(line => /drawImage|fillRect|\.stroke\(/.test(line)).map(line => line.replace(/#\d+/g, '')) };
    };
    const whole = patched(1000);
    const sliced = patched(-1);
    expect(whole.slices).toBe(1);
    expect(sliced.slices).toBe(7);
    expect(sliced.draws).toEqual(whole.draws);
  });

  it('forgets the scenery and its sheet on a map change', async () => {
    const rooms = linkRooms(row(2));
    const baker = bakerFor(rooms);
    baker.setScenery(withTree(rooms));
    await FakeImage.named(SHEET_URL).arrive();
    const art = (baker as unknown as { art: Map<string, unknown> }).art;
    expect(art.has(SHEET_URL)).toBe(true);
    baker.setRooms(linkRooms(row(2), 'other_map'), new Set(), () => true, true);
    expect(art.has(SHEET_URL)).toBe(false);
    log.length = 0;
    bakeAll(baker);
    expect(fills('#abcdef')).toBe(0);
  });
});
