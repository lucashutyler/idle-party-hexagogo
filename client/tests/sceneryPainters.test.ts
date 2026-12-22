import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEX_HEIGHT, mapSceneryProblems, riverReach } from '@idle-party-rpg/shared';
import type { MapSceneryView, RoomPainter, SceneryMark } from '@idle-party-rpg/shared';
import { paintInRoom } from '../src/ui/scenery/roomPainters';
import { markReach, paintMark, paintRiver } from '../src/ui/scenery/placedPainters';
import { linkRooms, recordCanvases } from './bakeRecorder';
import type { RoomSpec } from './bakeRecorder';

const NEAR: RoomSpec[] = [
  { col: 2, row: 2 }, { col: 2, row: 1 }, { col: 2, row: 3, type: 'test_yard' }, { col: 3, row: 2, type: 'water' }, { col: 1, row: 1 },
];

describe('scenery painters', () => {
  let log: string[];
  let ctx: CanvasRenderingContext2D;
  const calls = (name: string) => log.filter(line => line.includes(`.${name}(`));

  beforeEach(() => {
    log = recordCanvases();
    ctx = document.createElement('canvas').getContext('2d')!;
    log.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function paint(painter: RoomPainter, specs = NEAR, rand: () => number = () => 0.5): { name: string; x: number; y: number; size: number }[] {
    const sprites: { name: string; x: number; y: number; size: number }[] = [];
    paintInRoom(ctx, painter, linkRooms(specs)[0], rand, (_, name, x, y, size) => sprites.push({ name, x, y, size }));
    return sprites;
  }

  it('leaves the canvas as it found it, whatever the painter', () => {
    const painters: RoomPainter[] = [
      ...(['trail', 'boards', 'planks', 'bridge'] as const).map((look): RoomPainter => ({
        kind: 'path', look, bands: [[24, '#111'], [20, '#222']], posts: { color: '#333', cap: '#444' }, paving: { spacing: 9, color: '#555' },
        specks: { shape: 'dash', count: 4, reach: 20, width: [1, 2], colors: ['#666'] },
      })),
      { kind: 'path', look: 'bridge', bands: [[12, '#111']], roots: { colors: ['#222', '#333'] } },
      ...(['dash', 'pebble', 'ring', 'brick', 'crack'] as const).map((shape): RoomPainter => ({
        kind: 'scatter', shape, count: 3, box: [40, 40], width: [2, 5], tilt: 0.2, colors: ['#111', '#222'], toward: 'blocked',
      })),
      { kind: 'bars', count: 3, step: 6, length: 20, width: 3, colors: ['#111'], angle: 1 },
      { kind: 'edge', toward: 'blocked', bands: [[8, 8, '#112233']], length: 30, fade: true },
      { kind: 'rope', from: [-10, 0], to: [10, 0], bend: [0, 8], strands: [[4, '#111']], posts: 'tall' },
      { kind: 'masonry', brick: [18, 8], gap: 0.6, mortar: '#111', colors: ['#222', '#333'], light: '#444', shade: '#555' },
    ];
    for (const painter of painters) {
      log.length = 0;
      paint(painter);
      expect(calls('save').length, JSON.stringify(painter)).toBe(calls('restore').length);
      expect(log.some(line => line.includes('NaN'))).toBe(false);
    }
  });

  it('draws paths only in walkable rooms, with an arm to each walkable neighbour', () => {
    const path: RoomPainter = { kind: 'path', look: 'trail', bands: [[20, '#111']], joins: { types: ['test_yard'], grow: 6 } };
    paint(path);
    expect(calls('rotate')).toHaveLength(3);
    const ends = calls('lineTo').filter(line => line.includes(`(${Math.round((HEX_HEIGHT / 2 + 1) * 1e6) / 1e6}, -`)).map(line => line.split('-')[1]);
    expect(ends.sort()).toEqual(['20)', '20)', '26)']);
    log.length = 0;
    paint(path, [{ col: 2, row: 2, type: 'water' }, { col: 2, row: 1 }]);
    expect(calls('fill')).toEqual([]);
  });

  it('lays a bridge of gapped planks with a landing in one color', () => {
    paint({ kind: 'path', look: 'bridge', bands: [[12, '#111']], boards: { colors: ['#aa0000', '#00aa00'], rail: ['#222', '#333'] } });
    const landing = log.slice(log.findLastIndex(line => line.includes('.ellipse(')));
    expect(landing.filter(line => line.includes('.fillRect(')).length).toBeGreaterThan(3);
    expect(landing.filter(line => line.includes('fillStyle = ')).map(line => line.split(' = ')[1])).toEqual(['#aa0000']);
    expect(calls('fillRect').some(line => line.includes('(7, -11, 6, 22)'))).toBe(true);
  });

  it('uses greys when a path names no board colours', () => {
    paint({ kind: 'path', look: 'planks', bands: [[13, '#112233']], square: true });
    const colors = new Set(log.filter(line => line.includes('fillStyle = ')).map(line => line.split(' = ')[1]));
    colors.delete('#112233');
    expect(colors.size).toBeGreaterThan(1);
    for (const color of colors) expect(color).toMatch(/^#(..)\1\1$/);
  });

  it('takes random numbers in a fixed order, and none for a fixed size', () => {
    const numbers = [0.9, 0.25, 0.5, 0.1];
    const rand = vi.fn(() => numbers.shift()!);
    paint({ kind: 'scatter', shape: 'dash', count: 1, box: [40, 20], origin: [5, 0], width: [2, 6], height: [3, 3], colors: ['#111'], chance: 0.95 }, NEAR, rand);
    expect(rand).toHaveBeenCalledTimes(4);
    expect(log.some(line => line.endsWith('fillRect(-5, 0, 2.4, 3)'))).toBe(true);
  });

  it('lays bricks that line up across the side of two rooms and cover each', () => {
    const wall: RoomPainter = { kind: 'masonry', brick: [18, 8], gap: 1, mortar: '#111', colors: ['#222', '#333'] };
    const bricks = (spec: RoomSpec) => {
      const [room] = linkRooms([spec]);
      log.length = 0;
      paint(wall, [spec]);
      return calls('fillRect').slice(1).map(line => {
        const [x, y, w, h] = /\(([^)]*)\)$/.exec(line)![1].split(', ').map(Number);
        expect([w, h]).toEqual([17, 7]);
        return [x + room.x, y + room.y].map(value => value.toFixed(3)).join();
      });
    };
    const left = bricks({ col: 2, row: 2 });
    const right = new Set(bricks({ col: 3, row: 2 }));
    expect(left.filter(brick => right.has(brick)).length).toBeGreaterThan(5);
    expect(left.length).toBeLessThanOrEqual(7 * 13);
  });

  it('leaves a painter out by chance', () => {
    paint({ kind: 'scatter', shape: 'dash', count: 5, reach: 9, width: [1, 1], colors: ['#111'], chance: 0.4 });
    expect(log).toEqual([]);
  });

  it('picks a sprite by place and moves it towards a blocked neighbour', () => {
    const [first] = paint({ kind: 'sprite', names: ['a', 'b', 'c', 'd'], x: 3, y: -4, size: 30, sizeJitter: 10, jitter: 6 });
    expect(first).toEqual({ name: 'c', x: 3, y: -4, size: 35 });
    const [moved] = paint({ kind: 'sprite', names: ['a'], x: 20, y: 0, size: 30, toward: 'blocked' });
    expect(Math.hypot(moved.x, moved.y)).toBeCloseTo(20);
    expect(moved.x).toBeGreaterThan(0);
    expect(paint({ kind: 'sprite', names: ['a'], x: 20, y: 0, size: 30, toward: 'blocked' }, [{ col: 0, row: 0 }])).toEqual([]);
  });

  it('keeps every mark inside the reach it claims', () => {
    const marks: SceneryMark[] = [
      { kind: 'glow', at: [[0, 0]], radius: 30, stops: [[0, '#fff'], [1, '#000']] },
      { kind: 'rings', at: [[0, 0]], radii: [10, 50], squash: 0.5, color: '#fff', width: 2 },
      { kind: 'bars', at: [[0, 0]], count: 5, step: 10, length: 40, width: 4, colors: ['#fff'], offset: [30, 0] },
      { kind: 'blots', at: [[0, 0]], items: [[40, 0, 5, 9, 0]], color: '#fff' },
      { kind: 'rope', at: [[0, 0]], from: [-30, 0], to: [30, 0], bend: [0, 9], strands: [[6, '#fff']] },
    ];
    expect(marks.map(mark => markReach(mark)!.x)).toEqual([30, 51, expect.any(Number), 49, 33]);
    expect(markReach(marks[2])!.x).toBeGreaterThanOrEqual(50);
    expect(markReach({ kind: 'sparkle' } as never)).toBeNull();
    for (const mark of marks) paintMark(ctx, mark, mark.at);
    expect(calls('save').length).toBe(calls('restore').length);
  });

  it('puts river detail at the same spots however much of the river is found', () => {
    const river = { kind: 'river' as const, bands: [[60, '#111']] as [number, string][], banks: { glint: '#eee', reeds: ['#222', '#333'] as [string, string] } };
    const glints = (from: number, to: number) => {
      log.length = 0;
      paintRiver(ctx, river, [{ from, points: [{ x: from, y: 0 }, { x: to, y: 0 }] }], null);
      return calls('fillRect').map(line => line.replace(/^\S+?\./, ''));
    };
    const short = glints(95, 200);
    expect(short.length).toBeGreaterThan(5);
    expect(glints(0, 400)).toEqual(expect.arrayContaining(short));
    expect(riverReach(river)).toBe(40);
  });

  it('covers every kind the content rules accept', () => {
    const styles: MapSceneryView['styles'] = [{ paint: [{ kind: 'nothing' } as never] }];
    const [problem] = mapSceneryProblems({ id: 'test_map', styles });
    const kinds = problem.match(/one of (.*)\.$/)![1].split(', ');
    const minimal: Record<string, RoomPainter> = {
      fill: { kind: 'fill', color: '#111' },
      path: { kind: 'path', look: 'trail', bands: [[9, '#111']] },
      scatter: { kind: 'scatter', shape: 'dash', count: 1, reach: 9, width: [1, 1], colors: ['#111'] },
      bars: { kind: 'bars', count: 1, step: 2, length: 4, width: 2, colors: ['#111'] },
      blots: { kind: 'blots', items: [[0, 0, 1, 1, 0]], color: '#111' },
      edge: { kind: 'edge', toward: 'walkable', bands: [[1, 1, '#111']], length: 9 },
      rope: { kind: 'rope', from: [0, 0], to: [9, 0], bend: [4, 4], strands: [[1, '#111']] },
      masonry: { kind: 'masonry', brick: [18, 8], gap: 1, mortar: '#111', colors: ['#222'] },
      sprite: { kind: 'sprite', names: ['a'], x: 0, y: 0, size: 9 },
    };
    for (const kind of kinds) {
      log.length = 0;
      const sprites = paint(minimal[kind]);
      expect(log.length + sprites.length, kind).toBeGreaterThan(0);
    }
  });
});
