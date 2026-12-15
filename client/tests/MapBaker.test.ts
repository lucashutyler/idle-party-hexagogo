import { fringe } from '../src/ui/regions/districts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paintEcho } from '../src/ui/echoPass';
import { paintGristle } from '../src/ui/gristle';
import { paintWood } from '../src/ui/overdraftWood';
import { paintBlusters } from '../src/ui/blusters';
import { paintSquelch } from '../src/ui/squelch';
import { MapBaker } from '../src/ui/MapBaker';
import type { BakeRoom } from '../src/ui/MapBaker';

const WHOLE_MAP = { x: 0, y: 0, halfW: 1e6, halfH: 1e6 };

interface FakeImage {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  decode: () => Promise<void>;
}

let images: FakeImage[] = [];
let drawCalls: { op: string; fillStyle: unknown; image?: unknown; sourceX?: unknown; sourceY?: unknown }[] = [];

function recordingContext(): CanvasRenderingContext2D {
  const state: Record<string, unknown> = {};
  return new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
      return (...args: unknown[]) => {
        if (prop === 'fillText') drawCalls.push({ op: 'fillText', fillStyle: target.fillStyle });
        if (prop === 'drawImage') drawCalls.push({ op: 'drawImage', fillStyle: target.fillStyle, image: args[0], sourceX: args[1], sourceY: args[2] });
      };
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function room(index: number, over: Partial<BakeRoom> = {}): BakeRoom {
  return {
    index, col: index, row: 0, x: index * 60, y: 0,
    type: 'plains', zone: 'z', guid: `g${index}`, color: 0x77aa55, traversable: true,
    material: 'plain', icon: '', variant: 0, neighbors: [null, null, null, null, null, null],
    ...over,
  };
}

function bake(baker: MapBaker): void {
  baker.beginTerrain(8192, 1);
  while (!baker.stepTerrain(1000)) { /* run to the end */ }
}

async function settle(image: FakeImage): Promise<void> {
  image.onload?.();
  await Promise.resolve();
  await Promise.resolve();
}

function roomArtRequests(): string[] {
  return images.map(i => i.src).filter(src => src.includes('/tile-artwork/'));
}

describe('MapBaker', () => {
  beforeEach(() => {
    images = [];
    drawCalls = [];
    vi.stubGlobal('Path2D', class {
      moveTo() {} lineTo() {} closePath() {} quadraticCurveTo() {}
    });
    vi.stubGlobal('Image', class implements FakeImage {
      src = '';
      naturalWidth = 256;
      naturalHeight = 256;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      decode = vi.fn(async () => {});
      constructor() { images.push(this); }
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => recordingContext() as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not flash a directional track while ground art loads', async () => {
    const baker = new MapBaker(() => {});
    baker.setRooms([room(0, { type: 'bl_tile_chalk_track', guid: '' })], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    expect(images.some(i => i.src.includes('bl_tile_chalk_track'))).toBe(false);
    const ground = images.find(i => i.src.includes('bl_tile_moor_grass'))!;
    bake(baker);
    await settle(ground);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.some(c => c.image === ground)).toBe(true);
  });

  it('loads one local Pomperly sheet and repaints both roof families when it arrives', async () => {
    const baker = new MapBaker(() => {});
    const city = ['pm_tile_slate_roof', 'pm_tile_lilac_roof'].map((type, i) =>
      room(i, { type, mapId: 'pm_pomperly', guid: '' }));
    baker.setRooms(city, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('pomperly-buildings.webp'));
    expect(sheets).toHaveLength(1);
    expect(images.some(i => i.src.includes('_roof'))).toBe(false);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0])).toHaveLength(2);
  });

  it('shares the palace across neighboring hexes and replaces the fallback roofs on load', async () => {
    const baker = new MapBaker(() => {});
    const rooms = [14, 15].map((col, i) => room(i, {
      mapId: 'pm_pomperly', type: 'pm_tile_lilac_roof', guid: '',
      col, row: 9, x: col * 60, y: (9 + i / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(rooms, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('pomperly-districts.webp'));
    expect(sheets).toHaveLength(1);
    const roofs = images.find(i => i.src.endsWith('pomperly-buildings.webp'))!;
    await settle(roofs);
    bake(baker);
    expect(drawCalls.filter(c => c.image === roofs)).toHaveLength(2);
    drawCalls = [];
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.some(c => c.image === roofs)).toBe(false);
    expect(drawCalls.filter(c => c.image === sheets[0]).length).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ['western gables', 10, 12, 0, 5],
    ['eastern terrace', 15, 12, 2, 6],
    ['palace chateau', 10, 9, 0, 4],
    ['harbor market', 9, 19, 0, 7],
  ] as const)('draws the same %s sprite across both roof hexes', async (_, start, row, u, v) => {
    const baker = new MapBaker(() => {});
    const rooms = [start, start + 1].map((col, i) => room(i, {
      mapId: 'pm_pomperly', type: 'pm_tile_slate_roof', guid: '',
      col, row, x: col * 60, y: (row + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(rooms, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheet = images.find(i => i.src.endsWith('pomperly-districts.webp'))!;
    const roofs = images.find(i => i.src.endsWith('pomperly-buildings.webp'))!;
    await settle(roofs);
    await settle(sheet);
    bake(baker);
    const cell = sheet.naturalWidth / 4;
    expect(drawCalls.filter(c => c.image === sheet &&
      c.sourceX === u * cell + 2 && c.sourceY === v * cell + 2)).toHaveLength(2);
    expect(drawCalls.some(c => c.image === roofs)).toBe(false);
  });

  it('keeps palace art visible on limestone while the paving texture loads', async () => {
    const baker = new MapBaker(() => {});
    baker.setRooms([room(0, {
      mapId: 'pm_pomperly', type: 'pm_tile_limestone', guid: '',
      col: 14, row: 9, x: 840, y: 360 * Math.sqrt(3),
    })], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheet = images.find(i => i.src.endsWith('pomperly-districts.webp'))!;
    await settle(sheet);
    bake(baker);
    expect(drawCalls.some(c => c.image === sheet)).toBe(true);
  });

  it('repaints the Long Furrow mill across adjoining rooms when its sheet loads', async () => {
    const baker = new MapBaker(() => {});
    const mill = [8, 9, 10].map((col, i) => room(i, {
      mapId: 'lf_long_furrow', type: 'lf_mill', guid: '',
      col, row: 12, x: col * 60, y: (12 + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(mill, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('long-furrow.webp'));
    expect(sheets).toHaveLength(1);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0] && c.sourceX === 0 && c.sourceY === 0)).toHaveLength(3);
  });

  it('connects Squelch duckboards to walkable neighbors only', () => {
    const ctx = recordingContext();
    const rotate = vi.fn();
    ctx.rotate = rotate;
    const board = room(0, { type: 'sq_tile_duckboard', mapId: 'sq_squelch' });
    board.neighbors = [
      room(1, { x: 60, y: 35 }), room(2, { x: 60, y: -35, traversable: false }),
      room(3, { x: 0, y: -70 }), null, null, room(4, { x: 0, y: 70 }),
    ];
    paintSquelch(ctx, board, new Image(), () => .5);
    expect(rotate.mock.calls).toEqual([[Math.atan2(35, 60)], [-Math.PI / 2], [Math.PI / 2]]);
  });

  it('repaints the dredger across adjoining swamp rooms once its sheet arrives', async () => {
    const baker = new MapBaker(() => {});
    const swamp = [12, 13, 14].map((col, i) => room(i, {
      mapId: 'sq_squelch', type: 'sq_tile_dredger', guid: '', traversable: false,
      col, row: 13, x: col * 60, y: (13 + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(swamp, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('squelch.webp'));
    expect(sheets).toHaveLength(1);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0] && c.sourceX === 0 &&
      c.sourceY === sheets[0].naturalWidth / 4)).toHaveLength(3);
  });

  it('shares one windmill across the ridge when the Blusters artwork loads', async () => {
    const baker = new MapBaker(() => {});
    const ridge = [13, 14].map((col, i) => room(i, {
      mapId: 'bl_blusters', type: 'bl_tile_windmill', guid: '', traversable: false,
      col, row: 3, x: col * 60, y: (3 + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(ridge, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('blusters.webp'));
    expect(sheets).toHaveLength(1);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0] && c.sourceX === 0 && c.sourceY === 0)).toHaveLength(2);
  });

  it('excludes gusts from Still Air even within reach of a wind streak', () => {
    const ctx = recordingContext();
    const curve = vi.fn();
    ctx.quadraticCurveTo = curve;
    const tile = room(0, { mapId: 'bl_blusters', col: 12, row: 13, x: 720, y: 13 * 40 * Math.sqrt(3) });
    paintBlusters(ctx, { ...tile, type: 'bl_tile_dead_calm' }, new Image());
    expect(curve).not.toHaveBeenCalled();
    paintBlusters(ctx, { ...tile, type: 'bl_tile_heather' }, new Image());
    expect(curve).toHaveBeenCalled();
  });

  it.each(['ow_tile_rope_bridge', 'ow_tile_root_bridge'])('joins %s only to walkable neighbors', type => {
    const ctx = recordingContext();
    const rotate = vi.fn();
    ctx.rotate = rotate;
    const span = room(0, { type, mapId: 'ow_overdraft_wood' });
    span.neighbors = [
      room(1, { x: 60, y: 35 }), room(2, { x: 60, y: -35, traversable: false }),
      room(3, { x: 0, y: -70 }), null, null, null,
    ];
    paintWood(ctx, span, new Image());
    expect(rotate.mock.calls).toEqual([[Math.atan2(35, 60)], [-Math.PI / 2]]);
  });

  it('shares the vault across the door and neighboring trunk after the woodland sheet loads', async () => {
    const baker = new MapBaker(() => {});
    const trunk = [4, 5].map((col, i) => room(i, {
      mapId: 'ow_overdraft_wood', type: i ? 'ow_tile_vault_door' : 'ow_tile_great_trunk',
      guid: '', traversable: false, col, row: 8, x: col * 60, y: (8 + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(trunk, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('overdraft-wood.webp'));
    expect(sheets).toHaveLength(1);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0] && c.sourceX === 0 && c.sourceY === 0)).toHaveLength(2);
  });

  it('extends the switchback surface only toward walkable neighbors', () => {
    const ctx = recordingContext();
    const fillRect = vi.fn();
    ctx.fillRect = fillRect;
    const path = room(0, { mapId: 'gr_gristle', type: 'gr_tile_switchback_trail' });
    path.neighbors = [room(1), room(2, { traversable: false }), null, null, null, room(3)];
    paintGristle(ctx, path, new Image(), () => .5);
    expect(fillRect.mock.calls.filter(([x, y]) => x === 0 && y === -20)).toHaveLength(2);
  });

  it('paints a single gatehouse across adjoining checkpoint rooms after the sheet loads', async () => {
    const baker = new MapBaker(() => {});
    const gate = [6, 7, 8].map((col, i) => room(i, {
      mapId: 'gr_gristle', type: 'gr_tile_checkpoint', guid: '', traversable: false,
      col, row: 43, x: col * 60, y: (43 + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(gate, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('gristle.webp'));
    expect(sheets).toHaveLength(1);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0] && c.sourceX === 0 && c.sourceY === 0)).toHaveLength(3);
  });

  it('keeps Echo Pass paving clear of the blocked red tape', () => {
    const ctx = recordingContext();
    const rotate = vi.fn();
    ctx.rotate = rotate;
    const path = room(0, { mapId: 'ep_echo_pass', type: 'ep_tile_pass_road' });
    path.neighbors = [room(1), room(2, { type: 'ep_tile_red_tape', traversable: false }), null, null, null, null];
    paintEcho(ctx, path, new Image(), () => .5);
    expect(rotate.mock.calls).toEqual([[0], [0], [0]]);
  });

  it('shares the Echo Pass tower across neighboring registry rooms', async () => {
    const baker = new MapBaker(() => {});
    const registry = [7, 8].map((col, i) => room(i, {
      mapId: 'ep_echo_pass', type: 'ep_tile_registry', guid: '', traversable: false,
      col, row: 4, x: col * 60, y: (4 + (col & 1) / 2) * 40 * Math.sqrt(3),
    }));
    baker.setRooms(registry, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const sheets = images.filter(i => i.src.endsWith('echo-pass.webp'));
    expect(sheets).toHaveLength(1);
    bake(baker);
    await settle(sheets[0]);
    expect(baker.hasPendingArt).toBe(true);
    bake(baker);
    expect(drawCalls.filter(c => c.image === sheets[0] && c.sourceX === 0 && c.sourceY === 0)).toHaveLength(2);
  });

  it.each([
    ['sm_shimmer', 'shimmer'], ['wo_whiteout', 'whiteout'],
    ['en_encore_isles', 'encore'], ['ut_undertide', 'undertide'],
    ['dg_the_dig', 'earth'], ['wf_windfall', 'earth'],
    ['sl_the_slates', 'roof-fair'], ['pf_pending_fair', 'roof-fair'],
    ['sk_the_soak', 'spa-post'], ['ud_dead_letter_depot', 'spa-post'],
    ['fr_the_fringe', 'festival-road'], ['lw_long_way_round', 'festival-road'],
  ])('paints the dungeon in %s from its regional sheet', async (mapId, sheet) => {
    const baker = new MapBaker(() => {});
    baker.setRooms([room(0, { mapId, type: 'dungeon', guid: '' })], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const matches = images.filter(i => i.src.endsWith('/' + sheet + '.webp'));
    expect(matches).toHaveLength(1);
    await settle(matches[0]);
    bake(baker);
    expect(drawCalls.some(c => c.image === matches[0])).toBe(true);
  });

  it('distinguishes all three Fringe entrances and leaves blocked edges clear', () => {
    const ctx = recordingContext();
    ctx.rotate = vi.fn();
    const sheet = new Image();
    for (const [col, row] of [[8, 2], [13, 6], [8, 8]]) {
      fringe.paint(ctx, room(0, {
        col, row, type: 'dungeon', neighbors: [room(1), room(2, { traversable: false })],
      }), sheet, () => .5);
    }
    expect(ctx.rotate).toHaveBeenCalledTimes(6); // One open edge per room, border and fill
    expect(drawCalls.map(c => c.sourceX)).toEqual([0, 128, 64]);
  });

  it('skips regional sheets in the overworld', () => {
    const baker = new MapBaker(() => {});
    baker.setRooms([room(0, { mapId: 'overworld' })], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    expect(images.some(i => i.src.endsWith('pomperly-districts.webp'))).toBe(false);
    expect(images.some(i => i.src.endsWith('long-furrow.webp'))).toBe(false);
    expect(images.some(i => i.src.endsWith('squelch.webp'))).toBe(false);
    expect(images.some(i => i.src.endsWith('blusters.webp'))).toBe(false);
    expect(images.some(i => i.src.endsWith('overdraft-wood.webp'))).toBe(false);
    expect(images.some(i => i.src.endsWith('gristle.webp'))).toBe(false);
    expect(images.some(i => i.src.endsWith('echo-pass.webp'))).toBe(false);
  });

  it('draws a landmark icon with an opaque fill, because colour emoji keep the fill alpha', () => {
    const baker = new MapBaker(() => {});
    const landmark = room(0, { icon: '🏰', type: 'keep' });
    baker.setRooms([landmark], new Set(['keep']), () => true, true);
    bake(baker);

    const icon = drawCalls.find(call => call.op === 'fillText');
    expect(icon?.fillStyle).toBe('#fff');
  });

  it('asks only for explored rooms near the view, nearest first, and a limited number at once', () => {
    const baker = new MapBaker(() => {});
    const rooms = Array.from({ length: 40 }, (_, i) => room(i));
    baker.setRooms(rooms, new Set(), r => r.index !== 1, true);
    baker.requestArt({ x: 0, y: 0, halfW: 120, halfH: 120 });

    expect(roomArtRequests().map(src => src.match(/g\d+/)![0])).toEqual(['g0', 'g2']);

    baker.requestArt(WHOLE_MAP);
    expect(roomArtRequests()).toHaveLength(12);
  });

  it('remembers a 404 for the session, also across a map change', () => {
    const baker = new MapBaker(() => {});
    const rooms = [room(0)];
    baker.setRooms(rooms, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    expect(roomArtRequests()).toHaveLength(1);
    images.find(i => i.src.includes('/tile-artwork/'))!.onerror?.();

    baker.requestArt(WHOLE_MAP);
    baker.setRooms(rooms, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    expect(roomArtRequests()).toHaveLength(1);

    baker.forgetFailedArt();
    baker.requestArt(WHOLE_MAP);
    expect(roomArtRequests()).toHaveLength(2);
  });

  it('decodes art before calling it ready', async () => {
    const onReady = vi.fn();
    const baker = new MapBaker(onReady);
    baker.setRooms([room(0)], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    const image = images.find(i => i.src.includes('/tile-artwork/'))!;

    image.onload?.();
    expect(image.decode).toHaveBeenCalledOnce();
    expect(onReady).not.toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    expect(onReady).toHaveBeenCalledOnce();
    expect(baker.hasPendingArt).toBe(true);
  });

  it('lets go of a room image once painted, then starts the next one in the queue', async () => {
    const baker = new MapBaker(() => {});
    const rooms = Array.from({ length: 14 }, (_, i) => room(i));
    baker.setRooms(rooms, new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    bake(baker);
    expect(roomArtRequests()).toHaveLength(12);

    const first = images.find(i => i.src.includes('/tile-artwork/g0'))!;
    await settle(first);
    baker.stepArt(1000);
    expect(drawCalls.some(call => call.image === first)).toBe(true);
    expect(roomArtRequests()).toHaveLength(13);

    drawCalls = [];
    const neighbour = room(99, { x: 60 });
    rooms[0].neighbors[0] = neighbour;
    (baker as unknown as { dirtyRooms: Set<BakeRoom> }).dirtyRooms.add(rooms[0]);
    baker.stepArt(1000);
    expect(drawCalls).toHaveLength(0);
  });

  it('reloads painted art after a re-bake, because the canvas was cleared', async () => {
    const baker = new MapBaker(() => {});
    baker.setRooms([room(0)], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    bake(baker);
    await settle(images.find(i => i.src.includes('/tile-artwork/'))!);
    baker.stepArt(1000);
    expect(roomArtRequests()).toHaveLength(1);

    bake(baker);
    baker.requestArt(WHOLE_MAP);
    expect(roomArtRequests()).toHaveLength(2);
  });

  it('never asks for a full re-bake over room art, however much of the map arrives', async () => {
    const baker = new MapBaker(() => {});
    baker.setRooms([room(0), room(1)], new Set(), () => true, true);
    baker.requestArt(WHOLE_MAP);
    for (const image of images.filter(i => i.src.includes('/tile-artwork/'))) await settle(image);
    expect(baker.hasPendingArt).toBe(true);
    expect(baker.shouldRebakeForArt()).toBe(false);

    await settle(images.find(i => i.src.includes('/tile-type'))!);
    expect(baker.shouldRebakeForArt()).toBe(true);
  });

  it('checks the time budget after every room', () => {
    const baker = new MapBaker(() => {});
    baker.setRooms(Array.from({ length: 5 }, (_, i) => room(i)), new Set(), () => true, true);
    baker.beginTerrain(8192, 1);
    expect(baker.stepTerrain(-1)).toBe(false);
    expect(drawCalls.filter(call => call.op === 'drawImage')).toHaveLength(1);
  });
});
