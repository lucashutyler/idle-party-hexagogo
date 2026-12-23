import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MARKET_QUERY, MARKET_SORTS, MAX_GOLD, MAX_STACK, parseMarketQuery, runeKey } from '@idle-party-rpg/shared';
import type { MarketListing, MarketQuery, MarketSort } from '@idle-party-rpg/shared';
import type { GameOutcomeSink } from '../src/game/GameOutcomes.js';
import { JsonMarketStore } from '../src/game/social/MarketStore.js';
import { MAX_SALES_KEPT, MarketSystem, SALES_KEEP_MS } from '../src/game/social/MarketSystem.js';
import { HOUR, MarketWorld, NAMES, START_GEMS, START_GOLD } from './marketFixture.js';

const NOW = Date.UTC(2026, 5, 10, 12);
const ALL = { gold: START_GOLD * NAMES.length, gems: START_GEMS * NAMES.length };

let w: MarketWorld;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  w = new MarketWorld();
  await w.start();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const listings = () => w.market.system.all();
const page = (name: string, query: Partial<MarketQuery> = {}, view: 'browse' | 'mine' = 'browse') => w.market.page(name, view, query)!;
const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); w.pm.tickAllCrafting(); };

describe('listing', () => {
  it('takes the items out of the bags and shows the lot to everyone, naming the seller to nobody', () => {
    const id = w.put('Ada', 4, 100);
    expect(w.gems('Ada')).toBe(6);
    const [seen] = page('Bo').listings;
    expect(seen).toEqual({ id, itemId: 'gem', quantity: 4, price: 100, listedAt: NOW, expiresAt: NOW + 48 * HOUR });
    expect(page('Ada').listings).toEqual([{ ...seen, mine: true, feePercent: 5 }]);
    expect(JSON.stringify(page('Bo'))).not.toContain('Ada');
    expect(page('Bo').itemDefinitions.gem.name).toBe('Test Gem');
    expect(w.total()).toEqual(ALL);
  });

  it.each<[string, () => unknown]>([
    ['more than is held', () => w.market.list('Ada', 'gem', 11, 100)],
    ['none', () => w.market.list('Ada', 'gem', 0, 100)],
    ['a negative amount', () => w.market.list('Ada', 'gem', -1, 100)],
    ['half an item', () => w.market.list('Ada', 'gem', 1.5, 100)],
    ['an item nobody has', () => w.market.list('Ada', 'constructor', 1, 100)],
    ['a price under full value', () => w.market.list('Ada', 'gem', 4, 11)],
    ['no price', () => w.market.list('Ada', 'gem', 4, 0)],
    ['a price above any purse', () => w.market.list('Ada', 'gem', 4, MAX_GOLD + 1)],
    ['half a coin', () => w.market.list('Ada', 'gem', 4, 100.5)],
    ['something a quest needs', () => { w.session('Ada').addToInventory('seal', 1); return w.market.list('Ada', 'seal', 1, 100); }],
    ['anything for someone who is not in the game', () => w.market.list('Zed', 'gem', 1, 100)],
    ['anything while the Market is closed', () => { w.economy = { bagSalePercent: 100, marketMaxListings: 0 }; return w.market.list('Ada', 'gem', 1, 100); }],
  ])('refuses %s and moves nothing', (_what, act) => {
    expect(act()).toMatchObject({ type: 'market_result', action: 'list', ok: false, message: expect.any(String) });
    expect(listings()).toEqual([]);
    expect(w.total()).toEqual(ALL);
    expect(w.gems('Ada')).toBe(START_GEMS);
  });

  it.each([
    ['a higher fee', { marketFeePercent: 6 }],
    ['a shorter time', { marketHours: 47 }],
  ])('refuses %s than the player was shown and moves nothing', (_what, change) => {
    w.economy = { bagSalePercent: 100, ...change };
    expect(w.market.list('Ada', 'gem', 1, 100, { feePercent: 5, hours: 48 })).toMatchObject({ ok: false, message: expect.stringContaining('has changed') });
    expect(listings()).toEqual([]);
    expect(w.gems('Ada')).toBe(START_GEMS);
  });

  it('lists on terms as good as shown, or better', () => {
    expect(w.market.list('Ada', 'gem', 1, 100, { feePercent: 5, hours: 48 })).toMatchObject({ ok: true });
    w.economy = { bagSalePercent: 100, marketFeePercent: 0, marketHours: 60 };
    expect(w.market.list('Ada', 'gem', 1, 100, { feePercent: 5, hours: 48 })).toMatchObject({ ok: true });
  });

  it('allows something worthless for 1 gold', () => {
    w.session('Ada').addToInventory('wand', 1);
    expect(w.market.list('Ada', 'wand', 1, 1)).toMatchObject({ ok: true });
  });

  it('stops at the authored number of lots, for each player', () => {
    w.economy = { bagSalePercent: 100, marketMaxListings: 2 };
    w.put('Ada', 1, 10);
    const second = w.put('Ada', 1, 10);
    expect(w.market.list('Ada', 'gem', 1, 10)).toMatchObject({ ok: false });
    w.put('Bo', 1, 10);
    expect(w.market.cancel('Ada', second)).toMatchObject({ ok: true });
    w.put('Ada', 1, 10);
    expect(listings()).toHaveLength(3);
  });
});

