import { describe, expect, it } from 'vitest';
import { DICE_BETS, DICE_BET_IDS, diceBetWins, diceLossPer100, dicePays, diceTableProblems, diceWinnings, pricedShop, shopPriceProblems, toShopSummary } from '../src/index.js';
import type { DiceTable, ShopDefinition } from '../src/index.js';

const TABLE: DiceTable = { stakes: [5, 20], dailyStakeLimit: 100, evenPays: 2, sevenPays: 5 };
const FACES = [1, 2, 3, 4, 5, 6];
const ROLLS = FACES.flatMap(a => FACES.map((b): [number, number] => [a, b]));
const shop = (diceTable?: unknown): ShopDefinition => ({ id: 's', name: 'Shop', inventory: [], ...(diceTable !== undefined && { diceTable: diceTable as DiceTable }) });

describe('dice bets', () => {
  it('splits all 36 rolls between the bets as the odds say', () => {
    for (const roll of ROLLS) expect(DICE_BET_IDS.filter(bet => diceBetWins(bet, roll))).toHaveLength(1);
    for (const bet of DICE_BET_IDS) expect(ROLLS.filter(roll => diceBetWins(bet, roll))).toHaveLength(DICE_BETS[bet].ways);
    expect(diceBetWins('under', [3, 3])).toBe(true);
    expect(diceBetWins('over', [4, 4])).toBe(true);
  });

  it.each([TABLE, { ...TABLE, stakes: [100], evenPays: 2.27, sevenPays: 5.69 }])('takes gold in over all rolls, whatever the bet: %j', (table) => {
    expect(diceTableProblems(table)).toEqual([]);
    for (const bet of DICE_BET_IDS) {
      for (const stake of table.stakes) {
        const paid = ROLLS.reduce((sum, roll) => sum + (diceBetWins(bet, roll) ? diceWinnings(table, bet, stake) : 0), 0);
        expect(paid).toBeLessThan(0.95 * 36 * stake);
        expect(diceLossPer100(bet, dicePays(table, bet))).toBeGreaterThanOrEqual(100 - 100 * paid / (36 * stake) - 1e-6);
      }
    }
  });

  it('says 17 of 100 for the usual payouts', () => {
    expect([diceLossPer100('under', 2), diceLossPer100('seven', 5), diceLossPer100('seven', 3)]).toEqual([17, 17, 50]);
  });
});

describe('dice table checks', () => {
  it.each([
    ['a list', [], 'diceTable must be'], ['null', null, 'diceTable must be'],
    ['an unknown field', { ...TABLE, jackpot: 1 }, 'jackpot'],
    ['no stakes', { ...TABLE, stakes: [] }, 'stakes'], ['five stakes', { ...TABLE, stakes: [1, 2, 3, 4, 5] }, 'stakes'],
    ['the same stake twice', { ...TABLE, stakes: [5, 5] }, 'stakes'], ['part of a gold', { ...TABLE, stakes: [0.5] }, 'stakes'],
    ['a stake over the limit', { ...TABLE, stakes: [101] }, 'above the dailyStakeLimit'],
    ['no limit', { ...TABLE, dailyStakeLimit: undefined }, 'dailyStakeLimit'],
    ['a win that loses gold', { ...TABLE, evenPays: 1 }, 'evenPays'], ['95% back', { ...TABLE, evenPays: 2.28 }, 'evenPays'],
    ['95% back on seven', { ...TABLE, sevenPays: 5.7 }, 'sevenPays'], ['text', { ...TABLE, sevenPays: '5' }, 'sevenPays'],
    ['part of a gold won', { ...TABLE, evenPays: 2.1 }, 'whole gold'],
  ])('refuses %s, and players never get such a table', (_what, table, words) => {
    expect(shopPriceProblems(shop(table)).join()).toContain(words);
    expect(pricedShop(shop(table), () => undefined)).not.toHaveProperty('diceTable');
  });

  it('is off until a shop has one', () => {
    expect(shopPriceProblems(shop())).toEqual([]);
    expect(pricedShop(shop(), () => undefined)).not.toHaveProperty('diceTable');
    expect(toShopSummary(shop())).not.toHaveProperty('hasDice');
    expect(pricedShop(shop(TABLE), () => undefined).diceTable).toEqual(TABLE);
    expect(toShopSummary(shop(TABLE)).hasDice).toBe(true);
  });
});
