import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomLockInfo, ServerMoveBlockedMessage, ServerRouteConfirmMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { WorldCache } from '../src/network/WorldCache';
import type { TileClickInfo } from '../src/ui/ThreeWorldMap';
import { dismissMapToast } from '../src/ui/MapToast';
import { dismissTop } from '../src/ui/ModalStack';

/** A stand-in map that draws the viewed map, else the party's, and counts every bake of a new map. */
const mapStub = vi.hoisted(() => ({
  instances: [] as unknown[],
  tileInfo: null as null | ((mapId: string, col: number, row: number, state: unknown) => unknown),
}));

vi.mock('../src/ui/ThreeWorldMap', () => {
  class ThreeWorldMap {
    tap?: (info: unknown) => void;
    viewed: string | null = null;
    drawnMapId = '';
    bakes = 0;
    isFollowing = true;
    lastState: unknown = null;
    setViewedMap = vi.fn((mapId: string | null) => { this.viewed = mapId; });
    applyServerState = vi.fn((state: { currentMapId: string }) => {
      this.lastState = state;
      const shown = this.viewed ?? state.currentMapId;
      if (shown === this.drawnMapId) return;
      this.drawnMapId = shown;
      this.bakes++;
      if (shown === state.currentMapId) this.isFollowing = true;
    });
    getTileInfo = vi.fn((col: number, row: number) => mapStub.tileInfo?.(this.drawnMapId, col, row, this.lastState) ?? null);
    setOnTileClick = vi.fn((fn: (info: unknown) => void) => { this.tap = fn; });
    setOnBackgroundClick = vi.fn();
    setOnFollowChange = vi.fn();
    setSelectedRoom = vi.fn();
    revealRoom = vi.fn();
    centre = { col: 0, row: 0 };
    focusOn = vi.fn((col: number, row: number) => { this.isFollowing = false; this.centre = { col, row }; });
    countOthersAt = vi.fn(() => 0);
    pause = vi.fn();
    resume = vi.fn();
    recenterOnPlayer = vi.fn(() => { this.isFollowing = true; });
    panBy = vi.fn();
    setCursor = vi.fn();
    getRooms = vi.fn(() => [{ col: 0, row: 0 }, { col: 1, row: 0 }]);
    getPartyRoom = vi.fn(() => {
      const state = this.lastState as { currentMapId: string; party: { col: number; row: number } } | null;
      return state?.currentMapId === this.drawnMapId ? { col: state.party.col, row: state.party.row } : null;
    });
    getCentreRoom = vi.fn(() => this.centre);
    keepRoomInView = vi.fn();
    describeRoom = vi.fn((room: { col: number; row: number }) => `${this.drawnMapId} ${room.col}${this.getTileInfo(room.col, room.row)?.isCurrentTile ? ', you are here' : ''}`);
    adjustZoom = vi.fn();
    zoomPastEnd?: () => void;
    setOnZoomPastEnd = vi.fn((fn: () => void) => { this.zoomPastEnd = fn; });
    setLockCheck = vi.fn();
    setMonsterLookup = vi.fn();
    refreshBosses = vi.fn();
    focusWithParty = vi.fn(() => { this.isFollowing = false; });
    rebuildFromCache = vi.fn();
    trackedClick?: (tileId: string) => void;
    setTrackedRoom = vi.fn();
    setOnTrackedRoomClick = vi.fn((fn: (tileId: string) => void) => { this.trackedClick = fn; });
    setEdgeArrowInsets = vi.fn();
    avoidWithEdgeArrow = vi.fn();
    constructor() {
      mapStub.instances.push(this);
    }
  }
  return { ThreeWorldMap };
});

import { MapScreen } from '../src/screens/MapScreen';
import { unnamedControls } from './accessibleNames';

type StubMap = {
  tap: (info: TileClickInfo) => void;
  viewed: string | null;
  drawnMapId: string;
  bakes: number;
  isFollowing: boolean;
  setViewedMap: ReturnType<typeof vi.fn>;
  focusOn: ReturnType<typeof vi.fn>;
};

const room = (id: string, mapId: string, col: number, extra: Record<string, unknown> = {}) =>
  ({ id, mapId, col, row: 0, type: 'plains', zone: `${mapId}-zone`, zoneName: `${mapId} zone`, name: `Room ${id}`, ...extra });