describe('buying', () => {
  it('moves the lot, the price and the fee once, however many ask', () => {
    const calls: unknown[][] = [];
    const note = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
    w.pm.setOutcomeSink({ event: note('event'), marketSale: note('sale'), marketListing: note('listing'), item: vi.fn(), rewardXp: vi.fn(), skill: vi.fn() } as unknown as GameOutcomeSink);
    const id = w.put('Ada', 4, 110);
    expect(w.market.buy('Bo', id, 110)).toEqual({ type: 'market_result', action: 'buy', ok: true, listingId: id });
    expect(w.market.buy('Cy', id, 110)).toMatchObject({ ok: false, message: 'That was just sold or taken down.' });
    expect([w.gold('Ada'), w.gold('Bo'), w.gold('Cy')]).toEqual([1_105, 890, 1_000]);
    expect([w.gems('Ada'), w.gems('Bo')]).toEqual([6, 14]);
    expect(w.market.system.recentSales()).toEqual([{ at: NOW, itemId: 'gem', quantity: 4, price: 110, fee: 5, seller: 'Ada', buyer: 'Bo' }]);
    expect(w.total()).toEqual(ALL);
    expect(calls).toEqual([
      ['listing', 'Ada', 'gem', 'listed', 4],
      ['event', ['Bo'], 'gold_market_paid', 110],
      ['event', ['Ada'], 'gold_market_earned', 105],
      ['event', ['Bo', 'Ada'], 'gold_market_fees', 5],
      ['sale', 'Bo', 'Ada', 'gem', 4, 110],
    ]);
  });

  it.each<[string, (id: string) => unknown]>([
    ['their own', id => w.market.buy('Ada', id, 100)],
    ['at another price', id => w.market.buy('Bo', id, 99)],
    ['without a price', id => w.market.buy('Bo', id, undefined as never)],
    ['with too little gold', id => { w.session('Bo').deductGold(901); return w.market.buy('Bo', id, 100); }],
    ['with no room', id => { w.session('Bo').addToInventory('gem', MAX_STACK - START_GEMS - 3); return w.market.buy('Bo', id, 100); }],
    ['past its time but not yet swept up', id => { vi.setSystemTime(NOW + 48 * HOUR); return w.market.buy('Bo', id, 100); }],
    ['that is gone from the game', id => { delete w.items.gem; w.content.contentEpoch++; return w.market.buy('Bo', id, 100); }],
    ['while the Market is closed', id => { w.economy = { bagSalePercent: 100, marketMaxListings: 0 }; return w.market.buy('Bo', id, 100); }],
    ['that never was', () => w.market.buy('Bo', 'mkt_x', 100)],
  ])('refuses a lot %s and moves nothing', (_what, act) => {
    const id = w.put('Ada', 4, 100);
    const before = () => [w.gold('Ada'), w.gems('Ada'), listings().length, w.market.system.recentSales().length];
    const was = before();
    expect(act(id)).toMatchObject({ action: 'buy', ok: false, message: expect.any(String) });
    expect(before()).toEqual(was);
    expect(w.gems('Bo')).not.toBe(START_GEMS + 4);
    expect(w.gold('Bo')).toBeGreaterThanOrEqual(99);
  });

  it('keeps the fee and the time a lot was listed with', () => {
    const id = w.put('Ada', 1, 100);
    w.economy = { bagSalePercent: 100, marketFeePercent: 50, marketHours: 1 };
    later(2 * HOUR);
    w.buy('Bo', id);
    expect(w.gold('Ada')).toBe(1_095);
    const next = w.put('Ada', 1, 100);
    expect(w.market.system.get(next)).toMatchObject({ feePercent: 50, expiresAt: Date.now() + HOUR });
    w.buy('Bo', next);
    expect(w.gold('Ada')).toBe(1_145);
  });

  it('sends what a full purse can\'t hold to the mailbox, where it can only be taken', () => {
    w.session('Ada').grantGold(MAX_GOLD - START_GOLD - 45);
    w.buy('Bo', w.put('Ada', 1, 100));
    expect(w.gold('Ada')).toBe(MAX_GOLD);
    const [entry] = w.mail('Ada');
    expect(entry).toMatchObject({ gold: 50, fromUsername: 'Market', market: 'sold', returned: true });
    expect(w.pm.denyGift('Ada', entry.id, true)).toMatch(/can't be sent back/);
    later(400 * 24 * HOUR);
    expect(w.mail('Ada')).toHaveLength(1);
    w.session('Ada').deductGold(50);
    expect(w.pm.acceptGift('Ada', entry.id)).toBeNull();
    expect(w.gold('Ada')).toBe(MAX_GOLD);
  });

  it('tells the seller about sales close together at once', () => {
    const notify = vi.spyOn(w.pm.notify, 'notify');
    const sold = () => notify.mock.calls.filter(([, key]) => key === 'market_sold').map(([name, , vars]) => [name, vars.body]);
    for (let i = 0; i < 3; i++) w.buy('Bo', w.put('Ada', 1, 100));
    later(30_000);
    expect(sold()).toEqual([]);
    later(30_000);
    expect(sold()).toEqual([['Ada', '3 of your lots sold. You got 285 gold.']]);
    w.buy('Bo', w.put('Ada', 2, 100));
    w.pm.addShutdownLog();
    expect(sold()[1]).toEqual(['Ada', 'Test Gem x2 sold. You got 95 gold.']);
    later(HOUR);
    expect(sold()).toHaveLength(2);
  });
});

describe('a lot that doesn\'t sell', () => {
  it('comes back when it is taken down, but only to its seller', () => {
    const id = w.put('Ada', 4, 100);
    expect(w.market.cancel('Bo', id)).toMatchObject({ ok: false });
    expect(w.market.cancel('Ada', id)).toMatchObject({ ok: true });
    expect(w.market.cancel('Ada', id)).toMatchObject({ ok: false });
    expect(w.gems('Ada')).toBe(START_GEMS);
    expect(w.total()).toEqual(ALL);
  });

  it('can be taken down while the Market is closed, and into the mailbox when the bags are full', () => {
    const id = w.put('Ada', 4, 100);
    w.economy = { bagSalePercent: 100, marketMaxListings: 0 };
    w.session('Ada').addToInventory('gem', MAX_STACK - 6);
    expect(w.market.cancel('Ada', id)).toMatchObject({ ok: true, message: expect.stringContaining('mailbox') });
    expect(w.mail('Ada')).toMatchObject([{ itemId: 'gem', quantity: 4, market: 'unsold', returned: true }]);
  });

  it('comes back by itself when its time is up, once, and the seller hears of it', () => {
    const notify = vi.spyOn(w.pm.notify, 'notify');
    w.put('Ada', 4, 100);
    later(48 * HOUR - 1);
    expect(listings()).toHaveLength(1);
    later(60_000);
    later(60_000);
    expect(listings()).toEqual([]);
    expect(w.gems('Ada')).toBe(START_GEMS);
    expect(notify.mock.calls.filter(([, key]) => key === 'market_unsold').map(([name, , vars]) => [name, vars.body])).toEqual([['Ada', 'Test Gem x4 didn\'t sell and is back in your bags.']]);
  });

  it('stays with its seller while its item is gone from the game', () => {
    const id = w.put('Ada', 4, 100);
    delete w.items.gem;
    w.content.contentEpoch++;
    expect(page('Bo').total).toBe(0);
    expect(page('Ada', {}, 'mine')).toMatchObject({ listings: [{ id }], itemDefinitions: {} });
    expect(w.market.cancel('Ada', id)).toMatchObject({ ok: true });
  });
});

describe('the seller', () => {
  it('has every lot back before they are suspended, and in their save', async () => {
    w.put('Ada', 4, 100);
    w.put('Ada', 1, 100);
    const kept = w.put('Bo', 1, 100);
    w.suspended.add('Ada');
    await w.pm.banPlayer('Ada', w.disk.playerStore);
    expect(listings().map(({ id }) => id)).toEqual([kept]);
    expect(w.disk.players.get('Ada')!.character!.inventory.gem).toBe(START_GEMS);
    expect(w.disk.market.listings).toHaveLength(1);
    expect(w.market.list('Ada', 'gem', 1, 100)).toMatchObject({ ok: false });
  });

  it('gets lots back by mail when a crash left them up after a suspension', async () => {
    w.put('Ada', 4, 100);
    await w.save();
    w.suspended.add('Ada');
    await w.boot();
    w.pm.tickAllCrafting();
    expect(listings()).toEqual([]);
    expect(w.mail('Ada')).toMatchObject([{ itemId: 'gem', quantity: 4, market: 'unsold' }]);
  });

  it('is paid by mail while they have no session', async () => {
    const id = w.put('Ada', 4, 100);
    await w.save();
    w.disk.players.delete('Ada');
    await w.boot();
    expect(w.buy('Bo', id)).toMatchObject({ ok: true });
    expect(w.mail('Ada')).toMatchObject([{ gold: 95, market: 'sold' }]);
  });

  it('keeps their lots, sales and waiting news under a new name', async () => {
    const notify = vi.spyOn(w.pm.notify, 'notify');
    w.buy('Bo', w.put('Ada', 1, 100));
    const id = w.put('Ada', 1, 100);
    w.accountNames = ['Zelda', 'Bo', 'Cy'];
    expect(w.pm.renamePlayer('Ada', 'Zelda')).toBe('moved');
    await w.save();
    expect(w.disk.market).toMatchObject({ listings: [{ seller: 'Zelda' }], sales: [{ seller: 'Zelda', buyer: 'Bo' }] });
    w.buy('Bo', id);
    later(60_000);
    expect(notify.mock.calls.filter(([, key]) => key === 'market_sold').map(([name]) => name)).toEqual(['Zelda']);
    expect(w.total()).toEqual(ALL);
  });

  it('loses lots and sales to a master reset', async () => {
    w.buy('Bo', w.put('Ada', 1, 100));
    w.put('Ada', 1, 100);
    w.pm.masterReset();
    await w.save();
    expect(w.disk.market).toEqual({ listings: [], sales: [] });
  });
});

it('never makes or loses a coin or a gem over thousands of moves, with purses and bags near full', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
  w.session('Ada').grantGold(MAX_GOLD - START_GOLD - 500);
  w.session('Cy').addToInventory('gem', MAX_STACK - START_GEMS - 2);
  w.economy = { bagSalePercent: 100, marketFeePercent: 13, marketHours: 1 };
  const all = w.total();
  let sold = 0;
  for (let i = 0; i < 4_000; i++) {
    const who = NAMES[random(3)];
    const lot = listings()[random(Math.max(1, listings().length))];
    const act = random(10);
    if (act < 4) w.market.list(who, 'gem', random(6), random(200));
    else if (act < 7 && lot) sold += w.market.buy(who, lot.id, lot.price).ok ? 1 : 0;
    else if (act === 7 && lot) w.market.cancel(who, lot.id);
    else if (act === 8) later(random(20) * 60_000);
    else for (const entry of [...w.mail(who)].slice(0, 2)) w.pm.acceptGift(who, entry.id);
    if (i % 50 === 0) expect(w.total(), `after ${i} moves`).toEqual(all);
  }
  expect(w.total()).toEqual(all);
  expect(sold).toBeGreaterThan(100);
});

