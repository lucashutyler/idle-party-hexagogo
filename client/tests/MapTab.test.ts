import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyWorldEdit, cubeToPixel, offsetToCube } from '@idle-party-rpg/shared';
import type { WorldData, WorldTileDefinition } from '@idle-party-rpg/shared';
import { MapTab } from '../src/admin/tabs/MapTab';
import type { AdminContext } from '../src/admin/AdminContext';
import type { ContentData } from '../src/admin/types';

const room = (id: string, col: number, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id, mapId: 'main', col, row: 0, type: 'plains', zone: 'meadow', name: `Room ${id}`, ...extra });

/** Where the start room at 0,0 is drawn: the middle of the canvas. */
const ORIGIN = 1000;

let server: WorldData;
let content: ContentData;
let versionId: string;
let readOnly: boolean;
let posts: { url: string; force: boolean }[];
let container: HTMLElement;
let tab: MapTab;
let ctx: AdminContext;
let confirmAnswer: boolean;
const confirmSpy = vi.fn<(message?: string) => boolean>();

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  confirmAnswer = true;
  confirmSpy.mockReset().mockImplementation(() => confirmAnswer);
  versionId = 'draft';
  readOnly = false;
  posts = [];
  server = {
    startTile: { col: 0, row: 0 },
    defaultMapId: 'main',
    maps: [{ id: 'main', name: 'Main', startTile: { col: 0, row: 0 } }],
    tiles: [room('a', 0), room('b', 1, { shopId: 'smith' }), room('c', 2), room('d', 3, { zone: 'woods' })],
  };
  content = {
    world: structuredClone(server),
    zones: { meadow: { id: 'meadow', displayName: 'Meadow <b>' }, woods: { id: 'woods', displayName: 'Woods' } },
    tileTypes: {
      plains: { id: 'plains', name: 'Plains', color: '#0f0', traversable: true },
      forest: { id: 'forest', name: 'Forest', color: '#080', traversable: true },
    },
    encounters: {}, shops: {}, npcs: {}, dungeons: {}, items: {}, quests: {}, homePlans: { loft: { id: 'loft', name: 'Loft' }, hut: { id: 'hut', name: 'Hut' } },
  } as unknown as ContentData;
  let ids = 1;
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(2 * ORIGIN);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(2 * ORIGIN);
  vi.stubGlobal('confirm', confirmSpy);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const { edit, force } = JSON.parse(String(init?.body));
    posts.push({ url, force });
    const outcome = applyWorldEdit(server, edit, { newId: () => `new-${ids++}`, force });
    const world = structuredClone(server);
    const [status, body] = outcome.ok
      ? [200, { world, applied: outcome.applied, skipped: outcome.skipped }]
      : 'conflicts' in outcome ? [409, { conflicts: outcome.conflicts, world }] : [400, { error: outcome.error }];
    return { ok: status === 200, status, json: async () => structuredClone(body) };
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  tab = new MapTab();
  ctx = {
    getDisplayContent: () => content,
    isReadOnly: () => readOnly,
    versionQueryParam: () => (readOnly ? '' : `?versionId=${versionId}`),
    rerenderTab: () => tab.render(container, ctx),
    patchVersionContent: (patch: Partial<ContentData>) => { content = { ...content, ...patch }; },
  } as unknown as AdminContext;
  tab.render(container, ctx);
});

afterEach(() => {
  tab.cleanup();
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const settle = () => vi.advanceTimersByTimeAsync(400);
const serverRoom = (id: string) => server.tiles.find(t => t.id === id);

function point(col: number, row = 0): { clientX: number; clientY: number } {
  const p = cubeToPixel(offsetToCube({ col, row }));
  return { clientX: p.x + ORIGIN, clientY: p.y + ORIGIN };
}

function drag(from: number, to: number, init: MouseEventInit = {}): void {
  const canvas = el('admin-map-canvas');
  canvas.dispatchEvent(new MouseEvent('mousedown', { ...point(from), ...init, bubbles: true }));
  if (to !== from) window.dispatchEvent(new MouseEvent('mousemove', { ...point(to), ...init }));
  window.dispatchEvent(new MouseEvent('mouseup', { ...point(to), ...init }));
  canvas.dispatchEvent(new MouseEvent('click', { ...point(to), ...init, bubbles: true }));
}
const click = (col: number, init: MouseEventInit = {}) => drag(col, col, init);
const key = (k: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ...init }));
const tool = (id: string) => container.querySelector<HTMLButtonElement>(`[data-map-tool="${id}"]`)!.click();

