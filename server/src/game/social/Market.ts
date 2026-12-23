import { MARKET_STAFF_ROWS, MAX_STACK, activeEconomy, itemSellValue, marketFee, marketPriceProblem, marketRulesOf, parseMarketQuery } from '@idle-party-rpg/shared';
import type { ClientMarketListMessage, ClientMarketListing, ItemDefinition, MarketAction, MarketListing, MarketRules, MarketSale, MarketStaffSort, MarketStaffView, MarketView, ServerMarketPageMessage, ServerMarketResultMessage } from '@idle-party-rpg/shared';
import type { ContentStore } from '../ContentStore.js';
import type { GameOutcomeSink } from '../GameOutcomes.js';
import { addItemWithParts } from '../ItemDefinitions.js';
import type { PlayerSession } from '../PlayerSession.js';
import { renameMapKey } from '../UsernameKeyed.js';
import { MarketSystem } from './MarketSystem.js';
import type { NotifyVars } from './NotificationService.js';

/** Sales this close together are told as one. */
export const SALES_NOTICE_WAIT_MS = 60_000;
const SWEEP_MS = 60_000;

const MARKET_CLOSED = 'The Market is closed right now.';
const LISTING_GONE = 'That was just sold or taken down.';
const TERMS_CHANGED = 'The Market\'s fee or time has changed since you looked. Nothing was listed.';
const NO_SESSION = 'You can\'t use the Market right now.';

/** What the Market needs of the game around it. */
export interface MarketWorld {
  content: Pick<ContentStore, 'contentEpoch' | 'getItem' | 'getTileById' | 'getGameRules'>;
  /** Undefined for a player who is out of the game, or on their way out. */
  session(username: string): PlayerSession | undefined;
  isSuspended(username: string): boolean;
  /** Into the bags, else the mailbox. True when it is in the bags. */
  giveItem(username: string, itemId: string, quantity: number): boolean;
  /** Into the purse as far as it fits, and the rest into the mailbox. */
  giveGold(username: string, gold: number): void;
  saveTogether(...usernames: string[]): void;
  notify(username: string, eventKey: 'market_sold' | 'market_unsold', vars: NotifyVars): void;
  refresh(username: string): void;
  outcomes(): GameOutcomeSink | undefined;
}

interface UntoldSales {
  lots: number;
  /** After the fee. */
  gold: number;
  lastSold: string;
  since: number;
}

const gold = (amount: number): string => `${amount.toLocaleString('en-US')} gold`;

/**
 * Players' lots for sale. Every action is one synchronous step, checks first, so two buyers can't both get a lot and
 * no save sees half of a sale. See docs/architecture/social.md → Market.
 */
export class Market {
  readonly system = new MarketSystem();
  /** By seller. Lost in a crash; the sale itself, its gold and its journal line aren't. */
  private readonly untold = new Map<string, UntoldSales>();
  private nextSweepAt = 0;

  constructor(private readonly world: MarketWorld) {}

  get rules(): MarketRules {
    return marketRulesOf(activeEconomy(this.world.content.getGameRules()));
  }

  /** `seen` is what the player was shown. */
  list(username: string, itemId: string, quantity: number, price: number, seen: Pick<ClientMarketListMessage, 'feePercent' | 'hours'> = {}, now = Date.now()): ServerMarketResultMessage {
    const refuse = refusalOf('list');
    const session = this.world.session(username);
    if (!session) return refuse(NO_SESSION);
    const { open, feePercent, hours, maxListings } = this.rules;
    if (!open) return refuse(MARKET_CLOSED);
    if (feePercent > (seen.feePercent ?? feePercent) || hours < (seen.hours ?? hours)) return refuse(TERMS_CHANGED);
    if (this.system.listedBy(username).length >= maxListings) return refuse(`You can have ${maxListings} lots on the Market at once.`);
    const kept = session.bankDepositRefusal(itemId, quantity);
    if (kept) return refuse(typeof kept === 'string' ? kept : kept.message);
    const problem = marketPriceProblem(this.world.content.getItem(itemId)!, quantity, price);
    if (problem) return refuse(problem);
    if (!session.removeFromInventory(itemId, quantity)) return refuse('You don\'t have that any more.');

    const { id } = this.system.add({ seller: username, itemId, quantity, price, feePercent, listedAt: now, expiresAt: now + hours * 60 * 60_000 });
    this.world.saveTogether(username);
    this.world.outcomes()?.marketListing(username, itemId, 'listed', quantity);
    session.addLogEntry(`Put ${this.label(itemId, quantity)} on the Market for ${gold(price)}.`, 'notice');
    this.world.refresh(username);
    return { type: 'market_result', action: 'list', ok: true, listingId: id };
  }

