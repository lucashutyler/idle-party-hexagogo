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

interface IndexedListing {
  listing: MarketListing;
  def: ItemDefinition;
  name: string;
  kind: MarketKind;
}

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
  private index?: { changes: number; epoch: number; entries: IndexedListing[] };

  /** Goes up with every change, so a save can tell whether there is anything new. */
  get changes(): number {
    return this.changeCount;
  }

  restore({ listings, sales }: SavedMarket): void {
    this.listings = new Map(listings.map(listing => [listing.id, listing]));
    this.sales = [...sales];
    this.index = undefined;
  }

  /** Shares its entries, which are never edited in place. */
  snapshot(): { state: SavedMarket; changes: number } {
    return { state: { listings: [...this.listings.values()], sales: [...this.sales] }, changes: this.changeCount };
  }

  add(fields: Omit<MarketListing, 'id'>): MarketListing {
    const listing: MarketListing = { id: `mkt_${randomUUID()}`, ...fields };
    this.listings.set(listing.id, listing);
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
    this.sales = [];
    this.changeCount++;
  }

  rename(oldUsername: string, newUsername: string): void {
    const now = (name: string): string => renamed(name, oldUsername, newUsername);
    this.listings = new Map([...this.listings].map(([id, listing]) => [id, { ...listing, seller: now(listing.seller) }]));
    this.sales = this.sales.map(sale => ({ ...sale, seller: now(sale.seller), buyer: now(sale.buyer) }));
    this.changeCount++;
  }

  /** One page of the lots still for sale that fit. One whose item is gone from the game is left out. */
  search(query: MarketQuery, content: MarketContent, className: string | null, now: number): { listings: MarketListing[]; total: number } {
    const text = query.text.toLowerCase();
    const found = this.indexed(content).filter(({ listing, def, name, kind }) =>
      listing.expiresAt > now
      && (query.itemId === undefined || listing.itemId === query.itemId)
      && (query.kind === 'any' || kind === query.kind)
      && (query.rarity === 'any' || def.rarity === query.rarity)
      && (!query.usable || (def.equipSlot !== undefined && className !== null && canClassEquipItem(def, className)))
      && name.includes(text));
    const start = query.page * MARKET_PAGE_SIZE;
    const listings = found.map(({ listing }) => listing).sort(ORDER[query.sort]).slice(start, start + MARKET_PAGE_SIZE);
    return { listings, total: found.length };
  }

  private indexed(content: MarketContent): IndexedListing[] {
    if (this.index?.changes === this.changeCount && this.index.epoch === content.contentEpoch) return this.index.entries;
    const defs = new Map<string, ItemDefinition | undefined>();
    const entries = this.all().flatMap((listing): IndexedListing[] => {
      if (!defs.has(listing.itemId)) defs.set(listing.itemId, content.getItem(listing.itemId));
      const def = defs.get(listing.itemId);
      return def ? [{ listing, def, name: def.name.toLowerCase(), kind: marketKindOf(def) }] : [];
    });
    this.index = { changes: this.changeCount, epoch: content.contentEpoch, entries };
    return entries;
  }
}
