import { MAX_GOLD } from './CharacterStats.js';
import { isSoldCosmetic } from './CosmeticTypes.js';
import type { CosmeticDefinition } from './CosmeticTypes.js';
import { diceTableProblems } from './DiceTypes.js';
import type { DiceTable } from './DiceTypes.js';
import { reputationGateProblem, reputationRefusal, reputationRequirementProblems } from './FactionTypes.js';
import type { FactionOf, ReputationContext, ReputationRequirement } from './FactionTypes.js';
import { entriesOf, isBetween, isFields, isWhole } from './FieldChecks.js';
import { itemSellValue } from './ItemTypes.js';
import type { ItemDefinition } from './ItemTypes.js';

// --- Types ---

export interface ShopItem {
  itemId: string;
  /** Gold cost to buy this item. Absent: the item's value at the shop's `markupPercent`. */
  price?: number;
  /** Standing needed to buy it. */
  requiredReputation?: ReputationRequirement;
}

export type PricedShopItem = ShopItem & { price: number };

/** Enhancement work a town artisan does for gold. See docs/architecture/content.md → Enhancements. */
export interface ShopService {
  recipeId: string;
  price: number;
}

/** A dye or companion for sale. Bought once, for whoever buys it. */
export interface ShopCosmetic {
  cosmeticId: string;
  price: number;
  /** Standing needed to buy it. */
  requiredReputation?: ReputationRequirement;
}

export type PricedShopCosmetic = ShopCosmetic & { cosmetic: CosmeticDefinition };

export interface ShopDefinition {
  id: string;
  name: string;
  /** Items available for purchase in this shop. */
  inventory: ShopItem[];
  /** Henchmen offered for hire, by `HenchmanDefinition.id`. Hires are free — no price pairs with these. */
  henchmanIds?: string[];
  /** Enhancement recipes the shop's artisan works for gold. */
  services?: ShopService[];
  cosmetics?: ShopCosmetic[];
  diceTable?: DiceTable;
  /** Price of a line without its own, as a percent of the item's value. */
  markupPercent?: number;
  /** What selling in this shop's room pays, as a percent of an item's value. Never lowers what the bags get anywhere. */
  buybackPercent?: number;
  /** Standing needed for everything here but hires and selling. */
  requiredReputation?: ReputationRequirement;
}

/** A shop as players see it: every line for sale has its price. */
export interface PricedShop extends Omit<ShopDefinition, 'inventory' | 'cosmetics' | 'markupPercent' | 'buybackPercent'> {
  inventory: PricedShopItem[];
  /** Absent when it sells none. */
  cosmetics?: PricedShopCosmetic[];
}

/** From 100 up, so that nothing bought at a markup sells for more than it cost. */
export const MARKUP_PERCENT_RANGE = { min: 100, max: 10_000 } as const;
export const BUYBACK_PERCENT_RANGE = { min: 1, max: 100 } as const;

/** Leaves out a line that has no price and can't get one, a cosmetic that can't be sold, and a dice table that breaks a rule. */
export function pricedShop(
  shop: ShopDefinition,
  itemOf: (itemId: string) => ItemDefinition | undefined,
  cosmeticOf: (cosmeticId: string) => CosmeticDefinition | undefined = () => undefined,
): PricedShop {
  const { markupPercent, buybackPercent: _buybackPercent, cosmetics: _cosmetics, diceTable, ...rest } = shop;
  const { min, max } = MARKUP_PERCENT_RANGE;
  const inventory = (shop.inventory ?? []).flatMap((line): PricedShopItem[] => {
    if (typeof line.price === 'number') return [{ ...line, price: line.price }];
    const item = itemOf(line.itemId);
    return item && isWhole(markupPercent, min, max) ? [{ ...line, price: markupPrice(item, markupPercent) }] : [];
  });
  const cosmetics = (shop.cosmetics ?? []).flatMap(({ cosmeticId, price, requiredReputation }): PricedShopCosmetic[] => {
    const cosmetic = cosmeticOf(cosmeticId);
    return cosmetic && isSoldCosmetic(cosmetic) && isWhole(price, 1, MAX_GOLD) ? [{ cosmeticId, price, cosmetic, ...(requiredReputation && { requiredReputation }) }] : [];
  });
  return {
    ...rest, inventory,
    ...(cosmetics.length > 0 && { cosmetics }),
    ...(diceTable !== undefined && diceTableProblems(diceTable).length === 0 && { diceTable }),
  };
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
  problems.push(...reputationRequirementProblems(shop.requiredReputation));
  for (const { itemId, requiredReputation } of entriesOf(shop.inventory)) {
    problems.push(...reputationRequirementProblems(requiredReputation).map(problem => `sells '${String(itemId)}', whose ${problem}`));
  }
  return [...problems, ...cosmeticLineProblems(shop.cosmetics), ...(shop.diceTable === undefined ? [] : diceTableProblems(shop.diceTable))];
}

