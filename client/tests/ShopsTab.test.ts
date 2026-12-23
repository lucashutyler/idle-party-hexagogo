import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShopDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { ShopsTab } from '../src/admin/tabs/ShopsTab';

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('the shop form', () => {
  it('keeps the percents and the lines that have no price of their own', async () => {
    const shop: ShopDefinition = { id: 'store', name: 'Store', inventory: [{ itemId: 'lamp', price: 45 }, { itemId: 'rope' }], markupPercent: 400, buybackPercent: 40 };
    const items = Object.fromEntries(['lamp', 'rope'].map(id => [id, { id, name: id, rarity: 'common', value: 3 }]));
    const put = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      put(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ shops: { store: shop } }) };
    }));
    const ctx = {
      getDisplayContent: () => ({ items, shops: { store: shop }, henchmen: {}, recipes: {} }), isReadOnly: () => false,
      versionQueryParam: () => '', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
    } as unknown as AdminContext;
    (new ShopsTab() as unknown as { openForm(shop: ShopDefinition, ctx: AdminContext): void }).openForm(shop, ctx);
    const price = document.querySelector<HTMLInputElement>('.shf-item-price[data-item-id="rope"]')!;
    expect([price.value, price.placeholder]).toEqual(['', '12']);
    document.querySelector<HTMLElement>('#shf-save')!.click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith(shop));
  });
});
