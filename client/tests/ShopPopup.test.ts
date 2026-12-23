import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GearLoadout, HenchmanOffer, ItemDefinition, DiceTable, FactionDefinition, PricedShop, PricedShopCosmetic, ServerDiceResultMessage, ServerStateMessage, SetDefinition, ShopItem } from '@idle-party-rpg/shared';
import { ShopPopup } from '../src/ui/ShopPopup';
import { dismissTop } from '../src/ui/ModalStack';
import { hireLeftBehindText } from '../src/ui/travelWarnings';
import { OFFLINE_NOTICE, type GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { accessibleName, unnamedControls } from './accessibleNames';

type StateListener = (state: ServerStateMessage) => void;
type ErrorListener = (message: string, code?: string) => void;

const ITEMS: Record<string, ItemDefinition> = {
  iron_battleaxe: { id: 'iron_battleaxe', name: 'Iron Battleaxe', rarity: 'uncommon', equipSlot: 'twohanded', classRestriction: ['Knight'], bonusAttackMin: 3, bonusAttackMax: 6 },
  oak_staff: { id: 'oak_staff', name: 'Oak Staff', rarity: 'common', equipSlot: 'mainhand', bonusAttackMin: 1, bonusAttackMax: 2 },
  hunter_bow: { id: 'hunter_bow', name: 'Hunter Bow', rarity: 'common', equipSlot: 'twohanded', classRestriction: ['Archer', 'Knight'], bonusAttackMin: 2, bonusAttackMax: 4 },
  potion: { id: 'potion', name: 'Red Potion', rarity: 'common', consumable: true, classRestriction: ['Knight'] },
  gem: { id: 'gem', name: 'Gem', rarity: 'rare' },
  crown: { id: 'crown', name: 'Crown', rarity: 'common', value: 90 },
};

const STOCK: ShopItem[] = [
  { itemId: 'iron_battleaxe', price: 50 },
  { itemId: 'oak_staff', price: 20 },
  { itemId: 'hunter_bow', price: 500 },
  { itemId: 'potion', price: 5 },
];

const OWLS = { id: 'owls', name: 'Owls', tiers: [{ name: 'Low', at: 0 }, { name: 'High', at: 50 }] } as FactionDefinition;
const HIGH = { factionId: 'owls', tier: 1 };

const OFFER: HenchmanOffer = { henchmanId: 'h_bob', name: 'Bob', emoji: '🗡️', level: 3, maxHp: 30, baseDamage: 4 };

interface StateParts {
  gold?: number;
  className?: string;
  inventory?: Record<string, number>;
  equipment?: Record<string, string | null>;
  stock?: ShopItem[];
  offers?: HenchmanOffer[];
  hired?: { henchmanId: string; instanceId: string }[];
  sets?: Record<string, SetDefinition>;
  kept?: string[];
  loadouts?: GearLoadout[];
  sellPercent?: number;
  bagSellPercent?: number;
  /** The party's route still has a door to another map ahead. */
  leavesMap?: boolean;
  cosmetics?: PricedShopCosmetic[];
  owned?: string[];
  diceTable?: DiceTable;
  staked?: number;
  owls?: number;
  gate?: PricedShop['requiredReputation'];
}

function makeState(parts: StateParts = {}): ServerStateMessage {
  return {
    character: {
      className: parts.className ?? 'Mage',
      gold: parts.gold ?? 100,
      inventory: parts.inventory ?? {},
      equipment: parts.equipment ?? { mainhand: 'oak_staff', offhand: null },
      questKeptItemIds: parts.kept,
      loadouts: parts.loadouts,
      ...(parts.owls !== undefined && { reputation: { owls: parts.owls } }),
    },
    shopDefinition: { id: 'smithy', name: 'Smithy', inventory: parts.stock ?? STOCK, cosmetics: parts.cosmetics, diceTable: parts.diceTable, requiredReputation: parts.gate },
    diceStakedToday: parts.staked,
    cosmetics: { owned: (parts.owned ?? []).map(id => ({ id })), worn: {} },
    sellPercent: parts.sellPercent,
    bagSellPercent: parts.bagSellPercent,
    henchmanOffers: parts.offers ?? [],
    itemDefinitions: ITEMS,
    setDefinitions: parts.sets ?? {},
    social: { party: { members: [{ username: 'me' }], henchmen: parts.hired ?? [] } },
    party: {
      col: 0, row: 0, state: 'idle', path: [],
      ...(parts.leavesMap !== undefined ? { route: { destinationId: 'far', destinationMapId: 'm2', doors: 1, rooms: 3, leavesMap: parts.leavesMap } } : {}),
    },
  } as unknown as ServerStateMessage;
}

function setup(initial: StateParts = {}) {
  const stateListeners = new Set<StateListener>();
  const errorListeners = new Set<ErrorListener>();
  const diceListeners = new Set<(result: ServerDiceResultMessage) => void>();
  let lastState = makeState(initial);

  const gameClient = {
    get lastState() { return lastState; },
    subscribe: (l: StateListener) => { stateListeners.add(l); return () => { stateListeners.delete(l); }; },
    onServerError: (l: ErrorListener) => { errorListeners.add(l); return () => { errorListeners.delete(l); }; },
    sendShopBuy: vi.fn(() => true),
    sendShopSell: vi.fn(() => true),
    sendShopSellMany: vi.fn(() => true),
    sendHireHenchman: vi.fn(),
    sendBuyCosmetic: vi.fn(() => true),
    sendPlayDice: vi.fn(() => true),
    onDiceResult: (l: (result: ServerDiceResultMessage) => void) => { diceListeners.add(l); return () => { diceListeners.delete(l); }; },
  };
  const worldCache = { getSkillContent: () => ({ skills: {} }), getFaction: (id: string) => (id === 'owls' ? OWLS : undefined) } as unknown as WorldCache;

  const popup = new ShopPopup(gameClient as unknown as GameClient, worldCache);
  popup.show(lastState);

  const push = (parts: StateParts) => {
    lastState = makeState({ ...initial, ...parts });
    for (const l of stateListeners) l(lastState);
  };
  const serverError = (message: string, code?: string) => {
    for (const l of errorListeners) l(message, code);
  };
  const square = (itemId: string) => document.querySelector<HTMLElement>(`.shop-item-square[data-item-id="${itemId}"]`)!;
  const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

  const diceResult = (result: Omit<ServerDiceResultMessage, 'type'>) => {
    for (const l of diceListeners) l({ type: 'dice_result', ...result });
  };

  return { popup, gameClient, push, serverError, diceResult, square, q };
}

describe('goods held back for a higher standing', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  const stock: ShopItem[] = [{ itemId: 'gem', price: 5, requiredReputation: HIGH }, { itemId: 'oak_staff', price: 5 }];
  const cell = (id: string) => document.querySelector(`.shop-item-cell:has([data-item-id="${id}"])`)!;

  it('stay in the list with the reason, open but can\'t be bought, and unlock at the rank', () => {
    const t = setup({ stock, owls: 20 });
    expect(cell('gem').classList.contains('shop-item-locked')).toBe(true);
    expect(cell('gem').textContent).toContain('🔒 High');
    expect(cell('gem').textContent).toContain('Needs High with Owls.');
    expect(cell('oak_staff').classList.contains('shop-item-locked')).toBe(false);
    t.square('gem').click();
    expect(document.querySelector('.shop-lock-note')!.textContent).toBe('🔒 Needs High with Owls. Your standing is 20 and it takes 50.');
    const buy = () => [...document.querySelectorAll('button')].find(b => /^(Locked|Buy)$/.test(b.textContent!.trim()) && b.closest('.shop-detail-controls'))!;
    expect(buy()).toMatchObject({ disabled: true });
    t.push({ owls: 50 });
    expect(document.querySelector('.shop-lock-note')).toBeNull();
    expect(buy()).toMatchObject({ disabled: false });
  });

  it('close the whole shop but for selling, with one reason instead of one on each line', () => {
    const t = setup({ stock: [{ itemId: 'gem', price: 5 }], gate: HIGH });
    expect(document.querySelector('.shop-lock-note')!.textContent).toBe('🔒 Needs High with Owls. Your standing is 0 and it takes 50. You can still sell here.');
    expect(cell('gem').textContent).not.toContain('🔒');
    t.q('[data-mode="sell"]')!.click();
    expect(document.querySelector('.shop-lock-note')).toBeNull();
  });

  it('hold back a dice table', () => {
    const t = setup({ diceTable: { stakes: [10], dailyStakeLimit: 100, evenPays: 2, sevenPays: 5, requiredReputation: HIGH } });
    t.q('[data-mode="dice"]')!.click();
    expect(t.q('.dice-left')!.textContent).toContain('Needs High with Owls.');
    expect(t.q('.shop-lock-note')!.textContent).toBe('🔒 Needs High with Owls. Your standing is 0 and it takes 50.');
  });
});

