import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cubeToPixel, offsetToCube } from '@idle-party-rpg/shared';
import { FakeImage } from './bakeRecorder';
import type { EmoteDefinition, HexTile, MapTransitionLink, QuestDefinition, QuestProgressEntry, ServerStateMessage } from '@idle-party-rpg/shared';

vi.mock('three', () => {
  class Stub {
    position = { x: 0, y: 0, z: 0, set() {} };
    color = { setHex() {} };
    map: unknown = null;
    needsUpdate = false;
    repeat = { set() {} };
    geometry = { dispose() {} };
    constructor(..._args: unknown[]) {}
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} dispose() {}
    add() {} remove() {} updateProjectionMatrix() {} load() {}
  }
  return {
    WebGLRenderer: Stub, Scene: Stub, OrthographicCamera: Stub, MeshBasicMaterial: Stub, Color: Stub,
    TextureLoader: Stub, CanvasTexture: Stub, Mesh: Stub, PlaneGeometry: Stub,
    SRGBColorSpace: 'srgb', LinearFilter: 1, RepeatWrapping: 1,
  };
});

import { ThreeWorldMap } from '../src/ui/ThreeWorldMap';
import { WorldCache } from '../src/network/WorldCache';
import { previewRoomLock, previewTravelLock } from '../src/ui/RoomEntryCheck';

const TILES = [
  { id: 't-home', mapId: 'overworld', col: 0, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Home', npcId: 'mira', dungeonId: 'caves' },
  { id: 't-shop', mapId: 'overworld', col: 1, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Market', shopId: 'store' },
  { id: 't-fog', mapId: 'overworld', col: 2, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Secret', npcId: 'mira' },
  { id: 't-cellar', mapId: 'cellar', col: 2, row: 0, type: 'plains', zone: 'c', zoneName: 'Cellar', name: 'Cellar Door' },
];

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

async function makeCache(tiles: unknown[] = TILES): Promise<WorldCache> {
  stubWorld(tiles);
  const cache = new WorldCache();
  await cache.loadWorld();
  return cache;
}

function stubWorld(tiles: unknown[]): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/world') return json({
      startTile: { col: 0, row: 0 },
      maps: [{ id: 'overworld', name: 'Overworld', startTile: { col: 0, row: 0 } }],
      tiles,
      tileTypes: { plains: { id: 'plains', name: 'Plains', icon: '', color: '#00ff00', traversable: true } },
      shops: { store: { id: 'store', name: 'General Store', sellsItems: true, hiresHenchmen: false } },
    });
    if (url === '/api/npcs') return json({ npcs: { mira: { id: 'mira', name: 'Mira', emoji: '🧙', greeting: '', questIds: ['q1'] } } });
    if (url === '/api/dungeons') return json({ dungeons: { caves: { id: 'caves', name: 'Crystal Caves', floors: [] } } });
    return json({});
  }));
}

function makeState(overrides: Partial<ServerStateMessage> = {}): ServerStateMessage {
  return {
    type: 'state', username: 'me',
    party: { col: 0, row: 0, state: 'idle', path: [] },
    battle: { visual: 'none' } as ServerStateMessage['battle'],
    unlocked: ['t-home', 't-shop'], mapSize: 0, currentMapId: 'overworld',
    otherPlayers: [
      { username: 'alice', col: 0, row: 0, zone: 'z', mapId: 'overworld', partyId: 'pa', inDungeon: true, dungeonName: 'Crystal Caves' },
      { username: 'bob', col: 1, row: 0, zone: 'z', mapId: 'overworld', partyId: 'pb', inDungeon: true },
      { username: 'carl', col: 1, row: 0, zone: 'z', mapId: 'overworld', partyId: 'pb' },
      { username: 'buddy', col: 0, row: 0, zone: 'z', mapId: 'overworld', partyId: 'mine' },
    ],
    combatLog: [], battleCount: 0, character: null, zoneName: 'Zone', itemDefinitions: {}, serverVersion: 'x',
    social: { party: { members: [{ username: 'me' }, { username: 'buddy' }] } } as unknown as ServerStateMessage['social'],
    ...overrides,
  } as ServerStateMessage;
}

function visitQuest(id: string, name: string, tileIds: string[]): QuestDefinition {
  return {
    id, name, description: '', scope: 'solo', rewards: [],
    objectives: tileIds.map(tileId => ({ kind: 'visit' as const, tileId })),
  };
}

function activeQuest(questId: string, status: QuestProgressEntry['status'], progress: number[]): QuestProgressEntry {
  return { questId, status, progress, acceptedAt: '' };
}

function hoverRoom(container: HTMLElement, col: number, row: number): string[] {
  const home = cubeToPixel(offsetToCube({ col: 0, row: 0 }));
  const p = cubeToPixel(offsetToCube({ col, row }));
  const canvas = container.querySelector('canvas')!;
  canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: p.x - home.x, clientY: p.y - home.y, bubbles: true }));
  const tip = container.querySelector('.canvas-map-tooltip') as HTMLElement;
  return [...tip.children].map(c => c.textContent ?? '');
}

describe('ThreeWorldMap scenery', () => {
  const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes('/scenery'));

  it('asks for the drawn map, for a map switch, and once more after a find on a map that has scenery', async () => {
    const container = document.createElement('div');
    const cache = await makeCache();
    const map = new ThreeWorldMap(container, cache);
    const world = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => (String(url).includes('/scenery')
      ? json({ scenery: { mapId: 'overworld', rooms: [], styles: [], placed: [], features: [] } }) : world(url, init)));
    expect(asked()).toEqual([]);

    vi.useFakeTimers();
    map.applyServerState(makeState());
    map.applyServerState(makeState());
    expect(asked()).toEqual(['/api/maps/overworld/scenery']);
    await vi.advanceTimersByTimeAsync(0);
    map.applyServerState(makeState({ unlocked: ['t-home', 't-shop', 't-fog'] }));
    await vi.advanceTimersByTimeAsync(400);
    expect(asked()).toHaveLength(2);

    map.applyServerState(makeState({ currentMapId: 'cellar', unlocked: ['t-home', 't-shop', 't-fog', 't-cellar'] }));
    expect(asked().slice(2)).toEqual(['/api/maps/cellar/scenery']);
    map.destroy();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked()).toHaveLength(3);
    vi.useRealTimers();
  });

  it('asks again for a sheet that failed, on a new connection and when the map is opened, but not once it is gone', async () => {
    vi.stubGlobal('Image', FakeImage);
    FakeImage.all = [];
    const map = new ThreeWorldMap(document.createElement('div'), await makeCache());
    const url = '/map-sheet-artwork/test_sheet.webp';
    vi.mocked(fetch).mockImplementation(async () => json({ scenery: {
      mapId: 'overworld', rooms: [[0, 0, 0]], styles: [{}], placed: [], features: [{ sprite: 'tree', at: [0, 0], size: 40 }],
      sheet: { url, columns: 1, rows: 1, sprites: [{ name: 'tree', cell: 0 }] },
    } }));
    const sheets = () => FakeImage.all.filter(image => image.src === url);
    vi.useFakeTimers();
    map.applyServerState(makeState());
    await vi.advanceTimersByTimeAsync(0);
    expect(sheets()).toHaveLength(1);
    for (const again of [() => map.retryScenery(), () => map.resume()]) {
      const count = sheets().length;
      sheets().at(-1)!.onerror?.();
      again();
      expect(sheets()).toHaveLength(count + 1);
    }
    sheets().at(-1)!.onerror?.();
    map.destroy();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sheets()).toHaveLength(3);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});

