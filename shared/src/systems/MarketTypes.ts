import { ECONOMY_RULE_INFO } from './Economy.js';
import type { EconomyRules } from './Economy.js';
import { hasKey } from './FieldChecks.js';
import type { ItemDefinition, ItemRarity } from './ItemTypes.js';
import { MAX_STACK, RARITY_DROP_RATES, isWholeItemCount, itemSellValue } from './ItemTypes.js';
import { MAX_GOLD } from './CharacterStats.js';
import { stripTextDirectionControls } from './TextControls.js';

/** One lot for sale. Never changed once made, so what a buyer saw is what they buy. See docs/architecture/social.md → Market. */
export interface MarketListing {
  id: string;
  seller: string;
  /** The full item key, enhancements included. */
  itemId: string;
  quantity: number;
  /** For the whole lot. */
  price: number;
  /** As it was when the lot was listed, like `expiresAt`. */
  feePercent: number;
  listedAt: number;
  expiresAt: number;
}

/** A lot as players see it. Only its seller learns whose it is. */
export interface ClientMarketListing extends Omit<MarketListing, 'seller' | 'feePercent'> {
  mine?: true;
  /** Only on the player's own. */
  feePercent?: number;
}

/** Kept for staff. */
export interface MarketSale {
  at: number;
  itemId: string;
  quantity: number;
  price: number;
  fee: number;
  seller: string;
  buyer: string;
}

export const MARKET_STAFF_SORTS = { newest: 'Newest', price: 'Highest price' } as const;
export type MarketStaffSort = keyof typeof MARKET_STAFF_SORTS;
/** Rows of each table in one staff answer. */
export const MARKET_STAFF_ROWS = 200;

/** The Market as staff see it, with names. Each list holds at most `MARKET_STAFF_ROWS` of those that fit the search. */
export interface MarketStaffView {
  listings: MarketListing[];
  listingsFound: number;
  sales: MarketSale[];
  salesFound: number;
  /** Items of the rows; one that is gone from the game has no entry. `value` is what one sells for at full value. */
  items: Record<string, { name: string; value: number }>;
}

/** Who a mailbox entry from the Market is from. No player can take the name. */
export const MARKET_SENDER = 'Market';
export const MARKET_PAGE_SIZE = 20;
const MAX_MARKET_SEARCH = 60;
export const MAX_MARKET_PAGE = 1000;

export const MARKET_KINDS = {
  weapon: 'Weapons',
  armor: 'Armor',
  jewelry: 'Jewelry and relics',
  potion: 'Potions and elixirs',
  gem: 'Gems and enchants',
  material: 'Materials',
  other: 'Other',
} as const;
export type MarketKind = keyof typeof MARKET_KINDS;

export const MARKET_SORTS = {
  price: 'Lowest price each',
  newest: 'Newest',
  ending: 'Ending soon',
} as const;
export type MarketSort = keyof typeof MARKET_SORTS;

export interface MarketQuery {
  /** Part of an item's name. */
  text: string;
  /** Only this exact item key. */
  itemId?: string;
  kind: MarketKind | 'any';
  rarity: ItemRarity | 'any';
  /** Only gear the player's class can wear. */
  usable: boolean;
  sort: MarketSort;
  /** From 0. */
  page: number;
}

export const DEFAULT_MARKET_QUERY: Readonly<MarketQuery> = { text: '', kind: 'any', rarity: 'any', usable: false, sort: 'price', page: 0 };

/** The rules for a lot listed now. */
export interface MarketRules {
  /** While false nothing can be listed or bought; lots can still be taken down. */
  open: boolean;
  feePercent: number;
  hours: number;
  maxListings: number;
}

export type MarketView = 'browse' | 'mine';
export type MarketAction = 'list' | 'buy' | 'cancel';

export interface ClientRequestMarketMessage {
  type: 'request_market';
  view: MarketView;
  query?: Partial<MarketQuery>;
}

export interface ClientMarketListMessage {
  type: 'market_list';
  itemId: string;
  quantity: number;
  /** For the whole lot. */
  price: number;
  /** The fee and time the player was shown: a lot that would now get worse is refused. */
  feePercent?: number;
  hours?: number;
}