function choose(id: string, value: string): void {
  const select = el<HTMLSelectElement>(id);
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

function type(value: string): void {
  const input = el<HTMLInputElement>('sidebar-name');
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

describe('MapTab harvest', () => {
  const node = { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1, minQty: 1, maxQty: 1 }] };

  it('starts a room\'s own node from its type\'s, and saves each choice', async () => {
    content.tileTypes!.plains.harvest = node;
    click(1);
    expect(el('sidebar-harvest-mode').textContent).toContain('As the room type (Vein)');
    choose('sidebar-harvest-mode', 'own');
    await settle();
    expect(serverRoom('b')!.harvest).toEqual(node);
    const name = document.querySelector<HTMLInputElement>('#sidebar-harvest .hn-name')!;
    for (const [value, saved] of [['Deep vein', 'Deep vein'], ['', 'Deep vein'], ['Rich vein', 'Rich vein']]) {
      name.value = value;
      for (const item of document.querySelectorAll<HTMLSelectElement>('.hn-item')) item.value = 'ore';
      name.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      expect(serverRoom('b')!.harvest).toMatchObject({ name: saved });
    }
    choose('sidebar-harvest-mode', 'none');
    await settle();
    expect(serverRoom('b')!.harvest).toBe('none');
    expect(document.querySelector('.hn-name')).toBeNull();
    choose('sidebar-harvest-mode', '');
    await settle();
    expect(serverRoom('b')!.harvest).toBeUndefined();
  });

  it('keeps a room\'s node when something else is edited', async () => {
    server.tiles[1].harvest = node;
    content = { ...content, world: structuredClone(server) };
    tab.render(container, ctx);
    click(1);
    type('Forge');
    await settle();
    expect(serverRoom('b')).toMatchObject({ name: 'Forge', harvest: node });
  });
});

describe('MapTab undo and redo', () => {
  it('undoes and redoes a rename typed over several autosaves as one step', async () => {
    click(1);
    type('Forge');
    await settle();
    type('Forge Hall');
    await settle();
    expect(serverRoom('b')).toEqual(room('b', 1, { shopId: 'smith', name: 'Forge Hall' }));

    key('z', { ctrlKey: true });
    await settle();
    expect(serverRoom('b')!.name).toBe('Room b');
    expect(el<HTMLInputElement>('sidebar-name').value).toBe('Room b');
    expect(el<HTMLButtonElement>('map-undo').disabled).toBe(true);

    key('Z', { ctrlKey: true, shiftKey: true });
    await settle();
    expect(serverRoom('b')!.name).toBe('Forge Hall');
  });

  it('restores a deleted room under the same id', async () => {
    const before = structuredClone(serverRoom('b'));
    click(1);
    key('Delete');
    await settle();
    expect(serverRoom('b')).toBeUndefined();
    el('map-undo').click();
    await settle();
    expect(serverRoom('b')).toEqual(before);
  });

  it('saves what was typed when another room is clicked at once', async () => {
    click(1);
    type('Forge');
    click(2);
    await settle();
    expect(serverRoom('b')!.name).toBe('Forge');
    expect(serverRoom('c')!.name).toBe('Room c');
    expect(el<HTMLInputElement>('sidebar-name').value).toBe('Room c');
  });

  it('undoes an added room and a new start room', async () => {
    click(4);
    await settle();
    expect(server.tiles).toHaveLength(5);
    click(1);
    el('sidebar-set-start').click();
    await settle();
    expect(server.startTile).toEqual({ col: 1, row: 0 });
    el('map-undo').click();
    await settle();
    expect(server.startTile).toEqual({ col: 0, row: 0 });
    el('map-undo').click();
    await settle();
    expect(server.tiles).toHaveLength(4);
  });

  it('leaves Ctrl+Z to a focused text field', async () => {
    click(1);
    type('Forge');
    await settle();
    el('sidebar-name').focus();
    key('z', { ctrlKey: true });
    await settle();
    expect(serverRoom('b')!.name).toBe('Forge');
  });

  it('forgets its steps when another draft is chosen, and sends a waiting save to the old one', async () => {
    click(1);
    type('Forge');
    versionId = 'other';
    tab.render(container, ctx);
    await settle();
    expect(posts.map(p => p.url)).toEqual(['/api/admin/world/edits?versionId=draft']);
    expect(el<HTMLButtonElement>('map-undo').disabled).toBe(true);
  });
});

