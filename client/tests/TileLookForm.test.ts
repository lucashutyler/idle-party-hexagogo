import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEED_TILE_TYPES } from '@idle-party-rpg/shared';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { sampleRooms } from '../src/admin/map/TileLookPreview';
import { TileTypesTab } from '../src/admin/tabs/TileTypesTab';
import { lookBookOf } from '../src/ui/tileLooks';
import { FakeImage, recordCanvases } from './bakeRecorder';

const type = (id: string, look?: TileTypeLook, traversable = true): TileTypeDefinition =>
  ({ id, name: `Name of ${id}`, icon: '.', color: '#446655', traversable, ...(look ? { look } : {}) });

const EVERY_FIELD: TileTypeLook = {
  as: 'field', ground: 'test_marsh', crop: [0.25, 0.25, 0.5, 0.5], mixed: true, wash: '#a1b2c3d4', turn: 'along',
  specks: { shape: 'dash', count: 9, reach: 20, width: [1, 2], colors: ['#fff'] },
  scraps: { chance: 0.5, size: 10, cuts: [[0, 0, 0.5, 0.5]] }, light: { tint: '#123', shade: '#4567' },
  shore: { types: ['test_lake', 'water'], color: '#abc', surf: true },
};

let types: Record<string, TileTypeDefinition>;
let sent: { url: string; body: Record<string, unknown> }[];
let log: string[];

function open(id: string | null, readOnly = false): void {
  const ctx = {
    getDisplayContent: () => ({ tileTypes: types, items: {}, quests: {}, monsters: {} }),
    isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
  if (id) new TileTypesTab().openEntry(id, ctx);
  else {
    const host = document.body.appendChild(document.createElement('div'));
    new TileTypesTab().render(host, ctx);
    host.querySelector<HTMLElement>('#tile-type-new-btn')!.click();
  }
}

const find = <T extends HTMLElement = HTMLInputElement>(selector: string): T => document.querySelector<T>(selector)!;
const control = <T extends HTMLElement = HTMLInputElement>(name: string): T => find<T>(`[data-look="${name}"]`);
const isShown = (element: HTMLElement) => element.closest('[hidden]') === null;
const problems = () => find<HTMLElement>('.tile-look-problems').textContent;

function set(name: string, value: string | boolean): void {
  const input = control(name);
  if (typeof value === 'boolean') input.checked = value;
  else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function save(): Promise<Record<string, unknown> | undefined> {
  sent = [];
  find('#ttf-save').click();
  await vi.runAllTimersAsync();
  return sent[0]?.body;
}

beforeEach(() => {
  vi.useFakeTimers();
  log = recordCanvases();
  sent = [];
  types = Object.fromEntries([
    ...SEED_TILE_TYPES.map(({ look: _look, ...rest }) => rest),
    type('test_marsh', { as: 'field' }), type('test_road', { as: 'field', ground: 'test_marsh' }), type('test_lake', { as: 'field' }, false),
    type('test_hall', {}), type('test_new'), type('test_full', EVERY_FIELD), type('test_keep', { as: 'stamp', ground: 'test_road', size: 30 }),
  ].map(each => [each.id, each]));
  vi.stubGlobal('alert', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') sent.push({ url, body: JSON.parse(init.body as string) });
    return { ok: true, json: async () => ({ tileTypes: types, assets: [] }) };
  }));
});

