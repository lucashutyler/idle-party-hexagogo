import path from 'path';
import { MAX_GOLD, MAX_STACK, isWholeItemCount } from '@idle-party-rpg/shared';
import type { MarketListing, MarketSale } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

export interface SavedMarket {
  listings: MarketListing[];
  /** Oldest first. For staff. */
  sales: MarketSale[];
}

export interface MarketStore {
  load(): Promise<SavedMarket>;
  save(market: SavedMarket): Promise<void>;
}

/** Its own folder, because a file directly in data/ would share a path with the player of that name. */
const MARKET_FILE = path.resolve('data', 'market', 'state.json');

function isListing(value: unknown): value is MarketListing {
  return isJsonObject(value)
    && [value.id, value.seller, value.itemId].every(text => typeof text === 'string' && text !== '')
    && isWholeItemCount(value.quantity) && value.quantity <= MAX_STACK
    && isWholeItemCount(value.price) && value.price <= MAX_GOLD
    && typeof value.feePercent === 'number' && value.feePercent >= 0 && value.feePercent <= 100
    && Number.isFinite(value.listedAt) && Number.isFinite(value.expiresAt);
}

function isSale(value: unknown): value is MarketSale {
  return isJsonObject(value)
    && [value.seller, value.buyer, value.itemId].every(text => typeof text === 'string')
    && [value.at, value.quantity, value.price, value.fee].every(Number.isFinite);
}

function readable<T>(entries: readonly unknown[], isReadable: (entry: unknown) => entry is T, what: string): T[] {
  return entries.filter((entry): entry is T => {
    const ok = isReadable(entry);
    if (!ok) console.error(`[MarketStore] Left out a ${what} that can't be read: ${JSON.stringify(entry)}`);
    return ok;
  });
}

/** Lots for sale and the sales log in data/market/state.json. */
export class JsonMarketStore implements MarketStore {
  constructor(private readonly file: string = MARKET_FILE) {}

  /** A damaged file is moved aside and the Market starts empty, so the next save can't write over it. A failed read throws. */
  async load(): Promise<SavedMarket> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return { listings: [], sales: [] };
      if (!isJsonObject(value) || !Array.isArray(value.listings)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than the Market'));
      }
      return {
        listings: readable(value.listings, isListing, 'lot'),
        sales: readable(Array.isArray(value.sales) ? value.sales : [], isSale, 'sale'),
      };
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[MarketStore] Moved an unreadable file to ${aside}; starting with an empty Market:`, err.cause);
      return { listings: [], sales: [] };
    }
  }

  async save(market: SavedMarket): Promise<void> {
    await writeJsonFileAtomic(this.file, market, { fsync: true });
  }
}