describe('ShopPopup dice', () => {
  const TABLE: DiceTable = { stakes: [10, 40], dailyStakeLimit: 100, evenPays: 2, sevenPays: 5 };
  const text = (selector: string) => document.querySelector(selector)!.textContent;
  const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();
  const rollButton = () => document.querySelector<HTMLButtonElement>('.dice-roll')!;
  const spoken = () => text('.shop-popup > [role="status"].visually-hidden');
  const held = () => rollButton().getAttribute('aria-disabled') === 'true';
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('has a tab only where there is a table', () => {
    const t = setup();
    expect(t.q('[data-mode="dice"]')).toBeNull();
    t.push({ diceTable: TABLE });
    click('[data-mode="dice"]');
    expect(t.q('.dice-table')).not.toBeNull();
    t.push({ diceTable: undefined });
    expect(text('.shop-toggle-btn.active')).toBe('Buy');
    t.popup.hide();
  });

  it('says the odds, the payouts and the average loss before the first roll', () => {
    const t = setup({ stock: [], diceTable: TABLE });
    expect(text('.dice-loss')).toContain('on average you lose about 17 of every 100 gold');
    expect([...document.querySelectorAll('.dice-bet')].map(b => b.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Under 7 Wins 15 of 36 rolls (42%) A win gives you 20 gold', 'Exactly 7 Wins 6 of 36 rolls (17%) A win gives you 50 gold', 'Over 7 Wins 15 of 36 rolls (42%) A win gives you 20 gold',
    ]);
    expect(text('.dice-left')).toBe('Pick a bet. You can stake 100 gold more today, of 100 a day. The day starts at 00:00 UTC.');
    expect(held()).toBe(true);
    click('.dice-roll');
    expect(t.gameClient.sendPlayDice).not.toHaveBeenCalled();
    expect(unnamedControls(document.body)).toEqual([]);
    t.push({ diceTable: { ...TABLE, sevenPays: 3 } });
    expect(text('.dice-loss')).toMatch(/17 of every 100.*Exactly 7 about 50/);
    t.popup.hide();
  });

  it('rolls once at a time, and shows what came of it', () => {
    const t = setup({ stock: [], diceTable: TABLE });
    click('[data-dice-stake="40"]');
    click('[data-dice-bet="seven"]');
    expect(rollButton().textContent).toBe('Roll for 40 gold');
    click('.dice-roll');
    click('.dice-roll');
    expect(t.gameClient.sendPlayDice.mock.calls).toEqual([[40, 'seven', 5]]);
    t.diceResult({ dice: [3, 4], bet: 'seven', stake: 40, paid: 200 });
    vi.advanceTimersByTime(1_000);
    expect(text('.dice-result')).toContain('You rolled 3 and 4, which makes 7. Exactly 7 wins: you get 200 gold, your 40 back and 160 more.');
    t.push({ gold: 260, staked: 40 });
    click('.dice-roll');
    expect(t.gameClient.sendPlayDice).toHaveBeenCalledTimes(2);
    t.diceResult({ dice: [1, 1], bet: 'seven', stake: 40, paid: 0 });
    vi.advanceTimersByTime(1_000);
    expect(text('.dice-result')).toContain('Exactly 7 loses, and your 40 gold are gone.');
    t.popup.hide();
  });

  it('says why it can not roll, and why the server would not', () => {
    const t = setup({ stock: [], diceTable: TABLE, staked: 70 });
    click('[data-dice-bet="over"]');
    click('.dice-roll');
    t.serverError('No dice table here');
    expect(text('.shop-notice')).toBe('No dice table here');
    click('[data-dice-stake="40"]');
    expect(text('.dice-left')).toBe('You can only stake 30 gold more today. The limit is 100 gold a day. The day starts at 00:00 UTC.');
    t.push({ staked: 95 });
    expect(text('.dice-left')).toBe('You can only stake 5 gold more today, less than the smallest stake here. The limit is 100 gold a day. The day starts at 00:00 UTC.');
    t.push({ staked: 100 });
    expect(text('.dice-left')).toBe('You have staked all you can today. The limit is 100 gold a day. The day starts at 00:00 UTC.');
    t.push({ staked: 0, gold: 30 });
    expect(text('.dice-left')).toContain('Not enough gold for this stake.');
    expect(held()).toBe(true);
    t.popup.hide();
  });

  it('shows and says each roll, even when the same dice come up twice', () => {
    const t = setup({ stock: [], diceTable: TABLE });
    click('[data-dice-bet="under"]');
    const region = document.querySelector('.shop-popup > [role="status"].visually-hidden')!;
    for (let roll = 1; roll <= 2; roll++) {
      click('.dice-roll');
      expect(text('.dice-result')).toBe('Rolling…');
      expect(spoken()).toBe('');
      expect(held()).toBe(true);
      t.diceResult({ dice: [5, 5], bet: 'under', stake: 10, paid: 0 });
      t.push({ staked: 10 * roll });
      expect(text('.dice-result')).toBe('Rolling…');
      vi.advanceTimersByTime(1_000);
      expect(text('.dice-result')).toContain('You rolled 5 and 5');
      expect(spoken()).toBe('You rolled 5 and 5, which makes 10. Under 7 loses, and your 10 gold are gone.');
      expect(held()).toBe(false);
    }
    expect(region.isConnected).toBe(true);
    expect(t.gameClient.sendPlayDice).toHaveBeenCalledTimes(2);
    t.popup.hide();
  });

  it('never rolls faster than the server allows, and recovers from a refusal and then no answer', () => {
    const t = setup({ stock: [], diceTable: TABLE });
    click('[data-dice-bet="under"]');
    click('.dice-roll');
    t.serverError('Wait a few seconds', 'rate_limited');
    expect(text('.shop-notice')).toBe('Wait a few seconds');
    vi.advanceTimersByTime(900);
    click('.dice-roll');
    expect(t.gameClient.sendPlayDice).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(held()).toBe(false);
    click('.dice-roll');
    expect(t.gameClient.sendPlayDice).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(4_900);
    expect(held()).toBe(true);
    expect(text('.dice-result')).toBe('Rolling…');
    vi.advanceTimersByTime(100);
    expect(held()).toBe(false);
    expect(text('.dice-result')).toBe('');
    expect(text('.shop-notice')).toContain('didn\'t answer');
    click('.dice-roll');
    expect(t.gameClient.sendPlayDice).toHaveBeenCalledTimes(3);
    t.popup.hide();
  });

  it('keeps focus on Roll when the roll was the last one allowed', () => {
    const t = setup({ stock: [], diceTable: TABLE, staked: 90 });
    click('[data-dice-bet="under"]');
    rollButton().focus();
    click('.dice-roll');
    t.push({ staked: 100 });
    t.diceResult({ dice: [5, 5], bet: 'under', stake: 10, paid: 0 });
    vi.advanceTimersByTime(1_000);
    expect(held()).toBe(true);
    expect(rollButton().disabled).toBe(false);
    expect(document.activeElement).toBe(rollButton());
    t.popup.hide();
  });

  it('forgets a roll when the shop closes', () => {
    const t = setup({ stock: [], diceTable: TABLE });
    click('[data-dice-bet="under"]');
    click('.dice-roll');
    t.popup.hide();
    vi.advanceTimersByTime(6_000);
    t.popup.show(t.gameClient.lastState);
    expect(t.q('.shop-notice')).toBeNull();
    expect(text('.dice-result')).toBe('');
    t.popup.hide();
  });
});