/** Two maps the player knows, joined by one door, and one they have never set foot on. */
const WORLD = {
  startTile: { col: 0, row: 0 },
  maps: [
    { id: 'vale', name: 'Vale', startTile: { col: 0, row: 0 } },
    { id: 'grotto', name: 'Grotto', startTile: { col: 0, row: 0 } },
    { id: 'peak', name: 'Peak', startTile: { col: 0, row: 0 } },
  ],
  tiles: [
    room('v0', 'vale', 0),
    room('v1', 'vale', 1),
    room('v2', 'vale', 2, { transitions: [{ mapId: 'grotto', tileId: 'g0' }] }),
    room('g0', 'grotto', 0),
    room('g1', 'grotto', 1),
    room('g2', 'grotto', 2),
    room('p0', 'peak', 0),
  ],
  tileTypes: { plains: { id: 'plains', name: 'Plains', icon: '', color: '#00ff00', traversable: true } },
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function loadCache(world: unknown = WORLD): Promise<WorldCache> {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world' ? world : {})));
  const cache = new WorldCache();
  await cache.loadWorld();
  return cache;
}

function partyState(overrides: Partial<ServerStateMessage> = {}): ServerStateMessage {
  return {
    type: 'state',
    username: 'me',
    currentMapId: 'vale',
    party: { col: 0, row: 0, state: 'idle', path: [] },
    battle: { state: 'battle', visual: 'fighting', duration: 0 },
    unlocked: ['v0', 'v1', 'v2', 'g0', 'g1'],
    otherPlayers: [],
    social: null,
    character: { level: 3, equipment: {} },
    zoneName: 'vale zone',
    ...overrides,
  } as unknown as ServerStateMessage;
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const tick = async () => { for (let i = 0; i < 5; i++) await flush(); };

interface Mounted {
  screen: MapScreen;
  gameClient: GameClient & { sendMoveTo: ReturnType<typeof vi.fn>; requestForecast: ReturnType<typeof vi.fn>; sendHarvest: ReturnType<typeof vi.fn> };
  cache: WorldCache;
  map: StubMap;
  push: (state: ServerStateMessage) => void;
  confirmRoute: (msg: ServerRouteConfirmMessage) => void;
  moveBlocked: (msg: ServerMoveBlockedMessage) => void;
  serverError: (message: string, code?: string) => void;
}

async function mount(state = partyState(), beforeMapBuilt?: (screen: MapScreen) => void): Promise<Mounted> {
  document.body.innerHTML = '<div id="map-screen"></div><div id="game-container"></div>';
  const cache = await loadCache();
  mapStub.tileInfo = (mapId, col, row, shown) => {
    const def = cache.getTileOn(mapId, col, row);
    if (!def) return null;
    const s = shown as ServerStateMessage | null;
    const unlocked = s?.unlocked?.includes(def.id) ?? false;
    return {
      mapId, tileId: def.id, col, row, tileType: 'Plains', zoneName: def.zoneName ?? '', roomName: unlocked ? def.name : 'Unexplored Room',
      zoneId: def.zone, isTraversable: true, isUnlocked: unlocked, isSameZone: false,
      isCurrentTile: !!s && s.currentMapId === mapId && s.party.col === col && s.party.row === row,
      playersHere: [], partyMemberUsernames: [],
    } satisfies TileClickInfo;
  };
  const stateListeners: ((s: ServerStateMessage) => void)[] = [];
  let routeConfirm: (msg: ServerRouteConfirmMessage) => void = () => {};
  let moveBlocked: (msg: ServerMoveBlockedMessage) => void = () => {};
  let serverError: (message: string, code?: string) => void = () => {};
  const gameClient = {
    lastState: state,
    lastStateAt: 0,
    isInitialState: false,
    onMoveBlocked: (l: (msg: ServerMoveBlockedMessage) => void) => { moveBlocked = l; return () => {}; },
    onRouteConfirm: (l: (msg: ServerRouteConfirmMessage) => void) => { routeConfirm = l; return () => {}; },
    onLockInfo: () => () => {},
    onConnection: () => () => {},
    onChat: () => () => {},
    onServerError: (l: (message: string, code?: string) => void) => { const before = serverError; serverError = (...args) => { before(...args); l(...args); }; return () => {}; },
    onForecast: () => () => {},
    subscribe: vi.fn((l: (s: ServerStateMessage) => void) => { stateListeners.push(l); return () => {}; }),
    sendMoveTo: vi.fn(() => true),
    sendEnterTransition: vi.fn(() => true),
    sendStopTravel: vi.fn(() => true),
    sendInspectLock: vi.fn(() => true),
    lastCodex: null,
    onCodex: () => () => {},
    requestCodex: vi.fn(() => null),
    requestForecast: vi.fn(() => null),
    sendUseWaypoint: vi.fn(() => true),
    sendBindTown: vi.fn(() => true),
    sendHarvest: vi.fn(() => true),
    sendChallengeBoss: vi.fn(() => true),
    peekForecast: () => null,
  } as unknown as Mounted['gameClient'];
  const screen = new MapScreen('map-screen', gameClient, cache);
  screen.onActivate();
  beforeMapBuilt?.(screen);
  await tick();
  const map = mapStub.instances[mapStub.instances.length - 1] as StubMap;
  const push = (next: ServerStateMessage) => {
    (gameClient as unknown as { lastState: ServerStateMessage }).lastState = next;
    for (const l of stateListeners) l(next);
  };
  return { screen, gameClient, cache, map, push, confirmRoute: msg => routeConfirm(msg), moveBlocked: msg => moveBlocked(msg), serverError: (message, code) => serverError(message, code) };
}

const banner = () => document.querySelector<HTMLElement>('.map-view-banner');
const viewing = () => !!banner() && !banner()!.hidden && document.getElementById('map-screen')!.dataset.viewing === '1';
const sheetOpen = () => !document.querySelector<HTMLElement>('.room-sheet')!.hidden;
const toast = () => document.querySelector('#map-screen .map-toast')?.textContent;
const tapRoom = (m: Mounted, col: number) => m.map.tap((m.map as unknown as { getTileInfo: (c: number, r: number) => TileClickInfo }).getTileInfo(col, 0));

async function openMaps(): Promise<HTMLElement[]> {
  document.querySelector<HTMLElement>('.map-maps-btn')!.click();
  await vi.waitFor(() => { if (!document.querySelector('.map-list-item')) throw new Error('no list yet'); });
  return [...document.querySelectorAll<HTMLElement>('.map-list-item')];
}

async function viewGrotto(_m: Mounted): Promise<void> {
  (await openMaps()).find(item => item.dataset.mapId === 'grotto')!.click();
  await tick();
}

describe('The room cursor while the map or the party changes', () => {
  beforeEach(() => { mapStub.instances.length = 0; });
  afterEach(() => {
    dismissMapToast();
    while (dismissTop()) { /* drain */ }
    vi.unstubAllGlobals();
  });

  type CursorMap = StubMap & Record<'setCursor' | 'keepRoomInView' | 'getTileInfo', ReturnType<typeof vi.fn>>;
  const container = () => document.getElementById('game-container')!;
  const spoken = () => document.querySelector('.map-spoken')!.textContent;
  const press = (key: string) => container().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const outlined = (m: Mounted) => (m.map as CursorMap).setCursor.mock.lastCall![0] as { col: number } | null;
  const at = (col: number, extra: Partial<ServerStateMessage> = {}) => partyState({ party: { col, row: 0, state: 'idle', path: [] } as never, ...extra });

  it('starts again on the new map when the party goes through a door', async () => {
    const m = await mount();
    container().focus();
    press('ArrowRight');
    expect(spoken()).toBe('vale 1');
    m.push(at(1, { currentMapId: 'grotto' }));
    expect(outlined(m)!.col).toBe(1);
    expect(spoken()).toBe('grotto 1, you are here');
  });

  it('is on the room a viewed map opens at, and back on the party after Escape', async () => {
    const m = await mount(at(1));
    container().focus();
    press('ArrowRight');
    m.screen.focusRoom('g1');
    container().focus();
    expect(spoken()).toBe('grotto 1');
    dismissTop();
    container().focus();
    dismissTop();
    expect(m.map.drawnMapId).toBe('vale');
    expect(outlined(m)!.col).toBe(1);
    expect(spoken()).toBe('vale 1, you are here');
  });

  it('goes back to the party when its room is taken out of the world', async () => {
    const m = await mount();
    container().focus();
    press('ArrowRight');
    const real = mapStub.tileInfo!;
    mapStub.tileInfo = (mapId, col, row, state) => (col === 1 ? null : real(mapId, col, row, state));
    m.screen.refreshWorld();
    expect(outlined(m)!.col).toBe(0);
    expect(spoken()).toBe('vale 0, you are here');
  });

  it('follows the party until the player moves it, and never moves the view on focus alone', async () => {
    const m = await mount();
    container().focus();
    press('Home');
    container().blur();
    m.push(at(2));
    container().focus();
    expect(spoken()).toBe('vale 2, you are here');
    m.push(at(1));
    expect(spoken()).toBe('vale 1, you are here');
    expect((m.map as CursorMap).keepRoomInView).not.toHaveBeenCalled();
    press('ArrowRight');
    expect((m.map as CursorMap).keepRoomInView).toHaveBeenCalledOnce();
  });

  it('speaks again when the party leaves or finds its room, and not for anything else', async () => {
    const m = await mount(at(0, { unlocked: ['v0'] }));
    container().focus();
    press('ArrowRight');
    const status = document.querySelector('.map-spoken')!;
    status.textContent = '';
    m.push(at(0, { unlocked: ['v0'], otherPlayers: [{ username: 'x', col: 1, row: 0 }] as never }));
    expect(spoken()).toBe('');
    m.push(at(0, { unlocked: ['v0', 'v1'] }));
    expect(spoken()).toBe('vale 1');
    m.push(at(1));
    expect(spoken()).toBe('vale 1, you are here');
  });

  it('speaks again when a guild room it has found changes hands or is attacked', async () => {
    const held = (name: string, contested?: true) => at(0, { unlocked: ['v0', 'v1'], guildWarRooms: [{ roomId: 'v1', owner: { guildId: name, name }, contested }] });
    const m = await mount(held('Owls'));
    container().focus();
    press('ArrowRight');
    const status = document.querySelector('.map-spoken')!;
    for (const [push, says] of [[held('Owls'), ''], [held('Owls', true), 'vale 1'], [held('Lanterns'), 'vale 1']] as const) {
      status.textContent = '';
      m.push(push);
      expect(spoken()).toBe(says);
    }
  });

  it('is on the room last picked by search, tracker or tap', async () => {
    const m = await mount();
    m.screen.focusRoom('v2');
    container().focus();
    expect(spoken()).toBe('vale 2');
    press('Enter');
    expect(document.activeElement).toBe(document.querySelector('.room-sheet'));
    container().blur();
    tapRoom(m, 1);
    container().focus();
    expect(spoken()).toBe('vale 1');
    container().blur();
    tapRoom(m, 0);
    container().focus();
    expect(spoken()).toBe('vale 0, you are here');
  });

  it('shows once the map has loaded if the map already has focus, and not after a press', async () => {
    const m = await mount(partyState(), () => { container().focus(); expect(spoken()).toBe(''); });
    expect(spoken()).toBe('vale 0, you are here');
    container().dispatchEvent(new Event('pointerdown'));
    m.push(at(2));
    expect(outlined(m)).toBeNull();
  });
});

describe('Looking at another map', () => {
  beforeEach(() => { mapStub.instances.length = 0; });
  afterEach(() => {
    dismissMapToast();
    while (dismissTop()) { /* drain */ }
    vi.unstubAllGlobals();
  });

  it('lists the party\'s map first, then only maps with a found room, each with how much is found', async () => {
    await mount();
    const items = await openMaps();
    expect(items.map(item => item.dataset.mapId)).toEqual(['vale', 'grotto']);
    expect(items[0].textContent).toContain('Your party is here');
    expect(items[0].querySelector('.map-list-count')!.textContent).toBe('3 of 3 rooms');
    expect(items[1].querySelector('.map-list-count')!.textContent).toBe('2 of 3 rooms');
    expect(document.querySelector('.map-list-modal')!.getAttribute('aria-label')).toBe('Maps');
  });

  it('shows the picked map with a banner back to the party, centred on its found rooms', async () => {
    const m = await mount();
    await viewGrotto(m);
    expect(m.map.drawnMapId).toBe('grotto');
    expect(viewing()).toBe(true);
    expect(banner()!.querySelector('.map-view-name')!.textContent).toBe('Grotto');
    expect(m.map.focusOn).toHaveBeenLastCalledWith(0, 0);
    expect(document.querySelector('.map-list-modal')).toBeNull();

    banner()!.querySelector<HTMLElement>('.map-view-name')!.click();
    await vi.waitFor(() => { if (!document.querySelector('.map-list-modal')) throw new Error('no list yet'); });
    expect(document.querySelector('.map-list-item[aria-current="true"]')!.getAttribute('data-map-id')).toBe('grotto');
  });

  it('sends Go off the party\'s map by room id alone, and on it with the room\'s place too', async () => {
    const m = await mount();
    tapRoom(m, 1);
    tapRoom(m, 1);
    expect(m.gameClient.sendMoveTo).toHaveBeenLastCalledWith('v1', { col: 1, row: 0 });

    await viewGrotto(m);
    tapRoom(m, 1);
    tapRoom(m, 1);
    expect(m.gameClient.sendMoveTo).toHaveBeenLastCalledWith('g1', undefined);
    expect(viewing()).toBe(true);
  });

  it('points the edge arrow at the main-story room only on the map drawn, and a tap there shows it', async () => {
    const goal = (tileId: string) => partyState({
      activeQuests: [{ questId: 'm1', status: 'accepted', progress: [0], acceptedAt: '' }],
      questDefinitions: { m1: { id: 'm1', name: 'Progress: Find It', description: '', scope: 'solo', rewards: [], objectives: [{ kind: 'visit', tileId }] } },
      questGuide: { steps: [{ questId: 'm1', name: 'Progress: Find It', status: 'active' }], mainQuestIds: ['m1'] },
      questResolutions: { monsters: {}, items: {}, tiles: {} },
    } as Partial<ServerStateMessage>);
    const m = await mount(goal('g2'));
    const tracked = (m.map as unknown as { setTrackedRoom: ReturnType<typeof vi.fn> }).setTrackedRoom;
    expect(tracked).toHaveBeenLastCalledWith(null);

    await viewGrotto(m);
    expect(tracked).toHaveBeenLastCalledWith('g2');
    (m.map as unknown as { trackedClick: (tileId: string) => void }).trackedClick('g2');
    expect(m.map.focusOn).toHaveBeenLastCalledWith(2, 0);
    expect(m.map.drawnMapId).toBe('grotto');
    expect(sheetOpen()).toBe(true);

    m.push(goal('v2'));
    expect(tracked).toHaveBeenLastCalledWith(null);
    document.querySelector<HTMLElement>('.map-view-back')!.click();
    expect(tracked).toHaveBeenLastCalledWith('v2');
  });

  it('keeps the edge arrow clear of the view banner', async () => {
    const m = await mount();
    await viewGrotto(m);
    const avoided = (m.map as unknown as { avoidWithEdgeArrow: ReturnType<typeof vi.fn> }).avoidWithEdgeArrow.mock.calls
      .map(([el]) => (el as HTMLElement).className);
    expect(avoided.filter(name => name === 'map-view-banner')).toHaveLength(1);
    document.querySelector<HTMLElement>('.map-view-back')!.click();
    await viewGrotto(m);
    expect((m.map as unknown as { avoidWithEdgeArrow: ReturnType<typeof vi.fn> }).avoidWithEdgeArrow.mock.calls
      .filter(([el]) => (el as HTMLElement).className === 'map-view-banner')).toHaveLength(1);
  });

  it('asks for no forecast off the party\'s map', async () => {
    const m = await mount();
    await viewGrotto(m);
    tapRoom(m, 1);
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(document.querySelector<HTMLElement>('.room-sheet-forecast')!.hidden).toBe(true);
    expect(m.gameClient.requestForecast).not.toHaveBeenCalled();
  });

  it('closes an open sheet on Back first, then the view', async () => {
    const m = await mount();
    await viewGrotto(m);
    tapRoom(m, 1);
    expect(sheetOpen()).toBe(true);

    dismissTop();
    expect(sheetOpen()).toBe(false);
    expect(viewing()).toBe(true);

    dismissTop();
    expect(viewing()).toBe(false);
    expect(m.map.drawnMapId).toBe('vale');
    expect(m.map.setViewedMap).toHaveBeenLastCalledWith(null);
  });

  it.each([
    ['Home', (m: Mounted) => {
      document.getElementById('game-container')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      return m;
    }],
    ['the recentre button', (m: Mounted) => { document.querySelector<HTMLElement>('.map-recenter')!.click(); return m; }],
    ['a second tap on the Map tab', (m: Mounted) => { m.screen.recenterOnPlayer(); return m; }],
    ['the banner', (m: Mounted) => { banner()!.querySelector<HTMLElement>('.map-view-back')!.click(); return m; }],
  ])('ends the view on %s', async (_name, act) => {
    const m = await mount();
    await viewGrotto(m);
    act(m);
    expect(viewing()).toBe(false);
    expect(m.map.drawnMapId).toBe('vale');
  });

  it('keeps the view across a tab switch, with no new bake', async () => {
    const m = await mount();
    await viewGrotto(m);
    const bakes = m.map.bakes;
    m.screen.onDeactivate();
    m.screen.onActivate();
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.map.bakes).toBe(bakes);
    expect(viewing()).toBe(true);

    dismissTop();
    expect(viewing()).toBe(false);
  });

  it('ends the view quietly when the party arrives on the viewed map', async () => {
    const m = await mount();
    await viewGrotto(m);
    const bakes = m.map.bakes;
    m.push(partyState({ currentMapId: 'grotto', party: { col: 0, row: 0, state: 'idle', path: [] } }));
    expect(viewing()).toBe(false);
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.map.bakes).toBe(bakes);
    expect(m.map.setViewedMap).toHaveBeenLastCalledWith(null);
  });

  it('keeps the old map in view when the party crosses while a sheet is open, and says where it went', async () => {
    const m = await mount();
    m.push(partyState());
    tapRoom(m, 1);
    m.push(partyState({ currentMapId: 'grotto' }));
    expect(m.map.drawnMapId).toBe('vale');
    expect(sheetOpen()).toBe(true);
    expect(viewing()).toBe(true);
    expect(toast()).toBe('Your party traveled to Grotto.');
  });

  it('follows the party across when the player is just watching it', async () => {
    const m = await mount();
    m.push(partyState());
    m.push(partyState({ currentMapId: 'grotto' }));
    expect(m.map.drawnMapId).toBe('grotto');
    expect(viewing()).toBe(false);
  });

  it('ends the view when the viewed map is removed', async () => {
    const m = await mount();
    await viewGrotto(m);
    const world = { ...WORLD, maps: WORLD.maps.filter(map => map.id !== 'grotto'), tiles: WORLD.tiles.filter(t => t.mapId !== 'grotto') };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world' ? world : {})));
    await m.cache.loadWorld();
    m.screen.refreshWorld();
    expect(viewing()).toBe(false);
    expect(m.map.drawnMapId).toBe('vale');
  });

  it('closes a sheet on the viewed map when a world reload removes that map', async () => {
    const m = await mount();
    await viewGrotto(m);
    tapRoom(m, 1);
    expect(sheetOpen()).toBe(true);

    const world = { ...WORLD, maps: WORLD.maps.filter(map => map.id !== 'grotto'), tiles: WORLD.tiles.filter(t => t.mapId !== 'grotto') };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url === '/api/world' ? world : {})));
    await m.cache.loadWorld();
    m.screen.refreshWorld();
    expect(sheetOpen()).toBe(false);
  });

  it('takes the camera back to the party when the party\'s own map is picked', async () => {
    const m = await mount();
    m.map.focusOn(2, 0);
    (await openMaps()).find(item => item.dataset.mapId === 'vale')!.click();
    await tick();
    expect((m.map as unknown as { recenterOnPlayer: ReturnType<typeof vi.fn> }).recenterOnPlayer).toHaveBeenCalled();
    expect(m.map.isFollowing).toBe(true);
    expect(viewing()).toBe(false);
  });

  it('opens a room on another visited map from focusRoom, and refuses one on a map never visited', async () => {
    const m = await mount();
    m.screen.focusRoom('g1');
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.map.focusOn).toHaveBeenLastCalledWith(1, 0);
    expect(sheetOpen()).toBe(true);

    m.screen.focusRoom('p0');
    expect(toast()).toBe("You haven't visited that map yet.");
    expect(m.map.drawnMapId).toBe('grotto');

    m.screen.focusRoom('v1');
    expect(m.map.drawnMapId).toBe('vale');
    expect(viewing()).toBe(false);
  });

  it('asks before a route the server warns about, and Go sends it again accepted', async () => {
    const m = await mount();
    m.confirmRoute({
      type: 'route_confirm',
      tileId: 'g1',
      warnings: [{ kind: 'hires_leave', names: ['Brin', 'Ode'], mapName: 'Vale' }, { kind: 'no_way_back' }],
    });
    expect(document.querySelector('.confirm-title')!.textContent).toBe('Set off?');
    expect(document.querySelector('.confirm-body')!.textContent)
      .toBe('Your hired fighters (Brin, Ode) stay behind when your party leaves Vale. Your party knows no way back from there.');
    expect(document.querySelector('.confirm-ok')!.textContent).toBe('Go');
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await tick();
    expect(m.gameClient.sendMoveTo).toHaveBeenCalledWith('g1', undefined, ['hires_leave', 'no_way_back']);
  });

  it('sends nothing when the route is called off', async () => {
    const m = await mount();
    m.confirmRoute({ type: 'route_confirm', tileId: 'v1', warnings: [{ kind: 'no_way_back' }] });
    document.querySelector<HTMLElement>('.confirm-cancel')!.click();
    await tick();
    expect(m.gameClient.sendMoveTo).not.toHaveBeenCalled();
  });
});

