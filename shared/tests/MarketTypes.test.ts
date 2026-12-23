import { describe, expect, it } from 'vitest';
import { marketFee, marketKindOf, marketPriceProblem, marketRulesOf } from '../src/systems/MarketTypes';
import { MAX_GOLD } from '../src/systems/CharacterStats';
import { changeGameRules, gameRulesIssues } from '../src/systems/GameRules';
import type { ItemDefinition } from '../src/systems/ItemTypes';

const item = (extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id: 'x', name: 'X', rarity: 'common', value: 7, ...extra });

describe('market rules', () => {
  it('are on with the usual numbers in a world that sets none', () => {
    const usual = { open: true, feePercent: 5, hours: 48, maxListings: 20 };
    expect(marketRulesOf(null)).toEqual(usual);
    expect(marketRulesOf({ bagSalePercent: 25 })).toEqual(usual);
    expect(marketRulesOf({ bagSalePercent: 25, marketFeePercent: 0, marketHours: 1, marketMaxListings: 0 })).toEqual({ open: false, feePercent: 0, hours: 1, maxListings: 0 });
  });

  it('can be left out of the economy, cleared with null, and are checked when set', () => {
    const issues = (economy: unknown) => gameRulesIssues({ economy } as never);
    expect(issues({ bagSalePercent: 25 })).toEqual([]);
    expect(issues({ bagSalePercent: 25, marketFeePercent: 10 })).toEqual([]);
    for (const over of [{ marketFeePercent: 51 }, { marketHours: 0 }, { marketMaxListings: 2.5 }, { marketHours: null }]) expect(issues({ bagSalePercent: 25, ...over })).toHaveLength(1);
    const current = { economy: { bagSalePercent: 25, marketFeePercent: 10 } } as never;
    expect(changeGameRules(current, { economy: { marketFeePercent: null } })).toEqual({ changed: { economy: { bagSalePercent: 25 } } });
    expect(changeGameRules(current, { economy: { bagSalePercent: null } })).toHaveProperty('error');
  });
});

describe('a lot', () => {
  it('pays its fee rounded down', () => {
    expect([marketFee(19, 5), marketFee(20, 5), marketFee(MAX_GOLD, 50), marketFee(100, 0)]).toEqual([0, 1, 499_999_999, 0]);
  });

  it('costs at least what it sells for at full value', () => {
    expect(marketPriceProblem(item(), 3, 21)).toBeNull();
    expect(marketPriceProblem(item(), 3, 20)).toContain('21');
    expect(marketPriceProblem(item({ value: 0 }), 3, 1)).toBeNull();
    expect(marketPriceProblem(item({ value: MAX_GOLD }), 99, MAX_GOLD)).toBeNull();
    for (const [quantity, price] of [[0, 9], [100, 999], [1.5, 99], ['1', 99], [1, 0], [1, '99'], [1, MAX_GOLD + 1], [1, NaN]]) expect(marketPriceProblem(item(), quantity, price)).not.toBeNull();
  });

  it.each<[string, Partial<ItemDefinition>]>([
    ['weapon', { equipSlot: 'twohanded' }], ['armor', { equipSlot: 'offhand' }], ['armor', { equipSlot: 'chest' }], ['jewelry', { equipSlot: 'ring' }],
    ['material', {}], ['potion', { potion: {} as never }], ['gem', { socketable: {} as never }], ['other', { teachesRecipeId: 'r' }], ['other', { portal: {} as never }],
  ])('is a %s', (kind, extra) => {
    expect(marketKindOf(item(extra))).toBe(kind);
  });
});