describe('MapTab waypoints', () => {
  it('sets a waypoint with its cost, and clears it again', async () => {
    click(1);
    const id = server.tiles.find(t => t.col === 1)!.id;
    expect(el('sidebar-waypoint-cost-row').hidden).toBe(true);
    el<HTMLInputElement>('sidebar-waypoint').click();
    el<HTMLInputElement>('sidebar-waypoint-cost').value = '25';
    el('sidebar-waypoint-cost').dispatchEvent(new Event('input'));
    await settle();
    expect(serverRoom(id)!.waypoint).toEqual({ cost: 25 });
    el<HTMLInputElement>('sidebar-waypoint').click();
    await settle();
    expect(serverRoom(id)!.waypoint).toBeUndefined();
  });
});

it('ticks the homes of a room, and unticks them', async () => {
  click(1);
  const id = server.tiles.find(t => t.col === 1)!.id;
  const box = (plan: string) => document.querySelector<HTMLInputElement>(`#sidebar-homes input[value="${plan}"]`)!;
  const tick = async (plan: string) => {
    box(plan).checked = !box(plan).checked;
    box(plan).dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };
  await tick('loft');
  await tick('hut');
  expect(serverRoom(id)!.homePlanIds!.sort()).toEqual(['hut', 'loft']);
  await tick('loft');
  await tick('hut');
  expect(serverRoom(id)!.homePlanIds).toBeUndefined();
});

describe('MapTab inns', () => {
  it('makes a room a world gate and takes it back', async () => {
    click(1);
    const id = server.tiles.find(t => t.col === 1)!.id;
    el<HTMLInputElement>('sidebar-world-gate').click();
    await settle();
    expect(serverRoom(id)!.worldGate).toBe(true);
    el<HTMLInputElement>('sidebar-world-gate').click();
    await settle();
    expect(serverRoom(id)!.worldGate).toBeUndefined();
  });

  it('sets an inn with and without a name, and clears it again', async () => {
    click(1);
    const id = server.tiles.find(t => t.col === 1)!.id;
    expect(el('sidebar-inn-name-row').hidden).toBe(true);
    el<HTMLInputElement>('sidebar-inn').click();
    await settle();
    expect(serverRoom(id)!.inn).toEqual({ open: true });
    expect(el('sidebar-inn-name-row').hidden).toBe(false);
    el<HTMLInputElement>('sidebar-inn-name').value = 'The Lantern ';
    el('sidebar-inn-name').dispatchEvent(new Event('input'));
    await settle();
    expect(serverRoom(id)!.inn).toEqual({ open: true, name: 'The Lantern' });
    el<HTMLInputElement>('sidebar-inn').click();
    await settle();
    expect(serverRoom(id)!.inn).toBeUndefined();
  });
});

describe('MapTab guild rooms', () => {
  it('saves the reward of a room and undoes it', async () => {
    click(1);
    const pick = <T extends HTMLElement = HTMLInputElement>(selector: string) => container.querySelector<T>(`#sidebar-defendable ${selector}`)!;
    pick('.dr-on').click();
    await settle();
    expect(posts).toEqual([]);
    pick('.dr-gold').value = '40';
    pick('.dr-gold').dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(serverRoom('b')!.defendable).toEqual({ gold: 40, to: 'bank' });
    key('z', { ctrlKey: true });
    await settle();
    expect(serverRoom('b')!.defendable).toBeUndefined();
  });
});