describe('Go to a room by id', () => {
  beforeEach(() => { mapStub.instances.length = 0; });
  afterEach(() => {
    dismissMapToast();
    while (dismissTop()) { /* drain */ }
    vi.unstubAllGlobals();
  });

  it('opens the room\'s sheet and sends Go from it, as two taps would', async () => {
    const m = await mount();
    m.screen.goToRoomById('v2');
    expect(m.gameClient.sendMoveTo).toHaveBeenCalledWith('v2', { col: 2, row: 0 });
    expect(sheetOpen()).toBe(true);
    expect(document.querySelector('.room-sheet-go')!.textContent).toBe('Setting off…');
  });

  it('opens another visited map first, and goes by room id alone there', async () => {
    const m = await mount();
    m.screen.goToRoomById('g1');
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.gameClient.sendMoveTo).toHaveBeenCalledWith('g1', undefined);
    expect(document.querySelector('.room-sheet-name')!.textContent).toBe('Room g1');
  });

  it('shows the party\'s own room instead of moving', async () => {
    const m = await mount();
    m.screen.goToRoomById('v0');
    expect(m.gameClient.sendMoveTo).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>('.room-view-overlay')!.style.display).toBe('flex');
  });

  it('says so when the room is gone', async () => {
    const m = await mount();
    m.screen.goToRoomById('nowhere');
    expect(toast()).toBe('That room is gone.');
    expect(m.gameClient.sendMoveTo).not.toHaveBeenCalled();
  });

  it('waits for the map on the first visit, then shows the room and presses Go', async () => {
    const m = await mount(partyState(), screen => screen.goToRoomById('g1'));
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.map.bakes).toBe(1);
    expect(m.gameClient.sendMoveTo).toHaveBeenCalledWith('g1', undefined);
    expect(document.querySelector('.room-sheet-go')!.textContent).toBe('Setting off…');
  });

  it('drops a waiting Go when the player leaves the Map before it is built', async () => {
    const m = await mount(partyState(), screen => {
      screen.goToRoomById('v2');
      screen.onDeactivate();
    });
    m.screen.onActivate();
    await tick();
    expect(m.gameClient.sendMoveTo).not.toHaveBeenCalled();
    expect(sheetOpen()).toBe(true);
  });

  it('lets a later focus on the first visit replace a waiting Go', async () => {
    const m = await mount(partyState(), screen => {
      screen.goToRoomById('v2');
      screen.focusRoom('v2');
    });
    expect(sheetOpen()).toBe(true);
    expect(m.gameClient.sendMoveTo).not.toHaveBeenCalled();
  });
});

