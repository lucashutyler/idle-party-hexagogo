import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { ShopsTab } from '../src/admin/tabs/ShopsTab';

const ITEMS = Object.fromEntries(['lamp', 'rope', 'rock'].map(id => [id, { id, name: `Test ${id}`, rarity: 'common', value: 3 }]));

const COSMETICS = {
  moss: { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] }, fox: { id: 'fox', kind: 'companion', name: 'Alder Fox', emoji: '🦊' }, early: { id: 'early', kind: 'title', name: 'the Early' },
};

describe('the shop form', () => {
  const put = vi.fn();
  const field = (selector: string): HTMLInputElement => document.querySelector<HTMLInputElement>(selector)!;
  const price = (id: string): HTMLInputElement => field(`.shf-item-price[data-item-id="${id}"]`);
  const type = (selector: string, value: string): void => {
    field(selector).value = value;
    field(selector).dispatchEvent(new Event('input', { bubbles: true }));
  };
  const mistype = (selector: string): void => {
    Object.defineProperty(field(selector), 'validity', { value: { badInput: true } });
    type(selector, '');
  };
  const open = (shop: ShopDefinition): void => {
    const ctx = {
      getDisplayContent: () => ({ items: ITEMS, shops: { store: shop }, cosmetics: COSMETICS, henchmen: {}, recipes: { hone: { id: 'hone', name: 'Hone', enhance: { action: 'upgrade', toLevel: 1 } } } }), isReadOnly: () => false,
      versionQueryParam: () => '', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
    } as unknown as AdminContext;
    new ShopsTab().openEntry('store', ctx);
  };

  beforeEach(() => {
    put.mockClear();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      put(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ shops: {} }) };
    }));
  });
  afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

  it('keeps the percents and the lines that have no price of their own', async () => {
    const shop: ShopDefinition = { id: 'store', name: 'Store', inventory: [{ itemId: 'lamp', price: 45 }, { itemId: 'rope' }], markupPercent: 400, buybackPercent: 40 };
    open(shop);
    expect([field('#shf-markupPercent').value, field('#shf-buybackPercent').value]).toEqual(['400', '40']);
    expect([price('rope').value, price('rope').placeholder]).toEqual(['', '12']);
    field('#shf-save').click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith(shop));
  });

  it('shows the price of an empty line as the markup changes, and saves it as the shown one without a markup', async () => {
    open({ id: 'store', name: 'Store', inventory: [{ itemId: 'lamp', price: 0 }] });
    expect([price('lamp').value, price('rope').value, price('rope').placeholder]).toEqual(['0', '', '3']);
    field('.shf-item-check[value="rope"]').checked = true;
    type('#shf-markupPercent', '250');
    expect(price('rope').placeholder).toBe('8');
    type('#shf-markupPercent', '50');
    expect(price('rope').placeholder).toBe('');
    type('#shf-markupPercent', '');
    expect(price('rope').placeholder).toBe('3');
    field('#shf-save').click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith({ id: 'store', name: 'Store', inventory: [{ itemId: 'lamp', price: 0 }, { itemId: 'rope', price: 3 }] }));
  });

  it('sells dyes and companions, offers no titles, and needs a price', async () => {
    const shop: ShopDefinition = { id: 'store', name: 'Store', inventory: [], cosmetics: [{ cosmeticId: 'moss', price: 40 }] };
    open(shop);
    expect([...document.querySelectorAll<HTMLInputElement>('.shf-cosmetic-check')].map(cb => [cb.value, cb.checked])).toEqual([['fox', false], ['moss', true]]);
    field('#shf-save').click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith(shop));
    put.mockClear();
    open(shop);
    field('.shf-cosmetic-check[value="fox"]').checked = true;
    field('#shf-save').click();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('"Alder Fox" is sold at a price'));
    expect(put).not.toHaveBeenCalled();
  });

  it('has no dice table until one is ticked, and saves only one that takes gold in', async () => {
    const shop: ShopDefinition = { id: 'store', name: 'Store', inventory: [] };
    open(shop);
    expect([field('#shf-dice').checked, field('#shf-dice-fields').style.display]).toEqual([false, 'none']);
    field('#shf-dice').checked = true;
    field('#shf-dice').dispatchEvent(new Event('change'));
    type('#shf-dice-stakes', '5, 20');
    type('#shf-dice-dailyStakeLimit', '200');
    expect(field('#shf-dice-note').textContent).toBe('Of every 100 gold staked, players lose about 17 on Under 7 or Over 7 and 17 on Exactly 7.');
    type('#shf-dice-evenPays', '3');
    expect(field('#shf-dice-note').textContent).toContain('"Under 7 and Over 7 pay" must be more than 1 and less than 2.28');
    field('#shf-save').click();
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('"Under 7 and Over 7 pay" must be'));
    expect(put).not.toHaveBeenCalled();
    type('#shf-dice-evenPays', '2');
    field('#shf-save').click();
    const diceTable = { stakes: [5, 20], dailyStakeLimit: 200, evenPays: 2, sevenPays: 5 };
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith({ ...shop, diceTable }));
    put.mockClear();
    open({ ...shop, diceTable });
    field('#shf-dice').checked = false;
    field('#shf-save').click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith(shop));
  });

  it('never takes a number it cannot read for an empty box', () => {
    open({ id: 'store', name: 'Store', inventory: [{ itemId: 'lamp', price: 45 }, { itemId: 'rope' }], markupPercent: 400, buybackPercent: 40, services: [{ recipeId: 'hone', price: 30 }] });
    mistype('#shf-markupPercent');
    expect(price('rope').placeholder).toBe('');
    mistype('#shf-buybackPercent');
    mistype('.shf-item-price[data-item-id="lamp"]');
    mistype('.shf-item-price[data-item-id="rock"]');
    mistype('.shf-service-price[data-recipe-id="hone"]');
    field('#shf-save').click();
    expect(alert).toHaveBeenCalledWith([
      '"Markup (percent)" must be a whole number from 100 to 10000, or left out.', '"Buyback (percent)" must be a whole number from 1 to 100, or left out.',
      '"Test lamp" is sold at a price that isn\'t a number of 0 or more.', 'The price of "Hone" isn\'t a number.',
    ].join('\n'));
    expect(put).not.toHaveBeenCalled();
  });

  it('says how many prices a markup leaves alone, and clears them', async () => {
    open({ id: 'store', name: 'Store', inventory: [{ itemId: 'lamp', price: 45 }, { itemId: 'rope', price: 3 }] });
    const own = document.querySelector<HTMLElement>('#shf-own-prices')!;
    expect(own.style.display).toBe('none');
    type('#shf-markupPercent', '400');
    expect(own.style.display).toBe('');
    expect(own.querySelector('span')!.textContent).toBe("Stocked items with a price of their own, which the markup doesn't change: 2 of 2.");
    type('.shf-item-price[data-item-id="lamp"]', '');
    expect(own.querySelector('span')!.textContent).toContain('1 of 2.');
    type('.shf-item-price[data-item-id="rock"]', '9');
    own.querySelector('button')!.click();
    expect(own.style.display).toBe('none');
    expect([price('rope').value, price('rope').placeholder, price('rock').value]).toEqual(['', '12', '9']);
    field('#shf-save').click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith({ id: 'store', name: 'Store', inventory: [{ itemId: 'lamp' }, { itemId: 'rope' }], markupPercent: 400 }));
  });

  it('says what is wrong in the words of the form instead of sending it', () => {
    open({ id: 'store', name: 'Store', inventory: [] });
    type('#shf-markupPercent', '50');
    type('#shf-buybackPercent', '101');
    field('#shf-save').click();
    expect(alert).toHaveBeenCalledWith('"Markup (percent)" must be a whole number from 100 to 10000, or left out.\n"Buyback (percent)" must be a whole number from 1 to 100, or left out.');
    expect(put).not.toHaveBeenCalled();
  });
});