describe('MapTab on touch', () => {
  const touch = (name: string, ...cols: number[]) => {
    const e = new Event(name, { bubbles: true, cancelable: true });
    Object.assign(e, { touches: cols.map(c => point(c)) });
    el('admin-map-canvas').dispatchEvent(e);
  };

  it('fills a zone on a tap, but not when a second finger starts to move the map', () => {
    tool('fill');
    touch('touchstart', 0);
    touch('touchstart', 0, 1);
    touch('touchmove', 2, 3);
    touch('touchend', 2);
    touch('touchend');
    expect(container.textContent).toContain('0 rooms marked');
    touch('touchstart', 2);
    touch('touchend');
    expect(container.textContent).toContain('3 rooms marked');
  });
});

describe('MapTab conflicts', () => {
  it('adds one room and asks nothing when an empty spot is double-clicked', async () => {
    click(4);
    click(4);
    await settle();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(server.tiles).toHaveLength(5);
  });

  it('says how many rooms were skipped after a forced paint', async () => {
    tool('rect');
    drag(0, 2);
    choose('brush-type', 'forest');
    server.tiles = server.tiles.filter(t => t.id !== 'b');
    el('brush-apply').click();
    await settle();
    expect(server.tiles.map(t => t.type)).toEqual(['forest', 'forest', 'plains']);
    expect(el('map-message').textContent).toContain('1 skipped');
  });

  it('keeps a pressed sidebar button in place while a save comes back', async () => {
    click(1);
    type('Mine');
    serverRoom('b')!.type = 'forest';
    const button = el('sidebar-delete');
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    await settle();
    expect(button.isConnected).toBe(true);
    button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(el<HTMLSelectElement>('sidebar-type').value).toBe('forest');
  });

  it('asks first, and keeps the other change on Cancel', async () => {
    confirmAnswer = false;
    click(1);
    serverRoom('b')!.name = 'Theirs';
    type('Mine');
    await settle();
    expect(confirmSpy.mock.calls[0][0]).toContain('Theirs (1, 0): changed');
    expect(serverRoom('b')!.name).toBe('Theirs');
    expect(el<HTMLInputElement>('sidebar-name').value).toBe('Theirs');
    expect(el<HTMLButtonElement>('map-undo').disabled).toBe(true);
  });

  it('overwrites on OK, and undo brings the other change back', async () => {
    click(1);
    serverRoom('b')!.name = 'Theirs';
    type('Mine');
    await settle();
    expect(serverRoom('b')!.name).toBe('Mine');
    el('map-undo').click();
    await settle();
    expect(serverRoom('b')!.name).toBe('Theirs');
  });

  it('merges a change to another field without asking', async () => {
    click(1);
    serverRoom('b')!.type = 'forest';
    type('Mine');
    await settle();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(serverRoom('b')).toMatchObject({ name: 'Mine', type: 'forest' });
    expect(el<HTMLSelectElement>('sidebar-type').value).toBe('forest');
  });

  it('does not save a room without a name', async () => {
    click(1);
    type(' ');
    await settle();
    expect(posts).toHaveLength(0);
    expect(el('map-message').textContent).toBe('A room needs a name.');
  });
});

describe('MapTab with two maps', () => {
  it('shows what was undone when undo goes back to another map', async () => {
    server.maps.push({ id: 'cave', name: 'Cave', startTile: { col: 0, row: 0 } });
    server.tiles.push(room('x', 0, { mapId: 'cave', zone: 'deep' }));
    content = { ...content, world: structuredClone(server) };
    tab.render(container, ctx);
    click(1);
    type('Forge');
    await settle();
    choose('map-selector', 'cave');
    el('map-undo').click();
    await settle();
    expect(el<HTMLSelectElement>('map-selector').value).toBe('main');
    expect(el('map-message').textContent).toContain('Undone');
  });
});