describe('browsing', () => {
  const lot = (id: string, over: Partial<MarketListing> = {}): MarketListing =>
    ({ id, seller: 'Ada', itemId: 'gem', quantity: 1, price: 10, feePercent: 5, listedAt: NOW, expiresAt: NOW + HOUR, ...over });
  const ids = (query: Partial<MarketQuery> = {}) => page('Bo', query).listings.map(({ id }) => id);
  const restore = (...lots: MarketListing[]) => w.market.system.restore({ listings: lots, sales: [] });

  it('sorts by price each, newest and ending soonest', () => {
    restore(lot('dear'), lot('cheap', { quantity: 4, price: 20, listedAt: NOW - 5 }), lot('late', { price: 50, expiresAt: NOW + 5, listedAt: NOW - 9 }));
    expect(ids()).toEqual(['cheap', 'dear', 'late']);
    expect(ids({ sort: 'newest' })).toEqual(['dear', 'cheap', 'late']);
    expect(ids({ sort: 'ending' })[0]).toBe('late');
  });

  it('filters by name, exact item, kind, rarity and what the class can wear', () => {
    restore(lot('gem'), lot('vest', { itemId: 'vest' }), lot('wand', { itemId: 'wand' }), lot('over', { expiresAt: NOW }));
    expect(ids({ text: ' OAK ' })).toEqual(['vest']);
    expect(ids({ itemId: 'wand' })).toEqual(['wand']);
    expect(ids({ kind: 'weapon' })).toEqual(['wand']);
    expect(ids({ kind: 'armor' })).toEqual(['vest']);
    expect(ids({ kind: 'material' })).toEqual(['gem']);
    expect(ids({ rarity: 'rare' })).toEqual(['vest']);
    expect(ids({ usable: true })).toEqual(['vest']);
    w.items.vest = { ...w.items.vest, name: 'Elm Vest' };
    w.content.contentEpoch++;
    expect(ids({ text: 'oak' })).toEqual([]);
  });

  it('finds a rune by its room, but only for someone who has found that room', () => {
    w.items.rune = { id: 'rune', name: 'Test Rune', rarity: 'common', value: 1, rune: {} } as never;
    w.rooms['tile-start'] = { id: 'tile-start', name: 'Old Mill' } as never;
    w.rooms['far-room'] = { id: 'far-room', name: 'Secret Glade' } as never;
    w.content.contentEpoch++;
    restore(lot('near', { itemId: runeKey('rune', 'tile-start')! }), lot('far', { itemId: runeKey('rune', 'far-room')! }));
    expect(w.session('Bo').isTileIdUnlocked('tile-start')).toBe(true);
    expect(ids({ text: 'test rune' })).toEqual(['near', 'far']);
    expect(ids({ text: 'Test Rune: Old Mill' })).toEqual(['near']);
    expect(ids({ text: 'old mill' })).toEqual(['near']);
    for (const text of ['secret', 'Test Rune: Secret Glade', 'test rune:s']) expect(ids({ text })).toEqual([]);
    expect(ids({ text: 'test rune:' })).toEqual(['near']);
  });

  it('keeps every order right while lots come and go', () => {
    let seed = 11;
    const random = (n: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
    const market = new MarketSystem();
    const sorts = Object.keys(MARKET_SORTS) as MarketSort[];
    const { id: _id, ...fields } = lot('');
    const read = (from: MarketSystem, sort: MarketSort) => from.search({ ...DEFAULT_MARKET_QUERY, sort }, w.content, null, 0).listings.map(({ id }) => id);
    for (let i = 0; i < 600; i++) {
      const all = market.all();
      if (random(5) < 3 || all.length === 0) market.add({ ...fields, quantity: 1 + random(3), price: 1 + random(5), listedAt: random(4), expiresAt: 1 + random(4) });
      else market.take(all[random(all.length)].id);
      if (i === 300) market.rename('Ada', 'Zelda');
      const fresh = new MarketSystem();
      fresh.restore(market.snapshot().state);
      for (const sort of sorts) expect(read(market, sort), `${sort} after ${i}`).toEqual(read(fresh, sort));
    }
    market.clear();
    expect(read(market, 'price')).toEqual([]);
  });

  it('gives 20 to a page and says how many there are', () => {
    restore(...Array.from({ length: 45 }, (_, i) => lot(`l${i}`, { price: i + 1 })));
    expect(page('Bo')).toMatchObject({ total: 45, query: DEFAULT_MARKET_QUERY });
    expect(ids({ page: 1 })[0]).toBe('l20');
    expect(ids({ page: 2 })).toHaveLength(5);
    expect(ids({ page: 3 })).toEqual([]);
  });

  it('repeats the question it understood', () => {
    const asked = { text: 'x'.repeat(99), kind: 'constructor', rarity: 'shiny', sort: 5, page: -3, usable: 'yes' };
    expect(w.market.page('Bo', 'browse', asked)!.query).toEqual({ ...DEFAULT_MARKET_QUERY, text: 'x'.repeat(60) });
    expect(parseMarketQuery(null)).toEqual(DEFAULT_MARKET_QUERY);
  });
});

it('keeps 30 days of sales, and no more than its limit', () => {
  const market = new MarketSystem();
  const sale = { itemId: 'gem', quantity: 1, price: 1, fee: 0, seller: 'Ada', buyer: 'Bo' };
  market.recordSale({ ...sale, at: 0 });
  market.recordSale({ ...sale, at: SALES_KEEP_MS });
  expect(market.recentSales()).toHaveLength(1);
  market.restore({ listings: [], sales: Array.from({ length: MAX_SALES_KEPT }, (_, at) => ({ ...sale, at })) });
  market.recordSale({ ...sale, at: MAX_SALES_KEPT });
  expect(market.recentSales()).toHaveLength(MAX_SALES_KEPT);
  expect(market.recentSales()[0].at).toBe(1);
});

describe('saving', () => {
  /** Each acts on lots that were saved, and leaves everything in place but moved. */
  const STEPS: [string, () => unknown][] = [
    ['listing', () => w.put('Ada', 3, 200)],
    ['buying', () => expect(w.buy('Bo', listings()[0].id)).toMatchObject({ ok: true })],
    ['buying from someone with a full purse', () => { w.session('Ada').grantGold(MAX_GOLD); w.buy('Bo', listings()[0].id); }],
    ['taking down', () => expect(w.market.cancel('Ada', listings()[0].id)).toMatchObject({ ok: true })],
    ['running out with full bags', () => { w.session('Ada').addToInventory('gem', MAX_STACK - w.gems('Ada')); later(48 * HOUR); }],
    ['a suspension', () => { w.market.takeDownAll('Ada'); }],
    ['a sale and taking the gold out of the mailbox', () => {
      w.session('Ada').grantGold(MAX_GOLD - w.gold('Ada') - 10);
      w.buy('Bo', listings()[0].id);
      w.session('Ada').deductGold(500);
      expect(w.pm.acceptGift('Ada', w.mail('Ada')[0].id)).toBeNull();
    }],
  ];

  it.each(STEPS)('survives a crash at any write after %s', async (_what, act) => {
    for (let cut = 1; ; cut++) {
      vi.setSystemTime(NOW);
      w = new MarketWorld();
      await w.start();
      w.put('Ada', 4, 100);
      await w.save();
      const before = { total: w.total(), market: structuredClone(w.disk.market) };
      act();
      const after = w.total();
      w.disk.writes = [];
      w.disk.failAt = (_name, count) => count >= cut;
      const failed = await w.save().then(() => false, () => true);
      const reached = w.disk.writes.length >= cut;
      w.disk.failAt = () => false;
      await w.boot();
      // Nothing of it was kept, or all of it.
      const undone = JSON.stringify(w.disk.market) === JSON.stringify(before.market);
      expect(w.total(), `cut at write ${cut}`).toEqual(undone ? before.total : after);
      const now = w.total();
      await w.save();
      await w.boot();
      expect(w.total(), `saved again after a cut at write ${cut}`).toEqual(now);
      if (!reached) {
        expect(failed).toBe(false);
        expect(undone).toBe(false);
        expect(cut).toBeGreaterThan(3);
        return;
      }
    }
  });

  it.each(['mailboxes', 'market', 'guilds', 'player Ada', 'player Bo'])('survives a server that goes on and then crashes when only %s can\'t be written', async (file) => {
    const id = w.put('Ada', 4, 100);
    await w.save();
    w.session('Ada').grantGold(MAX_GOLD - START_GOLD - 10);
    const all = w.total();
    w.buy('Bo', id);
    w.disk.failAt = name => name === file;
    await w.save().catch(() => {});
    w.put('Bo', 2, 50);
    await w.save().catch(() => {});
    w.disk.failAt = () => false;
    await w.boot();
    expect(w.total()).toEqual(all);
    expect(listings()).toHaveLength(1);
    expect(w.gems('Bo')).toBe(12);
  });

  it('writes no part of a sale while the journal can\'t be written, but saves everyone else', async () => {
    const id = w.put('Ada', 4, 100);
    await w.save();
    w.disk.writes = [];
    w.disk.failAt = name => name === 'journal';
    w.buy('Bo', id);
    for (let pass = 0; pass < 3; pass++) {
      w.disk.writes = [];
      await expect(w.save()).rejects.toThrow('journal');
      expect(w.disk.writes).toEqual(['journal', 'player Cy']);
    }
    const crashed = structuredClone({ players: w.disk.players, market: w.disk.market });
    w.disk.failAt = () => false;
    await w.save();
    expect(w.disk.market).toMatchObject({ listings: [], sales: [{ buyer: 'Bo' }] });
    expect(w.disk.players.get('Bo')!.character!.inventory.gem).toBe(14);

    w.disk.players = crashed.players;
    w.disk.market = crashed.market;
    await w.boot();
    expect(w.total()).toEqual(ALL);
    expect(listings()).toHaveLength(1);
  });

  it('takes in what happens while a pass is being written with the next one', async () => {
    const id = w.put('Ada', 4, 100);
    w.disk.failAt = (name) => {
      if (name === 'market') w.buy('Bo', id);
      return false;
    };
    await w.save();
    w.disk.failAt = () => false;
    expect(w.disk.market.listings).toHaveLength(1);
    expect(listings()).toEqual([]);
    await w.save();
    await w.boot();
    expect(w.disk.market.listings).toEqual([]);
    expect(w.total()).toEqual(ALL);
  });

  it('writes the file only when something changed', async () => {
    w.put('Ada', 4, 100);
    await w.save();
    w.disk.writes = [];
    await w.save();
    expect(w.disk.writes).not.toContain('market');
    expect(w.disk.writes).not.toContain('journal');
  });
});

describe('the file', () => {
  let dir: string;
  let file: string;
  const good: MarketListing = { id: 'a', seller: 'Ada', itemId: 'gem', quantity: 1, price: 10, feePercent: 5, listedAt: 1, expiresAt: 2 };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'market-'));
    file = join(dir, 'market', 'state.json');
    await mkdir(join(dir, 'market'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('starts empty and keeps what it is given', async () => {
    const store = new JsonMarketStore(file);
    expect(await store.load()).toEqual({ listings: [], sales: [] });
    const saved = { listings: [good], sales: [{ at: 1, itemId: 'gem', quantity: 1, price: 5, fee: 0, seller: 'Ada', buyer: 'Bo' }] };
    await store.save(saved);
    expect(await store.load()).toEqual(saved);
  });

  it('leaves out lots it can\'t read one by one, and logs them whole', async () => {
    const bad = [{ ...good, price: '10' }, { ...good, quantity: 0 }, { ...good, seller: '' }, null, { ...good, expiresAt: null }];
    await writeFile(file, JSON.stringify({ listings: [bad[0], good, ...bad.slice(1)], sales: [{ at: 'x' }] }));
    expect(await new JsonMarketStore(file).load()).toEqual({ listings: [good], sales: [] });
    expect(vi.mocked(console.error).mock.calls.flat().join()).toContain(JSON.stringify(bad[0]));
  });

  it.each(['{"listings": [', '[]', '{}', 'null'])('moves %s aside instead of writing over it', async (text) => {
    await writeFile(file, text);
    expect(await new JsonMarketStore(file).load()).toEqual({ listings: [], sales: [] });
    const [aside] = await readdir(join(dir, 'market'));
    expect(aside).toMatch(/unreadable/);
    expect(await readFile(join(dir, 'market', aside), 'utf8')).toBe(text);
  });
});
