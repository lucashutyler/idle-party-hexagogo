import { randomUUID } from 'crypto';
import { MARKET_PAGE_SIZE, canClassEquipItem, marketKindOf } from '@idle-party-rpg/shared';
import type { ItemDefinition, MarketKind, MarketListing, MarketQuery, MarketSale, MarketSort } from '@idle-party-rpg/shared';
import { renamed } from '../UsernameKeyed.js';
import type { SavedMarket } from './MarketStore.js';

export const SALES_KEEP_MS = 30 * 24 * 60 * 60_000;
export const MAX_SALES_KEPT = 5_000;

/** Changes with every edit of the items, so what was worked out from them can be kept until then. */
export interface MarketContent {
  contentEpoch: number;
  getItem(itemId: string): ItemDefinition | undefined;
}

interface ItemFacts {
  def: ItemDefinition;
  name: string;
  kind: MarketKind;
}

/** Facts of items no longer for sale that may pile up before they are all worked out again. */
const SPARE_FACTS = 1_000;

const ORDER: Record<MarketSort, (a: MarketListing, b: MarketListing) => number> = {
  price: (a, b) => a.price / a.quantity - b.price / b.quantity || a.listedAt - b.listedAt,
  newest: (a, b) => b.listedAt - a.listedAt,
  ending: (a, b) => a.expiresAt - b.expiresAt,
};

/** Lots for sale by id, and the sales log. Pure state; PlayerManager moves items and gold. See docs/architecture/social.md → Market. */
export class MarketSystem {
  private listings = new Map<string, MarketListing>();
  private sales: MarketSale[] = [];
  private changeCount = 0;
  /** Every lot in each order asked for so far, kept up to date so that no search has to sort. */
  private sorted: Partial<Record<MarketSort, MarketListing[]>> = {};
  private facts = { epoch: NaN, byItem: new Map<string, ItemFacts | null>() };

  /** Goes up with every change, so a save can tell whether there is anything new. */
  get changes(): number {
    return this.changeCount;
  }

  restore({ listings, sales }: SavedMarket): void {
    this.listings = new Map(listings.map(listing => [listing.id, listing]));
    this.sales = [...sales];
    this.sorted = {};
  }

  /** Shares its entries, which are never edited in place. */
  snapshot(): { state: SavedMarket; changes: number } {
    return { state: { listings: [...this.listings.values()], sales: [...this.sales] }, changes: this.changeCount };
  }

  add(fields: Omit<MarketListing, 'id'>): MarketListing {
    const listing: MarketListing = { id: `mkt_${randomUUID()}`, ...fields };
    this.listings.set(listing.id, listing);
    for (const [sort, lots] of this.sortedLots()) lots.splice(placeFor(listing, lots, ORDER[sort]), 0, listing);
    this.changeCount++;
    return listing;
  }

  get(id: string): MarketListing | undefined {
    return this.listings.get(id);
  }

  /** Takes a lot off the Market. Whoever gets it back is the only one who may move it. */
  take(id: string): MarketListing | undefined {
    const listing = this.listings.get(id);
    if (!listing) return undefined;
    this.listings.delete(id);
    for (const [, lots] of this.sortedLots()) lots.splice(lots.indexOf(listing), 1);
    this.changeCount++;
    return listing;
  }

  all(): MarketListing[] {
    return [...this.listings.values()];
  }

  /** Newest first. */
  listedBy(seller: string): MarketListing[] {
    return this.all().filter(listing => listing.seller === seller).sort(ORDER.newest);
  }

  recordSale(sale: MarketSale): void {
    this.sales.push(sale);
    this.changeCount++;
    this.pruneSales(sale.at);
  }

  recentSales(): readonly MarketSale[] {
    return this.sales;
  }

  pruneSales(now: number): void {
    const kept = this.sales.filter(sale => sale.at > now - SALES_KEEP_MS).slice(-MAX_SALES_KEPT);
    if (kept.length === this.sales.length) return;
    this.sales = kept;
    this.changeCount++;
  }

  clear(): void {
    this.listings.clear();
    this.sorted = {};
    this.sales = [];
    this.changeCount++;
  }

  rename(oldUsername: string, newUsername: string): void {
    const now = (name: string): string => renamed(name, oldUsername, newUsername);
    this.listings = new Map([...this.listings].map(([id, listing]) => [id, { ...listing, seller: now(listing.seller) }]));
    this.sorted = {};
    this.sales = this.sales.map(sale => ({ ...sale, seller: now(sale.seller), buyer: now(sale.buyer) }));
    this.changeCount++;
  }

  /**
   * One page of the lots still for sale that fit. One whose item is gone from the game is left out.
   * `roomName` is what the player reads after a rune's name, if they may.
   */
  search(query: MarketQuery, content: MarketContent, className: string | null, now: number, roomName: (def: ItemDefinition) => string | undefined = () => undefined): { listings: MarketListing[]; total: number } {
    const text = query.text.toLowerCase();
    const fits = (itemId: string): boolean => {
      const item = this.factsOf(itemId, content);
      if (!item) return false;
      const { def, name, kind } = item;
      return (query.itemId === undefined || itemId === query.itemId)
        && (query.kind === 'any' || kind === query.kind)
        && (query.rarity === 'any' || def.rarity === query.rarity)
        && (!query.usable || (def.equipSlot !== undefined && className !== null && canClassEquipItem(def, className)))
        && (name.includes(text) || nameWithRoom(name, roomName(def)).includes(text));
    };
    const checked = new Map<string, boolean>();
    const found = this.inOrder(query.sort).filter(({ itemId, expiresAt }) => {
      if (expiresAt <= now) return false;
      let isFit = checked.get(itemId);
      if (isFit === undefined) checked.set(itemId, isFit = fits(itemId));
      return isFit;
    });
    const start = query.page * MARKET_PAGE_SIZE;
    return { listings: found.slice(start, start + MARKET_PAGE_SIZE), total: found.length };
  }

  private sortedLots(): [MarketSort, MarketListing[]][] {
    return Object.entries(this.sorted) as [MarketSort, MarketListing[]][];
  }

  private inOrder(sort: MarketSort): readonly MarketListing[] {
    return this.sorted[sort] ??= this.all().sort(ORDER[sort]);
  }

  private factsOf(itemId: string, content: MarketContent): ItemFacts | null {
    if (this.facts.epoch !== content.contentEpoch || this.facts.byItem.size > this.listings.size + SPARE_FACTS) this.facts = { epoch: content.contentEpoch, byItem: new Map() };
    const known = this.facts.byItem.get(itemId);
    if (known !== undefined) return known;
    const def = content.getItem(itemId);
    const facts = def ? { def, name: def.name.toLowerCase(), kind: marketKindOf(def) } : null;
    this.facts.byItem.set(itemId, facts);
    return facts;
  }
}

function nameWithRoom(name: string, room: string | undefined): string {
  return room === undefined ? name : `${name}: ${room.toLowerCase()}`;
}

/** After every lot it ties with, as a fresh sort would put it. */
function placeFor(listing: MarketListing, lots: readonly MarketListing[], order: (a: MarketListing, b: MarketListing) => number): number {
  let low = 0;
  let high = lots.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (order(lots[middle], listing) <= 0) low = middle + 1;
    else high = middle;
  }
  return low;
}