describe('MapTab painting', () => {
  it('paints a rectangle in one request and one undo step, keeping other fields', async () => {
    tool('rect');
    drag(0, 2);
    expect(container.textContent).toContain('3 rooms marked');
    choose('brush-type', 'forest');
    expect(el('brush-apply').textContent).toBe('Change 3 rooms');
    el('brush-apply').click();
    await settle();
    expect(posts).toHaveLength(1);
    expect(server.tiles.map(t => t.type)).toEqual(['forest', 'forest', 'forest', 'plains']);
    expect(serverRoom('b')).toEqual(room('b', 1, { shopId: 'smith', type: 'forest' }));

    key('z', { ctrlKey: true });
    await settle();
    expect(server.tiles.map(t => t.type)).toEqual(['plains', 'plains', 'plains', 'plains']);
    expect(el<HTMLButtonElement>('map-undo').disabled).toBe(true);
  });

  it('marks a connected zone, a brushed line, and shift-clicked rooms', () => {
    tool('fill');
    click(0);
    expect(container.textContent).toContain('3 rooms marked');
    key('Escape');
    tool('brush');
    drag(0, 3);
    expect(container.textContent).toContain('4 rooms marked');
    click(3);
    expect(container.textContent).toContain('3 rooms marked');
    key('Escape');
    tool('select');
    click(0);
    click(2, { shiftKey: true });
    expect(container.textContent).toContain('2 rooms marked');
    click(1);
    expect(el<HTMLInputElement>('sidebar-name').value).toBe('Room b');
  });

  it('deletes marked rooms together, but never the start room', async () => {
    tool('rect');
    drag(0, 1);
    key('Delete');
    await settle();
    expect(server.tiles).toHaveLength(4);
    key('Escape');
    drag(1, 2);
    key('Delete');
    await settle();
    expect(server.tiles.map(t => t.id)).toEqual(['a', 'd']);
    key('z', { ctrlKey: true });
    await settle();
    expect(server.tiles.map(t => t.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('adds rooms in empty spots when asked', async () => {
    tool('rect');
    const box = el<HTMLInputElement>('brush-add-empty');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    drag(4, 5);
    expect(el<HTMLButtonElement>('brush-apply').disabled).toBe(true);
    choose('brush-type', 'forest');
    choose('brush-zone', 'woods');
    expect(el('brush-apply').textContent).toBe('Add 2 rooms');
    el('brush-apply').click();
    await settle();
    expect(server.tiles).toHaveLength(6);
  });

  it('has nothing to edit with outside a draft', () => {
    readOnly = true;
    tab.render(container, ctx);
    tool('rect');
    drag(0, 2);
    expect(container.textContent).not.toContain('marked');
    expect(container.querySelector<HTMLButtonElement>('[data-map-tool="rect"]')!.disabled).toBe(true);
  });
});

describe('MapTab layers', () => {
  it('shows a zone legend when only zones are on, with names escaped, and remembers it', () => {
    const legend = () => el('map-zone-legend');
    expect(legend().style.display).toBe('none');
    const types = container.querySelector<HTMLInputElement>('[data-map-layer="types"]')!;
    types.checked = false;
    types.dispatchEvent(new Event('change'));
    expect(legend().textContent).toContain('Meadow <b> (3)');
    expect(legend().textContent).toContain('Woods (1)');
    tab.render(container, ctx);
    expect(container.querySelector<HTMLInputElement>('[data-map-layer="types"]')!.checked).toBe(false);
    expect(legend().style.display).toBe('');
  });
});

describe('MapTab harvest layer', () => {
  it('marks rooms with a node of their own and rooms that turn it off', () => {
    const fillText = vi.fn();
    const canvas = new Proxy({ fillText, measureText: () => ({ width: 1 }) } as Record<string, unknown>, { get: (known, key) => known[String(key)] ?? (() => {}) });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as never);
    const node = { name: 'Vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1 }] };
    content.tileTypes!.plains.harvest = node;
    Object.assign(content.world!.tiles[0], { harvest: { ...node, icon: '⛏️' } });
    Object.assign(content.world!.tiles[1], { harvest: node });
    Object.assign(content.world!.tiles[2], { harvest: 'none' });
    const glyphs = () => {
      fillText.mockClear();
      tab.render(container, ctx);
      return fillText.mock.calls.map(([text]) => text).filter(text => ['⛏️', '🧺', '🚫'].includes(text));
    };
    expect(glyphs()).toEqual([]);
    const box = container.querySelector<HTMLInputElement>('[data-map-layer="harvest"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(glyphs().sort()).toEqual(['⛏️', '🧺', '🚫'].sort());

    const start = { ...content.world!.tiles[0], defendable: { gold: 5, to: 'bank' as const }, waypoint: { cost: 1 } };
    content.world!.tiles = [start, { ...start, id: 'b', col: 1 }];
    glyphs();
    const spots = (icon: string) => fillText.mock.calls.filter(([text]) => text === icon).map(([, x, y]) => ({ x, y }));
    const marks = ['★', '🚩', '💠', '⛏️'].flatMap(spots);
    expect(marks).toHaveLength(7);
    const gaps = marks.flatMap((a, i) => marks.slice(i + 1).map(b => Math.hypot(a.x - b.x, a.y - b.y)));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(20);
  });
});

describe('MapTab lost fights layer', () => {
  it('loads the totals only once it is on, and tells a hovered room\'s numbers', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      const results = { win: 15, wipe: 5, stall: 0, retreat: 0, run: 0 };
      return { ok: true, status: 200, json: async () => ({ rooms: [{ id: 'b', label: 'Room b', fights: 20, results }] }) };
    }));
    expect(el('map-wipe-range').style.display).toBe('none');
    const box = container.querySelector<HTMLInputElement>('[data-map-layer="wipes"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(urls).toEqual(['/api/admin/analytics/outcomes?days=30']);
    expect(el('map-zone-legend').textContent).toContain('Under 20 fights');
    el('admin-map-canvas').dispatchEvent(new MouseEvent('mousemove', point(1)));
    expect(el('map-hover-info').textContent).toContain('20 fights: 25% lost');
    choose('map-wipe-range', '7');
    await settle();
    expect(urls.at(-1)).toContain('days=7');
  });
});

describe('MapTab copy and paste', () => {
  const pasteButton = () => el<HTMLButtonElement>('map-paste');

  function copyTwo(): void {
    click(1, { shiftKey: true });
    click(2, { shiftKey: true });
    key('c', { ctrlKey: true });
    key('v', { ctrlKey: true });
  }

  it('pastes the marked rooms where the map is clicked, as one step that undoes', async () => {
    expect(pasteButton().disabled).toBe(true);
    copyTwo();
    expect(pasteButton().disabled).toBe(false);
    click(7);
    await settle();
    const added = server.tiles.filter(t => t.id.startsWith('new-'));
    expect(added.map(t => t.name).sort()).toEqual(['Room b', 'Room c']);
    expect(added.every(t => t.shopId === undefined)).toBe(true);
    expect(posts).toHaveLength(1);
    expect(container.querySelector('.admin-map-sidebar')!.textContent).toContain('2 rooms marked');

    key('z', { ctrlKey: true });
    await settle();
    expect(server.tiles.map(t => t.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('asks before pasting only the free spots, and writes nothing on no', async () => {
    click(3);
    el('map-copy').click();
    el('map-paste').click();
    click(0);
    await settle();
    expect(posts).toHaveLength(0);
    expect(el('map-message').textContent).toContain('already has a room');
    key('Escape');

    copyTwo();
    confirmAnswer = false;
    click(3);
    await settle();
    expect(confirmSpy.mock.lastCall![0]).toContain('1 of 2 spots');
    expect(posts).toHaveLength(0);
    confirmAnswer = true;
    click(3);
    await settle();
    expect(server.tiles).toHaveLength(5);
    expect(serverRoom('d')).toEqual(room('d', 3, { zone: 'woods' }));
  });

  it('stops on Escape, and leaves the keys to a text field', async () => {
    copyTwo();
    key('Escape');
    expect(el('map-paste-banner').style.display).toBe('none');
    click(2);
    await settle();
    expect(posts).toHaveLength(0);
    el('sidebar-name').focus();
    key('v', { ctrlKey: true });
    expect(el('map-paste-banner').style.display).toBe('none');
  });

  it('waits for Place on a touch screen', async () => {
    copyTwo();
    const canvas = el('admin-map-canvas');
    const touch = new Event('touchstart') as Event & { touches: unknown };
    touch.touches = [point(7)];
    canvas.dispatchEvent(touch);
    canvas.dispatchEvent(new MouseEvent('click', { ...point(7), bubbles: true }));
    await settle();
    expect(posts).toHaveLength(0);
    el('map-paste-place').click();
    await settle();
    expect(server.tiles).toHaveLength(6);
  });

  it('does not paste into a version that cannot be edited', () => {
    copyTwo();
    readOnly = true;
    tab.render(container, ctx);
    expect(pasteButton().disabled).toBe(true);
    key('v', { ctrlKey: true });
    expect(el('map-paste-banner').style.display).toBe('none');
  });
});
