import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapSceneryProblems, pixelOf } from '@idle-party-rpg/shared';
import type { MapSceneryDefinition, WorldData } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { openModal } from '../src/admin/components/Modal';
import { readRoom } from '../src/admin/map/SceneryEditor';
import { SCENERY_PRESETS, parseRules, rulesOf, tidyJson } from '../src/admin/map/sceneryText';
import { MapsTab } from '../src/admin/tabs/MapsTab';
import { MapBaker } from '../src/ui/MapBaker';
import { FakeImage, recordCanvases } from './bakeRecorder';

const SCENERY: MapSceneryDefinition = {
  id: 'test_map',
  sheet: { art: 'test_sheet', columns: 2, rows: 1, sprites: [{ name: 'tower', glow: { color: '#fff', radius: 0.5 } }, { name: 'boat' }] },
  shores: false,
  styles: [
    { where: { types: ['test_road'] }, paint: [{ kind: 'path', look: 'trail', bands: [[20, '#a08060']] }] },
    { paint: [{ kind: 'fill', color: '#2040' }] },
  ],
  features: [
    { id: 'tower_1', sprite: 'tower', at: [1, 1.5], size: 90 },
    { id: 'boat_1', sprite: 'boat', at: [4, 1], size: 60, revealAt: [4, 1] },
  ],
};

const tiles = Array.from({ length: 24 }, (_, i) => {
  const [col, row] = [i % 8, Math.floor(i / 8)];
  return { id: `r${i}`, mapId: 'test_map', col, row, type: row === 1 ? 'test_road' : 'test_marsh', zone: 'z', name: '' };
});
const WORLD = {
  startTile: { col: 0, row: 1 }, defaultMapId: 'test_map', tiles,
  maps: [{ id: 'test_map', name: 'Test <Map>', startTile: { col: 0, row: 1 } }],
} as WorldData;
const TYPES = {
  test_road: { id: 'test_road', name: 'Road', icon: '.', color: '#aa9966', traversable: true },
  test_marsh: { id: 'test_marsh', name: 'Marsh', icon: '~', color: '#446655', traversable: false },
};

const requests: { url: string; method: string; body: MapSceneryDefinition | undefined }[] = [];
let ctx: AdminContext;

function open(scenery: MapSceneryDefinition | null = SCENERY, readOnly = false): void {
  ctx = {
    getDisplayContent: () => ({ world: WORLD, tileTypes: TYPES, mapScenery: scenery ? { test_map: scenery } : {} }),
    isReadOnly: () => readOnly, versionQueryParam: () => (readOnly ? '' : '?versionId=v1'), patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
  new MapsTab().openEntry('test_map', ctx, 'mapScenery');
  // happy-dom picks the wrong option of a select parsed inside other elements.
  for (const option of document.querySelectorAll<HTMLOptionElement>('option[selected]')) option.closest('select')!.value = option.value;
}

/** What the preview's own baker works out for the test map. */
function bakeBounds(): NonNullable<MapBaker['bounds']> {
  return vi.mocked(MapBaker.prototype.setRooms).mock.contexts.at(-1)!.bounds!;
}

const find = <T extends HTMLElement = HTMLInputElement>(selector: string): T => document.querySelector<T>(selector)!;
const rows = () => [...document.querySelectorAll<HTMLElement>('.scenery-features tbody tr')];

function type(input: HTMLInputElement, value: string): void {
  input.dispatchEvent(new Event('focusin', { bubbles: true }));
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function save(): Promise<MapSceneryDefinition | undefined> {
  find('#sce-save').click();
  await vi.runAllTimersAsync();
  return requests.at(-1)?.body;
}

beforeEach(() => {
  vi.useFakeTimers();
  recordCanvases();
  vi.spyOn(MapBaker.prototype, 'setRooms');
  requests.length = 0;
  vi.stubGlobal('alert', vi.fn());
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    requests.push({ url, method: init.method!, body: init.body ? JSON.parse(init.body as string) : undefined });
    return { ok: true, json: async () => ({ mapScenery: {} }) };
  }));
});

