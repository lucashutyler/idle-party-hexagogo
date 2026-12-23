import type { ClientMarketListing, ItemDefinition, MarketQuery, MarketRules, MarketView, ServerMarketPageMessage, ServerMarketResultMessage } from '@idle-party-rpg/shared';
import {
  DEFAULT_MARKET_QUERY, MARKET_KINDS, MARKET_PAGE_SIZE, MARKET_SORTS, MAX_STACK, RARITY_DROP_RATES, canClassEquipItem, getEquippedItemIds, getOwnedItemIds,
  marketFee, parseMarketQuery,
} from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { confirmDialog } from './ConfirmDialog';
import { renderEquipCompareBlock } from './EquipCompare';
import { bagRows, bankRowHtml, sortedBankRows } from './GuildBankWindow';
import { RARITY_COLORS, escapeHtml, rarityKey, rarityLabel, renderItemIcon } from './ItemIcon';
import { showItemPopup } from './ItemPopup';
import { openMarketSellForm } from './MarketSellForm';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { renderSegments, wireSegments } from './Segments';
import { buyProblem, priceEach, timeLeftText } from './marketText';
import { deferWhilePressed, setHtml } from './render';

const SEARCH_WAIT_MS = 300;
const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = 'The Market didn\'t answer. Try again in a moment.';
const NO_WORD_BUY = 'The Market didn\'t answer. Look in your bags before you try again.';
const NO_WORD_TAKE_DOWN = 'The Market didn\'t answer. Look at your lots, bags and mailbox before you try again.';
const GONE_NAME = 'Item that is gone';

export type MarketTab = 'browse' | 'sell' | 'mine';

export interface MarketOptions {
  tab?: MarketTab;
  /** Opens the form to sell this item, from the player's bags. */
  sellItemId?: string;
}

function nameHtml(def: ItemDefinition | undefined): string {
  return `<span class="market-name" style="color:${RARITY_COLORS[rarityKey(def?.rarity)]}">${escapeHtml(def?.name ?? GONE_NAME)}</span>`;
}

export function listingRowHtml(listing: ClientMarketListing, def: ItemDefinition | undefined, view: MarketView, options: { now: number; busy: boolean }): string {
  const { id, quantity, price, expiresAt } = listing;
  const left = timeLeftText(expiresAt - options.now);
  const total = `${price.toLocaleString('en-US')}g`;
  const name = def?.name ?? GONE_NAME;
  const disabled = options.busy ? ' disabled' : '';
  const facts = view === 'mine'
    ? [`×${quantity}`, `${total}${quantity > 1 ? ` (${priceEach(listing)} each)` : ''}`, `you get ${(price - marketFee(price, listing.feePercent ?? 0)).toLocaleString('en-US')}g`, left]
    : [`×${quantity}`, ...(quantity > 1 ? [`${priceEach(listing)} each`] : []), left];
  const action = view === 'mine'
    ? `<button type="button" class="social-action-btn market-action" data-take-down="${escapeHtml(id)}" aria-label="${escapeHtml(`Take down ${name}, ${quantity} for ${total}`)}"${disabled}>Take down</button>`
    : listing.mine
      ? `<span class="market-yours">Yours<br>${total}</span>`
      : `<button type="button" class="social-action-btn market-action market-price" data-buy="${escapeHtml(id)}" aria-label="${escapeHtml(`Buy ${name}, ${quantity} for ${total}`)}"${disabled || (expiresAt <= options.now ? ' disabled' : '')}>${total}</button>`;
  const what = `${def ? renderItemIcon(listing.itemId, def) : '<span class="item-square">?</span>'}
      <span class="market-text">${nameHtml(def)}<span class="market-facts">${facts.map(fact => `<span>${escapeHtml(fact)}</span>`).join(' ')}</span></span>`;
  return `<li class="market-row">
      ${def ? `<button type="button" class="market-item" data-look="${escapeHtml(id)}">${what}</button>` : `<div class="market-item">${what}</div>`}
      ${action}
    </li>`;
}

