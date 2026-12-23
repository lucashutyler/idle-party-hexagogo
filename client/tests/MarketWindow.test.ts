import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMarketListing, ItemDefinition, MarketAction, MarketQuery, MarketView, ServerErrorCode, ServerMarketPageMessage, ServerMarketResultMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { parseMarketQuery } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { openMarket } from '../src/ui/MarketWindow';
import type { MarketOptions } from '../src/ui/MarketWindow';
import { buyProblem, priceEach, timeLeftText } from '../src/ui/marketText';
import { dismissTop } from '../src/ui/ModalStack';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 0, 1);
const VEST = 'vest~u1';
const item = (id: string, name: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name, rarity: 'common', value: 2, ...extra });
const DEFS: Record<string, ItemDefinition> = {
  gem: item('gem', 'Test Gem'),
  [VEST]: item(VEST, 'Oak <Vest> +1', { rarity: 'rare', value: 40, equipSlot: 'chest', classRestriction: ['Mage'], variant: { baseId: 'vest', upgrade: 1 } as ItemDefinition['variant'] }),
  seal: item('seal', 'Quest Seal'),
};
const RULES = { open: true, feePercent: 5, hours: 48, maxListings: 3 };
const lot = (id: string, extra: Partial<ClientMarketListing> = {}): ClientMarketListing => ({ id, itemId: 'gem', quantity: 20, price: 300, listedAt: NOW, expiresAt: NOW + 31.5 * HOUR, ...extra });

function fakeClient() {
  const sets = { states: new Set<(s: ServerStateMessage) => void>(), errors: new Set<(m: string, code?: ServerErrorCode) => void>(), pages: new Set<(m: ServerMarketPageMessage) => void>(), results: new Set<(m: ServerMarketResultMessage) => void>() };
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    lastState: {
      username: 'alice', itemDefinitions: DEFS,
      character: { className: 'Knight', gold: 500, inventory: { gem: 90, [VEST]: 1, seal: 1 }, equipment: {}, questKeptItemIds: ['seal'], loadouts: [] },
    } as unknown as ServerStateMessage,
    subscribe: on(sets.states), onServerError: on(sets.errors), onMarketPage: on(sets.pages), onMarketResult: on(sets.results),
    sendRequestMarket: vi.fn((_view: MarketView, _query?: Partial<MarketQuery>) => true),
    sendMarketList: vi.fn(() => true), sendMarketBuy: vi.fn(() => true), sendMarketCancel: vi.fn(() => true),
  };
  const page = (view: MarketView, listings: ClientMarketListing[], extra: Partial<ServerMarketPageMessage> = {}): void => {
    const query = parseMarketQuery(client.sendRequestMarket.mock.calls.filter(([v]) => v === view).at(-1)?.[1]);
    for (const l of [...sets.pages]) l({ type: 'market_page', view, query, listings, total: listings.length, itemDefinitions: DEFS, rules: RULES, now: NOW, ...extra });
  };
  return {
    client, page,
    open: (options?: MarketOptions) => openMarket(client as unknown as GameClient, { getSkillContent: () => ({ skills: {} }) } as never, options),
    result: (action: MarketAction, ok: boolean, message?: string, listingId?: string) => { for (const l of [...sets.results]) l({ type: 'market_result', action, ok, message, listingId }); },
    error: (message: string, code: ServerErrorCode) => { for (const l of [...sets.errors]) l(message, code); },
    listening: () => Object.values(sets).reduce((sum, set) => sum + set.size, 0),
  };
}