afterEach(() => {
  document.querySelectorAll<HTMLElement>('.admin-modal-close').forEach(button => button.click());
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('scenery editor', () => {
  it('saves what it opened with, to the draft', async () => {
    open();
    expect(await save()).toEqual(SCENERY);
    expect(requests).toMatchObject([{ url: '/api/admin/map-scenery/test_map?versionId=v1', method: 'PUT' }]);
    expect(ctx.patchVersionContent).toHaveBeenCalledWith({ mapScenery: {} });
    expect(document.querySelector('.admin-modal')).toBeNull();
  });

  it('starts empty for a map without scenery, and refuses a picture before the sheet has one', async () => {
    open(null);
    expect(rows()).toHaveLength(0);
    expect(document.querySelector('#sce-delete')).toBeNull();
    find('#sce-add').click();
    expect(alert).toHaveBeenCalled();
    expect(await save()).toEqual({ id: 'test_map', styles: [] });
  });

  it('moves, resizes, hides, copies, orders and deletes pictures', async () => {
    open();
    type(rows()[0].querySelector('[data-field="col"]')!, '2.25');
    type(rows()[0].querySelector('[data-field="size"]')!, '100');
    type(rows()[0].querySelector('[data-field="revealAt"]')!, '3, 1');
    type(rows()[1].querySelector('[data-field="revealAt"]')!, '');
    rows()[0].querySelector<HTMLElement>('[data-act="copy"]')!.click();
    rows()[2].querySelector<HTMLElement>('[data-act="up"]')!.click();
    rows()[0].querySelector<HTMLElement>('[data-act="delete"]')!.click();
    expect((await save())!.features).toEqual([
      { id: 'boat_1', sprite: 'boat', at: [4, 1], size: 60 },
      { id: 'tower_2', sprite: 'tower', at: [2.75, 1.5], size: 100, revealAt: [3, 1] },
    ]);
  });

  it('gives a picture a height of its own, shows it, and takes it away', async () => {
    open();
    const height = () => rows()[0].querySelector<HTMLInputElement>('[data-field="height"]')!;
    expect(height().value).toBe('');
    type(height(), '45');
    const marker = find<HTMLElement>('.scenery-marker').style;
    const canvas = find<HTMLCanvasElement>('.scenery-stage canvas');
    expect(parseFloat(marker.height) * canvas.height / (parseFloat(marker.width) * canvas.width)).toBeCloseTo(0.5, 1);
    expect((await save())!.features![0]).toEqual({ ...SCENERY.features![0], height: 45 });
    open({ ...SCENERY, features: [{ ...SCENERY.features![0], height: 45 }] });
    expect(height().value).toBe('45');
    type(height(), '');
    expect((await save())!.features![0]).toEqual(SCENERY.features![0]);
  });

  describe('clicks on the map', () => {
    const NEAR: MapSceneryDefinition = { ...SCENERY, features: [
      { id: 'tower_1', sprite: 'tower', at: [1, 1.5], size: 90 }, { id: 'boat_1', sprite: 'boat', at: [1, 1.5], size: 60 }, { id: 'boat_2', sprite: 'boat', at: [6, 1], size: 60, height: 20 },
    ] };
    const place = () => find<HTMLElement>('#sce-place').textContent;
    const chosen = () => rows().findIndex(row => row.classList.contains('selected'));
    /** World units to the right of and below the middle of a picture. */
    const clickAt = ([col, row]: readonly [number, number], dx = 0, dy = 0) => {
      const stage = find<HTMLElement>('.scenery-stage');
      const canvas = stage.querySelector('canvas')!;
      stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height }) as DOMRect;
      const { minX, minY, w } = bakeBounds();
      const scale = canvas.width / w;
      const { x, y } = pixelOf([col, row]);
      stage.dispatchEvent(new MouseEvent('click', { clientX: (x + dx - minX) * scale, clientY: (y + dy - minY) * scale, bubbles: true }));
    };

    it('select the picture there, then the one under it, and move nothing', async () => {
      open(NEAR);
      clickAt([1, 1.5]);
      expect(chosen()).toBe(1);
      expect(place()).toContain('Selected boat_1.');
      clickAt([1, 1.5]);
      expect(chosen()).toBe(0);
      clickAt([1, 1.5], 40);
      expect(chosen()).toBe(0);
      clickAt([6, 1], 0, 15);
      expect(chosen()).toBe(0);
      expect(place()).not.toMatch(/Selected|Moved/);
      clickAt([6, 1], 25);
      expect(chosen()).toBe(2);
      expect(await save()).toEqual(NEAR);
    });

    it('move the selected picture once after the button, even onto another one', async () => {
      open(NEAR);
      const button = find('#sce-move');
      expect(button.disabled).toBe(true);
      clickAt([6, 1]);
      button.click();
      expect(button.getAttribute('aria-pressed')).toBe('true');
      clickAt([1, 1.5]);
      expect(place()).toContain('Moved boat_2 from 6, 1.');
      expect(button.getAttribute('aria-pressed')).toBe('false');
      clickAt([4, 1]);
      const [col, row] = (await save())!.features![2].at;
      expect(col).toBeCloseTo(1, 1);
      expect(row).toBeCloseTo(1.5, 1);
    });

    it('stop moving when the button is pressed again or another picture is chosen', async () => {
      open(NEAR);
      rows()[0].click();
      find('#sce-move').click();
      rows()[2].click();
      clickAt([4, 1]);
      find('#sce-move').click();
      find('#sce-move').click();
      clickAt([4, 1]);
      expect(await save()).toEqual(NEAR);
    });

    it('show the id of each picture in its row', () => {
      open(NEAR);
      expect(rows().map(row => row.querySelector('.scenery-feature-id')!.textContent)).toEqual(['tower_1', 'boat_1', 'boat_2']);
    });
  });

  it('lists problems as you type and saves nothing until they are gone', async () => {
    open();
    const rules = find<HTMLTextAreaElement>('#sce-rules');
    type(rules as never, '{ "styles": [ }');
    await vi.runAllTimersAsync();
    expect(find('#sce-problems').textContent).toContain('Styles and patterns');
    type(rules as never, '{ "styles": [], "sheet": {} }');
    await vi.runAllTimersAsync();
    expect(find('#sce-problems').textContent).toContain('its own place');
    type(rules as never, '{ "styles": [{ "paint": [{ "kind": "fill", "color": "red" }] }] }');
    expect(await save()).toBeUndefined();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('styles[0].paint[0].color'));
    type(rows()[0].querySelector('[data-field="col"]')!, '');
    expect(await save()).toBeUndefined();
  });

  it.each(['{"styles":[null]}', '{"styles":[{"where":{"types":5}}]}', '{"styles":[{"where":null},{"where":{"rooms":7}}]}'])('lists the problems of %s', async text => {
    open();
    type(find<HTMLTextAreaElement>('#sce-rules') as never, text);
    await vi.runAllTimersAsync();
    expect(find('#sce-problems').textContent).toContain('styles[0]');
  });

  it.each(['{"styles":[null]}', '{"styles":[{"paint":5}]}'])('puts no preset into %s', text => {
    open();
    type(find<HTMLTextAreaElement>('#sce-rules') as never, text);
    find<HTMLSelectElement>('#sce-style').value = '0';
    find('#sce-insert').click();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('its paint a list'));
    expect(find<HTMLTextAreaElement>('#sce-rules').value).toBe(text);
  });

  it('names pictures on the sheet and keeps their light', async () => {
    open();
    type(find('[data-cell="1"]'), 'barge');
    await vi.runAllTimersAsync();
    expect(find('#sce-problems').textContent).toContain("'boat' is not on the sheet");
    rows()[1].querySelector<HTMLElement>('[data-act="delete"]')!.click();
    type(find('#sce-extras'), '{ "shadowDy": 0.2 }');
    type(find('#sce-art'), 'test_sheet_2');
    expect((await save())!.sheet).toEqual({
      art: 'test_sheet_2', columns: 2, rows: 1, sprites: [SCENERY.sheet!.sprites[0], { name: 'barge', shadowDy: 0.2 }],
    });
  });

  it('puts a preset into the chosen style', async () => {
    open();
    find<HTMLSelectElement>('#sce-preset').value = 'Rails';
    find<HTMLSelectElement>('#sce-style').value = '0';
    find('#sce-insert').click();
    expect((await save())!.styles[0].paint!.map(painter => painter.kind)).toEqual(['path', 'bars', 'bars']);
  });

  it('asks before throwing changes away, and only then', () => {
    vi.mocked(confirm).mockReturnValue(false);
    open();
    find('.admin-modal-close').click();
    expect(confirm).not.toHaveBeenCalled();
    open();
    type(rows()[0].querySelector('[data-field="size"]')!, '64');
    find('.admin-modal-close').click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.admin-modal')).not.toBeNull();
    vi.mocked(confirm).mockReturnValue(true);
  });

  it('removes the scenery', async () => {
    open();
    find('#sce-delete').click();
    await vi.runAllTimersAsync();
    expect(requests).toMatchObject([{ url: '/api/admin/map-scenery/test_map?versionId=v1', method: 'DELETE' }]);
  });

  it('offers nothing to change on a published version, but shows the map', () => {
    open(SCENERY, true);
    expect(document.querySelector('.scenery-stage canvas')).not.toBeNull();
    expect(document.querySelectorAll('#sce-save, #sce-delete, #sce-add, #sce-insert, [data-act], input[type="file"]')).toHaveLength(0);
    for (const field of document.querySelectorAll<HTMLInputElement>('.scenery-forms input, .scenery-forms select, .scenery-forms textarea')) {
      expect(field.disabled || field.readOnly).toBe(true);
    }
  });

  it('gives every control a name', () => {
    open();
    for (const control of document.querySelectorAll<HTMLElement>('.scenery-editor :is(input:not([type="hidden"], [type="file"]), select, textarea, button)')) {
      const name = control.getAttribute('aria-label') ?? control.closest('label')?.textContent ?? control.textContent;
      expect(name?.trim(), control.outerHTML).toBeTruthy();
    }
  });
});