describe('ThreeWorldMap overlays', () => {
  let container: HTMLElement;
  beforeEach(() => { document.body.innerHTML = ''; container = document.createElement('div'); document.body.appendChild(container); });

  it('marks an npc with a new quest with a green pip, and a ready turn-in wins', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState({ availableQuestIds: ['q1'] }));
    expect(container.querySelectorAll('.quest-available-pip')).toHaveLength(1);
    expect(container.querySelector('.quest-ready-pip')).toBeNull();

    const marker = container.querySelector('.three-map-marker');
    map.applyServerState(makeState({ availableQuestIds: ['q1'] }));
    expect(container.querySelector('.three-map-marker')).toBe(marker);

    map.applyServerState(makeState({
      availableQuestIds: ['q1'],
      activeQuests: [activeQuest('q1', 'ready', [])],
    }));
    expect(container.querySelectorAll('.quest-ready-pip')).toHaveLength(1);
    expect(container.querySelector('.quest-available-pip')).toBeNull();
  });

  it('outlines explored quest destinations on this map, and drops them once visited', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const questDefinitions = { q9: visitQuest('q9', 'Shop Run', ['t-shop', 't-cellar']) };
    const state = makeState({ activeQuests: [activeQuest('q9', 'in_progress', [0, 0])], questDefinitions });
    map.applyServerState(state);

    const outlines = [...container.querySelectorAll<HTMLElement>('.three-map-quest-targets .three-map-quest-target')];
    expect(outlines).toHaveLength(1);
    const shop = cubeToPixel(offsetToCube({ col: 1, row: 0 }));
    expect(parseFloat(outlines[0].style.left)).toBeCloseTo(shop.x, 4);
    expect(parseFloat(outlines[0].style.top)).toBeCloseTo(shop.y, 4);

    map.applyServerState(makeState({ activeQuests: [activeQuest('q9', 'in_progress', [0, 0])], questDefinitions }));
    expect(container.querySelector('.three-map-quest-target')).toBe(outlines[0]);

    map.applyServerState(makeState({ activeQuests: [activeQuest('q9', 'in_progress', [1, 0])], questDefinitions }));
    expect(container.querySelector('.three-map-quest-target')).toBeNull();

    map.applyServerState(makeState({ activeQuests: [activeQuest('q9', 'ready', [0, 0])], questDefinitions }));
    expect(container.querySelector('.three-map-quest-target')).toBeNull();
  });

  it('leaves an unexplored destination unmarked until the room is explored', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const questDefinitions = { q9: visitQuest('q9', 'Find the Secret', ['t-fog']) };
    const activeQuests = [activeQuest('q9', 'accepted', [0])];
    map.applyServerState(makeState({ activeQuests, questDefinitions }));
    expect(container.querySelector('.three-map-quest-target')).toBeNull();
    expect(hoverRoom(container, 2, 0)).toEqual(['Zone: Unexplored Room']);

    map.applyServerState(makeState({ activeQuests, questDefinitions, unlocked: ['t-home', 't-shop', 't-fog'] }));
    const fog = cubeToPixel(offsetToCube({ col: 2, row: 0 }));
    expect(parseFloat(container.querySelector<HTMLElement>('.three-map-quest-target')!.style.left)).toBeCloseTo(fog.x, 4);
  });

  describe('the main story in gold', () => {
    const at = (el: HTMLElement) => [parseFloat(el.style.left), parseFloat(el.style.top)];
    const spot = (col: number, row: number) => {
      const p = cubeToPixel(offsetToCube({ col, row }));
      return [p.x, p.y];
    };
    const beacons = () => [...container.querySelectorAll<HTMLElement>('.three-map-quest-targets .three-map-quest-beacon')];
    const questDefinitions = {
      m1: visitQuest('m1', 'Progress: Ring the Bell', ['t-fog', 't-cellar']),
      q9: visitQuest('q9', 'Find the Secret', ['t-fog']),
    };

    it('marks a main-story destination through the fog, on this map only, and never a side quest\'s', async () => {
      const map = new ThreeWorldMap(container, await makeCache());
      map.applyServerState(makeState({ activeQuests: [activeQuest('q9', 'accepted', [0])], questDefinitions }));
      expect(beacons()).toHaveLength(0);

      const both = [activeQuest('m1', 'accepted', [0, 0]), activeQuest('q9', 'accepted', [0])];
      map.applyServerState(makeState({ activeQuests: both, questDefinitions }));
      expect(beacons().map(at)).toEqual([spot(2, 0)]);
      expect(beacons()[0].querySelector('.three-map-quest-beacon-star')!.textContent).toBe('★');
      expect(container.querySelector('.three-map-quest-target')).toBeNull();
      expect(hoverRoom(container, 2, 0)).toEqual(['Zone: Unexplored Room', '★ Ring the Bell']);
      expect(map.getTileInfo(2, 0)!.mainStory).toEqual(['Ring the Bell']);
      expect(map.getTileInfo(1, 0)!.mainStory).toBeUndefined();

      map.applyServerState(makeState({ activeQuests: both, questDefinitions, unlocked: ['t-home', 't-shop', 't-fog'] }));
      expect(beacons().map(at)).toEqual([spot(2, 0)]);
      expect(container.querySelector('.three-map-quest-target')).toBeNull();
      expect(hoverRoom(container, 2, 0)).toEqual(['Zone: Secret', '🧙 Mira', '★ Ring the Bell', '📜 Find the Secret']);

      map.applyServerState(makeState({ activeQuests: [activeQuest('m1', 'accepted', [1, 0])], questDefinitions }));
      expect(beacons()).toHaveLength(0);
    });

    it('marks every room where the next step is given, and stars the npc who gives it', async () => {
      const map = new ThreeWorldMap(container, await makeCache());
      const questGuide = { steps: [{ questId: 'q1', name: 'Progress: Meet Mira', status: 'available' as const, giverNpcIds: ['mira'] }], mainQuestIds: ['q1'] };
      map.applyServerState(makeState({ availableQuestIds: ['q1'], questGuide }));
      expect(beacons().map(at)).toEqual([spot(0, 0), spot(2, 0)]);
      expect(container.querySelectorAll('.quest-main-pip')).toHaveLength(1);
      expect(container.querySelector('.quest-available-pip')).toBeNull();
      expect(hoverRoom(container, 2, 0)).toEqual(['Zone: Unexplored Room', '★ Meet Mira']);
    });
  });

  describe('the edge arrow', () => {
    const FAR_TILES = [
      ...TILES,
      { id: 't-far', mapId: 'overworld', col: 40, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Test Far Room' },
      { id: 't-low', mapId: 'overworld', col: 0, row: 1, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Low Field' },
    ];
    const rect = (left: number, top: number, right: number, bottom: number) =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect;
    const placed = (arrow: HTMLElement) => /translate\(([-\d.e]+)px, ([-\d.e]+)px\)/.exec(arrow.style.transform)!.slice(1).map(Number);

    async function sizedMap() {
      localStorage.setItem('mapZoom2', '1');
      const el = document.createElement('div');
      const layoutReads = { count: 0 };
      Object.defineProperty(el, 'clientWidth', { get: () => { layoutReads.count++; return 400; } });
      Object.defineProperty(el, 'clientHeight', { get: () => { layoutReads.count++; return 300; } });
      el.getBoundingClientRect = () => rect(0, 0, 400, 300);
      document.body.appendChild(el);
      const map = new ThreeWorldMap(el, await makeCache(FAR_TILES));
      map.applyServerState(makeState());
      localStorage.removeItem('mapZoom2');
      return { el, map, layoutReads, arrow: el.querySelector<HTMLButtonElement>('.three-map-beacon-arrow')! };
    }

    it('reads no layout when a push keeps the arrow on its room, or moves it to another', async () => {
      const { map, arrow, layoutReads } = await sizedMap();
      map.setTrackedRoom('t-far');
      map.applyServerState(makeState());
      layoutReads.count = 0;
      map.setTrackedRoom('t-far');
      expect(layoutReads.count).toBe(0);
      expect(arrow.hidden).toBe(false);

      map.setTrackedRoom('t-shop');
      expect(arrow.hidden).toBe(true);
      expect(layoutReads.count).toBe(0);
    });

    it('keeps clear of a docked sheet, and points at a room hidden under it', async () => {
      const { map, arrow } = await sizedMap();
      map.setTrackedRoom('t-low');
      expect(arrow.hidden).toBe(true);

      map.setEdgeArrowInsets({ right: 0, bottom: 100 });
      expect(arrow.hidden).toBe(false);
      const [x, y] = placed(arrow);
      expect(x).toBeCloseTo(200, 6);
      expect(y).toBeCloseTo(170, 6);
      expect(parseFloat(arrow.style.getPropertyValue('--edge-arrow-angle'))).toBeCloseTo(90, 6);

      map.setTrackedRoom('t-far');
      map.setEdgeArrowInsets({ right: 120, bottom: 0 });
      expect(placed(arrow)[0]).toBeCloseTo(250, 6);

      map.setEdgeArrowInsets({ right: 0, bottom: 0 });
      map.setTrackedRoom('t-low');
      expect(arrow.hidden).toBe(true);
    });

    it('slides clear of the controls over the map, measured again only when the sheet moves them', async () => {
      const { map, arrow } = await sizedMap();
      const zoomControls = document.createElement('div');
      let zoomBox = rect(344, 82, 388, 288);
      const measure = vi.fn(() => zoomBox);
      zoomControls.getBoundingClientRect = measure;
      map.avoidWithEdgeArrow(zoomControls);
      map.avoidWithEdgeArrow(document.createElement('div'));
      map.setTrackedRoom('t-far');
      expect(placed(arrow)[0]).toBeCloseTo(314, 6);
      expect(placed(arrow)[1]).toBeCloseTo(150, 6);

      zoomBox = rect(0, 0, 0, 0);
      measure.mockClear();
      map.setEdgeArrowInsets({ right: 0, bottom: 0 });
      expect(measure).not.toHaveBeenCalled();
      map.setEdgeArrowInsets({ right: 0, bottom: 100 });
      expect(measure).toHaveBeenCalledTimes(1);
      expect(placed(arrow)[0]).toBeCloseTo(370, 6);
    });

    it('sits outside the moving overlay and shows only for a tracked room off screen', async () => {
      const { el, map, arrow } = await sizedMap();
      expect(arrow.closest('.three-map-overlay')).toBeNull();
      expect(arrow.parentElement!.parentElement).toBe(el);
      expect(arrow.hidden).toBe(true);

      map.setTrackedRoom('t-shop');
      expect(arrow.hidden).toBe(true);

      map.setTrackedRoom('t-far');
      expect(arrow.hidden).toBe(false);
      const [x, y] = placed(arrow);
      expect(x).toBeCloseTo(370, 6);
      expect(y).toBeCloseTo(150, 6);
      expect(parseFloat(arrow.style.getPropertyValue('--edge-arrow-angle'))).toBeCloseTo(0, 6);

      map.setTrackedRoom('t-cellar');
      expect(arrow.hidden).toBe(true);
      map.setTrackedRoom(null);
      expect(arrow.hidden).toBe(true);
    });

    it('hands the tracked room to whoever listens when tapped, and goes once the room is in view', async () => {
      const { map, arrow } = await sizedMap();
      const onTracked = vi.fn();
      map.setOnTrackedRoomClick(onTracked);
      map.setTrackedRoom('t-far');
      arrow.click();
      expect(onTracked).toHaveBeenCalledWith('t-far');

      map.panBy(cubeToPixel(offsetToCube({ col: 40, row: 0 })).x - cubeToPixel(offsetToCube({ col: 0, row: 0 })).x, 0);
      (map as unknown as { render(): void }).render();
      expect(arrow.hidden).toBe(true);
    });
  });

  describe('the camera under the keyboard', () => {
    type Camera = { zoom: number; camAnim: { targetX: number; targetZoom: number } | null };

    async function sizedMap() {
      localStorage.setItem('mapZoom2', '1');
      Object.defineProperty(container, 'clientWidth', { get: () => 400 });
      Object.defineProperty(container, 'clientHeight', { get: () => 300 });
      const far = { id: 't-far', mapId: 'overworld', col: 40, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Test Far Room' };
      const map = new ThreeWorldMap(container, await makeCache([...TILES, far]));
      map.applyServerState(makeState());
      return { map, camera: map as unknown as Camera };
    }
    afterEach(() => localStorage.removeItem('mapZoom2'));

    it('finishes a zoom that a cursor key, a pan or Home comes in the middle of', async () => {
      const { map, camera } = await sizedMap();
      map.adjustZoom(1);
      map.keepRoomInView({ col: 40, row: 0 }, { right: 0, bottom: 0 });
      expect(camera.camAnim!.targetZoom).toBe(1.5);
      map.recenterOnPlayer();
      expect(camera.camAnim!.targetZoom).toBe(1.5);
      map.adjustZoom(1);
      map.panBy(10, 0);
      expect(camera.camAnim?.targetZoom ?? camera.zoom).toBe(2.5);
    });

    it('takes the room the view is on its way to as the centre', async () => {
      const { map } = await sizedMap();
      map.focusOn(40, 0);
      expect(map.getCentreRoom()).toEqual({ col: 40, row: 0 });
    });
  });

  it('tooltip names the quests sending you to an explored room', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState({
      activeQuests: [activeQuest('q9', 'accepted', [0]), activeQuest('q8', 'accepted', [0])],
      questDefinitions: {
        q9: visitQuest('q9', 'Find the Secret', ['t-fog']),
        q8: visitQuest('q8', 'Shop Run', ['t-shop']),
      },
    }));
    expect(hoverRoom(container, 2, 0)).toEqual(['Zone: Unexplored Room']);
    expect(hoverRoom(container, 1, 0)).toEqual(['Zone: Market', '🪙 General Store', '📜 Shop Run', '👥 2 players here']);
  });

  it('names a harvest node of the room type in the tooltip, and marks only a room\'s own', async () => {
    const cache = await makeCache();
    const node = { name: 'Iron vein', icon: '⛏️', waitMinutes: 60, loot: [] };
    vi.spyOn(cache, 'getTileTypeDef').mockReturnValue({ id: 'plains', name: 'Plains', icon: '', color: '#00ff00', traversable: true, harvest: node });
    const map = new ThreeWorldMap(container, cache);
    map.applyServerState(makeState());
    const markers = () => [...container.querySelectorAll('.three-map-marker')].map(m => m.textContent);
    expect(markers()).toEqual(['🧙🗝️', '🪙']);
    expect(hoverRoom(container, 1, 0)).toContain('⛏️ Iron vein');

    cache.getTileByGuid('t-shop')!.harvest = node;
    map.applyServerState(makeState({ unlocked: ['t-home', 't-shop', 't-fog'] }));
    expect(markers()).toContain('🪙⛏️');
  });

  it('marks explored rooms only, with a quest pip once a quest is ready', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const markers = [...container.querySelectorAll('.three-map-marker')];
    expect(markers.map(m => m.textContent)).toEqual(['🧙🗝️', '🪙']);
    expect(container.querySelector('.quest-ready-pip')).toBeNull();

    const before = markers[0];
    map.applyServerState(makeState());
    expect(container.querySelector('.three-map-marker')).toBe(before);

    map.applyServerState(makeState({ activeQuests: [{ questId: 'q1', status: 'ready', progress: [], acceptedAt: '' }] }));
    expect(container.querySelector('.three-map-marker')).not.toBe(before);
    expect(container.querySelectorAll('.quest-ready-pip')).toHaveLength(1);

    map.applyServerState(makeState({ unlocked: ['t-home', 't-shop', 't-fog'] }));
    expect(container.querySelectorAll('.three-map-marker')).toHaveLength(3);
  });

  it('counts others outside my party and keys every room a party is delving from', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    expect(map.countOthersAt(0, 0)).toBe(1);
    expect(map.countOthersAt(1, 0)).toBe(2);
    const badges = [...container.querySelectorAll<HTMLElement>('.three-map-badge')].map(b => b.textContent);
    expect(badges.sort()).toEqual(['+1', '×2']);
    expect(container.querySelectorAll('.three-map-dungeon-key')).toHaveLength(2);
  });

  describe('locks', () => {
    const LOCK_TILES = [
      { id: 't-home', mapId: 'overworld', col: 0, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Home' },
      { id: 't-hall', mapId: 'overworld', col: 1, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Hall', npcId: 'mira', shopId: 'store', entryRequirements: { minLevel: 10 } },
      { id: 't-den', mapId: 'overworld', col: 2, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Den', entryRequirements: { requiredQuestIds: ['q-x'] } },
      { id: 't-door', mapId: 'overworld', col: 3, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Door', transitions: [{ mapId: 'cellar', tileId: 't-cellar', entryRequirements: { minLevel: 10 } }] },
      { id: 't-far', mapId: 'overworld', col: 6, row: 0, type: 'plains', zone: 'far', zoneName: 'Far', name: 'Far', entryRequirements: { minLevel: 10 } },
      { id: 't-cellar', mapId: 'cellar', col: 2, row: 0, type: 'plains', zone: 'c', zoneName: 'Cellar', name: 'Cellar Door' },
    ];

    function lockState(level: number, completed: string[] = []): ServerStateMessage {
      return makeState({
        unlocked: ['t-home', 't-hall', 't-door', 't-cellar'],
        otherPlayers: [],
        character: { level, equipment: {}, inventory: {} } as unknown as ServerStateMessage['character'],
        completedQuests: completed.map(questId => ({ questId, completedAt: '' })),
        social: { party: { members: [{ username: 'me' }] }, allPlayers: [] } as unknown as ServerStateMessage['social'],
      });
    }

    async function lockedMap() {
      const cache = await makeCache(LOCK_TILES);
      const map = new ThreeWorldMap(container, cache);
      const room = vi.fn((tile: HexTile, state: ServerStateMessage) => previewRoomLock(tile.entryRequirements, state) !== null);
      const travel = vi.fn((link: MapTransitionLink, state: ServerStateMessage) =>
        previewTravelLock(link, cache.getTileByGuid(link.tileId), cache, state) !== null);
      map.setLockCheck({ room, travel });
      return { map, room, travel };
    }

    const rounded = (x: number, y: number) => [Math.round(x * 100) / 100 + 0, Math.round(y * 100) / 100 + 0];
    const padlockSpots = () => [...container.querySelectorAll<HTMLElement>('.three-map-locks .three-map-lock')]
      .map(el => rounded(parseFloat(el.style.left), parseFloat(el.style.top)));
    const spot = (col: number, row: number) => {
      const p = cubeToPixel(offsetToCube({ col, row }));
      return rounded(p.x, p.y);
    };

    it('padlocks locked rooms in zones the player knows, explored or not, and never in an unknown zone', async () => {
      const { map } = await lockedMap();
      map.applyServerState(lockState(1));
      expect(padlockSpots()).toEqual([spot(1, 0), spot(2, 0)]);
      expect(container.querySelector('.three-map-lock')!.textContent).toBe('🔒');
    });

    it('sits between the quest outlines and the markers', async () => {
      await lockedMap();
      const layers = [...container.querySelector('.three-map-overlay')!.children].map(el => el.className);
      expect(layers.indexOf('three-map-locks')).toBe(layers.indexOf('three-map-quest-targets') + 1);
      expect(layers.indexOf('three-map-locks')).toBeLessThan(layers.indexOf('three-map-markers'));
    });

    it("lets the padlock stand in for a locked room's npc and shop, and pips a locked exit", async () => {
      const { map } = await lockedMap();
      map.applyServerState(lockState(1));
      const markers = [...container.querySelectorAll('.three-map-marker')];
      expect(markers.map(m => m.textContent)).toEqual(['🌀']);
      expect(markers[0].querySelector('.travel-lock-pip')).not.toBeNull();
      expect(hoverRoom(container, 1, 0)).toEqual(['Zone: Hall', '🔒 Locked']);
      expect(hoverRoom(container, 3, 0)).toEqual(['Zone: Door', '🌀 Cellar Door · Locked']);
    });

    it('asks again only when the lock preview key moves, then redraws locks and markers', async () => {
      const { map, room, travel } = await lockedMap();
      map.applyServerState(lockState(1));
      const roomCalls = room.mock.calls.length;
      const travelCalls = travel.mock.calls.length;
      const padlock = container.querySelector('.three-map-lock');
      const marker = container.querySelector('.three-map-marker');

      map.applyServerState(lockState(1));
      map.applyServerState(lockState(1), true);
      expect(room).toHaveBeenCalledTimes(roomCalls);
      expect(travel).toHaveBeenCalledTimes(travelCalls);
      expect(container.querySelector('.three-map-lock')).toBe(padlock);
      expect(container.querySelector('.three-map-marker')).toBe(marker);

      map.applyServerState(lockState(10));
      expect(room.mock.calls.length).toBeGreaterThan(roomCalls);
      expect(padlockSpots()).toEqual([spot(2, 0)]);
      expect([...container.querySelectorAll('.three-map-marker')].map(m => m.textContent)).toEqual(['🧙🪙', '🌀']);
      expect(container.querySelector('.travel-lock-pip')).toBeNull();

      map.applyServerState(lockState(10, ['q-x']));
      expect(padlockSpots()).toEqual([]);
    });

    it('draws nothing without a lock check', async () => {
      const map = new ThreeWorldMap(container, await makeCache(LOCK_TILES));
      map.applyServerState(lockState(1));
      expect(container.querySelector('.three-map-lock')).toBeNull();
      expect([...container.querySelectorAll('.three-map-marker')].map(m => m.textContent)).toEqual(['🧙🪙', '🌀']);
    });

    it('redraws the padlocks for the map on screen when another one is viewed', async () => {
      const { map } = await lockedMap();
      map.applyServerState(lockState(1));
      expect(container.querySelectorAll('.three-map-lock').length).toBeGreaterThan(0);
      map.setViewedMap('cellar');
      map.applyServerState(lockState(1));
      expect(container.querySelector('.three-map-lock')).toBeNull();
    });
  });

  describe('viewing another map', () => {
    const atShop = (overrides: Partial<ServerStateMessage> = {}) => makeState({
      party: { col: 2, row: 0, state: 'moving', path: [{ col: 1, row: 0 }] } as ServerStateMessage['party'],
      unlocked: ['t-home', 't-shop', 't-cellar'],
      ...overrides,
    });

    it('draws the viewed map through every push, with no token, route or flags on it', async () => {
      const cache = await makeCache();
      const map = new ThreeWorldMap(container, cache);
      map.applyServerState(atShop());
      map.setViewedMap('cellar');
      map.applyServerState(atShop(), true);
      map.applyServerState(atShop());

      expect(map.drawnMapId).toBe('cellar');
      expect(cache.getCurrentMapId()).toBe('cellar');
      expect(container.querySelector<HTMLElement>('.three-map-party')!.style.display).toBe('none');
      expect(container.querySelector('.three-map-path')!.children).toHaveLength(0);
      expect(container.querySelector('.three-map-flags')!.children).toHaveLength(0);
      expect(map.countOthersAt(0, 0)).toBe(0);
    });

    it('never takes a room at the party\'s spot on the viewed map for the party\'s own', async () => {
      const map = new ThreeWorldMap(container, await makeCache());
      map.setViewedMap('cellar');
      map.applyServerState(atShop());
      const info = map.getTileInfo(2, 0)!;
      expect(info.isCurrentTile).toBe(false);
      expect(info.mapId).toBe('cellar');
      expect(info.tileId).toBe('t-cellar');
      expect(info.playersHere).toEqual([]);
    });

    it('snaps the token back and follows the party on return', async () => {
      const map = new ThreeWorldMap(container, await makeCache());
      map.applyServerState(atShop());
      map.setViewedMap('cellar');
      map.applyServerState(atShop());
      map.setViewedMap(null);
      map.applyServerState(atShop());

      const party = container.querySelector<HTMLElement>('.three-map-party')!;
      const spot = cubeToPixel(offsetToCube({ col: 2, row: 0 }));
      expect(map.drawnMapId).toBe('overworld');
      expect(party.style.display).toBe('');
      expect(party.dataset.snap).toBe('1');
      expect(party.style.transform).toBe(`translate(${spot.x}px, ${spot.y}px)`);
      expect(map.isFollowing).toBe(true);
      expect(map.getTileInfo(2, 0)!.isCurrentTile).toBe(true);
    });

    it('draws the party\'s map again after a world reload takes the viewed one away', async () => {
      const cache = await makeCache();
      const map = new ThreeWorldMap(container, cache);
      map.applyServerState(atShop());
      map.setViewedMap('cellar');
      map.applyServerState(atShop(), true);

      stubWorld(TILES.filter(t => t.mapId !== 'cellar'));
      await cache.loadWorld();
      map.setViewedMap(null);
      map.applyServerState(atShop(), true);

      expect(map.drawnMapId).toBe('overworld');
      expect(map.getTileInfo(0, 0)).toMatchObject({ mapId: 'overworld', tileId: 't-home', roomName: 'Home' });
      expect(container.querySelector<HTMLElement>('.three-map-party')!.style.display).toBe('');
    });
  });

  it('says which map and room a tap is on', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    expect(map.getTileInfo(1, 0)).toMatchObject({ mapId: 'overworld', tileId: 't-shop' });
  });

  it('marks the leg\'s end as a door while a route goes on through it', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const party = { col: 0, row: 0, state: 'moving', path: [{ col: 1, row: 0 }] } as ServerStateMessage['party'];
    map.applyServerState(makeState({ party }));
    expect(container.querySelector<HTMLElement>('.three-map-path-dest')!.dataset.door).toBeUndefined();

    const route = { destinationId: 't-cellar', destinationMapId: 'cellar', doors: 1, rooms: 2, leavesMap: true };
    map.applyServerState(makeState({ party: { ...party, route } }));
    const pin = container.querySelector<HTMLElement>('.three-map-path-dest')!;
    expect(pin.dataset.door).toBe('1');
    expect(pin.textContent).toBe('🌀');
  });

  it('builds the tile info for the current room', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const info = map.getTileInfo(0, 0)!;
    expect(info.isCurrentTile).toBe(true);
    expect(info.roomName).toBe('Home');
    expect(info.playersHere.map(p => p.username).sort()).toEqual(['alice', 'buddy']);
    expect(map.getTileInfo(2, 0)!.roomName).toBe('Unexplored Room');
    expect(map.getTileInfo(9, 9)).toBeNull();
  });

  it('crosshatches rooms on this map only the viewer has explored, says so, and clears them', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState({ partyFog: ['t-shop', 't-cellar'] }));
    const layer = container.querySelector('.three-map-party-fog')!;
    expect(layer.querySelector('svg > path')!.getAttribute('d')!.match(/M/g)).toHaveLength(1);
    expect(map.getTileInfo(1, 0)!.partyFog).toBe(true);
    expect(map.getTileInfo(0, 0)!.partyFog).toBeUndefined();
    expect(hoverRoom(container, 1, 0)).toContain('▨ Not explored by your whole party');
    expect(hoverRoom(container, 0, 0)).not.toContain('▨ Not explored by your whole party');

    map.applyServerState(makeState());
    expect(layer.innerHTML).toBe('');
    expect(map.getTileInfo(1, 0)!.partyFog).toBeUndefined();
  });

  it('marks guild rooms with their holder, own and attacked ones apart, and only rebuilds on a change', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const social = { ...makeState().social, guild: { id: 'g1' } } as ServerStateMessage['social'];
    const guildWarRooms = [
      { roomId: 't-home', owner: { guildId: 'g1', name: 'Lanterns', tag: 'LAN' } },
      { roomId: 't-shop', owner: { guildId: 'g2', name: 'Owls', tag: 'OWL' }, contested: true as const },
      { roomId: 'gone' },
    ];
    map.applyServerState(makeState({ social, guildWarRooms }));
    const marks = () => [...container.querySelectorAll<HTMLElement>('.three-map-guild-room')];
    expect(marks().map(el => [el.dataset.holder, el.dataset.contested, el.textContent!.trim()])).toEqual([['own', '0', 'LAN'], ['other', '1', '⚔ OWL']]);
    expect(hoverRoom(container, 1, 0)).toContain('⚑ Held by Owls [OWL] · ⚔ Under attack');
    expect(map.describeRoom({ col: 0, row: 0 })).toContain('Guild room. Held by your guild.');
    expect(map.describeRoom({ col: 1, row: 0 })).toContain('Guild room. Held by Owls [OWL]. Under attack.');
    const [first] = marks();
    map.applyServerState(makeState({ social, guildWarRooms: structuredClone(guildWarRooms) }));
    expect(marks()[0]).toBe(first);
    map.applyServerState(makeState({ social, guildWarRooms: [{ roomId: 't-shop', contested: true }] }));
    expect(hoverRoom(container, 1, 0)).toContain('⚑ No guild holds it · ⚔ Guilds are fighting for it');
    map.applyServerState(makeState({ social, guildWarRooms: [{ roomId: 't-home' }] }));
    expect(marks().map(el => [el.dataset.holder, el.textContent])).toEqual([['none', '⚑']]);
    map.applyServerState(makeState());
    expect(marks()).toEqual([]);
    expect(map.describeRoom({ col: 1, row: 0 })).not.toContain('Guild room');
  });

  it('marks found rooms with a timed boss, and follows the clock without a push', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const map = new ThreeWorldMap(container, await makeCache());
    const boss = (tileId: string, changes = {}) => ({ id: tileId, name: 'Warden', description: 'x', tileId, roomName: 'x', startsAt: now - 1, endsAt: now + 24 * 60_000, ...changes });
    const marks = () => [...container.querySelectorAll<HTMLElement>('.three-map-boss')];
    const bosses = [boss('t-shop', { startsAt: now + 60_000 }), boss('gone')];
    map.applyServerState(makeState({ bosses }));
    expect(marks().map(el => [el.dataset.look, el.textContent!.trim()])).toEqual([['coming', '👹']]);
    expect(hoverRoom(container, 1, 0)).toContain('👹 Warden · rises in 1 min');
    expect(map.describeRoom({ col: 1, row: 0 })).toContain('Timed boss: Warden, rises in 1 min');
    const [first] = marks();
    map.applyServerState(makeState({ bosses: structuredClone(bosses) }));
    expect(marks()[0]).toBe(first);

    vi.mocked(Date.now).mockReturnValue(now + 60_000);
    map.refreshBosses();
    expect(marks()[0].dataset.look).toBe('up');
    map.applyServerState(makeState({ bosses: [boss('t-shop', { paid: true })] }));
    expect(marks()[0].dataset.look).toBe('paid');
    map.applyServerState(makeState({ bosses, unlocked: ['t-home'] }));
    expect(marks()).toEqual([]);
    map.applyServerState(makeState());
    expect(marks()).toEqual([]);
    vi.mocked(Date.now).mockRestore();
  });

  it('tooltip lists actions and a player count, never names', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const canvas = container.querySelector('canvas')!;
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 0, clientY: 0, bubbles: true }));
    const tip = container.querySelector('.canvas-map-tooltip') as HTMLElement;
    expect(tip.style.display).toBe('block');
    expect([...tip.children].map(c => c.textContent)).toEqual(['Zone: Home', '🧙 Mira', '🗝️ Crystal Caves', '👥 1 player here']);
  });

  it('tooltip names the monsters met in a found room, and says when none are known', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    let met: string[] | null = null;
    map.setMonsterLookup(() => met);
    map.applyServerState(makeState());
    expect(hoverRoom(container, 0, 0).join()).not.toContain('⚔️');
    met = [];
    expect(hoverRoom(container, 0, 0)).toContain('⚔️ Monsters unknown');
    met = ['Rat', 'Bat', 'Wolf', 'Bear'];
    expect(hoverRoom(container, 0, 0)).toContain('⚔️ Rat, Bat, Wolf +1 more');
    expect(hoverRoom(container, 2, 0).join()).not.toMatch(/Rat|⚔️/);
  });

  it('tooltip does not name the room behind a door until it is found', async () => {
    const door = { id: 't-door', mapId: 'overworld', col: 1, row: 0, type: 'plains', zone: 'z', zoneName: 'Zone', name: 'Door', transitions: [{ mapId: 'cellar', tileId: 't-vault' }] };
    const vault = { id: 't-vault', mapId: 'cellar', col: 0, row: 0, type: 'plains', zone: 'c', name: 'Vault' };
    const map = new ThreeWorldMap(container, await makeCache([{ ...door, id: 't-home', col: 0, name: 'Home', transitions: [] }, door, vault]));
    map.applyServerState(makeState({ unlocked: ['t-home', 't-door'], otherPlayers: [] }));
    expect(hoverRoom(container, 1, 0)).toEqual(['Zone: Door', "🌀 A door to a room you haven't found"]);
    expect(map.describeRoom({ col: 1, row: 0 })).toContain("A door to a room you haven't found");
    map.applyServerState(makeState({ unlocked: ['t-home', 't-door', 't-vault'], otherPlayers: [] }));
    expect(hoverRoom(container, 1, 0)).toEqual(['Zone: Door', '🌀 Vault']);
  });

  describe('focusWithParty', () => {
    async function shown(col: number, insets = { right: 0, bottom: 0 }) {
      localStorage.setItem('mapZoom2', '1');
      const el = document.createElement('div');
      Object.defineProperty(el, 'clientWidth', { value: 400 });
      Object.defineProperty(el, 'clientHeight', { value: 400 });
      document.body.appendChild(el);
      const map = new ThreeWorldMap(el, await makeCache());
      map.applyServerState(makeState());
      map.pause();
      map.focusWithParty(col, 0, insets);
      const cam = map as unknown as { zoom: number; camWorldX: number };
      const at = (c: number) => 200 + (cubeToPixel(offsetToCube({ col: c, row: 0 })).x - cam.camWorldX) * cam.zoom;
      const stored = localStorage.getItem('mapZoom2');
      localStorage.removeItem('mapZoom2');
      return { zoom: cam.zoom, party: at(0), room: at(col), stored };
    }

    it('zooms out until both are in view, clear of the sheet, without changing the saved zoom', async () => {
      const { zoom, party, room, stored } = await shown(7, { right: 60, bottom: 0 });
      expect(zoom).toBeLessThan(1);
      expect(party).toBeGreaterThan(0);
      expect(room).toBeLessThan(340);
      expect(party).toBeCloseTo(340 - room, 3);
      expect(stored).toBe('1');
    });

    it('leaves the saved zoom alone when a press stops it partway', async () => {
      localStorage.setItem('mapZoom2', '1');
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
      vi.stubGlobal('cancelAnimationFrame', () => {});
      const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
      const runFrames = () => { for (const frame of frames.splice(0)) frame(performance.now()); };
      try {
        const el = document.createElement('div');
        Object.defineProperty(el, 'clientWidth', { value: 400 });
        Object.defineProperty(el, 'clientHeight', { value: 400 });
        document.body.appendChild(el);
        const map = new ThreeWorldMap(el, await makeCache());
        map.applyServerState(makeState());
        runFrames();
        map.focusWithParty(7, 0, { right: 0, bottom: 0 });
        now.mockReturnValue(1010);
        runFrames();
        expect((map as unknown as { zoom: number }).zoom).toBeLessThan(1);
        el.querySelector('canvas')!.dispatchEvent(new MouseEvent('mousedown', { clientX: 200, clientY: 200, bubbles: true }));
        expect(localStorage.getItem('mapZoom2')).toBe('1');
      } finally {
        vi.unstubAllGlobals();
        now.mockRestore();
        localStorage.removeItem('mapZoom2');
      }
    });

    it('keeps the zoom when both already fit, and shows only the room when they never could', async () => {
      expect((await shown(1)).zoom).toBe(1);
      const far = await shown(60);
      expect(far.zoom).toBe(1);
      expect(far.room).toBeCloseTo(200, 3);
    });
  });

  it('draws the route as one line ending in a pin, instead of a dot per room', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState({
      party: { col: 0, row: 0, state: 'moving', path: [{ col: 1, row: 0 }, { col: 2, row: 0 }] } as ServerStateMessage['party'],
    }));
    const line = container.querySelector('.three-map-path .three-map-route-line')!;
    expect(line.getAttribute('points')!.split(' ')).toHaveLength(3);
    const pin = container.querySelector<HTMLElement>('.three-map-path-dest')!;
    expect(parseFloat(pin.style.left)).toBeCloseTo(cubeToPixel(offsetToCube({ col: 2, row: 0 })).x, 4);
    expect(container.querySelector('.three-map-path-step')).toBeNull();

    map.applyServerState(makeState());
    expect(container.querySelector('.three-map-path')!.children).toHaveLength(0);
  });

  it('keeps the party token topmost, with its class or initials, moved by transform', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const overlay = container.querySelector('.three-map-overlay')!;
    const party = container.querySelector<HTMLElement>('.three-map-party')!;
    expect(overlay.lastElementChild).toBe(party);
    expect(party.querySelector('.three-map-party-initials')!.textContent).toBe('M');
    expect(party.dataset.snap).toBe('1');

    map.applyServerState(makeState({ character: { className: 'Knight' } as ServerStateMessage['character'] }));
    expect(party.querySelector('.three-map-party-icon')).not.toBeNull();

    map.applyServerState(makeState({ party: { col: 1, row: 0, state: 'moving', path: [] } as unknown as ServerStateMessage['party'] }));
    const shop = cubeToPixel(offsetToCube({ col: 1, row: 0 }));
    expect(party.style.transform).toBe(`translate(${shop.x}px, ${shop.y}px)`);
    expect(party.style.left).toBe('');
    expect(party.dataset.snap).toBe('0');
  });

  it('shows emotes over the party token, newest and named, until they pass', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const wave: EmoteDefinition = { id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves.' };
    for (const name of ['a', 'b', 'c', 'd', 'e']) map.showEmote(name, wave, false);
    const layer = container.querySelector('.three-map-party > .three-map-emotes')!;
    expect([...layer.querySelectorAll('.emote-bubble-name')].map(el => el.textContent)).toEqual(['b', 'c', 'd', 'e']);
    expect([...layer.children].every(el => el.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('names explored zones only, away from the party and marked rooms', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState({ unlocked: [] }));
    expect(container.querySelector('.three-map-zone-label')).toBeNull();

    map.applyServerState(makeState({ unlocked: ['t-shop', 't-home'] }));
    const labels = [...container.querySelectorAll<HTMLElement>('.three-map-zone-label')];
    expect(labels.map(l => l.textContent)).toEqual(['Zone']);
    expect(labels[0].dataset.current).toBe('1');
  });

  it.each([[1, 'normal', 9], [0.6, 'normal', 9], [0.6, 'largest', 9], [0.4, 'normal', 2]])('keeps a zone name off a guild tag next door while tags show (zoom %s, %s text)', async (zoom, size, col) => {
    localStorage.setItem('mapZoom2', String(zoom));
    localStorage.setItem('textSize', size);
    Object.defineProperty(container, 'clientWidth', { value: 400 });
    Object.defineProperty(container, 'clientHeight', { value: 400 });
    try {
      const tiles = [
        { id: 't-guild', mapId: 'overworld', col: 1, row: 1, type: 'plains', zone: 'z', zoneName: 'Test Meadows', name: 'Tower' },
        { id: 't-beside', mapId: 'overworld', col: 2, row: 1, type: 'plains', zone: 'z', zoneName: 'Test Meadows', name: 'Beside' },
        { id: 't-clear', mapId: 'overworld', col: 9, row: 1, type: 'plains', zone: 'z', zoneName: 'Test Meadows', name: 'Clear' },
      ];
      const map = new ThreeWorldMap(container, await makeCache([...TILES, ...tiles]));
      const label = () => container.querySelector<HTMLElement>('.three-map-zone-label')!;
      const left = (col: number) => `${cubeToPixel(offsetToCube({ col, row: 1 })).x}px`;
      const state = { party: { col: 20, row: 20, state: 'idle', path: [] } as unknown as ServerStateMessage['party'], unlocked: ['t-guild', 't-beside', 't-clear'] };
      map.applyServerState(makeState(state));
      expect(label().style.left).toBe(left(2));
      map.applyServerState(makeState({ ...state, guildWarRooms: [{ roomId: 't-guild', owner: { guildId: 'g2', name: 'Owls', tag: 'OWL' }, contested: true }] }));
      expect(label().style.left).toBe(left(col));
      map.applyServerState(makeState(state));
      expect(label().style.left).toBe(left(2));
    } finally {
      localStorage.clear();
    }
  });

  it('never rebuilds the grid for exploring or for reopening the tab', async () => {
    const cache = await makeCache();
    const map = new ThreeWorldMap(container, cache);
    map.applyServerState(makeState());
    const getTiles = vi.spyOn(cache, 'getTiles');

    map.applyServerState(makeState({ unlocked: ['t-home', 't-shop', 't-fog'] }));
    map.applyServerState(makeState({ unlocked: ['t-home', 't-shop', 't-fog'] }), true);
    expect(getTiles).not.toHaveBeenCalled();
    expect(container.querySelectorAll('.three-map-marker')).toHaveLength(3);

    map.rebuildFromCache();
    expect(getTiles).toHaveBeenCalledOnce();
  });

  it('switching map rebuilds and recentres', async () => {
    const cache = await makeCache();
    const map = new ThreeWorldMap(container, cache);
    map.applyServerState(makeState());
    const getTiles = vi.spyOn(cache, 'getTiles');
    map.applyServerState(makeState({ currentMapId: 'cellar', party: { col: 2, row: 0, state: 'idle', path: [] } as unknown as ServerStateMessage['party'] }));
    expect(getTiles).toHaveBeenCalled();
    expect(container.querySelector('.three-map-party')!.getAttribute('data-snap')).toBe('1');
  });

  function press(canvas: Element, x: number, y: number): void {
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: y, bubbles: true }));
  }

  function touch(canvas: Element, type: string, points: { x: number; y: number }[]): void {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: points.map(p => ({ clientX: p.x, clientY: p.y })) });
    canvas.dispatchEvent(event);
  }

  it('reports a room tap, and a tap on the sea or a blocked room separately', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const onTile = vi.fn();
    const onBackground = vi.fn();
    map.setOnTileClick(onTile);
    map.setOnBackgroundClick(onBackground);
    map.applyServerState(makeState());
    const canvas = container.querySelector('canvas')!;

    press(canvas, 0, 0);
    expect(onTile).toHaveBeenCalledOnce();
    expect(onTile.mock.calls[0][0].roomName).toBe('Home');
    expect(onBackground).not.toHaveBeenCalled();

    press(canvas, 5000, 5000);
    expect(onTile).toHaveBeenCalledOnce();
    expect(onBackground).toHaveBeenCalledOnce();
    expect(onBackground).toHaveBeenLastCalledWith(false);
  });

  it('tells a tap on a room that cannot be walked into from a tap on the sea', async () => {
    const cache = await makeCache();
    const original = cache.getTileTypeDef.bind(cache);
    vi.spyOn(cache, 'getTileTypeDef').mockImplementation(type =>
      ({ ...original(type)!, traversable: false }));
    const map = new ThreeWorldMap(container, cache);
    const onBackground = vi.fn();
    map.setOnBackgroundClick(onBackground);
    map.applyServerState(makeState());

    press(container.querySelector('canvas')!, 0, 0);
    expect(onBackground).toHaveBeenLastCalledWith(true);
  });

  describe('a press during a camera tween', () => {
    function sized(): HTMLElement {
      const el = document.createElement('div');
      Object.defineProperty(el, 'clientWidth', { value: 400 });
      Object.defineProperty(el, 'clientHeight', { value: 400 });
      document.body.appendChild(el);
      return el;
    }

    it('still arrives at a focused room when the sheet opens during the pan', async () => {
      localStorage.setItem('mapZoom2', '1');
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
      vi.stubGlobal('cancelAnimationFrame', () => {});
      const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
      const runFrames = () => { for (const frame of frames.splice(0)) frame(performance.now()); };
      try {
        const el = sized();
        const map = new ThreeWorldMap(el, await makeCache());
        map.applyServerState(makeState());
        runFrames();
        map.focusOn(30, 0);
        now.mockReturnValue(1010);
        runFrames();
        map.revealRoom(30, 0, { right: 0, bottom: 100 });
        now.mockReturnValue(5000);
        runFrames();
        const room = cubeToPixel(offsetToCube({ col: 30, row: 0 }));
        expect(el.querySelector<HTMLElement>('.three-map-overlay')!.style.transform).toContain(`translate(${-room.x}px, ${-room.y}px)`);
      } finally {
        vi.unstubAllGlobals();
        now.mockRestore();
      }
    });

    it('stops the camera where it was drawn, draws again, and hits what was on screen', async () => {
      localStorage.setItem('mapZoom2', '1');
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
      vi.stubGlobal('cancelAnimationFrame', () => {});
      const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
      const runFrames = () => { for (const frame of frames.splice(0)) frame(performance.now()); };
      try {
        const el = sized();
        const map = new ThreeWorldMap(el, await makeCache());
        const onTile = vi.fn();
        map.setOnTileClick(onTile);
        map.applyServerState(makeState());
        runFrames();
        const overlay = el.querySelector<HTMLElement>('.three-map-overlay')!;
        const home = cubeToPixel(offsetToCube({ col: 0, row: 0 }));
        expect(overlay.style.transform).toContain(`translate(${-home.x}px, ${-home.y}px)`);

        map.focusOn(2, 0);
        runFrames();
        now.mockReturnValue(1010);
        runFrames();
        const midTween = overlay.style.transform;
        expect(midTween).not.toContain(`translate(${-home.x}px, ${-home.y}px)`);

        const canvas = el.querySelector('canvas')!;
        canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: 200, clientY: 200, bubbles: true }));
        expect(frames.length).toBeGreaterThan(0);
        now.mockReturnValue(5000);
        runFrames();
        expect(overlay.style.transform).toBe(midTween);

        window.dispatchEvent(new MouseEvent('mouseup', { clientX: 200, clientY: 200, bubbles: true }));
        expect(onTile.mock.calls[0][0].col).toBe(0);
      } finally {
        vi.unstubAllGlobals();
        now.mockRestore();
        localStorage.removeItem('mapZoom2');
      }
    });
  });

  it('does not treat a pinch release as a tap', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const onTile = vi.fn();
    map.setOnTileClick(onTile);
    map.applyServerState(makeState());
    const canvas = container.querySelector('canvas')!;

    touch(canvas, 'touchstart', [{ x: 0, y: 0 }]);
    touch(canvas, 'touchstart', [{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    touch(canvas, 'touchmove', [{ x: 0, y: 0 }, { x: 80, y: 0 }]);
    touch(canvas, 'touchend', [{ x: 0, y: 0 }]);
    touch(canvas, 'touchend', []);
    expect(onTile).not.toHaveBeenCalled();

    touch(canvas, 'touchstart', [{ x: 0, y: 0 }]);
    touch(canvas, 'touchend', []);
    expect(onTile).toHaveBeenCalledOnce();
  });

  describe('zooming out past the end', () => {
    async function mapAt(zoom: string) {
      localStorage.setItem('mapZoom2', zoom);
      Object.defineProperty(container, 'clientWidth', { value: 400 });
      Object.defineProperty(container, 'clientHeight', { value: 400 });
      const map = new ThreeWorldMap(container, await makeCache());
      const past = vi.fn();
      map.setOnZoomPastEnd(past);
      map.applyServerState(makeState());
      return { map, past, canvas: container.querySelector('canvas')! };
    }
    afterEach(() => { localStorage.removeItem('mapZoom2'); });

    it('is told by the button and keys once the map is as far out as it goes', async () => {
      const far = await mapAt('0.4');
      far.map.adjustZoom(-1);
      expect(far.past).toHaveBeenCalledOnce();
      far.map.adjustZoom(1);
      expect(far.past).toHaveBeenCalledOnce();
    });

    it('is not told on the step that reaches the end', async () => {
      const near = await mapAt('0.65');
      near.map.adjustZoom(-1);
      expect(near.past).not.toHaveBeenCalled();
    });

    it('takes a new turn of the wheel, not the rest of the one that reached the end', async () => {
      const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
      const { past, canvas } = await mapAt('0.4');
      const wheel = (deltaY: number) => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true }));
      wheel(10);
      expect(past).toHaveBeenCalledOnce();
      now.mockReturnValue(10_100);
      wheel(10);
      expect(past).toHaveBeenCalledOnce();
      now.mockReturnValue(11_000);
      wheel(-10);
      expect(past).toHaveBeenCalledOnce();
      now.mockRestore();
    });

    it('takes a pinch that began far out and closed well past the end', async () => {
      const { past, canvas } = await mapAt('0.4');
      const pinch = (to: number) => {
        touch(canvas, 'touchstart', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
        touch(canvas, 'touchmove', [{ x: 0, y: 0 }, { x: to, y: 0 }]);
        touch(canvas, 'touchend', []);
      };
      pinch(90);
      expect(past).not.toHaveBeenCalled();
      pinch(50);
      expect(past).toHaveBeenCalledOnce();
    });
  });

  it('writes the zoom only at the end of a pinch', async () => {
    localStorage.removeItem('mapZoom2');
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const canvas = container.querySelector('canvas')!;

    touch(canvas, 'touchstart', [{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    touch(canvas, 'touchmove', [{ x: 0, y: 0 }, { x: 60, y: 0 }]);
    touch(canvas, 'touchmove', [{ x: 0, y: 0 }, { x: 80, y: 0 }]);
    expect(localStorage.getItem('mapZoom2')).toBeNull();
    touch(canvas, 'touchend', []);
    expect(localStorage.getItem('mapZoom2')).toBe('2');
    localStorage.removeItem('mapZoom2');
  });

  it('stops following once the player drags, until asked to recentre', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const onFollow = vi.fn();
    map.setOnFollowChange(onFollow);
    map.applyServerState(makeState());
    expect(onFollow.mock.lastCall).toEqual([true]);
    const canvas = container.querySelector('canvas')!;

    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, clientY: 0, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 0, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 30, clientY: 0, bubbles: true }));
    expect(onFollow.mock.lastCall).toEqual([false]);

    map.recenterOnPlayer();
    expect(onFollow.mock.lastCall).toEqual([true]);
  });

  it('holds the camera while a room is selected, then catches up when it is cleared', async () => {
    Object.defineProperty(container, 'clientWidth', { value: 400 });
    Object.defineProperty(container, 'clientHeight', { value: 400 });
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    const tween = vi.spyOn(map as unknown as { animateCamera: () => void }, 'animateCamera');
    map.setSelectedRoom({ col: 1, row: 0 });
    for (let col = 1; col <= 12; col++) map.applyServerState(makeState({ party: { col, row: 0, state: 'moving', path: [] } }));
    expect(tween).not.toHaveBeenCalled();
    map.setSelectedRoom(null);
    expect(tween).toHaveBeenCalledOnce();
  });

  it('centers at once when a door takes the party across the same map, even with a room selected', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    map.applyServerState(makeState());
    map.setSelectedRoom({ col: 1, row: 0 });
    map.applyServerState(makeState({ party: { col: 12, row: 0, state: 'idle', path: [] } } as unknown as Partial<ServerStateMessage>));
    const camera = map as unknown as { camWorldX: number; camWorldY: number };
    const arrived = cubeToPixel(offsetToCube({ col: 12, row: 0 }));
    expect(camera.camWorldX).toBeCloseTo(arrived.x, 4);
    expect(camera.camWorldY).toBeCloseTo(arrived.y, 4);
    expect(container.querySelector<HTMLElement>('.three-map-party')!.dataset.snap).toBe('1');
  });

  it('outlines the selected room', async () => {
    const map = new ThreeWorldMap(container, await makeCache());
    const outline = container.querySelector<HTMLElement>('.three-map-selected')!;
    expect(outline.style.display).toBe('none');
    map.setSelectedRoom({ col: 1, row: 0 });
    expect(outline.style.display).toBe('');
    expect(parseFloat(outline.style.left)).toBeCloseTo(cubeToPixel(offsetToCube({ col: 1, row: 0 })).x, 4);
    map.setSelectedRoom(null);
    expect(outline.style.display).toBe('none');
  });

  describe('resizing', () => {
    it('redraws in the same frame, and leaves the canvas alone when the size is unchanged', async () => {
      let width = 400;
      Object.defineProperty(container, 'clientWidth', { get: () => width });
      Object.defineProperty(container, 'clientHeight', { value: 600 });
      const map = new ThreeWorldMap(container, await makeCache());
      const { renderer } = map as unknown as { renderer: { render(): void; setSize(): void } };
      const render = vi.spyOn(renderer, 'render');
      const setSize = vi.spyOn(renderer, 'setSize');

      width = 300;
      window.dispatchEvent(new Event('resize'));
      expect(setSize).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('resize'));
      expect(setSize).toHaveBeenCalledTimes(1);
      map.destroy();
    });

    it('does not draw a paused map', async () => {
      let width = 400;
      Object.defineProperty(container, 'clientWidth', { get: () => width });
      Object.defineProperty(container, 'clientHeight', { value: 600 });
      const map = new ThreeWorldMap(container, await makeCache());
      const { renderer } = map as unknown as { renderer: { render(): void } };
      const render = vi.spyOn(renderer, 'render');

      map.pause();
      width = 300;
      window.dispatchEvent(new Event('resize'));
      expect(render).not.toHaveBeenCalled();
      map.destroy();
    });
  });

  describe('default zoom', () => {
    function sized(width: number): HTMLElement {
      const el = document.createElement('div');
      Object.defineProperty(el, 'clientWidth', { value: width });
      Object.defineProperty(el, 'clientHeight', { value: 600 });
      document.body.appendChild(el);
      return el;
    }

    beforeEach(() => { localStorage.removeItem('mapZoom2'); });

    it('is closer in on phones than desktop, and a stored zoom wins', async () => {
      const inner = vi.spyOn(window, 'innerWidth', 'get');
      inner.mockReturnValue(375);
      const phone = sized(375);
      new ThreeWorldMap(phone, await makeCache());
      expect(phone.querySelector<HTMLElement>('.three-map-overlay')!.style.getPropertyValue('--map-zoom')).toBe('0.65');

      inner.mockReturnValue(1280);
      const desktop = sized(1000);
      new ThreeWorldMap(desktop, await makeCache());
      expect(desktop.querySelector<HTMLElement>('.three-map-overlay')!.style.getPropertyValue('--map-zoom')).toBe('1');

      localStorage.setItem('mapZoom2', '1.5');
      const stored = sized(1000);
      new ThreeWorldMap(stored, await makeCache());
      expect(stored.querySelector<HTMLElement>('.three-map-overlay')!.style.getPropertyValue('--map-zoom')).toBe('1.5');
      inner.mockRestore();
      localStorage.removeItem('mapZoom2');
    });
  });
});
