import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import { MapBaker } from '../src/ui/MapBaker';
import type { BakeRoom } from '../src/ui/MapBaker';
import { crossingRotation, hexArt, usualGround } from '../src/ui/mapHexArt';
import { lookBookOf } from '../src/ui/tileLooks';
import { FakeImage, WHOLE_MAP, bakeAll, linkRooms, recordCanvases } from './bakeRecorder';
import type { RoomSpec } from './bakeRecorder';

const FIELD: TileTypeLook = { as: 'field' };

function bookOf(looks: Record<string, TileTypeLook>) {
  return lookBookOf(type => (looks[type] ? { id: type, look: looks[type] } as TileTypeDefinition : undefined));
}

/** A room at 2,2 with these types around it. */
function around(type: string, ...near: string[]): BakeRoom {
  const cells = [[2, 1], [2, 3], [1, 1], [1, 2], [3, 1], [3, 2]];
  return linkRooms([{ col: 2, row: 2, type }, ...near.map((each, i): RoomSpec => ({ col: cells[i][0], row: cells[i][1], type: each }))])[0];
}

describe('looks of tile types', () => {
  it('takes the look from content before the built-in one, without mixing them', () => {
    expect(lookBookOf().lookOf('beach').shore?.surf).toBe(true);
    expect(bookOf({ beach: { as: 'field', wash: '#111' } }).lookOf('beach')).toEqual({ as: 'field', wash: '#111' });
    expect(bookOf({ beach: {} }).isField('beach')).toBe(false);
    expect(bookOf({}).lookOf('test_marsh')).toEqual({});
  });

  it('lets a field take another type\'s picture, and a stamp keep its own', () => {
    const looks = bookOf({ test_road: { as: 'field', ground: 'test_marsh' }, test_keep: { as: 'stamp', ground: 'test_marsh' }, test_marsh: FIELD });
    expect(looks.pictureOf('test_road')).toBe('test_marsh');
    expect(looks.pictureOf('test_keep')).toBe('test_keep');
  });

  it('stands a stamp on its ground, else on the commonest walkable field beside it, else on the usual one', () => {
    const looks = bookOf({ test_keep: { as: 'stamp' }, test_marsh: FIELD, test_sand: FIELD, test_tower: { as: 'stamp', ground: 'test_sand', varied: true } });
    expect(hexArt(around('test_tower', 'test_marsh'), looks)).toEqual({ ground: 'test_sand', shore: 0, landmark: true, feature: true });
    expect(hexArt(around('test_keep', 'test_sand', 'water', 'water', 'test_marsh', 'test_marsh', 'test_hall'), looks).ground).toBe('test_marsh');
    expect(hexArt(around('test_keep', 'water', 'test_hall'), looks, 'test_sand').ground).toBe('test_sand');
    expect(hexArt(around('test_keep', 'water', 'test_hall'), looks)).toEqual({ shore: 0, landmark: true });
  });

  it('takes plains as the usual ground where a map has it, else its commonest walkable field', () => {
    const looks = bookOf({ test_marsh: FIELD, test_sand: FIELD });
    const map = (...types: string[]) => usualGround(linkRooms(types.map((type, col) => ({ col, row: 0, type }))), looks);
    expect(map('test_sand', 'test_sand', 'plains')).toBe('plains');
    expect(map('test_marsh', 'test_sand', 'test_sand')).toBe('test_sand');
    expect(map('test_marsh', 'test_sand')).toBe('test_marsh');
    expect(map('water', 'test_hall')).toBeUndefined();
  });

  it('turns a picture only between two walkable neighbours that are opposite', () => {
    const [across, along]: TileTypeLook[] = [{ turn: 'across' }, { turn: 'along' }];
    const bridge = around('test_bridge', 'test_marsh', 'test_marsh');
    expect(crossingRotation(bridge, along) - crossingRotation(bridge, across)).toBeCloseTo(-Math.PI / 2);
    expect(crossingRotation(bridge, {})).toBe(0);
    expect(crossingRotation(around('test_bridge', 'test_marsh', 'test_marsh', 'test_marsh'), along)).toBe(0);
  });
});