describe('ShopPopup cosmetics', () => {
  const MOSS: PricedShopCosmetic = { cosmeticId: 'moss', price: 40, cosmetic: { id: 'moss', kind: 'dye', name: 'Moss <b>', description: 'Damp.', colors: ['#446633'] } };
  const FOX: PricedShopCosmetic = { cosmeticId: 'fox', price: 500, cosmetic: { id: 'fox', kind: 'companion', name: 'Fox', emoji: '🦊' } };
  const toggle = () => document.querySelector<HTMLElement>('.shop-toggle-btn[data-mode="cosmetics"]');
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.shop-cosmetic-row button')].map(b => [b.textContent, b.disabled]);
  const answer = async (selector: string) => {
    document.querySelector<HTMLElement>(`.confirm-dialog ${selector}`)!.click();
    await Promise.resolve();
    await Promise.resolve();
  };
  afterEach(() => { document.body.innerHTML = ''; });

  it('says which tab is open', () => {
    const t = setup();
    const pressed = () => [...document.querySelectorAll('.shop-toggle-btn')].map(b => [b.textContent, b.getAttribute('aria-pressed')]);
    expect(pressed()).toEqual([['Buy', 'true'], ['Sell', 'false']]);
    t.q<HTMLElement>('[data-mode="sell"]')!.click();
    expect(pressed()).toEqual([['Buy', 'false'], ['Sell', 'true']]);
  });

  it('has a tab only when the shop sells some', () => {
    const t = setup();
    expect(toggle()).toBeNull();
    t.push({ cosmetics: [MOSS] });
    expect(toggle()).not.toBeNull();
    toggle()!.click();
    t.push({ cosmetics: undefined });
    expect(document.querySelector('.shop-toggle-btn.active')!.textContent).toBe('Buy');
    t.popup.hide();
  });

  it('opens on them when it sells nothing else', () => {
    const t = setup({ stock: [], cosmetics: [MOSS] });
    expect(toggle()!.classList).toContain('active');
    t.popup.hide();
  });

  it('asks first, sends the price shown, and says when it is theirs', async () => {
    const t = setup({ stock: [], cosmetics: [MOSS, FOX] });
    expect(buttons()).toEqual([['40g', false], ['500g', true]]);
    expect(document.querySelector('.shop-cosmetic-row')!.textContent).toContain('Moss <b>');
    expect(unnamedControls(document.body)).toEqual([]);
    t.q<HTMLButtonElement>('.shop-cosmetic-btn')!.click();
    await answer('.confirm-ok');
    expect(t.gameClient.sendBuyCosmetic).toHaveBeenCalledWith('moss', 40);
    t.push({ gold: 60, owned: ['moss'] });
    expect(document.querySelector('.shop-notice')!.textContent).toBe('You bought Moss <b> for 40 gold. Wear it from Hero, Stats, Look.');
    expect(buttons()[0]).toEqual(['Owned', true]);
    t.popup.hide();
  });

  it('shows why the server refused, and the new price', async () => {
    const t = setup({ stock: [], cosmetics: [MOSS] });
    t.q<HTMLButtonElement>('.shop-cosmetic-btn')!.click();
    await answer('.confirm-ok');
    t.serverError('The price has gone up since you looked');
    expect(document.querySelector('.shop-notice')!.textContent).toBe('The price has gone up since you looked');
    t.push({ cosmetics: [{ ...MOSS, price: 50 }] });
    expect(buttons()).toEqual([['50g', false]]);
    t.popup.hide();
  });
});

describe('ShopPopup keyboard focus', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps focus on the toggle across a switch, and returns to the cell a detail came from', () => {
    const t = setup();
    const sell = document.querySelector('.shop-toggle-btn[data-mode="sell"]') as HTMLElement;
    sell.focus();
    sell.click();
    expect((document.activeElement as HTMLElement).dataset.focusKey).toBe('mode:sell');

    (document.querySelector('.shop-toggle-btn[data-mode="buy"]') as HTMLElement).click();
    const cell = document.querySelector('.shop-item-cell') as HTMLElement;
    const key = cell.dataset.focusKey;
    cell.focus();
    cell.click();
    expect(document.querySelector('.shop-item-cell')).toBeNull();

    dismissTop();
    expect((document.activeElement as HTMLElement).dataset.focusKey).toBe(key);
    t.popup.hide();
  });
});

