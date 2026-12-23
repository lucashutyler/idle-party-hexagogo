import { beforeEach, describe, expect, it } from 'vitest';
import type { GameRules, HexTile, ItemDefinition, ServerStateMessage, ShopDefinition } from '@idle-party-rpg/shared';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const ITEMS = Object.fromEntries((
  [['junk', 0], ['twig', 1], ['fang', 3], ['gem', 100]] as const
).map(([id, value]): [string, ItemDefinition] => [id, { id, name: `Test ${id}`, rarity: 'common', value }]));
const AUTHORED: ShopDefinition = { id: 'stall', name: 'Stall', inventory: [{ itemId: 'fang', price: 7 }, { itemId: 'lost', price: 2 }] };
const REPRICED = 'Prices have changed since you looked. Nothing was sold.';

let session: PlayerSession;
let shop: ShopDefinition | undefined;
let rules: GameRules;

beforeEach(async () => {
  shop = AUTHORED;
  rules = {};
  const content = Object.assign(itemRulesContent({ items: ITEMS }), {
    getTileById: () => ({ id: 'tile-start', shopId: shop?.id }), getShop: () => shop, getGameRules: () => rules,
  });
  session = await enterAsKnight(itemRulesManager(content as never, ['hero']), 'hero', { junk: 5, twig: 5, fang: 10, gem: 5 });
  session.getCurrentTile = () => ({ id: 'tile-start' }) as HexTile;
});

const state = (): ServerStateMessage => session.getState([]);
const earned = (sale: () => unknown): number => {
  const before = session.getGold();
  expect(sale()).toBeNull();
  return session.getGold() - before;
};

describe('with no economy authored', () => {
  it('shops, sales and the state are as they always were', () => {
    expect(JSON.stringify(state().shopDefinition)).toBe(JSON.stringify(AUTHORED));
    expect(JSON.parse(JSON.stringify(state()))).not.toHaveProperty('sellPercent');
    expect(JSON.parse(JSON.stringify(state()))).not.toHaveProperty('bagSellPercent');
    expect(earned(() => session.handleSellItems('fang', 2))).toBe(6);
    expect(earned(() => session.handleSellMany([{ itemId: 'twig', quantity: 1 }, { itemId: 'gem', quantity: 2 }, { itemId: 'junk', quantity: 5 }]))).toBe(201);
  });
});

describe('sale prices', () => {
  beforeEach(() => { rules = { economy: { bagSalePercent: 25 } }; });

  it('are the bag rate in a room without a better shop, rounded per item', () => {
    expect(state()).toMatchObject({ sellPercent: 25, bagSellPercent: undefined });
    expect(earned(() => session.handleSellItems('fang', 2))).toBe(2);
    expect(earned(() => session.handleSellItems('junk', 2))).toBe(0);
    expect(earned(() => session.handleSellMany([{ itemId: 'fang', quantity: 3 }, { itemId: 'gem', quantity: 1 }]))).toBe(3 + 25);
  });

  it('are the shop\'s in its room alone, and never below the bag rate', () => {
    shop = { ...AUTHORED, buybackPercent: 40 };
    expect(state()).toMatchObject({ sellPercent: 40, bagSellPercent: 25 });
    expect(state().shopDefinition).toEqual(AUTHORED);
    expect(earned(() => session.handleSellItems('gem', 1))).toBe(40);
    shop = undefined;
    expect(state()).toMatchObject({ sellPercent: 25, bagSellPercent: undefined });
    expect(earned(() => session.handleSellItems('gem', 1))).toBe(25);
    shop = { ...AUTHORED, buybackPercent: 10 };
    expect(earned(() => session.handleSellItems('gem', 1))).toBe(25);
  });

  it('that fell since the player looked sell nothing', () => {
    const bags = { ...session.getInventory() };
    expect(session.handleSellItems('gem', 1, 40)).toEqual({ type: 'error', message: REPRICED });
    expect(session.handleSellMany([{ itemId: 'gem', quantity: 1 }], 40)).toEqual({ type: 'error', message: REPRICED });
    expect(session.getInventory()).toEqual(bags);
    expect(session.getGold()).toBe(0);
    expect(earned(() => session.handleSellItems('gem', 1, 25))).toBe(25);
    expect(earned(() => session.handleSellMany([{ itemId: 'gem', quantity: 1 }], 10))).toBe(25);
  });

  it('arrive with the sale message, and are optional', () => {
    const lines = [{ itemId: 'gem', quantity: 1 }];
    for (const extra of [{}, { seenPercent: 40 }]) {
      for (const message of [{ type: 'shop_sell', itemId: 'gem', quantity: 1, ...extra }, { type: 'shop_sell_many', lines, ...extra }]) {
        expect(clientMessageProblem(message)).toBeNull();
      }
    }
    expect(clientMessageProblem({ type: 'shop_sell', itemId: 'gem', quantity: 1, seenPercent: 'x' })).toContain('seenPercent');
  });
});

describe('a markup', () => {
  it('prices the lines without a price, for the page and the purchase alike', () => {
    shop = { ...AUTHORED, inventory: [{ itemId: 'fang' }, { itemId: 'gem', price: 90 }, { itemId: 'gone' }], markupPercent: 150 };
    expect(state().shopDefinition).toEqual({ ...AUTHORED, inventory: [{ itemId: 'fang', price: 5 }, { itemId: 'gem', price: 90 }] });
    session.handleSellItems('gem', 1);
    expect(session.handleShopBuy('fang')).toBeNull();
    expect(session.getGold()).toBe(95);
    expect(session.handleShopBuy('gone')?.message).toBe('Item not available in this shop');
  });
});
