import { isWhole, wholeRuleProblems } from './FieldChecks.js';
import type { WholeRuleInfo } from './FieldChecks.js';
import { BUYBACK_PERCENT_RANGE } from './ShopTypes.js';
import type { ShopDefinition } from './ShopTypes.js';

/** World-wide prices. See docs/architecture/content.md → Sale prices. */
export interface EconomyRules {
  bagSalePercent: number;
}

export const ECONOMY_RULE_INFO: Readonly<Record<keyof EconomyRules, WholeRuleInfo>> = {
  bagSalePercent: {
    label: 'Sale price anywhere (percent)', min: 1, max: 100,
    description: 'What selling from the bags pays, as a percent of an item\'s value. A shop with a higher buybackPercent pays that in its own room. 100 is the full value, as while this is off.',
  },
};

export const ECONOMY_RULE_KEYS = Object.keys(ECONOMY_RULE_INFO) as (keyof EconomyRules)[];

export function economyProblems(raw: unknown): string[] {
  return wholeRuleProblems(raw, ECONOMY_RULE_INFO);
}

/** The percent of its value an item sells for, in this shop's room or, with no shop, anywhere. */
export function salePercent(economy: EconomyRules | null, shop?: Pick<ShopDefinition, 'buybackPercent'>): number {
  const { min, max } = BUYBACK_PERCENT_RANGE;
  const buyback = shop && isWhole(shop.buybackPercent, min, max) ? shop.buybackPercent : 0;
  return Math.max(economy?.bagSalePercent ?? 100, buyback);
}