describe('ShopPopup', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointercancel'));
    vi.useRealTimers();
  });

  describe('buy grid', () => {
    it('badges gear the player class cannot equip, with a tooltip naming who can', () => {
      const t = setup({ className: 'Mage' });
      expect(t.square('iron_battleaxe').querySelector('.shop-item-unusable')).toBeTruthy();
      expect(t.square('iron_battleaxe').getAttribute('title')).toBe('Iron Battleaxe (Knight only)');
      expect(t.square('hunter_bow').getAttribute('title')).toBe('Hunter Bow (Archer / Knight only)');
      expect(t.square('oak_staff').querySelector('.shop-item-unusable')).toBeNull();
      expect(t.square('oak_staff').dataset.tooltip).toBe('Oak Staff');
    });

    it('never badges consumables, and never for a class that may equip the item', () => {
      const t = setup({ className: 'Knight' });
      expect(t.square('potion').querySelector('.shop-item-unusable')).toBeNull();
      expect(t.square('iron_battleaxe').querySelector('.shop-item-unusable')).toBeNull();
    });

    it('names each item under its square, and tapping the name opens it', () => {
      const t = setup({ className: 'Mage' });
      const cell = t.square('oak_staff').closest('.shop-item-cell')!;
      const name = cell.querySelector<HTMLElement>('.shop-item-name')!;
      expect(name.textContent).toBe('Oak Staff');
      name.click();
      expect(t.q('.shop-detail-view')).toBeTruthy();
    });

    it('opens an item from the keyboard', () => {
      const t = setup({ className: 'Mage' });
      t.square('oak_staff').closest('.shop-item-cell')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(t.q('.shop-detail-view')).toBeTruthy();
    });

    it('never shows a raw id for an item missing from the content', () => {
      const t = setup({ stock: [{ itemId: 'd41d8cd9-guid', price: 5 }] });
      expect(t.q('.shop-item-name')?.textContent).toBe('Unknown item');
    });

    it('keeps unusable items full-strength and clickable', () => {
      const t = setup({ className: 'Mage' });
      const axe = t.square('iron_battleaxe');
      expect(axe.className).not.toMatch(/dim|disabled|grey/);
      axe.click();
      expect(t.q('.shop-detail-view')).toBeTruthy();
    });

    it('colors only prices the player cannot afford', () => {
      const t = setup({ className: 'Mage', gold: 100 });
      expect(t.square('hunter_bow').querySelector('.shop-item-price')?.classList.contains('unaffordable')).toBe(true);
      expect(t.square('iron_battleaxe').querySelector('.shop-item-price')?.classList.contains('unaffordable')).toBe(false);
      expect(t.square('oak_staff').querySelector('.shop-item-price')?.classList.contains('unaffordable')).toBe(false);
    });

    it('patches gold in place without rebuilding the grid', () => {
      const t = setup({ gold: 100 });
      const grid = t.q('.shop-items-grid');
      t.push({ gold: 30 });
      expect(t.q('.shop-items-grid')).toBe(grid);
      expect(t.q('.shop-gold')?.textContent).toBe('30 gold');
      expect(t.square('iron_battleaxe').querySelector('.shop-item-price')?.classList.contains('unaffordable')).toBe(true);
    });

    it('says which prices the player cannot afford, and keeps that right as gold changes', () => {
      const t = setup({ gold: 100 });
      const name = (id: string) => accessibleName(t.square(id).closest('.shop-item-cell')!);
      const short = (id: string) => !t.square(id).querySelector('.shop-item-short')!.hasAttribute('hidden');
      expect(name('hunter_bow')).toContain('500g not enough gold');
      expect(name('iron_battleaxe')).not.toContain('not enough gold');
      t.push({ gold: 30 });
      expect(short('iron_battleaxe')).toBe(true);
      t.push({ gold: 900 });
      expect(short('hunter_bow')).toBe(false);
      expect(name('hunter_bow')).not.toContain('not enough gold');
    });

    it('ignores inventory changes while buying', () => {
      const t = setup();
      const grid = t.q('.shop-items-grid');
      t.push({ inventory: { gem: 2 } });
      expect(t.q('.shop-items-grid')).toBe(grid);
    });

    it('lists what the class can use first, keeping the authored order within each group', () => {
      const order = () => [...document.querySelectorAll<HTMLElement>('.shop-items-grid .shop-item-square')].map(el => el.dataset.itemId);
      const stock: ShopItem[] = [
        { itemId: 'iron_battleaxe', price: 50 },
        { itemId: 'gem', price: 1 },
        { itemId: 'hunter_bow', price: 500 },
        { itemId: 'oak_staff', price: 20 },
        { itemId: 'potion', price: 5 },
      ];
      const mage = setup({ className: 'Mage', stock });
      expect(order()).toEqual(['gem', 'oak_staff', 'potion', 'iron_battleaxe', 'hunter_bow']);
      mage.popup.hide();

      setup({ className: 'Knight', stock });
      expect(order()).toEqual(['iron_battleaxe', 'gem', 'hunter_bow', 'oak_staff', 'potion']);
    });
  });

  describe('buy detail', () => {
    it('compares a two-handed weapon with the equipped weapon and explains the class limit', () => {
      const t = setup({ className: 'Mage', gold: 100 });
      t.square('iron_battleaxe').click();

      expect(t.q('.item-popup-compare')).toBeTruthy();
      expect(t.q('.compare-block-old-name')?.textContent).toBe('Oak Staff (Common)');
      expect(t.q('.shop-unusable-note')?.textContent).toBe('Knight only — you can still buy it.');

      const buy = t.q<HTMLButtonElement>('.shop-action-confirm')!;
      expect(buy.disabled).toBe(false);
      expect(buy.textContent).toBe('Buy');
      buy.click();
      expect(t.gameClient.sendShopBuy).toHaveBeenCalledWith('iron_battleaxe', 50);
    });

    it('has no note or comparison for usable gear with nothing to replace', () => {
      const t = setup({ className: 'Knight', equipment: { mainhand: null, offhand: null } });
      t.square('iron_battleaxe').click();
      expect(t.q('.shop-unusable-note')).toBeNull();
      expect(t.q('.item-popup-compare')).toBeNull();
    });

    it('follows the price of the shop the party is in now, and closes the item when that one has none', () => {
      const t = setup({ gold: 100 });
      t.square('potion').click();
      for (let i = 0; i < 9; i++) t.q('.shop-qty-plus')!.click();
      expect(t.q('.shop-detail-total')!.textContent).toBe('Total: 50 gold');
      t.push({ stock: [{ itemId: 'potion', price: 12 }] });
      expect(t.q('.shop-detail-total')!.textContent).toBe('Total: 96 gold');
      t.q('.shop-action-confirm')!.click();
      expect(t.gameClient.sendShopBuy.mock.calls).toEqual(Array(8).fill(['potion', 12]));
      t.push({ stock: [{ itemId: 'potion', price: 12 }], gold: 4, inventory: { potion: 8 } });
      expect(t.q('.shop-notice')!.textContent).toBe('You bought 8 Red Potion for 96 gold.');

      t.square('potion').click();
      t.push({ stock: [{ itemId: 'gem', price: 1 }] });
      expect(t.q('.shop-detail-view')).toBeNull();
      expect(t.square('gem')).toBeTruthy();
    });

    it('says so when the price went up before the purchase arrived', () => {
      const t = setup({ gold: 100, inventory: {} });
      t.square('oak_staff').click();
      t.q('.shop-qty-plus')!.click();
      t.q('.shop-action-confirm')!.click();
      t.push({ gold: 80, inventory: { oak_staff: 1 } });
      t.serverError('The price has gone up since you looked');
      expect(t.q('.shop-notice')!.textContent).toBe('The price has gone up since you looked. You bought Oak Staff for 20 gold.');
    });

    it('disables buying when the player cannot afford one', () => {
      const t = setup({ gold: 100 });
      t.square('hunter_bow').click();

      const buy = t.q<HTMLButtonElement>('.shop-action-confirm')!;
      expect(buy.disabled).toBe(true);
      expect(buy.textContent).toBe('Not enough gold');
      expect(t.q<HTMLButtonElement>('.shop-qty-plus')!.disabled).toBe(true);
      expect(t.q<HTMLButtonElement>('.shop-qty-all')!.disabled).toBe(true);
      buy.click();
      expect(t.gameClient.sendShopBuy).not.toHaveBeenCalled();
    });

    it('caps the quantity at what the player can afford', () => {
      const t = setup({ gold: 100 });
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-qty-all')!.click();
      expect(t.q('.shop-qty-value')?.textContent).toBe('5');
      expect(t.q('.shop-detail-total')?.textContent).toBe('Total: 100 gold');
      t.q<HTMLButtonElement>('.shop-qty-plus')!.click();
      expect(t.q('.shop-qty-value')?.textContent).toBe('5');
    });

    it('handles a free item without dividing by zero', () => {
      const t = setup({ gold: 0, stock: [{ itemId: 'gem', price: 0 }] });
      t.square('gem').click();
      expect(t.q<HTMLButtonElement>('.shop-action-confirm')!.disabled).toBe(false);
      t.q<HTMLButtonElement>('.shop-qty-all')!.click();
      expect(t.q('.shop-qty-value')?.textContent).toBe('99');
      expect(t.q('.shop-detail-total')?.textContent).toBe('Total: 0 gold');
    });

    it('keeps the chosen quantity across pushes that do not change what is affordable', () => {
      const t = setup({ gold: 100 });
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-qty-plus')!.click();
      const artwork = t.q('.item-popup-artwork img');
      t.push({ gold: 110, inventory: { gem: 1 } });
      expect(t.q('.item-popup-artwork img')).toBe(artwork);
      expect(t.q('.shop-qty-value')?.textContent).toBe('2');
      expect(t.q('.shop-gold')?.textContent).toBe('110 gold');
    });

    it('shows set pieces the player owns, and only re-renders when those change', () => {
      const sets = { staff_set: { id: 'staff_set', name: 'Staff Set', itemIds: ['oak_staff', 'gem'], breakpoints: [] } };
      const t = setup({ gold: 100, sets, inventory: {}, equipment: { mainhand: null, offhand: null } });
      t.square('oak_staff').click();
      expect(t.q('.item-popup-set-piece.owned')).toBeNull();

      const artwork = t.q('.item-popup-artwork img');
      t.push({ inventory: { potion: 1 } });
      expect(t.q('.item-popup-artwork img')).toBe(artwork);

      t.push({ inventory: { potion: 1, gem: 1 } });
      expect(t.q('.item-popup-set-piece.owned')?.textContent).toContain('Gem');
    });

    it('re-renders when an enhanced copy of a set piece arrives', () => {
      const sets = { staff_set: { id: 'staff_set', name: 'Staff Set', itemIds: ['oak_staff', 'gem'], breakpoints: [] } };
      const t = setup({ gold: 100, sets, inventory: {}, equipment: { mainhand: null, offhand: null } });
      t.square('oak_staff').click();
      t.push({ inventory: { 'gem~u1': 1 } });
      expect(t.q('.item-popup-set-piece.owned')?.textContent).toContain('Gem');
    });

    it('re-renders when the player can no longer afford the item', () => {
      const t = setup({ gold: 100 });
      t.square('iron_battleaxe').click();
      t.push({ gold: 10 });
      expect(t.q<HTMLButtonElement>('.shop-action-confirm')!.disabled).toBe(true);
    });

    it('reports a purchase only once the item arrives', () => {
      const t = setup({ gold: 100, inventory: {} });
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-qty-plus')!.click();
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
      expect(t.gameClient.sendShopBuy).toHaveBeenCalledTimes(2);
      expect(t.q('.shop-notice')).toBeNull();

      t.push({ gold: 80, inventory: { oak_staff: 1 } });
      expect(t.q('.shop-notice')).toBeNull();
      t.push({ gold: 60, inventory: { oak_staff: 2 } });
      expect(t.q('.shop-notice')?.textContent).toBe('You bought 2 Oak Staff for 40 gold.');
    });

    it('shows the server refusal instead of a purchase', () => {
      const t = setup({ gold: 100, inventory: {} });
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
      t.serverError('Inventory full');
      expect(t.q('.shop-notice')?.textContent).toBe('Inventory full');
      expect(document.body.textContent).not.toContain('You bought');
    });

    it('reports a partly refused purchase', () => {
      const t = setup({ gold: 100, inventory: {} });
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-qty-plus')!.click();
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
      t.push({ gold: 80, inventory: { oak_staff: 1 } });
      t.serverError('Inventory full');
      expect(t.q('.shop-notice')?.textContent).toBe('Inventory full. You bought Oak Staff for 20 gold.');
    });

    it('says so at once when the purchase cannot be sent', () => {
      const t = setup({ gold: 100, inventory: {} });
      t.gameClient.sendShopBuy.mockReturnValueOnce(false);
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-qty-plus')!.click();
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
      expect(t.gameClient.sendShopBuy).toHaveBeenCalledTimes(1);
      expect(t.q('.shop-notice')?.textContent).toBe(OFFLINE_NOTICE);
      t.serverError('Inventory full');
      expect(t.q('.shop-notice')?.textContent).toBe(OFFLINE_NOTICE);
    });

    it('leaves errors from other features alone', () => {
      const t = setup({ gold: 100, inventory: {} });
      t.serverError('Stray error');
      expect(t.q('.shop-notice')).toBeNull();
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
      t.serverError('Quest refused', 'quest_refused');
      expect(t.q('.shop-notice')).toBeNull();
      t.push({ gold: 80, inventory: { oak_staff: 1 } });
      expect(t.q('.shop-notice')?.textContent).toContain('You bought Oak Staff');
    });

    it('holds a state push until a press inside the shop has clicked', () => {
      vi.useFakeTimers();
      const t = setup({ gold: 100 });
      t.square('iron_battleaxe').click();
      const back = t.q<HTMLButtonElement>('.shop-detail-back')!;
      back.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      t.push({ gold: 10 });
      expect(back.isConnected).toBe(true);
      back.click();
      vi.advanceTimersByTime(0);
      expect(t.q('.shop-items-grid')).toBeTruthy();
      expect(t.q('.shop-gold')?.textContent).toBe('10 gold');
    });
  });

  describe('sell', () => {
    it('re-renders the sell grid on inventory changes and keeps its scroll position', () => {
      const t = setup({ inventory: { gem: 3, oak_staff: 1 } });
      t.q<HTMLElement>('.shop-toggle-btn[data-mode="sell"]')!.click();
      const grid = t.q('.shop-items-grid')!;
      grid.scrollTop = 40;
      t.push({ inventory: { gem: 2, oak_staff: 1 } });
      const next = t.q('.shop-items-grid')!;
      expect(next).not.toBe(grid);
      expect(next.scrollTop).toBe(40);
      expect(t.square('gem').querySelector('.item-square-qty')?.textContent).toBe('2');
    });

    it('shows set ownership context in the sell detail', () => {
      const sets = { staff_set: { id: 'staff_set', name: 'Staff Set', itemIds: ['oak_staff', 'gem'], breakpoints: [] } };
      const t = setup({ inventory: { gem: 1 }, equipment: { mainhand: 'oak_staff', offhand: null }, sets });
      t.q<HTMLElement>('.shop-toggle-btn[data-mode="sell"]')!.click();
      t.square('gem').click();
      expect(t.q('.item-popup-set-piece.owned')?.textContent).toContain('Gem');
      expect(t.q('.item-popup-set-piece.equipped')?.textContent).toContain('Oak Staff');
      expect(t.q('.shop-detail-total')?.textContent).toContain('Available: 1');
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
      expect(t.gameClient.sendShopSell).toHaveBeenCalledWith('gem', 1, 100);
    });

    function sellGems(t: ReturnType<typeof setup>, qty: number): void {
      t.q<HTMLElement>('.shop-toggle-btn[data-mode="sell"]')!.click();
      t.square('gem').click();
      for (let i = 1; i < qty; i++) t.q<HTMLButtonElement>('.shop-qty-plus')!.click();
      t.q<HTMLButtonElement>('.shop-action-confirm')!.click();
    }

    it('reports a sale only once the items have left the inventory', () => {
      const t = setup({ inventory: { gem: 3 } });
      sellGems(t, 2);
      expect(t.gameClient.sendShopSell).toHaveBeenCalledWith('gem', 2, 100);
      expect(t.q('.shop-notice')).toBeNull();
      t.push({ inventory: { gem: 1 } });
      expect(t.q('.shop-notice')?.textContent).toBe('You sold 2 Gem for 2 gold.');
    });

    it('shows the server refusal instead of a sale', () => {
      const t = setup({ inventory: { gem: 3 } });
      sellGems(t, 1);
      t.serverError('Not enough items');
      expect(t.q('.shop-notice')?.textContent).toBe('Not enough items');
    });

    it('says so at once when the sale cannot be sent', () => {
      const t = setup({ inventory: { gem: 3 } });
      t.gameClient.sendShopSell.mockReturnValueOnce(false);
      sellGems(t, 1);
      expect(t.q('.shop-notice')?.textContent).toBe(OFFLINE_NOTICE);
    });

    it('leaves out items a quest still needs', () => {
      const t = setup({ inventory: { gem: 3, potion: 1 }, kept: ['gem'] });
      t.q<HTMLElement>('.shop-toggle-btn[data-mode="sell"]')!.click();
      expect(t.q('.shop-item-square[data-item-id="gem"]')).toBeNull();
      expect(t.square('potion')).toBeTruthy();
    });

    it('drops back to the grid when the item on show turns out to be needed for a quest', () => {
      const t = setup({ inventory: { gem: 3, potion: 1 } });
      t.q<HTMLElement>('.shop-toggle-btn[data-mode="sell"]')!.click();
      t.square('gem').click();
      expect(t.q('.shop-detail-view')).toBeTruthy();
      t.push({ kept: ['gem'] });
      expect(t.q('.shop-detail-view')).toBeNull();
      expect(t.q('.shop-item-square[data-item-id="gem"]')).toBeNull();
    });

    const rate = () => document.querySelector('.shop-sell-rate')?.textContent;
    const priceOf = (t: ReturnType<typeof setup>, itemId: string) => t.square(itemId).querySelector('.shop-item-price')?.textContent;

    it('shows what this shop pays, and says when that beats selling elsewhere', () => {
      const t = setup({ inventory: { crown: 2, gem: 1 }, sellPercent: 50, bagSellPercent: 25 });
      expect(rate()).toBeUndefined();
      t.q('.shop-toggle-btn[data-mode="sell"]')!.click();
      expect(rate()).toBe("This shop pays 50% of an item's value. Elsewhere you get 25%.");
      expect([priceOf(t, 'crown'), priceOf(t, 'gem')]).toEqual(['45g', '1g']);
      t.push({ sellPercent: 25, bagSellPercent: undefined });
      expect(rate()).toBeUndefined();
      expect(priceOf(t, 'crown')).toBe('22g');
    });

    it('sells at the rate on show, and stops waiting when it has fallen', () => {
      const t = setup({ inventory: { crown: 3 }, sellPercent: 50, bagSellPercent: 25 });
      t.q('.shop-toggle-btn[data-mode="sell"]')!.click();
      t.square('crown').click();
      t.q('.shop-qty-plus')!.click();
      expect(t.q('.shop-detail-total')!.textContent).toBe('Available: 3 · Total: 90 gold');
      t.push({ sellPercent: 40 });
      expect(t.q('.shop-detail-total')!.textContent).toBe('Available: 3 · Total: 72 gold');
      t.q('.shop-action-confirm')!.click();
      expect(t.gameClient.sendShopSell).toHaveBeenCalledWith('crown', 2, 40);
      t.serverError('Prices have changed since you looked. Nothing was sold.', 'sale_repriced');
      t.push({ inventory: { crown: 1 }, sellPercent: 40 });
      expect(t.q('.shop-notice')).toBeNull();
    });

    it('reports what a sale really paid when the rate rose before it landed', () => {
      const t = setup({ inventory: { crown: 3 }, sellPercent: 25 });
      t.q('.shop-toggle-btn[data-mode="sell"]')!.click();
      t.square('crown').click();
      t.q('.shop-action-confirm')!.click();
      t.push({ inventory: { crown: 2 }, sellPercent: 50 });
      expect(t.q('.shop-notice')!.textContent).toBe('You sold Crown for 45 gold.');
    });

    it('stops waiting on a sale the server keeps for a quest, without a notice of its own', () => {
      const t = setup({ inventory: { gem: 3 } });
      sellGems(t, 1);
      t.serverError('Gem is needed for a quest.', 'item_protected');
      expect(t.q('.shop-notice')).toBeNull();
      t.serverError('Stray error');
      expect(t.q('.shop-notice')).toBeNull();
    });
  });

  describe('bulk sell', () => {
    const cell = (itemId: string) => document.querySelector(`.shop-item-square[data-item-id="${itemId}"]`)!.closest<HTMLElement>('.shop-item-cell')!;
    const text = (selector: string) => document.querySelector(selector)?.textContent?.trim();
    const answer = async (selector: string) => {
      document.querySelector<HTMLElement>(`.confirm-dialog ${selector}`)!.click();
      await Promise.resolve();
      await Promise.resolve();
    };
    const picking = (parts: StateParts = {}) => {
      const t = setup({ inventory: { oak_staff: 2, gem: 3, potion: 1 }, equipment: {}, ...parts });
      t.q('.shop-toggle-btn[data-mode="sell"]')!.click();
      t.q('.shop-bulk-start')!.click();
      return t;
    };

    it('offers it only on Sell with something to sell', () => {
      const t = setup({ inventory: {} });
      expect(t.q('.shop-bulk-bar')).toBeNull();
      t.q('.shop-toggle-btn[data-mode="sell"]')!.click();
      expect(t.q('.shop-bulk-bar')).toBeNull();
    });

    it('toggles whole stacks and keeps a running total', () => {
      const t = picking();
      expect(t.q<HTMLButtonElement>('.shop-bulk-sell')!.disabled).toBe(true);
      cell('oak_staff').click();
      cell('gem').click();
      expect(text('.shop-bulk-bar .shop-detail-total')).toBe('5 items · 5 gold');
      expect(cell('gem').getAttribute('aria-pressed')).toBe('true');
      cell('gem').click();
      expect(cell('gem').getAttribute('aria-pressed')).toBe('false');
      expect(text('.shop-bulk-bar .shop-detail-total')).toBe('2 items · 2 gold');
    });

    it('keeps the selection across pushes and drops what is gone or kept for a quest', () => {
      const t = picking();
      for (const id of ['oak_staff', 'gem', 'potion']) cell(id).click();
      t.push({ inventory: { oak_staff: 4, gem: 3 }, kept: ['gem'] });
      expect(cell('oak_staff').getAttribute('aria-pressed')).toBe('true');
      expect(text('.shop-bulk-bar .shop-detail-total')).toBe('4 items · 4 gold');
    });

    it('names every item and puts the ones to check first', async () => {
      const t = picking({ loadouts: [{ id: 'l', name: 'L', equipment: { mainhand: 'oak_staff' }, equippedSkills: [] }] });
      for (const id of ['potion', 'oak_staff', 'gem']) cell(id).click();
      t.q('.shop-bulk-sell')!.click();
      expect(text('.confirm-title')).toBe('Sell 6 items for 6 gold?');
      expect([...document.querySelectorAll('.confirm-list-text')].map(el => el.textContent)).toEqual(['Gem ×3', 'Oak Staff ×2 (Common)', 'Red Potion ×1 (Common)']);
      expect([...document.querySelectorAll('.confirm-list-warning')].map(el => el.textContent)).toEqual(['Rare', 'In a loadout']);
      expect(text('.confirm-note[data-danger="1"]')).toContain('2 of these are rare or better');
      await answer('.confirm-cancel');
      expect(t.gameClient.sendShopSellMany).not.toHaveBeenCalled();
      expect(cell('gem').getAttribute('aria-pressed')).toBe('true');
    });

    it('sends one sale and reports it once the items are gone', async () => {
      const t = picking();
      cell('oak_staff').click();
      cell('potion').click();
      t.q('.shop-bulk-sell')!.click();
      expect(t.q('.confirm-list-warning')).toBeNull();
      await answer('.confirm-ok');
      expect(t.gameClient.sendShopSellMany).toHaveBeenCalledWith([{ itemId: 'oak_staff', quantity: 2 }, { itemId: 'potion', quantity: 1 }], 100);
      t.push({ gold: 101 });
      expect(t.q('.shop-notice')).toBeNull();
      t.push({ inventory: { gem: 3 } });
      expect(text('.shop-notice')).toBe('You sold 3 items for 3 gold.');
    });

    it('sells only what the prompt listed when more arrives, and nothing when some has gone', async () => {
      const t = picking();
      cell('oak_staff').click();
      t.q('.shop-bulk-sell')!.click();
      t.push({ inventory: { oak_staff: 5 } });
      await answer('.confirm-ok');
      expect(t.gameClient.sendShopSellMany).toHaveBeenCalledWith([{ itemId: 'oak_staff', quantity: 2 }], 100);
      t.push({ inventory: { oak_staff: 3 } });
      expect(text('.shop-notice')).toContain('You sold 2 items');

      t.gameClient.sendShopSellMany.mockClear();
      t.q('.shop-bulk-start')!.click();
      cell('oak_staff').click();
      t.q('.shop-bulk-sell')!.click();
      t.push({ inventory: { oak_staff: 1 } });
      await answer('.confirm-ok');
      expect(t.gameClient.sendShopSellMany).not.toHaveBeenCalled();
      expect(text('.shop-notice')).toContain('nothing was sold');
    });

    it('adds up at the rate the prompt was made with, and sends that rate', async () => {
      const t = picking({ inventory: { crown: 2 }, sellPercent: 50, bagSellPercent: 25 });
      cell('crown').click();
      expect(text('.shop-bulk-bar .shop-detail-total')).toBe('2 items · 90 gold');
      t.q('.shop-bulk-sell')!.click();
      expect(text('.confirm-title')).toBe('Sell 2 items for 90 gold?');
      t.push({ inventory: { crown: 2 }, sellPercent: 40 });
      await answer('.confirm-ok');
      expect(t.gameClient.sendShopSellMany).toHaveBeenCalledWith([{ itemId: 'crown', quantity: 2 }], 50);
      t.push({ inventory: {}, sellPercent: 100 });
      expect(text('.shop-notice')).toBe('You sold 2 items for 180 gold.');
    });

    it('reports a sale when another of the item dropped just before it went through', async () => {
      const t = picking();
      cell('potion').click();
      t.q('.shop-bulk-sell')!.click();
      await answer('.confirm-ok');
      t.push({ inventory: { gem: 3, potion: 2 } });
      expect(t.q('.shop-notice')).toBeNull();
      t.push({ inventory: { gem: 3, potion: 1 } });
      expect(text('.shop-notice')).toBe('You sold 1 item for 1 gold.');
    });

    it('can sell again when the last sale was never answered', async () => {
      const t = picking();
      for (const itemId of ['potion', 'gem']) {
        if (itemId === 'gem') t.q('.shop-bulk-start')!.click();
        cell(itemId).click();
        t.q('.shop-bulk-sell')!.click();
        await answer('.confirm-ok');
      }
      expect(t.gameClient.sendShopSellMany).toHaveBeenCalledTimes(2);
    });

    it('shows a refusal', async () => {
      const t = picking();
      cell('gem').click();
      t.q('.shop-bulk-sell')!.click();
      await answer('.confirm-ok');
      t.serverError('You no longer have 3 Gem. Nothing was sold.');
      expect(text('.shop-notice')).toBe('You no longer have 3 Gem. Nothing was sold.');
    });

    it('leaves picking with Back before closing the shop', () => {
      const t = picking();
      dismissTop();
      expect(t.q('.shop-bulk-start')).not.toBeNull();
      dismissTop();
      expect(t.q('.shop-popup')).toBeNull();
    });
  });

  describe('closing', () => {
    it('closes from the header X in every view', () => {
      const t = setup();
      t.q<HTMLButtonElement>('.shop-close')!.click();
      expect(t.q('.shop-overlay')!.style.display).toBe('none');

      t.popup.show(t.gameClient.lastState);
      t.square('oak_staff').click();
      t.q<HTMLButtonElement>('.shop-close')!.click();
      expect(t.q('.shop-overlay')!.style.display).toBe('none');
    });

    it('steps back out of a detail view before closing with Back', () => {
      const t = setup();
      t.square('oak_staff').click();
      expect(dismissTop()).toBe(true);
      expect(t.q('.shop-detail-view')).toBeNull();
      expect(t.q('.shop-items-grid')).toBeTruthy();
      expect(t.q('.shop-overlay')!.style.display).toBe('flex');

      expect(dismissTop()).toBe(true);
      expect(t.q('.shop-overlay')!.style.display).toBe('none');
      expect(dismissTop()).toBe(false);
    });
  });

  describe('hire', () => {
    it('still hires henchmen', () => {
      const t = setup({ stock: [], offers: [OFFER] });
      expect(t.q('.shop-toggle-btn[data-mode="hire"]')?.classList.contains('active')).toBe(true);
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      expect(t.gameClient.sendHireHenchman).toHaveBeenCalledWith('h_bob');
    });

    it('asks first when the party\'s route leads to another map, saying the new fighter will be left behind', async () => {
      const t = setup({ stock: [], offers: [OFFER], leavesMap: true });
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      expect(t.gameClient.sendHireHenchman).not.toHaveBeenCalled();
      expect(t.q('.confirm-body')?.textContent).toBe(hireLeftBehindText('Bob'));

      t.q<HTMLButtonElement>('.confirm-cancel')!.click();
      await Promise.resolve();
      expect(t.gameClient.sendHireHenchman).not.toHaveBeenCalled();

      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      t.q<HTMLButtonElement>('.confirm-ok')!.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(t.gameClient.sendHireHenchman).toHaveBeenCalledWith('h_bob');
    });

    it('hires straight away while the route stays on this map', () => {
      const t = setup({ stock: [], offers: [OFFER], leavesMap: false });
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      expect(t.q('.confirm-dialog')).toBeNull();
      expect(t.gameClient.sendHireHenchman).toHaveBeenCalledWith('h_bob');
    });

    it('says so on the replace confirmation too', () => {
      const hired = [1, 2, 3, 4].map(n => ({ henchmanId: `h_${n}`, instanceId: `i${n}`, name: `Hire ${n}` }));
      const t = setup({ stock: [], offers: [OFFER], hired, leavesMap: true });
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      expect(t.q('.shop-route-warning')?.textContent).toBe(hireLeftBehindText('Bob'));
    });

    it('says why a hire over the level limit cannot be hired, and offers no button', () => {
      const reason = 'Level 9 is more than 5 levels above your party\'s highest member (level 3).';
      const t = setup({ stock: [], offers: [{ ...OFFER, level: 9, levelLimitReason: reason }] });
      expect(t.q('.shop-hire-limit')?.textContent).toBe(reason);
      expect(t.q('.shop-hire-btn')).toBeNull();
      expect(t.q<HTMLButtonElement>('.shop-hire-row .item-popup-btn')?.disabled).toBe(true);
    });

    it('still says why for a hire already in the party', () => {
      const reason = 'Level 9 is more than 5 levels above your party\'s highest member (level 3).';
      const t = setup({ stock: [], offers: [{ ...OFFER, level: 9, levelLimitReason: reason }], hired: [{ henchmanId: 'h_bob', instanceId: 'i1' }] });
      expect(t.q('.shop-hire-limit')?.textContent).toBe(reason);
      expect(t.q('.shop-hire-row .item-popup-btn')?.textContent).toBe('In party');
    });

    it('shows a hire refusal', () => {
      const t = setup({ stock: [], offers: [OFFER] });
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      t.serverError('That henchman is no longer available.');
      expect(t.q('.shop-notice')?.textContent).toBe('That henchman is no longer available.');
    });

    it('still shows a refusal when an unrelated push arrives first', () => {
      const t = setup({ stock: [], offers: [OFFER] });
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      t.push({ gold: 90 });
      t.serverError('That henchman is no longer available.');
      expect(t.q('.shop-notice')?.textContent).toBe('That henchman is no longer available.');
    });

    it('stops waiting once the henchman has joined', () => {
      const t = setup({ stock: [], offers: [OFFER] });
      t.q<HTMLButtonElement>('.shop-hire-btn')!.click();
      t.push({ hired: [{ henchmanId: 'h_bob', instanceId: 'i1' }] });
      t.serverError('Something unrelated went wrong.');
      expect(t.q('.shop-notice')).toBeNull();
    });

    it('renders a henchman portrait as tracked art over the emoji', () => {
      setup({ stock: [], offers: [{ ...OFFER, artworkUrl: '/henchman-artwork/h_bob.png' }] });
      const img = document.querySelector('.shop-hire-portrait img')!;
      expect(img.classList.contains('asset-img')).toBe(true);
      expect(img.classList.contains('shop-hire-img')).toBe(true);
      expect(img.hasAttribute('onload')).toBe(false);
      expect(document.querySelector('.shop-hire-emoji')).toBeTruthy();
    });
  });
});

describe('ShopPopup for screen readers', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('names every control in the list and in the count picker', () => {
    const t = setup();
    expect(unnamedControls()).toEqual([]);
    (document.querySelector('.shop-item-cell') as HTMLElement).click();
    expect(document.querySelector('.shop-qty-plus')).not.toBeNull();
    expect(unnamedControls()).toEqual([]);
    t.popup.hide();
  });
});
