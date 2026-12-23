import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminContext } from '../src/admin/AdminContext';
import { SetsTab } from '../src/admin/tabs/SetsTab';
import { ShopsTab } from '../src/admin/tabs/ShopsTab';

const CONTENT = {
  items: { crown: { id: 'crown', name: 'Straw Crown', rarity: 'rare' } }, recipes: {}, cosmetics: {}, henchmen: {}, skills: {},
  shops: { store: { id: 'store', name: 'Store', inventory: [] } },
  sets: { harvest: { id: 'harvest', name: 'Harvest', itemIds: ['crown'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 } }] } },
};

describe.each([['shop', 'store', '#shop-add-btn', ShopsTab], ['set', 'harvest', '#set-add-btn', SetsTab]] as const)('the artwork box for a %s', (kind, id, addButton, Tab) => {
  const sent = vi.fn();
  const field = <T extends HTMLElement = HTMLInputElement>(selector: string): T => document.querySelector<T>(selector)!;
  const ctx = (readOnly = false) => ({
    getDisplayContent: () => CONTENT, isReadOnly: () => readOnly, versionQueryParam: () => '', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext);

  beforeEach(() => {
    sent.mockClear();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      sent(init?.method, url);
      return { ok: true, status: 200, json: async () => ({ asset: { url: `/${kind}-artwork/${id}.png?v=2` } }) };
    }));
  });
  afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

  it('uploads under its id and shows the new picture', async () => {
    new Tab().openEntry(id, ctx());
    expect(field('[data-artwork-preview]').getAttribute('src')).toBe(`/${kind}-artwork/${id}.png`);
    Object.defineProperty(field(`#if-art-${kind}-file`), 'files', { value: [new File(['x'], 'art.png', { type: 'image/png' })] });
    field(`#if-art-${kind}-upload`).click();
    await vi.waitFor(() => expect(field('[data-artwork-preview]').getAttribute('src')).toBe(`/${kind}-artwork/${id}.png?v=2`));
    expect(sent.mock.calls).toEqual([['POST', `/api/admin/assets/${kind}/${id}`]]);
  });

  it('asks for a save first when it is new', () => {
    new Tab().render(document.body.appendChild(document.createElement('div')), ctx());
    field(addButton).click();
    expect(field('[data-artwork-preview]')).toBeNull();
    expect(field('.admin-art-preview-empty').textContent).toContain('save first');
    field(`#if-art-${kind}-upload`).click();
    expect(sent).not.toHaveBeenCalled();
  });

  it('is switched off in a version that cannot be edited', () => {
    new Tab().openEntry(id, ctx(true));
    expect(field(`#if-art-${kind}-upload`).matches('fieldset[disabled] *')).toBe(true);
  });
});
