import { describe, expect, it } from 'vitest';
import { activeEconomy, gameRulesIssues, indexItemSources, itemSellValue, pricedShop, salePercent, shopPriceProblems } from '../src/index.js';
import type { ItemDefinition, ShopDefinition } from '../src/index.js';

const item = (id: string, value?: number): ItemDefinition => ({ id, name: id, rarity: 'common', ...(value === undefined ? {} : { value }) });
const ITEMS = new Map([item('junk', 0), item('twig', 1), item('fang', 3), item('plain')].map(def => [def.id, def]));
const shop = (extra: Partial<ShopDefinition> = {}): ShopDefinition => ({ id: 's', name: 'S', inventory: [], ...extra });
const priced = (def: ShopDefinition) => pricedShop(def, id => ITEMS.get(id));

describe('selling', () => {
  it.each([[0, 0, 0], [1, 1, 1], [3, 1, 1], [10, 2, 4], [undefined, 1, 1]])('an item worth %s pays %s at 25 percent and %s at 40', (value, quarter, more) => {
    expect(itemSellValue(item('x', value), 25)).toBe(quarter);
    expect(itemSellValue(item('x', value), 40)).toBe(more);
  });

  it('pays the full value by default', () => {
    for (const value of [undefined, 0, 1, 2.9, 3, 1e15 + 1]) expect(itemSellValue(item('x', value), 100)).toBe(itemSellValue(item('x', value)));
    expect(itemSellValue(item('x', 2.9))).toBe(2);
  });

  it('takes the better of the shop and the bags', () => {
    expect(salePercent(null)).toBe(100);
    expect(salePercent(null, { buybackPercent: 40 })).toBe(100);
    expect(salePercent({ bagSalePercent: 25 })).toBe(25);
    expect(salePercent({ bagSalePercent: 25 }, { buybackPercent: 40 })).toBe(40);
    expect(salePercent({ bagSalePercent: 25 }, { buybackPercent: 10 })).toBe(25);
    expect(salePercent({ bagSalePercent: 25 }, { buybackPercent: 900 })).toBe(25);
  });

  it('ignores unusable economy rules', () => {
    expect(activeEconomy({ economy: { bagSalePercent: 25 } })).toEqual({ bagSalePercent: 25 });
    for (const bagSalePercent of [0, 101, 2.5]) {
      expect(activeEconomy({ economy: { bagSalePercent } })).toBeNull();
      expect(gameRulesIssues({ economy: { bagSalePercent } })).toMatchObject([{ section: 'economy' }]);
    }
    expect(activeEconomy(undefined)).toBeNull();
    expect(gameRulesIssues({ economy: { bagSalePercent: 25, tax: 1 } })).toHaveLength(1);
  });
});

describe('a priced shop', () => {
  it('without a markup is the shop as authored', () => {
    const plain = shop({ inventory: [{ itemId: 'fang', price: 7 }, { itemId: 'gone', price: 0 }], services: [{ recipeId: 'r', price: 1 }], henchmanIds: ['h'] });
    expect(JSON.stringify(priced(plain))).toBe(JSON.stringify(plain));
  });

  it('works out missing prices, rounding up, and leaves out what has none', () => {
    const lines = [...ITEMS.keys(), 'gone'].map(itemId => ({ itemId }));
    const marked = priced(shop({ inventory: [...lines, { itemId: 'fang', price: 2 }], markupPercent: 150, buybackPercent: 40 }));
    expect(marked).toEqual(shop({ inventory: [
      { itemId: 'junk', price: 1 }, { itemId: 'twig', price: 2 }, { itemId: 'fang', price: 5 }, { itemId: 'plain', price: 2 }, { itemId: 'fang', price: 2 },
    ] }));
    expect(priced(shop({ inventory: lines })).inventory).toEqual([]);
  });

  it('never sells at a markup for less than any shop pays', () => {
    for (let value = 0; value < 300; value++) {
      const [line] = pricedShop(shop({ inventory: [{ itemId: 'x' }], markupPercent: 100 }), () => item('x', value)).inventory;
      expect(line.price).toBeGreaterThanOrEqual(itemSellValue(item('x', value), 100));
    }
  });

  it('gives an item\'s source its worked-out price', () => {
    const none = { monsters: [], dungeons: [], recipes: [], quests: [], tileTypes: [], rooms: [] };
    const sources = indexItemSources({ ...none, items: ITEMS.values(), shops: [shop({ inventory: [{ itemId: 'fang' }], markupPercent: 400 })] });
    expect(sources.get('fang')).toEqual([{ kind: 'shop', id: 's', name: 'S', price: 12 }]);
  });
});

describe('shopPriceProblems', () => {
  it('accepts every shop with fair prices', () => {
    expect(shopPriceProblems(shop({ inventory: [{ itemId: 'fang', price: 0 }] }))).toEqual([]);
    expect(shopPriceProblems(shop({ inventory: [{ itemId: 'fang' }], markupPercent: 100, buybackPercent: 100 }))).toEqual([]);
  });

  it.each([
    [{ markupPercent: 99 }, 'markupPercent'], [{ markupPercent: 10_001 }, 'markupPercent'], [{ markupPercent: 150.5 }, 'markupPercent'],
    [{ buybackPercent: 0 }, 'buybackPercent'], [{ buybackPercent: 101 }, 'buybackPercent'], [{ buybackPercent: null }, 'buybackPercent'],
    [{ inventory: [{ itemId: 'fang' }] }, 'no price'], [{ inventory: [{ itemId: 'fang', price: null }] }, 'no price'],
    [{ inventory: [{ itemId: 'fang', price: -1 }] }, '0 or more'], [{ inventory: [{ itemId: 'fang', price: '5' }] }, '0 or more'],
  ])('refuses %j', (extra, text) => {
    expect(shopPriceProblems(shop(extra as never))).toEqual([expect.stringContaining(text)]);
  });
});