describe('scenery preview', () => {
  /** Rooms painted by the style with this fill. */
  const drawn = (log: string[], color: string) => log.filter(line => line.endsWith(`fillStyle = ${color}`)).length;

  it('draws with the painters of the game, for every room or for a new player', async () => {
    const log = recordCanvases();
    open({ id: 'test_map', styles: [{ where: { types: ['test_road'] }, paint: [{ kind: 'fill', color: '#123456' }] }] });
    await vi.runAllTimersAsync();
    expect(drawn(log, '#123456')).toBeGreaterThanOrEqual(8);
    const fog = find<HTMLElement>('.scenery-fog');
    expect(fog.hidden).toBe(true);
    log.length = 0;
    const reach = find<HTMLSelectElement>('#sce-reach');
    reach.value = 'start';
    reach.dispatchEvent(new Event('change'));
    await vi.runAllTimersAsync();
    expect(fog.hidden).toBe(false);
    const inStartRoom = drawn(log, '#123456');
    expect(inStartRoom).toBeGreaterThanOrEqual(1);
    expect(inStartRoom).toBeLessThan(8);
  });

  it('keeps rooms\' own artwork when switching what is shown', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
    const log = recordCanvases();
    open();
    const arrive = async () => {
      const asked = FakeImage.all.filter(each => each.src.includes('/tile-artwork/'));
      FakeImage.all = [];
      for (const image of asked) await image.arrive();
      await vi.runAllTimersAsync();
    };
    await arrive();
    expect(log.filter(line => line.includes('drawImage(image /tile-artwork/')).length).toBeGreaterThan(1);
    log.length = 0;
    const reach = find<HTMLSelectElement>('#sce-reach');
    reach.value = 'start';
    reach.dispatchEvent(new Event('change'));
    await arrive();
    expect(log.filter(line => line.includes('drawImage(image /tile-artwork/'))).toHaveLength(1);
  });

  it('stops drawing pictures of a sheet that is removed', async () => {
    const log = recordCanvases();
    open();
    const sheet = () => FakeImage.all.filter(image => image.src.startsWith('/map-sheet-artwork/test_sheet.webp'));
    for (const image of sheet()) await image.arrive();
    await vi.runAllTimersAsync();
    const drawn = () => log.some(line => line.includes('drawImage(image /map-sheet-artwork/'));
    expect(drawn()).toBe(true);
    const known = sheet().length;
    find('#if-art-map-sheet-remove').click();
    await vi.advanceTimersByTimeAsync(0);
    const asked = sheet().slice(known);
    log.length = 0;
    for (const image of asked) image.onerror?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(asked.some(image => image.src.includes('?removed='))).toBe(true);
    expect(log.length).toBeGreaterThan(0);
    expect(drawn()).toBe(false);
  });

  it('asks for the sheet once', async () => {
    open();
    await vi.runAllTimersAsync();
    expect(FakeImage.all.filter(image => image.src === '/map-sheet-artwork/test_sheet.webp').length).toBeLessThanOrEqual(2);
  });
});

describe('scenery as text', () => {
  it('comes back the same, short parts on one line', () => {
    const { value } = parseRules(tidyJson(rulesOf(SCENERY))) as { value: unknown };
    expect(value).toEqual(rulesOf(SCENERY));
    const many = { styles: Array.from({ length: 9 }, () => ({ where: { types: ['a "quoted" [ name'] }, paint: [{ kind: 'fill', color: '#fff' }] })) };
    expect(JSON.parse(tidyJson(many))).toEqual(many);
    expect(tidyJson(many).split('\n').length).toBeLessThan(20);
  });

  it('has presets that pass the checks', () => {
    for (const paint of Object.values(SCENERY_PRESETS)) expect(mapSceneryProblems({ id: 'test_map', styles: [{ paint }] })).toEqual([]);
  });

  it('reads a room', () => {
    expect(readRoom(' ')).toBeUndefined();
    expect(readRoom('12, 5')).toEqual([12, 5]);
    expect(readRoom('12')).toEqual([NaN, NaN]);
  });
});

describe('admin modal', () => {
  it('stops listening for Escape once closed', () => {
    const onClose = vi.fn();
    openModal({ title: 't', bodyHtml: '', onClose }).close();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