afterEach(() => {
  document.querySelectorAll<HTMLElement>('.admin-modal-close').forEach(button => button.click());
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('map look of a tile type', () => {
  it.each(['test_full', 'test_keep', 'test_hall', 'test_marsh'])('sends the look of %s back as it was', async id => {
    open(id);
    expect((await save())!.look).toEqual(types[id].look);
  });

  it('keeps every field when one is changed', async () => {
    open('test_full');
    set('wash', '#010203');
    expect((await save())!.look).toEqual({ ...EVERY_FIELD, wash: '#010203' });
  });

  it('sends none for a type without one, and says which look it gets', async () => {
    open('beach');
    expect(control('kind').value).toBe('none');
    expect(control('kind').textContent).toContain('the built-in look');
    expect((await save())!.look).toBeNull();
    open('test_new');
    expect(control('kind').textContent).toContain('its picture fills the room');
  });

  it('starts from the built-in look when one is chosen', async () => {
    open('beach');
    set('kind', 'field');
    expect((await save())!.look).toEqual(SEED_TILE_TYPES.find(({ id }) => id === 'beach')!.look);
  });

  it('takes a look away', async () => {
    open('test_keep');
    set('kind', 'none');
    expect((await save())!.look).toBeNull();
  });

  it('shows and sends only what fits the choice', async () => {
    open('test_full');
    const shown = () => ['ground', 'wash', 'size', 'turn', 'mixed', 'varied', 'shore', 'surf', 'extras'].filter(name => isShown(control(name)));
    expect(shown()).toEqual(['ground', 'wash', 'turn', 'mixed', 'shore', 'surf', 'extras']);
    set('kind', 'picture');
    expect(shown()).toEqual(['turn', 'varied', 'extras']);
    expect((await save())!.look).toEqual({ turn: 'along', light: EVERY_FIELD.light });

    open('test_full');
    set('kind', 'stamp');
    set('size', '40');
    expect(shown()).toEqual(['ground', 'size', 'varied']);
    expect(await save()).toMatchObject({ look: { as: 'stamp', size: 40 } });

    open('test_keep');
    set('varied', true);
    expect(shown()).toEqual(['ground', 'varied']);
    expect((await save())!.look).toEqual({ as: 'stamp', ground: 'test_road', varied: true });
  });

  it('offers grounds that work, and keeps one that does not', () => {
    const offered = () => [...control<HTMLSelectElement>('ground').options].map(option => option.value);
    types.test_keep.look = { as: 'stamp', ground: 'test_gone' };
    open('test_keep');
    expect(offered()).toEqual(expect.arrayContaining(['', 'test_marsh', 'test_road', 'test_gone']));
    expect(offered()).not.toContain('test_hall');
    expect(control('ground').value).toBe('test_gone');
    expect(control('ground').textContent).toContain('test_gone (missing)');
    set('kind', 'field');
    expect(offered()).toContain('test_marsh');
    expect(offered()).not.toContain('test_road');
    expect(control('ground').value).toBe('');
  });

  it('picks a color and keeps its strength', async () => {
    open('test_full');
    const picker = find('[data-picker="wash"]');
    expect(picker.value).toBe('#a1b2c3');
    picker.value = '#112233';
    picker.dispatchEvent(new Event('input', { bubbles: true }));
    expect(control('wash').value).toBe('#112233d4');
    set('shoreColor', '#fed8');
    expect(find('[data-picker="shoreColor"]').value).toBe('#ffeedd');
    expect((await save())!.look).toMatchObject({ wash: '#112233d4', shore: { color: '#fed8' } });
  });

  it('adds and removes one shore at a time, and shows which there are', async () => {
    open('test_full');
    const chips = () => [...document.querySelectorAll<HTMLElement>('[data-shore-type]')];
    expect(chips().map(chip => chip.dataset.shoreType)).toEqual(['test_lake', 'water']);
    set('shore', 'test_marsh');
    expect(chips()).toHaveLength(2);
    find('[data-shore-add]').click();
    chips()[0].click();
    expect(control('shore').textContent).toContain('Name of test_lake');
    expect((await save())!.look).toEqual({ ...EVERY_FIELD, shore: { ...EVERY_FIELD.shore, types: ['water', 'test_marsh'] } });
    open('test_full');
    chips()[0].click();
    chips()[0].click();
    expect(isShown(control('surf'))).toBe(false);
    expect((await save())!.look).not.toHaveProperty('shore');
  });

  it.each([
    ['extras', '{ "light": ', 'More'],
    ['extras', '{ "wash": "#fff" }', 'its own place'],
    ['extras', '{ "sparkle": 1 }', 'sparkle'],
    ['wash', 'red', 'wash'],
  ])('lists what is wrong with %s %s and saves nothing', async (name, value, text) => {
    open('test_full');
    set(name, value);
    await vi.runAllTimersAsync();
    expect(problems()).toContain(text);
    expect(await save()).toBeUndefined();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('Map look: '));
  });

  it('counts a crack or brick twice towards the limit on specks', async () => {
    open('test_marsh');
    set('extras', JSON.stringify({ specks: { shape: 'crack', count: 76, reach: 30, width: [1, 2], colors: ['#fff'] } }));
    expect(await save()).toBeUndefined();
    set('extras', JSON.stringify({ specks: { shape: 'crack', count: 75, reach: 30, width: [1, 2], colors: ['#fff'] } }));
    expect(await save()).toBeDefined();
  });

  it('refuses a width out of range', async () => {
    open('test_keep');
    set('size', '500');
    expect(await save()).toBeUndefined();
  });

  it('draws changes, and keeps the last look without problems', async () => {
    open('test_marsh');
    await vi.runAllTimersAsync();
    for (const image of [...FakeImage.all]) await image.arrive();
    set('wash', '#0000aa');
    log.length = 0;
    await vi.runAllTimersAsync();
    const washed = () => log.filter(line => line.endsWith('fillStyle = #0000aa')).length;
    expect(washed()).toBeGreaterThanOrEqual(7);
    set('wash', '#0000');
    set('wash', '#00');
    log.length = 0;
    await vi.runAllTimersAsync();
    expect(problems()).toContain('wash');
    expect(washed()).toBeGreaterThanOrEqual(7);
  });

  it('works for a new type, and is read only on a published version', async () => {
    open(null);
    find('#ttf-name').value = 'Test fen';
    set('kind', 'field');
    expect(await save()).toMatchObject({ name: 'Test fen', look: { as: 'field' } });
    document.body.innerHTML = '';
    open('test_full', true);
    expect(control('kind').matches('fieldset:disabled *')).toBe(true);
    expect(document.querySelector('.tile-look-stage canvas')).not.toBeNull();
  });

  it('gives every control a name', () => {
    open('test_full');
    for (const each of document.querySelectorAll<HTMLElement>('.tile-look :is(input, select, textarea)')) {
      expect((each.getAttribute('aria-label') ?? each.closest('label')?.textContent)?.trim(), each.outerHTML).toBeTruthy();
    }
  });
});

describe('sample of a look', () => {
  const sample = (id: string) => sampleRooms(id, types, lookBookOf(each => types[each]));
  const count = (id: string, of: string) => sample(id).filter(room => room.type === of).length;

  it('has seven rooms of the type among its ground and its shores', () => {
    types.test_full.look = { as: 'field', shore: { types: ['test_lake', 'test_gone'] } };
    expect(count('test_full', 'test_full')).toBe(7);
    expect(count('test_full', 'plains')).toBeGreaterThan(3);
    expect(count('test_full', 'test_lake')).toBeGreaterThan(3);
    expect(sample('test_full')).toHaveLength(19);
    expect(count('test_keep', 'test_road')).toBe(12);
  });

  it('crosses in each of the three directions when the picture turns', () => {
    types.test_new.look = { turn: 'along' };
    expect(count('test_new', 'test_new')).toBe(3);
    expect(count('test_new', 'plains')).toBe(6);
    expect(sample('test_new')).toHaveLength(9);
  });

  it('manages without any other type', () => {
    const only = { test_new: type('test_new') };
    expect(sampleRooms('test_new', only, lookBookOf(() => only.test_new))).toHaveLength(7);
  });
});