export interface ClientMarketBuyMessage {
  type: 'market_buy';
  listingId: string;
  /** The price the player was shown. */
  price: number;
}

export interface ClientMarketCancelMessage {
  type: 'market_cancel';
  listingId: string;
}

export type ClientMarketMessage = ClientRequestMarketMessage | ClientMarketListMessage | ClientMarketBuyMessage | ClientMarketCancelMessage;

export interface ServerMarketPageMessage {
  type: 'market_page';
  view: MarketView;
  /** What was asked, so a late answer to an older question can be told apart. */
  query: MarketQuery;
  /** One page when browsing; all of the player's own otherwise. */
  listings: ClientMarketListing[];
  /** Lots that fit, over every page. */
  total: number;
  /** Items of the lots shown, with their parts. An own lot whose item is gone from the game has none. */
  itemDefinitions: Record<string, ItemDefinition>;
  rules: MarketRules;
  /** The server's clock, which the end times go by. */
  now: number;
}

export interface ServerMarketResultMessage {
  type: 'market_result';
  action: MarketAction;
  ok: boolean;
  /** Why not, whenever `ok` is false; otherwise something worth knowing, if there is. */
  message?: string;
  listingId?: string;
}

/** The rules in force. A world that authors none has the Market open with the numbers of `ECONOMY_RULE_INFO`. */
export function marketRulesOf(economy: EconomyRules | null): MarketRules {
  const of = (key: 'marketFeePercent' | 'marketHours' | 'marketMaxListings'): number => economy?.[key] ?? ECONOMY_RULE_INFO[key].whenAbsent!;
  const maxListings = of('marketMaxListings');
  return { open: maxListings > 0, feePercent: of('marketFeePercent'), hours: of('marketHours'), maxListings };
}

/** What the Market keeps of a sale. */
export function marketFee(price: number, feePercent: number): number {
  return Math.floor(price * feePercent / 100);
}

/** The lowest price for a lot: what selling it at full value pays. */
export function marketLowestPrice(def: ItemDefinition, quantity: number): number {
  return Math.min(MAX_GOLD, Math.max(1, itemSellValue(def) * quantity));
}

/** Why this can't be listed at this price, or null. */
export function marketPriceProblem(def: ItemDefinition, quantity: unknown, price: unknown): string | null {
  if (!isWholeItemCount(quantity) || quantity > MAX_STACK) return `Pick an amount from 1 to ${MAX_STACK}.`;
  if (!isWholeItemCount(price) || price > MAX_GOLD) return 'Pick a whole price in gold.';
  const lowest = marketLowestPrice(def, quantity);
  return price < lowest ? `The lowest price for this is ${lowest.toLocaleString('en-US')} gold, what it sells for at full value.` : null;
}

export function marketKindOf(def: ItemDefinition): MarketKind {
  if (def.socketable || def.enchantment) return 'gem';
  if (def.potion || def.elixir) return 'potion';
  switch (def.equipSlot) {
    case undefined: return def.consumable || def.teachesRecipeId || def.portal || def.rune || def.combatScroll || def.furnishing ? 'other' : 'material';
    case 'mainhand': case 'twohanded': return 'weapon';
    case 'ring': case 'necklace': case 'relic': return 'jewelry';
    default: return 'armor';
  }
}

function pick<T extends string>(options: object, value: unknown, fallback: T): T {
  return hasKey(options, value) ? value as T : fallback;
}

/** Anything unreadable falls back to no filter. */
export function parseMarketQuery(value: unknown): MarketQuery {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const page = typeof v.page === 'number' && Number.isInteger(v.page) ? v.page : 0;
  return {
    text: typeof v.text === 'string' ? stripTextDirectionControls(v.text).trim().slice(0, MAX_MARKET_SEARCH) : '',
    ...(typeof v.itemId === 'string' && v.itemId ? { itemId: v.itemId } : {}),
    kind: pick<MarketKind | 'any'>(MARKET_KINDS, v.kind, 'any'),
    rarity: pick<ItemRarity | 'any'>(RARITY_DROP_RATES, v.rarity, 'any'),
    usable: v.usable === true,
    sort: pick<MarketSort>(MARKET_SORTS, v.sort, 'price'),
    page: Math.min(Math.max(page, 0), MAX_MARKET_PAGE),
  };
}
