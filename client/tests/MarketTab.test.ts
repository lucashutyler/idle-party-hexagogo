import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketStaffView } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { MarketTab, marketTablesHtml } from '../src/admin/tabs/MarketTab';

const VIEW: MarketStaffView = {
  listings: [{ id: 'mkt_1', seller: '<Ada>', itemId: 'gem', quantity: 2, price: 600, feePercent: 5, listedAt: 1, expiresAt: 10 }],
  listingsFound: 300,
  sales: [{ at: 5, itemId: 'lost', quantity: 1, price: 90, fee: 4, seller: 'Ada', buyer: 'Bo' }],
  salesFound: 1,
  items: { gem: { name: 'Test Gem', value: 3 } },
};
let host: HTMLElement;
beforeEach(() => { host = document.body.appendChild(document.createElement('div')); });
afterEach(() => { host.remove(); vi.unstubAllGlobals(); });

describe('the staff Market page', () => {
  it('shows names, how far a price is above the value, and items that are gone', () => {
    host.innerHTML = marketTablesHtml(VIEW, 20);
    const [lot, sale] = [...host.querySelectorAll('tbody tr')].map(row => row.textContent!.replace(/\s+/g, ' '));
    expect(lot).toContain('Test Gem x2600g6g (price is 100 times that)');
    expect(lot).toContain('<Ada>');
    expect(lot).toContain('Ended');
    expect(sale).toContain('lost (gone) x190g-');
    expect(host.textContent).toContain('300, the first 1 shown');
  });

  it('searches, and gives a lot back after a question', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      return { ok: true, status: 200, json: async () => VIEW };
    }));
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    const tab = new MarketTab();
    const ctx = { rerenderTab: () => tab.render(host, ctx) } as unknown as AdminContext;
    tab.render(host, ctx);
    await vi.waitFor(() => expect(host.querySelector('[data-return]')).not.toBeNull());
    const sort = host.querySelector<HTMLSelectElement>('#market-sort')!;
    sort.value = 'price';
    sort.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(calls.at(-1)).toBe('GET /api/admin/market?search=&sort=price'));
    const search = host.querySelector<HTMLInputElement>('#market-search')!;
    search.value = 'Ada & Bo';
    search.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(calls.at(-1)).toBe('GET /api/admin/market?search=Ada+%26+Bo&sort=price'));
    host.querySelector<HTMLButtonElement>('[data-return]')!.click();
    expect(calls.some(call => call.startsWith('POST'))).toBe(false);
    ask.mockReturnValue(true);
    host.querySelector<HTMLButtonElement>('[data-return]')!.click();
    await vi.waitFor(() => expect(host.textContent).toContain('Test Gem x2 went back to <Ada>.'));
    expect(calls).toContain('POST /api/admin/market/mkt_1/return');
  });
});