describe('MapBaker with looks from content', () => {
  let log: string[];
  beforeEach(() => { log = recordCanvases(); });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function draw(specs: RoomSpec[], looks: Record<string, TileTypeLook>): Promise<string[]> {
    const baker = new MapBaker(() => {});
    baker.setRooms(linkRooms(specs), new Set(), () => true, true, bookOf(looks));
    baker.requestArt(WHOLE_MAP);
    bakeAll(baker);
    for (const image of [...FakeImage.all]) await image.arrive();
    log.length = 0;
    bakeAll(baker);
    return log;
  }
  const asked = () => FakeImage.all.map(image => /([a-z_]+)\.\w+/.exec(image.src)?.[1]).sort();
  const at = (part: string) => log.findIndex(line => line.includes(part));

  it('lays the finish of the ground, then that of the type itself, and asks for the ground picture only', async () => {
    await draw([{ col: 0, row: 0, type: 'test_road' }], {
      test_road: { as: 'field', ground: 'test_marsh', wash: '#0000aa', specks: { shape: 'dash', count: 2, box: [9, 9], width: [1, 1], colors: ['#0000bb'] } },
      test_marsh: { as: 'field', wash: '#0000cc', light: { tint: '#0000dd', shade: '#0000ee' } },
    });
    expect(asked()).toEqual(['test_marsh']);
    const order = ['#0000cc', '#0000dd', '#0000ee', '#0000aa', '#0000bb'].map(at);
    expect(order.every(place => place >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('cuts scraps out of the picture', async () => {
    await draw([{ col: 0, row: 0, type: 'test_marsh' }], { test_marsh: { as: 'field', scraps: { chance: 1, size: 12, cuts: [[0.5, 0.25, 0.125, 0.125]] } } });
    expect(log.some(line => line.includes('test_marsh') && line.endsWith(', 128, 64, 32, 32, -6, -6, 12, 12)'))).toBe(true);
  });

  it('draws a stamp at its size on a field with a finish', async () => {
    await draw([{ col: 0, row: 0, type: 'test_keep' }], {
      test_keep: { as: 'stamp', ground: 'test_road', size: 30 }, test_road: { as: 'field', ground: 'test_marsh', wash: '#0000aa' }, test_marsh: FIELD,
    });
    expect(asked()).toEqual(['test_keep', 'test_marsh']);
    expect(at('#0000aa')).toBeGreaterThan(0);
    expect(at('-15, -15, 30, 30)')).toBeGreaterThan(at('#0000aa'));
  });

  it('colors the shore and leaves it on its side when the picture is turned', async () => {
    const specs: RoomSpec[] = [{ col: 0, row: 1, type: 'test_deck' }, { col: 0, row: 0, type: 'test_deck' }, { col: 0, row: 2, type: 'test_deck' }, { col: 1, row: 1, type: 'water' }];
    const shoreTurn = async (look: TileTypeLook) => {
      await draw(specs, { test_deck: { as: 'field', shore: { types: ['water'], color: '#0000ff' }, ...look } });
      let depth = 0;
      const open: string[] = [];
      for (const line of log.slice(0, at('#0000ff'))) {
        if (line.endsWith('.save()')) depth++;
        if (line.endsWith('.restore()')) open.length = Math.min(open.length, --depth);
        if (line.includes('.rotate(')) open[depth] = line.split('.rotate')[1];
      }
      return open.filter(Boolean);
    };
    const plain = await shoreTurn({});
    expect(plain).toHaveLength(1);
    expect(await shoreTurn({ turn: 'along' })).toEqual(plain);
  });

  it('turns, varies and lights a picture that fills its own room', async () => {
    const specs: RoomSpec[] = [0, 1, 2].map(row => ({ col: 0, row, type: 'test_bridge', variant: 1 }));
    await draw(specs, { test_bridge: { turn: 'along', varied: true, light: { tint: '#0000dd', shade: '#0000ee' } } });
    const turned = log.slice(at('.rotate('));
    const steps = ['.scale(-1.16, 1.16)', 'drawImage(image', '#0000dd'].map(part => turned.findIndex(line => line.includes(part)));
    expect(steps[0]).toBe(1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});