function optionsHtml(options: Readonly<Record<string, string>>, chosen: string): string {
  return Object.entries(options).map(([id, label]) => `<option value="${id}"${id === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

const RARITY_OPTIONS = { any: 'Any rarity', ...Object.fromEntries(Object.keys(RARITY_DROP_RATES).map(rarity => [rarity, rarityLabel(rarity)])) };

function controlsHtml(query: MarketQuery): string {
  return `
    <input type="search" class="social-search market-search" placeholder="Search items" aria-label="Search the Market by item name" enterkeyhint="search" autocomplete="off" maxlength="60" />
    <div class="market-filters">
      <select class="items-sort-select" name="kind" aria-label="Kind of item">${optionsHtml({ any: 'All kinds', ...MARKET_KINDS }, query.kind)}</select>
      <select class="items-sort-select" name="rarity" aria-label="Rarity">${optionsHtml(RARITY_OPTIONS, query.rarity)}</select>
      <select class="items-sort-select" name="sort" aria-label="Order">${optionsHtml(MARKET_SORTS, query.sort)}</select>
      <button type="button" class="social-filter-btn market-usable" aria-pressed="false">I can wear</button>
    </div>`;
}

let closeOpenMarket: (() => void) | null = null;

/** See docs/architecture/social.md → Market. */
export function openMarket(gameClient: GameClient, worldCache: Pick<WorldCache, 'getSkillContent'>, options: MarketOptions = {}): void {
  closeOpenMarket?.();
  let tab: MarketTab = options.sellItemId ? 'sell' : options.tab ?? 'browse';
  let sellItemId = options.sellItemId;
  let query: MarketQuery = { ...DEFAULT_MARKET_QUERY };
  const pages: Partial<Record<MarketView, ServerMarketPageMessage>> = {};
  let asked: { view: MarketView; key: string } | null = null;
  let problem = '';
  let notice = '';
  /** What the player just asked for, until the answer. */
  let acting: { listingId: string } | null = null;
  /** What to say once it worked, by lot. One stays here past the wait, since a slow answer still counts. */
  const unanswered = new Map<string, string>();
  let clockOffset = 0;
  let pageTimer: ReturnType<typeof setTimeout> | undefined;
  let actTimer: ReturnType<typeof setTimeout> | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal market-modal" role="dialog" aria-label="Market">
      <div class="player-options-header">
        <span class="player-options-title">Market</span>
        <span class="market-gold"></span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="market-tabs"></div>
      <div class="market-message" role="status"></div>
      <div class="market-message market-problem" role="alert"></div>
      <div class="market-body">
        <div class="market-controls">${controlsHtml(query)}</div>
        <div class="market-results" role="group" aria-label="Lots and items" tabindex="-1"></div>
      </div>
    </div>`;
  const part = <T extends HTMLElement = HTMLElement>(selector: string): T => overlay.querySelector<T>(selector)!;
  const body = part('.market-body');
  const results = part('.market-results');
  const search = part<HTMLInputElement>('.market-search');

  const viewOf = (of: MarketTab): MarketView => (of === 'browse' ? 'browse' : 'mine');
  const rules = (): MarketRules | undefined => (pages.mine ?? pages.browse)?.rules;
  const now = (): number => Date.now() + clockOffset;

  const loadingHtml = (): string => (problem
    ? '<div class="ui-empty"><button type="button" class="pixel-btn market-retry">Try again</button></div>'
    : '<div class="ui-empty">Loading…</div>');

  const browseHtml = (page: ServerMarketPageMessage): string => {
    const { listings, total, itemDefinitions } = page;
    const pageCount = Math.max(1, Math.ceil(total / MARKET_PAGE_SIZE));
    const isFiltered = query.text !== '' || query.kind !== 'any' || query.rarity !== 'any' || query.usable;
    if (listings.length === 0) {
      return `<div class="ui-empty">${query.page > 0
        ? 'Nothing on this page any more.<br><button type="button" class="pixel-btn market-first-page">Back to the first page</button>'
        : isFiltered ? 'Nothing for sale matches that.' : 'Nothing is for sale right now. You could be the first to list something.'}</div>`;
    }
    const at = page.query.page;
    return `
      <div class="market-note">${total === 1 ? '1 lot' : `${total.toLocaleString('en-US')} lots`} for sale. You buy a whole lot at once.</div>
      <ul class="market-list">${listings.map(listing => listingRowHtml(listing, itemDefinitions[listing.itemId], 'browse', { now: now(), busy: !!acting })).join('')}</ul>
      ${pageCount > 1 ? `<div class="market-pager">
        <button type="button" class="social-action-btn" data-pager="previous"${at === 0 ? ' disabled' : ''}>Previous</button>
        <span>Page ${at + 1} of ${pageCount}</span>
        <button type="button" class="social-action-btn" data-pager="next"${at + 1 >= pageCount ? ' disabled' : ''}>Next</button>
      </div>` : ''}`;
  };

  const mineHtml = ({ listings, itemDefinitions, rules: { maxListings } }: ServerMarketPageMessage): string => `
    <div class="market-note">${maxListings > 0 ? `${listings.length} of ${maxListings} lots used. ` : ''}What doesn't sell in time comes back to you.</div>
    ${listings.length === 0
    ? '<div class="ui-empty">You have nothing on the Market.</div>'
    : `<ul class="market-list">${listings.map(listing => listingRowHtml(listing, itemDefinitions[listing.itemId], 'mine', { now: now(), busy: !!acting })).join('')}</ul>`}`;

  const sellHtml = ({ listings, rules: { feePercent, hours, maxListings } }: ServerMarketPageMessage): string => {
    const isFull = listings.length >= maxListings;
    const rows = sortedBankRows(bagRows(gameClient.lastState));
    return `
      <div class="market-note">Pick something from your bags and name a price. ${feePercent > 0 ? `The Market keeps ${feePercent}% of it when it sells.` : 'The Market keeps nothing.'} A lot stays up for ${hours === 1 ? '1 hour' : `${hours} hours`}. Buyers don't see your name.</div>
      ${isFull ? `<div class="market-note market-note-strong">All ${maxListings} of your lots are used. Take one down to list something else.</div>` : ''}
      ${rows.length > 0 ? rows.map(row => bankRowHtml(row, 'Sell', isFull || !!acting)).join('') : '<div class="ui-empty">Nothing in your bags can be sold here.</div>'}`;
  };

  const resultsHtml = (): string => {
    const page = pages[viewOf(tab)];
    if (!page) return loadingHtml();
    const closed = page.rules.open ? '' : '<div class="market-note market-note-strong">The Market is closed right now. You can still take your own lots down.</div>';
    if (tab === 'mine') return closed + mineHtml(page);
    if (closed) return closed;
    return tab === 'sell' ? sellHtml(page) : browseHtml(page);
  };

  const paint = (): void => {
    const tabs = part('.market-tabs');
    deferWhilePressed(tabs, () => setHtml(tabs, renderSegments([{ id: 'browse', label: 'Browse' }, { id: 'sell', label: 'Sell' }, { id: 'mine', label: 'My listings' }], tab)));
    const gold = gameClient.lastState?.character?.gold;
    setHtml(part('.market-gold'), gold === undefined ? '' : `${gold.toLocaleString('en-US')}g`);
    setHtml(part('.market-message[role="status"]'), escapeHtml(notice));
    setHtml(part('.market-problem'), escapeHtml(problem));
    part('.market-controls').hidden = tab !== 'browse' || rules()?.open === false;
    deferWhilePressed(results, () => {
      const hadFocus = results.contains(document.activeElement);
      setHtml(results, resultsHtml());
      if (hadFocus && !results.contains(document.activeElement)) results.focus({ preventScroll: true });
    });
  };

  const load = (): void => {
    clearTimeout(searchTimer);
    clearTimeout(pageTimer);
    const view = viewOf(tab);
    if (view === 'browse' && search.value !== query.text) query = { ...query, text: search.value, page: 0 };
    asked = { view, key: JSON.stringify(parseMarketQuery(view === 'browse' ? query : {})) };
    if (gameClient.sendRequestMarket(view, view === 'browse' ? query : undefined)) {
      pageTimer = setTimeout(() => {
        if (problem !== NO_WORD_BUY && problem !== NO_WORD_TAKE_DOWN) problem = NO_ANSWER;
        paint();
      }, ANSWER_TIMEOUT_MS);
    } else {
      asked = null;
      problem = OFFLINE_NOTICE;
    }
    paint();
  };

  const clearMessages = (): void => {
    notice = '';
    problem = '';
  };

  const show = (next: MarketTab): void => {
    clearMessages();
    if (next !== tab) body.scrollTop = 0;
    tab = next;
    load();
  };

  const changeQuery = (change: Partial<MarketQuery>): void => {
    query = { ...query, page: 0, ...change };
    clearMessages();
    body.scrollTop = 0;
    load();
  };

  const act = (sent: boolean, listingId: string, doneText: string, noWord: string): void => {
    clearMessages();
    if (sent) {
      acting = { listingId };
      unanswered.set(listingId, doneText);
      actTimer = setTimeout(() => {
        acting = null;
        clearMessages();
        problem = noWord;
        load();
      }, ANSWER_TIMEOUT_MS);
    } else {
      problem = OFFLINE_NOTICE;
    }
    paint();
  };

  const listingOf = (id: string | undefined): { listing: ClientMarketListing; def?: ItemDefinition } | undefined => {
    const page = pages[viewOf(tab)];
    const listing = page?.listings.find(l => l.id === id);
    return listing && { listing, def: page!.itemDefinitions[listing.itemId] };
  };

  const buy = async (id: string | undefined): Promise<void> => {
    const found = listingOf(id);
    if (!found?.def || acting) return;
    const { listing, def } = found;
    const state = gameClient.lastState;
    const blocked = buyProblem(listing, state);
    const className = state?.character?.className;
    const cantWear = !!def.equipSlot && !!className && !canClassEquipItem(def, className);
    const what = listing.quantity > 1 ? `${listing.quantity} ${def.name}` : def.name;
    const price = `${listing.price.toLocaleString('en-US')} gold`;
    const go = await confirmDialog({
      title: `Buy ${what} for ${price}?`,
      body: blocked ? undefined : `You will have ${(state!.character!.gold - listing.price).toLocaleString('en-US')} gold left.${cantWear ? '' : ' You can\'t return it.'}`,
      note: blocked ? { text: blocked, danger: true } : cantWear ? { text: `A ${className} can't wear this, and you can't return it.`, danger: true } : undefined,
      confirmLabel: 'Buy',
      confirmDisabled: !!blocked,
    });
    if (go && overlay.isConnected) act(gameClient.sendMarketBuy(listing.id, listing.price), listing.id, `You bought ${what} for ${price}.`, NO_WORD_BUY);
  };

  const look = (id: string | undefined): void => {
    const def = listingOf(id)?.def;
    const char = gameClient.lastState?.character;
    if (!def) return;
    const itemDefs = { ...gameClient.lastState?.itemDefinitions, ...pages[viewOf(tab)]?.itemDefinitions };
    showItemPopup(def, {
      itemDefs,
      setDefs: gameClient.lastState?.setDefinitions,
      ownedItemIds: char ? getOwnedItemIds(char.inventory, char.equipment) : undefined,
      equippedItemIds: char ? getEquippedItemIds(char.equipment) : undefined,
      className: char?.className ?? null,
      skills: worldCache.getSkillContent().skills,
      extraHtml: char && def.equipSlot && canClassEquipItem(def, char.className) ? renderEquipCompareBlock(def, char.equipment, itemDefs) : '',
    });
  };

  const sell = (itemId: string): void => {
    const row = bagRows(gameClient.lastState).find(r => r.itemId === itemId);
    const inForce = rules();
    if (!row?.def || !inForce?.open) return;
    openMarketSellForm(gameClient, { itemId, def: row.def, max: Math.min(row.quantity, MAX_STACK), warning: row.warning ?? null, rules: inForce }, (doneText) => {
      if (!overlay.isConnected) return;
      show('mine');
      notice = doneText;
      paint();
    });
  };

  const onPage = (page: ServerMarketPageMessage): void => {
    if (page.view !== asked?.view || (page.view === 'browse' && JSON.stringify(page.query) !== asked.key)) return;
    clearTimeout(pageTimer);
    if (problem === NO_ANSWER) problem = '';
    asked = null;
    clockOffset = page.now - Date.now();
    pages[page.view] = page;
    paint();
    if (!sellItemId || page.view !== 'mine') return;
    const itemId = sellItemId;
    sellItemId = undefined;
    if (page.listings.length < page.rules.maxListings) sell(itemId);
  };

  const onResult = ({ action, ok, message, listingId = '' }: ServerMarketResultMessage): void => {
    if (action === 'list') {
      if (!ok) load();
      return;
    }
    const doneText = unanswered.get(listingId);
    if (doneText === undefined) return;
    unanswered.delete(listingId);
    clearMessages();
    if (ok) notice = [doneText, message].filter(Boolean).join(' ');
    else problem = message ?? 'That didn\'t work.';
    if (acting?.listingId === listingId) {
      clearTimeout(actTimer);
      acting = null;
    }
    load();
  };

  const unsubscribes = [
    gameClient.onMarketPage(onPage),
    gameClient.onMarketResult(onResult),
    gameClient.onServerError((message, code) => {
      const isMine = code === 'rate_limited' || code === 'invalid_message' || code === 'view_only';
      if (!isMine || (!acting && !asked)) return;
      clearTimeout(pageTimer);
      clearTimeout(actTimer);
      if (acting) unanswered.delete(acting.listingId);
      acting = null;
      asked = null;
      if (code !== 'view_only') problem = message;
      paint();
    }),
    gameClient.subscribe(paint),
  ];
  const close = (): void => {
    clearTimeout(pageTimer);
    clearTimeout(actTimer);
    clearTimeout(searchTimer);
    for (const unsubscribe of unsubscribes) unsubscribe();
    closeOpenMarket = null;
    release(overlay);
    overlay.remove();
  };
  closeOpenMarket = close;

  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => changeQuery({}), SEARCH_WAIT_MS);
  });
  overlay.addEventListener('change', (e) => {
    const { name, value } = e.target as HTMLSelectElement;
    if (name === 'kind' || name === 'rarity' || name === 'sort') changeQuery({ [name]: value });
  });
  wireSegments(part('.market-tabs'), id => show(id as MarketTab));
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const near = (selector: string): HTMLElement | null => target.closest<HTMLElement>(selector);
    if (target === overlay || near('.player-options-close')) close();
    else if (near('.market-usable')) {
      changeQuery({ usable: !query.usable });
      near('.market-usable')!.classList.toggle('active', query.usable);
      near('.market-usable')!.setAttribute('aria-pressed', String(query.usable));
    } else if (near('[data-look]')) look(near('[data-look]')!.dataset.look);
    else if (near('[data-buy]')) void buy(near('[data-buy]')!.dataset.buy);
    else if (near('[data-take-down]') && !acting) {
      const id = near('[data-take-down]')!.dataset.takeDown!;
      const name = listingOf(id)?.def?.name ?? GONE_NAME;
      act(gameClient.sendMarketCancel(id), id, `You took ${name} down.`, NO_WORD_TAKE_DOWN);
    } else if (near('[data-pager]')) changeQuery({ page: (pages.browse?.query.page ?? 0) + (near('[data-pager]')!.dataset.pager === 'next' ? 1 : -1) });
    else if (near('.market-first-page')) changeQuery({});
    else if (near('.guild-bank-move')) sell(near('.guild-bank-move')!.dataset.itemId!);
    else if (near('.market-retry')) show(tab);
  });

  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'market' });
  wireFocusOnInteract(overlay);
  load();
}