const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const tab = (id: string) => one(`.market-tabs [data-seg="${id}"]`).click();
const type = (name: string, value: string) => {
  const input = one<HTMLInputElement>(`.market-sell [name="${name}"]`);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const submit = () => one('.market-sell form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
const settled = () => vi.advanceTimersByTimeAsync(0);
const problem = () => one('.market-problem').textContent;
const notice = () => one('.market-message[role="status"]').textContent;

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('Market wording', () => {
  it('says the price of one, the time left and what stops a purchase', () => {
    expect([[300, 20], [100, 3], [1, 20], [5_000, 2]].map(([price, quantity]) => priceEach({ price, quantity }))).toEqual(['15', '33.3', '0.05', '2,500']);
    expect([0, 1, 59 * 60_000, HOUR, 31.5 * HOUR, 48 * HOUR].map(timeLeftText)).toEqual(['ended', '1m left', '59m left', '1h left', '31h left', '2d left']);
    const { client: { lastState } } = fakeClient();
    expect(buyProblem(lot('a', { quantity: 9 }), lastState)).toBeNull();
    expect(buyProblem(lot('a', { quantity: 10 }), lastState)).toContain('You have 90 and can carry 99');
    expect(buyProblem(lot('a', { price: 501 }), lastState)).toBe('You need 1 more gold.');
  });
});

describe('Market window', () => {
  it('shows lots, asks before buying and says what happened', async () => {
    const t = fakeClient();
    t.open();
    t.page('browse', [lot('a', { quantity: 5 }), lot('b', { mine: true, feePercent: 5 }), lot('c', { itemId: VEST, quantity: 1 }), lot('d', { price: 900, quantity: 1 }), lot('e', { expiresAt: NOW - 1 })]);
    expect(one('.market-row').textContent!.replace(/\s+/g, ' ')).toContain('×5 60 each 31h left');
    expect(document.querySelectorAll('.market-row')[2].textContent).toContain('Oak <Vest> +1');
    expect(one('[data-buy="b"]')).toBeNull();
    expect(one<HTMLButtonElement>('[data-buy="e"]').disabled).toBe(true);

    one('[data-buy="d"]').click();
    expect(one('.confirm-note').textContent).toBe('You need 400 more gold.');
    expect(one<HTMLButtonElement>('.confirm-ok').disabled).toBe(true);
    one('.confirm-cancel').click();
    await settled();
    one('[data-buy="c"]').click();
    expect(one('.confirm-note').textContent).toContain('A Knight can\'t wear this');
    one('.confirm-cancel').click();
    await settled();
    expect(t.client.sendMarketBuy).not.toHaveBeenCalled();

    one('[data-buy="a"]').click();
    expect(one('.confirm-title').textContent).toBe('Buy 5 Test Gem for 300 gold?');
    expect(one('.confirm-body').textContent).toContain('200 gold left');
    one('.confirm-ok').click();
    await settled();
    expect(t.client.sendMarketBuy).toHaveBeenCalledWith('a', 300);
    expect(one<HTMLButtonElement>('[data-buy="a"]').disabled).toBe(true);
    t.result('buy', false, 'That was just sold or taken down.', 'a');
    expect(problem()).toBe('That was just sold or taken down.');
    expect(t.client.sendRequestMarket).toHaveBeenCalledTimes(2);
    t.page('browse', [lot('d')]);
    expect(problem()).toBe('That was just sold or taken down.');

    one('[data-buy="d"]').click();
    await settled();
    expect(one('.confirm-note').textContent).toContain('no room');
  });

  it('searches after a pause, filters, turns pages and drops a late answer', async () => {
    const t = fakeClient();
    t.open();
    const lastQuery = () => t.client.sendRequestMarket.mock.calls.at(-1)![1];
    t.page('browse', [lot('a')], { total: 45 });
    expect(one('.market-pager').textContent).toContain('Page 1 of 3');
    one('[data-pager="next"]').click();
    expect(lastQuery()).toMatchObject({ page: 1 });
    t.page('browse', [lot('a')], { total: 45 });
    const search = one<HTMLInputElement>('.market-search');
    search.value = 'vest';
    search.dispatchEvent(new Event('input'));
    expect(t.client.sendRequestMarket).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(lastQuery()).toMatchObject({ text: 'vest', page: 0 });
    const kind = one<HTMLSelectElement>('[name="kind"]');
    kind.value = 'armor';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    one('.market-usable').click();
    expect(lastQuery()).toMatchObject({ text: 'vest', kind: 'armor', usable: true });
    search.value = 'oak';
    search.dispatchEvent(new Event('input'));
    one('.market-usable').click();
    expect(lastQuery()).toMatchObject({ text: 'oak', kind: 'armor', usable: false, page: 0 });
    t.page('browse', [lot('late')], { query: parseMarketQuery({ text: 'vest' }) });
    expect(one('[data-buy="late"]')).toBeNull();
    t.page('browse', []);
    expect(one('.market-results').textContent).toContain('Nothing for sale matches that.');
  });

  it('lists from the bags at a price that is allowed, then shows the player\'s lots', () => {
    const t = fakeClient();
    t.open({ sellItemId: 'gem' });
    t.page('mine', []);
    expect(one('.market-sell').getAttribute('aria-label')).toBe('Sell Test Gem');
    expect(t.client.sendRequestMarket).toHaveBeenLastCalledWith('browse', expect.objectContaining({ itemId: 'gem' }));
    t.page('browse', [lot('m', { mine: true, price: 200 }), lot('a')]);
    expect(one('.market-sell-lowest').textContent).toBe('Lowest on the Market now: 15 each.');
    type('quantity', '20');
    type('price', '39');
    expect(one('.market-sell-payout').textContent).toContain('at least 40 gold');
    submit();
    expect(one('.guild-form-error').textContent).toContain('lowest price');
    type('price', '300');
    expect(one('.market-sell-payout').textContent).toBe('15 each. You get 285 gold after the 5% fee. Listed for 48 hours.');
    submit();
    submit();
    expect(t.client.sendMarketList).toHaveBeenCalledTimes(1);
    expect(t.client.sendMarketList).toHaveBeenCalledWith('gem', 20, 300, expect.objectContaining({ feePercent: 5, hours: 48 }));
    t.result('list', false, 'You don\'t have that any more.');
    expect(one('.guild-form-error').textContent).toBe('You don\'t have that any more.');
    submit();
    t.result('list', true);
    expect(one('.market-sell')).toBeNull();
    t.page('mine', [lot('n', { mine: true, feePercent: 5 })]);
    expect(notice()).toBe('Test Gem x20 is on the Market for 300 gold.');
    expect(one('.market-note').textContent).toContain('1 of 3 lots used.');
    expect(one('.market-facts').textContent).toContain('you get 285g');
  });

  it('takes a lot down, also one whose item is gone, and passes on where it went', () => {
    const t = fakeClient();
    t.open({ tab: 'mine' });
    t.page('mine', [lot('gone', { mine: true, itemId: 'nothing' })]);
    expect(one('.market-row').textContent).toContain('Item that is gone');
    expect(one('[data-look]')).toBeNull();
    one('[data-take-down]').click();
    one('[data-take-down]').click();
    expect(t.client.sendMarketCancel).toHaveBeenCalledTimes(1);
    t.result('cancel', true, 'It is in your mailbox.', 'gone');
    expect(notice()).toBe('You took Item that is gone down. It is in your mailbox.');
  });

  it('shows the new fee and time after a refusal because they changed', () => {
    const t = fakeClient();
    t.open({ sellItemId: 'gem' });
    t.page('mine', []);
    type('price', '100');
    submit();
    t.client.sendRequestMarket.mockClear();
    t.result('list', false, 'The Market\'s fee or time has changed since you looked. Nothing was listed.');
    expect(t.client.sendRequestMarket.mock.calls.map(([view]) => view).sort()).toEqual(['browse', 'mine']);
    const rules = { ...RULES, feePercent: 50, hours: 1 };
    t.page('mine', [], { rules });
    t.page('browse', [], { rules });
    expect(one('.guild-form-error').textContent).toContain('has changed');
    expect(one('.market-sell-payout').textContent).toBe('You get 50 gold after the 50% fee. Listed for 1 hour.');
    expect(one('.market-note').textContent).toContain('keeps 50%');
    submit();
    expect(t.client.sendMarketList).toHaveBeenLastCalledWith('gem', 1, 100, { feePercent: 50, hours: 1 });
  });

  it('says when an action got no answer, and still tells a late one', async () => {
    const t = fakeClient();
    t.open();
    t.page('browse', [lot('a', { quantity: 1 }), lot('b', { quantity: 1 })]);
    one('[data-buy="a"]').click();
    one('.confirm-ok').click();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(problem()).toContain('Look in your bags');
    t.page('browse', [lot('b', { quantity: 1 })]);
    expect(problem()).toContain('Look in your bags');
    one('[data-buy="b"]').click();
    one('.confirm-ok').click();
    await settled();
    t.result('buy', true, undefined, 'a');
    expect(notice()).toBe('You bought Test Gem for 300 gold.');
    expect(problem()).toBe('');
    expect(one<HTMLButtonElement>('[data-buy="b"]').disabled).toBe(true);
    t.result('buy', false, 'That was just sold or taken down.', 'b');
    expect(problem()).toBe('That was just sold or taken down.');
    t.result('buy', true, undefined, 'b');
    expect(problem()).toBe('That was just sold or taken down.');

    tab('mine');
    t.page('mine', [lot('m', { mine: true })]);
    one('[data-take-down]').click();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(problem()).toContain('Look at your lots');
  });

  it('keeps keyboard focus in the list when pages turn and rows go', () => {
    const t = fakeClient();
    t.open();
    t.page('browse', [lot('a')], { total: 45 });
    one('[data-pager="next"]').focus();
    one('[data-pager="next"]').click();
    t.page('browse', [lot('b')], { total: 45 });
    expect(document.activeElement).toBe(one('[data-pager="next"]'));
    one('[data-pager="next"]').click();
    expect(t.client.sendRequestMarket.mock.calls.at(-1)![1]).toMatchObject({ page: 2 });
    t.page('browse', [lot('c')], { total: 45 });
    expect(document.activeElement).toBe(one('.market-results'));
    one('[data-pager="previous"]').click();
    expect(t.client.sendRequestMarket.mock.calls.at(-1)![1]).toMatchObject({ page: 1 });

    tab('mine');
    t.page('mine', [lot('m', { mine: true }), lot('n', { mine: true })]);
    one('[data-take-down="m"]').focus();
    one('[data-take-down="m"]').click();
    t.result('cancel', true, undefined, 'm');
    t.page('mine', [lot('n', { mine: true })]);
    expect(document.activeElement).toBe(one('.market-results'));
  });

  it('offers what may be sold, warns about good gear and stops at the limit', () => {
    const t = fakeClient();
    t.open({ tab: 'sell' });
    t.page('mine', []);
    const rows = [...document.querySelectorAll('.guild-bank-row')].map(row => row.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Rare · Enhanced');
    one(`.guild-bank-move[data-item-id="${VEST}"]`).click();
    expect(one('.market-sell .confirm-note').textContent).toContain('Rare · Enhanced.');
    expect(one('.market-sell .guild-form-field').hidden).toBe(true);
    dismissTop();
    tab('mine');
    tab('sell');
    t.page('mine', [lot('1'), lot('2'), lot('3')]);
    expect(one('.market-note-strong').textContent).toContain('All 3 of your lots are used.');
    expect(one<HTMLButtonElement>('.guild-bank-move').disabled).toBe(true);
  });

  it('while the Market is closed only takes lots down', () => {
    const t = fakeClient();
    const rules = { ...RULES, open: false, maxListings: 0 };
    t.open({ sellItemId: 'gem' });
    t.page('mine', [lot('a', { mine: true })], { rules });
    expect(one('.market-sell')).toBeNull();
    expect(one('.market-results').textContent).toContain('closed right now');
    expect(one('.guild-bank-row')).toBeNull();
    tab('browse');
    t.page('browse', [lot('b')], { rules });
    expect(one('[data-buy]')).toBeNull();
    expect(one('.market-controls').hidden).toBe(true);
    tab('mine');
    t.page('mine', [lot('a', { mine: true })], { rules });
    expect(one('[data-take-down]')).not.toBeNull();
  });

  it('works again after a refusal or no answer, and leaves nothing behind', async () => {
    const t = fakeClient();
    t.open({ tab: 'mine' });
    await vi.advanceTimersByTimeAsync(8_000);
    expect(problem()).toContain('didn\'t answer');
    one('.market-retry').click();
    t.page('mine', [lot('a', { mine: true })]);
    expect(problem()).toBe('');
    one('[data-take-down]').click();
    t.error('You\'re only looking.', 'view_only');
    expect(one<HTMLButtonElement>('[data-take-down]').disabled).toBe(false);
    one('[data-take-down]').click();
    tab('browse');
    await vi.advanceTimersByTimeAsync(8_000);
    tab('mine');
    expect(one<HTMLButtonElement>('[data-take-down]').disabled).toBe(false);
    t.open();
    expect(document.querySelectorAll('.market-modal')).toHaveLength(1);
    dismissTop();
    expect(document.querySelectorAll('.market-modal')).toHaveLength(0);
    expect(t.listening()).toBe(0);
  });
});
