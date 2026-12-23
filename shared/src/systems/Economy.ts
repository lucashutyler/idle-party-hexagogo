import { isWhole, wholeRuleProblems } from './FieldChecks.js';
import type { WholeRuleInfo } from './FieldChecks.js';
import { BUYBACK_PERCENT_RANGE } from './ShopTypes.js';
import type { ShopDefinition } from './ShopTypes.js';

/** World-wide prices. See docs/architecture/content.md → Sale prices. */
export interface EconomyRules {
  bagSalePercent: number;
  marketFeePercent?: number;
  marketHours?: number;
  marketMaxListings?: number;
}

export const ECONOMY_RULE_INFO: Readonly<Record<keyof EconomyRules, WholeRuleInfo>> = {
  bagSalePercent: {
    label: 'Sale price anywhere (percent)', min: 1, max: 100,
    description: 'What selling from the bags pays, as a percent of an item\'s value. A shop with a higher buybackPercent pays that in its own room. 100 is the full value, as while this is off.',
  },
  marketFeePercent: {
    label: 'Market fee (percent)', min: 0, max: 50, whenAbsent: 5,
    description: 'What the player Market keeps of each sale, rounded down. The seller pays it, and only when something sells. A lot keeps the fee it was listed with.',
  },
  marketHours: {
    label: 'Hours on the Market', min: 1, max: 168, whenAbsent: 48,
    description: 'How long a lot stays for sale before it goes back to its seller. A lot keeps the time it was listed with.',
  },
  marketMaxListings: {
    label: 'Lots per player', min: 0, max: 50, whenAbsent: 20,
    description: 'How many lots one player can have on the Market at once. 0 closes the Market: nobody can list or buy, but sellers can still take lots down.',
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