  /** `price` is what the player was shown. */
  buy(username: string, listingId: string, price: number, now = Date.now()): ServerMarketResultMessage {
    const refuse = refusalOf('buy', listingId);
    const session = this.world.session(username);
    if (!session) return refuse(NO_SESSION);
    if (!session.hasCharacter()) return refuse('Pick a class first.');
    if (!this.rules.open) return refuse(MARKET_CLOSED);
    const listing = this.system.get(listingId);
    if (!listing || listing.expiresAt <= now) return refuse(LISTING_GONE);
    const { seller, itemId, quantity, feePercent } = listing;
    if (seller === username) return refuse('That is your own. You can take it down under My listings.');
    if (price !== listing.price) return refuse('That isn\'t the price any more. Look again.');
    if (!this.world.content.getItem(itemId)) return refuse('That item is gone from the game.');
    if (session.getGold() < price) return refuse('You don\'t have that much gold.');
    if (!session.takeFromBank(itemId, quantity)) return refuse(`Your bags have no room for that. You can carry ${MAX_STACK} of one item.`);

    this.system.take(listingId);
    session.deductGold(price, 'gold_market_paid');
    const fee = marketFee(price, feePercent);
    this.world.giveGold(seller, price - fee);
    this.system.recordSale({ at: now, itemId, quantity, price, fee, seller, buyer: username });
    this.world.saveTogether(username, seller);

    const outcomes = this.world.outcomes();
    outcomes?.event([username, seller], 'gold_market_fees', fee);
    outcomes?.marketSale(username, seller, itemId, quantity, price);
    const what = this.label(itemId, quantity);
    session.addLogEntry(`Bought ${what} on the Market for ${gold(price)}.`, 'loot');
    this.world.session(seller)?.addLogEntry(`Sold ${what} on the Market. You got ${gold(price - fee)}${fee > 0 ? ` after the ${gold(fee)} fee` : ''}.`, 'loot');
    this.noteSale(seller, what, price - fee, now);
    this.world.refresh(username);
    this.world.refresh(seller);
    return { type: 'market_result', action: 'buy', ok: true, listingId };
  }

  cancel(username: string, listingId: string): ServerMarketResultMessage {
    const refuse = refusalOf('cancel', listingId);
    const session = this.world.session(username);
    if (!session) return refuse(NO_SESSION);
    const listing = this.system.get(listingId);
    if (listing?.seller !== username) return refuse(LISTING_GONE);
    const inBags = this.giveBack(listing);
    session.addLogEntry(`Took ${this.label(listing.itemId, listing.quantity)} off the Market.`, 'notice');
    this.world.refresh(username);
    return { type: 'market_result', action: 'cancel', ok: true, listingId, ...(inBags ? {} : { message: 'It didn\'t fit in your bags, so it is in your mailbox.' }) };
  }

  /** Every lot of a player who is about to be suspended. */
  takeDownAll(username: string): void {
    for (const listing of this.system.listedBy(username)) this.giveBack(listing);
  }

  /** For staff: takes a lot down and gives it back. The seller is told. */
  takeDownByStaff(listingId: string): MarketListing | undefined {
    const listing = this.system.get(listingId);
    if (listing) this.sendBack(listing.seller, [listing], (what, where) => `The game staff took ${what} off the Market. It is ${where}.`);
    return listing;
  }

  /** For staff: the lots and sales whose item, seller or buyer has `search` in its name. */
  staffView(search: string, sort: MarketStaffSort): MarketStaffView {
    const text = search.trim().toLowerCase();
    const names = new Map<string, string>();
    const nameOf = (itemId: string): string => {
      if (!names.has(itemId)) names.set(itemId, this.world.content.getItem(itemId)?.name ?? itemId);
      return names.get(itemId)!;
    };
    const fits = (...words: string[]): boolean => words.some(word => word.toLowerCase().includes(text));
    const byPrice = sort === 'price';
    const listings = this.system.all().filter(({ itemId, seller }) => fits(nameOf(itemId), seller))
      .sort((a, b) => (byPrice ? b.price - a.price : b.listedAt - a.listedAt));
    const sales: MarketSale[] = this.system.recentSales().filter(({ itemId, seller, buyer }) => fits(nameOf(itemId), seller, buyer))
      .sort((a, b) => (byPrice ? b.price - a.price : b.at - a.at));
    const view = { listings: listings.slice(0, MARKET_STAFF_ROWS), sales: sales.slice(0, MARKET_STAFF_ROWS) };
    const items: MarketStaffView['items'] = {};
    for (const { itemId } of [...view.listings, ...view.sales]) {
      const def = this.world.content.getItem(itemId);
      if (def) items[itemId] = { name: def.name, value: itemSellValue(def) };
    }
    return { ...view, listingsFound: listings.length, salesFound: sales.length, items };
  }