describe('The lock card\'s next step', () => {
  beforeEach(() => { mapStub.instances.length = 0; });
  afterEach(() => {
    dismissMapToast();
    while (dismissTop()) { /* drain */ }
    vi.unstubAllGlobals();
  });

  /** Go to v1 is refused by a quest whose giver stands in g1, on the other map. */
  async function refused(): Promise<Mounted> {
    const m = await mount();
    tapRoom(m, 1);
    tapRoom(m, 1);
    const lock: RoomLockInfo = {
      roomId: 'v1',
      requirements: [{
        kind: 'quest',
        questId: 'q_gate',
        questName: 'Mend the Bridge',
        members: [{
          username: 'me',
          met: false,
          nextStep: {
            questId: 'q_first',
            questName: 'Find the Ferryman',
            state: 'available',
            remaining: 2,
            giver: { npcName: 'Old Wren', roomId: 'g1', mapId: 'grotto', mapName: 'Grotto', roomName: 'Room g1' },
          },
        }],
      }],
    };
    m.moveBlocked({ type: 'move_blocked', requirement: 'quest', reason: '"Mend the Bridge" must be completed to enter this room.', missingPlayers: ['me'], lock });
    return m;
  }

  it('names the next step and where it is given', async () => {
    await refused();
    expect(document.querySelector('.lock-card-need-text')!.textContent).toBe('You need to complete "Mend the Bridge"');
    expect(document.querySelector('.lock-card-step-line')!.textContent).toBe('Your next step: Find the Ferryman · Old Wren, Room g1, Grotto');
    expect([...document.querySelectorAll('.lock-card-step-note')].map(n => n.textContent)).toEqual(['2 quests to go']);
  });

  it('walks there across maps: the giver\'s map opens with its room\'s sheet setting off, by room id alone', async () => {
    const m = await refused();
    m.gameClient.sendMoveTo.mockClear();
    document.querySelector<HTMLElement>('[data-lock-action="walk"]')!.click();
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.gameClient.sendMoveTo).toHaveBeenCalledWith('g1', undefined);
    expect(sheetOpen()).toBe(true);
    expect(document.querySelector('.room-sheet-name')!.textContent).toBe('Room g1');
    expect(document.querySelector('.room-sheet-go')!.textContent).toBe('Setting off…');
  });

  it('shows the giver\'s room on the map without moving', async () => {
    const m = await refused();
    m.gameClient.sendMoveTo.mockClear();
    document.querySelector<HTMLElement>('[data-lock-action="show"]')!.click();
    expect(m.map.drawnMapId).toBe('grotto');
    expect(m.map.focusOn).toHaveBeenLastCalledWith(1, 0);
    expect(sheetOpen()).toBe(true);
    expect(m.gameClient.sendMoveTo).not.toHaveBeenCalled();
  });
});

