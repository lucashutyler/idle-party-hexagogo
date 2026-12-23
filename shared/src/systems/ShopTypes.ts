import { entriesOf, isBetween, isWhole } from './FieldChecks.js';
import { itemSellValue } from './ItemTypes.js';
import type { ItemDefinition } from './ItemTypes.js';

// --- Types ---

export interface ShopItem {
  itemId: string;
  /** Gold cost to buy this item. Absent: the item's value at the shop's `markupPercent`. */
  price?: number;
}

export type PricedShopItem = ShopItem & { price: number };

/** Enhancement work a town artisan does for gold. See docs/architecture/content.md → Enhancements. */
export interface ShopService {
  recipeId: string;
  price: number;
}

export interface ShopDefinition {
  id: string;
  name: string;
  /** Items available for purchase in this shop. */
  inventory: ShopItem[];
  /** Henchmen offered for hire, by `HenchmanDefinition.id`. Hires are free — no price pairs with these. */
  henchmanIds?: string[];
  /** Enhancement recipes the shop's artisan works for gold. */
  services?: ShopService[];
  /** Price of a line without its own, as a percent of the item's value. */
  markupPercent?: number;
  /** What selling in this shop's room pays, as a percent of an item's value. Never lowers what the bags get anywhere. */
  buybackPercent?: number;
}

/** A shop as players see it: every line for sale has its price. */
export interface PricedShop extends Omit<ShopDefinition, 'inventory' | 'markupPercent' | 'buybackPercent'> {
  inventory: PricedShopItem[];
}

/** From 100 up, so that nothing bought at a markup sells for more than it cost. */
export const MARKUP_PERCENT_RANGE = { min: 100, max: 10_000 } as const;
export const BUYBACK_PERCENT_RANGE = { min: 1, max: 100 } as const;

/** Leaves out a line that has no price and can't get one. */
export function pricedShop(shop: ShopDefinition, itemOf: (itemId: string) => ItemDefinition | undefined): PricedShop {
  const { markupPercent, buybackPercent: _buybackPercent, ...rest } = shop;
  const { min, max } = MARKUP_PERCENT_RANGE;
  const inventory = (shop.inventory ?? []).flatMap((line): PricedShopItem[] => {
    if (typeof line.price === 'number') return [{ ...line, price: line.price }];
    const item = itemOf(line.itemId);
    return item && isWhole(markupPercent, min, max) ? [{ ...line, price: markupPrice(item, markupPercent) }] : [];
  });
  return { ...rest, inventory };
}

export function markupPrice(item: ItemDefinition, markupPercent: number): number {
  return Math.max(1, Math.ceil(itemSellValue(item) * markupPercent / 100));
}

/** What is wrong with a shop's prices, whatever they are. */
export function shopPriceProblems(shop: ShopDefinition): string[] {
  const percents = [['markupPercent', MARKUP_PERCENT_RANGE], ['buybackPercent', BUYBACK_PERCENT_RANGE]] as const;
  const problems = percents
    .filter(([key, { min, max }]) => shop[key] !== undefined && !isWhole(shop[key], min, max))
    .map(([key, { min, max }]) => `${key} must be a whole number from ${min} to ${max}, or left out.`);
  for (const { itemId, price } of entriesOf(shop.inventory)) {
    if (price === undefined || price === null) {
      if (shop.markupPercent === undefined) problems.push(`sells '${String(itemId)}' with no price, which needs a markupPercent on the shop.`);
    } else if (!isBetween(price, 0, Number.MAX_SAFE_INTEGER)) {
      problems.push(`sells '${String(itemId)}' at a price that isn't a number of 0 or more.`);
    }
  }
  return problems;
}

/** What a room's shop offers, without its stock — enough to label explored rooms on the map. */
export interface ShopSummary {
  id: string;
  name: string;
  sellsItems: boolean;
  hiresHenchmen: boolean;
  offersServices?: boolean;
}

export function toShopSummary(shop: ShopDefinition): ShopSummary {
  return {
    id: shop.id,
    name: shop.name,
    sellsItems: (shop.inventory?.length ?? 0) > 0,
    hiresHenchmen: (shop.henchmanIds?.length ?? 0) > 0,
    ...((shop.services?.length ?? 0) > 0 ? { offersServices: true } : {}),
  };
}