  /** Sends back what has run out and tells sellers what sold. Call often. */
  tick(now: number): void {
    this.tellSellers(now);
    if (now < this.nextSweepAt) return;
    this.nextSweepAt = now + SWEEP_MS;
    this.system.pruneSales(now);
    const bySeller = new Map<string, MarketListing[]>();
    for (const listing of this.system.all()) bySeller.set(listing.seller, [...(bySeller.get(listing.seller) ?? []), listing]);
    for (const [seller, listings] of bySeller) {
      const done = this.world.isSuspended(seller) ? listings : listings.filter(listing => listing.expiresAt <= now);
      if (done.length > 0) this.expire(seller, done);
    }
  }

  /** Tells sellers what sold, without the wait when `now` is Infinity. */
  tellSellers(now: number): void {
    for (const [seller, { lots, gold: earned, lastSold, since }] of [...this.untold]) {
      if (now - since < SALES_NOTICE_WAIT_MS) continue;
      this.untold.delete(seller);
      this.world.notify(seller, 'market_sold', {
        title: 'Sold on the Market',
        body: lots === 1 ? `${lastSold} sold. You got ${gold(earned)}.` : `${lots} of your lots sold. You got ${gold(earned)}.`,
      });
    }
  }

  page(username: string, view: MarketView, asked: unknown, now = Date.now()): ServerMarketPageMessage | null {
    const session = this.world.session(username);
    if (!session) return null;
    const { content } = this.world;
    const query = parseMarketQuery(asked);
    const own = view === 'mine' ? this.system.listedBy(username) : null;
    const { listings, total } = own ? { listings: own, total: own.length } : this.system.search(query, content, session.getClassName(), now, def => this.foundRoomName(session, def));
    const itemDefinitions: Record<string, ItemDefinition> = {};
    for (const { itemId } of listings) addItemWithParts(itemDefinitions, itemId, id => content.getItem(id));
    return { type: 'market_page', view, query, listings: listings.map(listing => clientListing(listing, username)), total, itemDefinitions, rules: this.rules, now };
  }

  /** Lots and sales are part of what a master reset empties. */
  clear(): void {
    this.system.clear();
    this.untold.clear();
  }

  rename(oldUsername: string, newUsername: string): void {
    this.system.rename(oldUsername, newUsername);
    renameMapKey(this.untold, oldUsername, newUsername);
  }

  /** The room a rune leads to, only once the player has found it: a search must not give away a name they can't read. */
  private foundRoomName(session: PlayerSession, { variant }: ItemDefinition): string | undefined {
    const roomId = variant?.destinationTileId;
    const room = roomId && session.isTileIdUnlocked(roomId) ? this.world.content.getTileById(roomId) : undefined;
    return room && (room.name || 'Unnamed Room');
  }

  private expire(seller: string, listings: readonly MarketListing[]): void {
    this.sendBack(seller, listings, (what, where) => `${what} didn't sell and ${listings.length === 1 ? 'is' : 'are'} ${where}.`);
  }

  private sendBack(seller: string, listings: readonly MarketListing[], say: (what: string, where: string) => string): void {
    const inBags = listings.filter(listing => this.giveBack(listing)).length;
    const what = listings.length === 1 ? this.label(listings[0].itemId, listings[0].quantity) : `${listings.length} of your lots`;
    const where = inBags === listings.length ? 'back in your bags' : inBags === 0 ? 'in your mailbox' : 'back in your bags and mailbox';
    const body = say(what, where);
    this.world.session(seller)?.addLogEntry(body, 'notice');
    this.world.notify(seller, 'market_unsold', { title: 'Not sold on the Market', body });
    this.world.refresh(seller);
  }

  /** True when it is in the bags. */
  private giveBack({ id, seller, itemId, quantity }: MarketListing): boolean {
    if (!this.system.take(id)) return false;
    const inBags = this.world.giveItem(seller, itemId, quantity);
    this.world.saveTogether(seller);
    this.world.outcomes()?.marketListing(seller, itemId, 'unsold', quantity);
    return inBags;
  }

  private noteSale(seller: string, what: string, earned: number, now: number): void {
    const before = this.untold.get(seller);
    this.untold.set(seller, { lots: (before?.lots ?? 0) + 1, gold: (before?.gold ?? 0) + earned, lastSold: what, since: before?.since ?? now });
  }

  private label(itemId: string, quantity: number): string {
    const name = this.world.content.getItem(itemId)?.name ?? 'An item that is gone';
    return quantity > 1 ? `${name} x${quantity}` : name;
  }
}

function refusalOf(action: MarketAction, listingId?: string): (message: string) => ServerMarketResultMessage {
  return message => ({ type: 'market_result', action, ok: false, message, ...(listingId === undefined ? {} : { listingId }) });
}

function clientListing({ seller, feePercent, ...listing }: MarketListing, viewer: string): ClientMarketListing {
  return seller === viewer ? { ...listing, mine: true, feePercent } : listing;
}