/** Why this player can't use the shop, or this line of it, or null. Hires and selling never ask. */
export function shopStandingRefusal(
  shop: Pick<ShopDefinition, 'requiredReputation'>,
  line: { requiredReputation?: ReputationRequirement } | undefined,
  reputation: ReputationContext,
): string | null {
  return reputationRefusal(shop.requiredReputation, reputation) ?? reputationRefusal(line?.requiredReputation, reputation);
}

/** Every gate of a shop, with what it is on. */
export function shopGates(shop: ShopDefinition): { on: string; required: ReputationRequirement }[] {
  const gate = (on: string, { requiredReputation }: { requiredReputation?: ReputationRequirement }) => (requiredReputation ? [{ on, required: requiredReputation }] : []);
  return [
    ...gate('the shop', shop),
    ...(shop.inventory ?? []).flatMap(line => gate(`item '${line.itemId}'`, line)),
    ...(shop.cosmetics ?? []).flatMap(line => gate(`cosmetic '${line.cosmeticId}'`, line)),
    ...(shop.diceTable ? gate('the dice table', shop.diceTable) : []),
  ];
}

/** Gates of a sound shop that ask for something these factions don't have. */
export function shopGateProblems(shop: ShopDefinition, factionOf: FactionOf): string[] {
  return shopGates(shop).flatMap(({ on, required }) => {
    const problem = reputationGateProblem(required, factionOf);
    return problem ? [`${on}: ${problem}`] : [];
  });
}

function cosmeticLineProblems(lines: unknown): string[] {
  if (lines === undefined) return [];
  if (!Array.isArray(lines) || !lines.every(isFields)) return ['cosmetics must be a list of { cosmeticId, price, requiredReputation? }, or left out.'];
  const ids = lines.map(({ cosmeticId }) => String(cosmeticId));
  return [
    ...lines.filter(({ price }) => !isWhole(price, 1, MAX_GOLD))
      .map(({ cosmeticId }) => `sells cosmetic '${String(cosmeticId)}' at a price that isn't a whole number from 1 to ${MAX_GOLD}.`),
    ...lines.flatMap(({ cosmeticId, requiredReputation }) => reputationRequirementProblems(requiredReputation).map(problem => `sells cosmetic '${String(cosmeticId)}', whose ${problem}`)),
    ...[...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))].map(id => `sells cosmetic '${id}' more than once.`),
  ];
}

/** Why this shop can't sell these cosmetics, given the ones that exist. */
export function shopCosmeticProblems(shop: ShopDefinition, cosmeticOf: (cosmeticId: string) => CosmeticDefinition | undefined): string[] {
  return entriesOf(shop.cosmetics).flatMap(({ cosmeticId }) => {
    const cosmetic = cosmeticOf(String(cosmeticId));
    if (!cosmetic) return [`sells unknown cosmetic '${String(cosmeticId)}'.`];
    return isSoldCosmetic(cosmetic) ? [] : [`sells '${cosmetic.id}', a ${cosmetic.kind}. Shops can sell only dyes and companions.`];
  });
}

/** What a room's shop offers, without its stock — enough to label explored rooms on the map. */
export interface ShopSummary {
  id: string;
  name: string;
  sellsItems: boolean;
  hiresHenchmen: boolean;
  offersServices?: boolean;
  sellsCosmetics?: true;
  hasDice?: true;
}

export function toShopSummary(shop: ShopDefinition): ShopSummary {
  return {
    id: shop.id,
    name: shop.name,
    sellsItems: (shop.inventory?.length ?? 0) > 0,
    hiresHenchmen: (shop.henchmanIds?.length ?? 0) > 0,
    ...((shop.services?.length ?? 0) > 0 ? { offersServices: true } : {}),
    ...((shop.cosmetics?.length ?? 0) > 0 ? { sellsCosmetics: true } : {}),
    ...(shop.diceTable ? { hasDice: true } : {}),
  };
}