describe('traveling by waypoint', () => {
  beforeAll(async () => { await import('../src/ui/WaypointList'); }, 30_000);

  async function atWaypoint(cost: number) {
    const state = partyState({ waypoints: [{ roomId: 'g0', cost }], character: { level: 3, equipment: {}, gold: 100 } as never });
    const m = await mount(state);
    (m.screen as unknown as { runAction(a: unknown): void }).runAction({ kind: 'waypoint', icon: '', name: 'Waypoint', targetId: '' });
    await vi.waitFor(() => { if (!document.querySelector('.waypoint-item')) throw new Error('no list yet'); });
    document.querySelector<HTMLElement>('.waypoint-item')!.click();
    await tick();
    return (m.gameClient as unknown as { sendUseWaypoint: ReturnType<typeof vi.fn> }).sendUseWaypoint;
  }

  it('sends a free trip at once', async () => {
    expect(await atWaypoint(0)).toHaveBeenCalledWith('g0');
  });

  it('asks before spending gold', async () => {
    const send = await atWaypoint(40);
    expect(send).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('You pay 40 gold for the whole party.');
    [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Travel')!.click();
    await tick();
    expect(send).toHaveBeenCalledWith('g0');
  });
});

describe('staying at an inn', () => {
  it('offers to stay, has no button for the inn itself yet, and says where returning leads now', async () => {
    const at = (boundRoomId: string) => partyState({ character: { level: 3, equipment: {}, gold: 0, boundRoomId } as never });
    const m = await mount(at('elsewhere'));
    const here = m.cache.getTileOn(m.gameClient.lastState!.currentMapId, m.gameClient.lastState!.party.col, m.gameClient.lastState!.party.row)!;
    here.inn = { open: true, name: 'The Lantern' };
    const screen = m.screen as unknown as { runAction(a: unknown): void; currentRoomActions(s: ServerStateMessage): { kind: string }[] };
    expect(screen.currentRoomActions(m.gameClient.lastState!).map(({ kind }) => kind)).not.toContain('inn');
    screen.runAction({ kind: 'bind', icon: '', name: 'The Lantern', targetId: here.id });
    expect((m.gameClient as unknown as { sendBindTown: ReturnType<typeof vi.fn> }).sendBindTown).toHaveBeenCalled();
    m.push(at(here.id));
    expect(toast()).toBe('Return to town and town portals now bring you to The Lantern.');
  });
});

describe('map search', () => {
  beforeAll(async () => { await import('../src/ui/MapSearch'); }, 30_000);

  async function pick(query: string): Promise<void> {
    document.querySelector<HTMLElement>('.map-search-btn')!.click();
    await vi.waitFor(() => { if (!document.querySelector('.map-search-input')) throw new Error('no search yet'); });
    const input = document.querySelector<HTMLInputElement>('.map-search-input')!;
    input.value = query;
    input.dispatchEvent(new Event('input'));
    document.querySelector<HTMLElement>('.map-search-item')!.click();
    await tick();
  }

  it('shows a room on the party\'s map together with the party', async () => {
    const m = await mount();
    await pick('room v2');
    expect((m.map as unknown as { focusWithParty: ReturnType<typeof vi.fn> }).focusWithParty).toHaveBeenCalledWith(2, 0, expect.anything());
    expect(sheetOpen()).toBe(true);
  });

  it('opens another map for a room found there', async () => {
    const m = await mount();
    await pick('room g1');
    expect(viewing()).toBe(true);
    expect((m.map as unknown as { focusWithParty: ReturnType<typeof vi.fn> }).focusWithParty).not.toHaveBeenCalled();
  });
});

describe('view banner and Maps list layout', () => {
  const css = readFileSync(resolve(__dirname, '../src/styles/map.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));

  it('centres in the part of the map the sheet leaves, so the sheet never covers the map name', () => {
    const rule = rules.find(r => r.selector.includes('[data-sheet="side"]') && r.selector.includes('.map-view-banner'));
    expect(rule?.body).toMatch(/left:\s*calc\(\(100% - 320px\) \/ 2\)/);
    expect(rule?.body).toMatch(/max-width:\s*calc\(100% - 344px\)/);
  });

  it('keeps the Maps list off the sheet\'s edges, like the other sheets', () => {
    const rule = rules.find(r => r.selector === '.map-list-body');
    expect(rule?.body).toMatch(/padding:\s*\d+px/);
  });
});

describe('Map screen for screen readers', () => {
  it('names every control, the map and the list of maps', async () => {
    await mount();
    await openMaps();
    expect(document.querySelectorAll('button').length).toBeGreaterThan(3);
    expect(document.getElementById('game-container')!.getAttribute('role')).toBe('application');
    expect(unnamedControls()).toEqual([]);
    while (dismissTop()) { /* drain */ }
  });
});

describe('The world view', () => {
  const view = () => document.querySelector<HTMLElement>('.world-view');
  const isOpen = () => !!view() && !view()!.hidden;
  const lands = () => [...document.querySelectorAll<HTMLElement>('.world-land-btn')];
  const zoomPast = async (m: Mounted) => {
    (m.map as unknown as { zoomPastEnd: () => void }).zoomPastEnd();
    await vi.waitFor(() => { if (!isOpen()) throw new Error('not open yet'); });
  };
  const oneMap = { ...WORLD, maps: [WORLD.maps[0]], tiles: WORLD.tiles.slice(0, 2) };

  beforeEach(() => { mapStub.instances.length = 0; });
  afterEach(() => {
    while (dismissTop()) { /* drain */ }
    vi.unstubAllGlobals();
  });

  it('opens when the map is zoomed out past its end, with only the maps the player has found', async () => {
    const m = await mount();
    await zoomPast(m);
    expect(lands().map(l => l.dataset.mapId).sort()).toEqual(['grotto', 'vale']);
    expect(view()!.innerHTML).not.toMatch(/peak/i);
    expect(lands().find(l => l.dataset.mapId === 'grotto')!.textContent).toContain('2 of 3 rooms');
    expect(view()!.querySelector('[aria-current]')!.textContent).toContain('Your party is here');
    expect(unnamedControls(view()!)).toEqual([]);
  });

  it('opens from the Maps list', async () => {
    await mount();
    await openMaps();
    document.querySelector<HTMLElement>('.map-list-world')!.click();
    await vi.waitFor(() => { if (!isOpen()) throw new Error('not open yet'); });
    expect(document.querySelector('.map-list-modal')).toBeNull();
  });

  it('shows the map that is tapped', async () => {
    const m = await mount();
    await zoomPast(m);
    lands().find(l => l.dataset.mapId === 'grotto')!.click();
    expect(isOpen()).toBe(false);
    expect(m.map.drawnMapId).toBe('grotto');
  });

  it('closes on Back, on zooming in and when the player leaves the map', async () => {
    const m = await mount();
    await zoomPast(m);
    dismissTop();
    expect(isOpen()).toBe(false);
    await zoomPast(m);
    view()!.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    expect(isOpen()).toBe(false);
    await zoomPast(m);
    m.screen.onDeactivate();
    expect(isOpen()).toBe(false);
  });

  it('keeps the rest of a trackpad pinch from zooming the page, and leaves scrolling alone', async () => {
    const m = await mount();
    await zoomPast(m);
    const wheel = (ctrlKey: boolean) => {
      const event = new WheelEvent('wheel', { deltaY: 10, cancelable: true });
      Object.defineProperty(event, 'ctrlKey', { value: ctrlKey });
      view()!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel(true)).toBe(true);
    expect(wheel(false)).toBe(false);
    expect(isOpen()).toBe(true);
  });

  it('adds a map as soon as its first room is found', async () => {
    const m = await mount();
    await zoomPast(m);
    m.push(partyState({ unlocked: ['v0', 'p0'] }));
    expect(lands().map(l => l.dataset.mapId).sort()).toEqual(['peak', 'vale']);
  });

  it('a world with one map has no world view and nothing in the Maps list for it', async () => {
    const m = await mount();
    vi.spyOn(m.cache, 'roomsFoundByMap').mockReturnValue(new Map([['vale', { name: 'Vale', found: 2, total: 2 }]]));
    (m.map as unknown as { zoomPastEnd: () => void }).zoomPastEnd();
    await tick();
    expect(view()).toBeNull();
    await openMaps();
    expect(document.querySelector('.map-list-world')).toBeNull();
    expect((await loadCache(oneMap)).roomsFoundByMap([]).size).toBe(1);
  });
});

describe('a timed boss', () => {
  const boss = (tileId: string, changes = {}) => ({ id: 'warden', name: 'Warden', description: 'x', tileId, roomName: 'x', startsAt: Date.now() - 1, endsAt: Date.now() + 24 * 60_000, ...changes });
  const card = () => document.querySelector<HTMLElement>('.room-view-boss')!;
  const notice = () => document.querySelector('.room-view-notice')?.textContent;
  const send = (m: Mounted) => (m.gameClient as unknown as { sendChallengeBoss: ReturnType<typeof vi.fn> }).sendChallengeBoss;

  it('is fought again from the card of the party\'s room, which the bar opens', async () => {
    const lost = boss('v0', { stoodDown: true });
    const m = await mount(partyState({ bosses: [lost] }), screen => screen.openRoom('v0'));
    expect(card().hidden).toBe(false);
    card().querySelector<HTMLElement>('.boss-card-retry')!.click();
    expect(send(m)).toHaveBeenCalledTimes(1);
    m.push(partyState({ bosses: [lost] }));
    expect(toast()).toBeUndefined();
    m.push(partyState({ bosses: [{ ...lost, stoodDown: undefined }] }));
    expect(notice()).toBe('Your party fights 👹 Warden next.');
    expect(toast()).toBeUndefined();
    expect(card().querySelector('.boss-card-retry')).toBeNull();
    m.push(partyState());
    expect(card().hidden).toBe(true);
    m.screen.onDeactivate();
  });

  it('says why it can\'t be fought again', async () => {
    const m = await mount(partyState({ bosses: [boss('v0', { stoodDown: true })] }));
    m.screen.openRoom('v0');
    card().querySelector<HTMLElement>('.boss-card-retry')!.click();
    m.serverError('No boss is up in this room.', 'boss_refused');
    expect(notice()).toBe('No boss is up in this room.');
    expect(toast()).toBeUndefined();
    dismissTop();
    m.serverError('No boss is up in this room.', 'boss_refused');
    expect(toast()).toBe('No boss is up in this room.');
    m.screen.onDeactivate();
  });

  it('is named in the sheet of a found room, never of an unfound one', async () => {
    const line = () => document.querySelector('.room-sheet-boss')?.textContent;
    const m = await mount(partyState({ bosses: [boss('v1')] }));
    m.screen.openRoom('v1');
    expect(line()).toBe('👹 Warden · 24 min left');
    expect(document.querySelector<HTMLElement>('.room-sheet-forecast')!.hidden).toBe(true);
    m.push(partyState({ bosses: [boss('v1', { paid: true })] }));
    expect(document.querySelector<HTMLElement>('.room-sheet-forecast')!.hidden).toBe(false);
    m.push(partyState({ bosses: [boss('v1')], unlocked: ['v0'] }));
    expect(line()).toBeUndefined();
    m.screen.onDeactivate();
  });
});

describe('harvesting in the party\'s room', () => {
  const at = (overrides: Partial<ServerStateMessage> = {}) => partyState({ harvest: { name: 'Iron vein', verb: 'Mine' }, combatLog: [{ id: 7, type: 'loot', text: 'Iron vein: 9 Old ore' }], ...overrides });
  const chip = () => document.querySelector<HTMLElement>('.room-status-chip')!;
  const later = (minutes: number) => ({ name: 'Iron vein', verb: 'Mine', readyAt: Date.now() + minutes * 60_000 });

  it('sends one order, then says what the journal says was found', async () => {
    const m = await mount(at());
    chip().click();
    chip().click();
    expect(m.gameClient.sendHarvest).toHaveBeenCalledTimes(1);
    m.push(at());
    expect(toast()).toBeUndefined();
    m.push(at({ harvest: later(42), combatLog: [{ id: 7, type: 'loot', text: 'Iron vein: 9 Old ore' }, { id: 8, type: 'loot', text: 'Iron vein: 2 Ore' }] }));
    expect(toast()).toBe('Iron vein: 2 Ore');
    expect(chip().title).toBe('Mine Iron vein · Ready in 42 min');
    chip().click();
    expect(toast()).toBe('Iron vein: ready in 42 min.');
    expect(m.gameClient.sendHarvest).toHaveBeenCalledTimes(1);
    m.screen.onDeactivate();
  });

  it('says when only part of it fitted, and not for a fight\'s full bags', async () => {
    const found = { id: 9, type: 'loot' as const, text: 'Iron vein: 1 Ore' };
    const full = (id: number) => ({ id, type: 'battle' as const, text: "Bags full: 3 items couldn't be carried. Sell some from the Hero screen." });
    const m = await mount(at());
    chip().click();
    m.push(at({ harvest: later(42), combatLog: [full(8), found, full(10)] }));
    expect(toast()).toBe("Iron vein: 1 Ore. The rest didn't fit in your bags.");
    m.push(at());
    chip().click();
    m.push(at({ harvest: later(42), combatLog: [full(10), { ...found, id: 11 }, { id: 12, type: 'battle', text: 'A fight' }, full(13)] }));
    expect(toast()).toBe('Iron vein: 1 Ore');
    m.screen.onDeactivate();
  });

  it('says so when nothing fitted, and shows a refusal', async () => {
    const m = await mount(at());
    chip().click();
    m.serverError('Your bags have no room for anything found here.', 'harvest_refused');
    expect(toast()).toBe('Your bags have no room for anything found here.');
    chip().click();
    expect(m.gameClient.sendHarvest).toHaveBeenCalledTimes(2);
    m.push(at({ harvest: later(42) }));
    expect(toast()).toBe('Iron vein: your bags had no room for what you found.');
    m.screen.onDeactivate();
  });

  it('counts down in the open room card without a push', async () => {
    const m = await mount(at({ harvest: later(2) }));
    tapRoom(m, 0);
    const button = () => document.querySelector<HTMLElement>('.room-view-action-harvest')!;
    expect(button().textContent).toContain('Ready in 2 min');
    vi.useFakeTimers({ now: Date.now() });
    m.push(at({ harvest: later(2) }));
    vi.advanceTimersByTime(60_000);
    expect(button().textContent).toContain('Ready in 1 min');
    expect(chip().title).toContain('Ready in 1 min');
    vi.advanceTimersByTime(60_000);
    expect(button().hasAttribute('aria-disabled')).toBe(false);
    m.screen.onDeactivate();
    vi.useRealTimers();
  });
});
