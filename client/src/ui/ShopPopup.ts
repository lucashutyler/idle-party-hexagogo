import { OFFLINE_NOTICE, isUnreadRefusal, type GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import type { ServerDiceResultMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { SellLine, ShopItem, PricedShop, PricedShopCosmetic, ItemDefinition, HenchmanOffer, HiredHenchman, RecipeDefinition } from '@idle-party-rpg/shared';
import {
  baseItemId,
  getUnequippedCount,
  listUnequippedEntries,
  getOwnedItemIds,
  getEquippedItemIds,
  canClassEquipItem,
  itemSellValue,
  MAX_PARTY_SIZE,
  MAX_HENCHMEN_PER_PARTY,
  MAX_STACK,
  MAX_SELL_LINES,
  dicePays,
  isDiceBet,
  ARTISAN_MAX_UPGRADE,
  ARTISAN_SUCCESS_CHANCE,
  ENHANCE_ACTION_LABELS,
} from '@idle-party-rpg/shared';
import { RARITY_COLORS, renderItemIcon, escapeHtml } from './ItemIcon';
import { renderItemPopupContent } from './ItemPopup';
import { renderEquipCompareBlock } from './EquipCompare';
import { renderTrackedImg } from './assets';
import { cosmeticKindLabel, cosmeticSwatchHtml } from './look';
import { diceBlockedText, diceResultText, diceTableHtml } from './diceTable';
import type { DicePurse, DiceView } from './diceTable';
import { lockProgressText, reputationOf, shopLock, standingLock } from './factions';
import { deferWhilePressed } from './render';
import { itemCellName } from './runes';
import { saleConfirm, saleCount, saleLines, saleTotal } from './bulkSale';
import type { SaleLine } from './bulkSale';
import { bringToFront, focusModal, release, wireFocusOnInteract } from './ModalStack';
import { confirmDialog } from './ConfirmDialog';
import { hireLeftBehindText, routeLeavesMap } from './travelWarnings';
import { ENHANCE_ACTION_GLYPHS, formatDuration, openEnhancePicker, percentText } from './EnhancePicker';

type ShopMode = 'buy' | 'sell' | 'hire' | 'services' | 'cosmetics' | 'dice';

/** A roll with no answer by then was lost with the connection. */
const DICE_ANSWER_MS = 5_000;
/** The server allows one roll a second over time, so a quicker one would be refused. See `play_dice` in WsRateLimiter. */
const DICE_ROLL_MS = 1_000;
const DICE_NO_ANSWER = 'The dice table didn\'t answer. Check your gold before you roll again.';
const NO_DICE: DiceView = { stake: 0, bet: null, result: null, rolling: false };

const UNKNOWN_ITEM = 'Unknown item';

type ShopView =
  | { kind: 'grid' }
  | { kind: 'buy'; itemId: string; qty: number }
  | { kind: 'sell'; itemId: string; qty: number }
  | { kind: 'replace'; henchmanId: string };

/** A sale awaiting its answer. A success shows up as the item's stack shrinking; a refusal as an error. */
interface PendingSell {
  itemId: string;
  def: ItemDefinition;
  qty: number;
  startCount: number;
}

/** Buy requests still awaiting answers. A success shows up as the item's stack growing; a refusal as an error. */
interface PendingBuy {
  itemId: string;
  name: string;
  price: number;
  qty: number;
  startCount: number;
  refused: number;
  refusal: string | null;
}

interface PendingCosmetic {
  id: string;
  name: string;
  price: number;
}

interface PendingBulkSale {
  startCounts: Record<string, number>;
  lines: SaleLine[];
}

export class ShopPopup {
  private overlay: HTMLElement;
  private gameClient: GameClient;
  private worldCache: WorldCache;
  /** `hire` only exists while the room's shop offers henchmen, `services` while it has an artisan. */
  private mode: ShopMode = 'buy';
  private view: ShopView = { kind: 'grid' };
  private notice: string | null = null;
  private noticeTimer: number | null = null;
  private unsubscribeState: (() => void) | null = null;
  /** Henchman id of a hire awaiting a server answer, so only its refusal shows. */
  private pendingHireId: string | null = null;
  private pendingBuy: PendingBuy | null = null;
  private pendingSell: PendingSell | null = null;
  private pendingBulkSale: PendingBulkSale | null = null;
  private pendingCosmetic: PendingCosmetic | null = null;
  private dice: DiceView = NO_DICE;
  private roll: { sentAt: number; answered: boolean; timer: number } | null = null;
  /** Stays on the page between repaints: a status region that arrives with its text in it may not be read out. */
  private readonly spoken = document.createElement('div');
  private unsubscribeDice: (() => void) | null = null;
  /** Stacks picked for a bulk sale; null while not picking. */
  private selected: Set<string> | null = null;
  /** Craft queue length when an artisan order went out; a longer queue means the artisan took it. */
  private pendingOrderQueue: number | null = null;
  private closePicker: (() => void) | null = null;
  private unsubscribeError: (() => void) | null = null;
  /** Inputs of the most recent render; a push with the same inputs only patches gold in place. */
  private lastRenderKey = '';
  /** Which list the current DOM shows, so a re-render of the same list keeps its scroll position. */
  private renderedPlace = '';
  /** The last keyed control that had focus; repaints replace the DOM, and Back returns to the cell a detail came from. */
  private focusKey: string | null = null;

  constructor(gameClient: GameClient, worldCache: WorldCache) {
    this.gameClient = gameClient;
    this.worldCache = worldCache;
    this.overlay = document.createElement('div');
    this.overlay.className = 'shop-overlay';
    this.overlay.style.display = 'none';
    this.spoken.className = 'visually-hidden';
    this.spoken.setAttribute('role', 'status');
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay || (e.target instanceof Element && e.target.closest('.shop-close'))) this.hide();
    });
    this.overlay.addEventListener('animationend', () => this.overlay.classList.remove('shop-opening'));
    document.body.appendChild(this.overlay);
    wireFocusOnInteract(this.overlay);
  }

  show(state: ServerStateMessage): void {
    const shop = state.shopDefinition;
    if (!shop) return;
    const hasOffers = (state.henchmanOffers?.length ?? 0) > 0;
    const hasServices = (shop.services?.length ?? 0) > 0;
    this.selected = null;
    this.mode = shop.inventory.length > 0 ? 'buy' : hasOffers ? 'hire' : hasServices ? 'services' : shop.cosmetics ? 'cosmetics' : shop.diceTable ? 'dice' : 'buy';
    this.view = { kind: 'grid' };
    this.notice = null;
    this.forgetDice();
    this.lastRenderKey = '';
    this.renderCurrentView(state);
    this.overlay.style.display = 'flex';
    this.overlay.classList.add('shop-opening');
    bringToFront(this.overlay, () => this.dismiss(), { view: 'shop' });

    this.unsubscribeState?.();
    this.unsubscribeState = this.gameClient.subscribe(() => {
      this.settleHire();
      this.settleBuy();
      this.settleSell();
      this.settleBulkSale();
      this.settleOrder();
      this.settleCosmetic();
      deferWhilePressed(this.overlay, () => this.refresh());
    });

    this.unsubscribeDice?.();
    this.unsubscribeDice = this.gameClient.onDiceResult((result) => {
      this.answerRoll(result);
    });

    this.unsubscribeError?.();
    this.unsubscribeError = this.gameClient.onServerError((message, code) => {
      if (!this.isOpen()) return;
      // The refusal's own toast says why; the sale just stops waiting.
      if ((code === 'item_protected' || code === 'sale_repriced') && (this.pendingSell || this.pendingBulkSale)) {
        this.pendingSell = null;
        this.pendingBulkSale = null;
        return;
      }
      if (code && !isUnreadRefusal(code)) return;
      if (this.pendingHireId) {
        this.pendingHireId = null;
        this.setNotice(message);
      } else if (this.pendingBuy) {
        this.pendingBuy.refused++;
        if (!this.pendingBuy.refusal) this.pendingBuy.refusal = message;
        this.settleBuy();
      } else if (this.pendingSell) {
        this.pendingSell = null;
        this.setNotice(message);
      } else if (this.pendingBulkSale) {
        this.pendingBulkSale = null;
        this.setNotice(message);
      } else if (this.pendingOrderQueue !== null) {
        this.pendingOrderQueue = null;
        this.setNotice(message);
      } else if (this.pendingCosmetic) {
        this.pendingCosmetic = null;
        this.setNotice(message);
      } else if (this.roll && !this.roll.answered) {
        this.answerRoll(null);
        this.setNotice(message);
      } else {
        return;
      }
      deferWhilePressed(this.overlay, () => this.refresh());
    });
  }

  hide(): void {
    this.overlay.style.display = 'none';
    this.overlay.classList.remove('shop-opening');
    this.overlay.innerHTML = '';
    release(this.overlay);
    this.unsubscribeState?.();
    this.unsubscribeState = null;
    this.unsubscribeError?.();
    this.unsubscribeError = null;
    this.unsubscribeDice?.();
    this.unsubscribeDice = null;
    this.forgetDice();
    this.lastRenderKey = '';
    this.renderedPlace = '';
    this.focusKey = null;
    this.pendingHireId = null;
    this.pendingBuy = null;
    this.pendingSell = null;
    this.pendingBulkSale = null;
    this.pendingCosmetic = null;
    this.selected = null;
    this.pendingOrderQueue = null;
    this.closePicker?.();
    this.closePicker = null;
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.notice = null;
  }

  /** Back and Escape step out of a detail view or a selection first, then close the shop. */
  private dismiss(): void {
    if (this.view.kind === 'grid' && this.selected) {
      this.selected = null;
      this.rerender();
      return;
    }
    if (this.view.kind === 'grid') {
      this.hide();
      return;
    }
    this.view = { kind: 'grid' };
    this.rerender();
  }

  private static hiredHenchmen(state: ServerStateMessage): HiredHenchman[] {
    return state.social?.party?.henchmen ?? [];
  }

  /** Whether one more henchman fits without anyone leaving. */
  private static hasRoomForHire(state: ServerStateMessage): boolean {
    const hired = ShopPopup.hiredHenchmen(state).length;
    const members = state.social?.party?.members.length ?? 1;
    return hired < MAX_HENCHMEN_PER_PARTY && members + hired < MAX_PARTY_SIZE;
  }

  /** "Knight only" when `className` can't equip this gear; null when it can, or when it isn't gear at all. */
  private static restrictionLabel(def: ItemDefinition, className: string): string | null {
    if (!def.equipSlot || canClassEquipItem(def, className)) return null;
    return `${(def.classRestriction ?? []).join(' / ')} only`;
  }

  private static buyPrice(shop: PricedShop, itemId: string): number | undefined {
    return shop.inventory.find(line => line.itemId === itemId)?.price;
  }

  private static affordableCount(gold: number, price: number): number {
    return price > 0 ? Math.min(MAX_STACK, Math.floor(gold / price)) : MAX_STACK;
  }

  private isOpen(): boolean {
    return this.overlay.style.display !== 'none';
  }

  private refresh(): void {
    if (!this.isOpen()) return;
    const state = this.gameClient.lastState;
    if (!state?.shopDefinition) {
      this.hide();
      return;
    }
    this.renderCurrentView(state);
  }

  /** The only way a click re-renders: drop the render key and paint from the latest state. */
  private rerender(): void {
    this.lastRenderKey = '';
    this.refresh();
  }

  private renderCurrentView(state: ServerStateMessage): void {
    const shop = state.shopDefinition;
    if (!shop) return;

    const offers = state.henchmanOffers ?? [];
    if (this.mode === 'hire' && offers.length === 0) this.mode = 'buy';
    if (this.mode === 'services' && !(shop.services?.length)) this.mode = 'buy';
    if (this.mode === 'cosmetics' && !shop.cosmetics) this.mode = 'buy';
    if (this.mode === 'dice' && !shop.diceTable) this.mode = 'buy';
    if (shop.diceTable && !shop.diceTable.stakes.includes(this.dice.stake)) this.dice = { ...this.dice, stake: shop.diceTable.stakes[0] };
    this.dropStaleView(state, shop, offers);
    this.dropStaleSelection(state);

    const key = this.renderKey(state, shop, offers);
    if (key === this.lastRenderKey) {
      this.patchGold(state);
      return;
    }
    this.lastRenderKey = key;

    const hadFocus = this.rememberFocus();
    const place = this.place();
    const scroll = place === this.renderedPlace ? this.readScroll() : null;

    const view = this.view;
    if (view.kind === 'grid') {
      this.renderGrid(state, shop);
    } else if (view.kind === 'buy') {
      this.renderBuyDetail(view, state, shop);
    } else if (view.kind === 'sell') {
      this.renderSellDetail(view, this.computeSellable(state, view.itemId), state, shop);
    } else {
      this.renderReplaceConfirm(view.henchmanId, state);
    }

    this.renderedPlace = place;
    this.writeScroll(scroll ?? { list: 0, popup: 0 });
    if (hadFocus) this.restoreFocus();
  }

  /** Swaps the window's contents but keeps the window, and the status region in it. */
  private paint(html: string): void {
    const template = document.createElement('template');
    template.innerHTML = html.trim();
    const next = template.content.firstElementChild!;
    const popup = this.overlay.querySelector('.shop-popup');
    if (!popup) {
      next.append(this.spoken);
      this.overlay.replaceChildren(next);
      return;
    }
    popup.className = next.className;
    popup.setAttribute('aria-label', next.getAttribute('aria-label') ?? '');
    for (const child of [...popup.childNodes]) if (child !== this.spoken) child.remove();
    popup.prepend(...next.childNodes);
  }

  private rememberFocus(): boolean {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.overlay.contains(active)) return active === document.body;
    this.focusKey = active.dataset.focusKey ?? this.focusKey;
    return true;
  }

  private restoreFocus(): void {
    const active = document.activeElement;
    if (this.overlay.contains(active) && active !== this.overlay && !active?.matches('.shop-popup')) return;
    const controls = this.overlay.querySelectorAll<HTMLElement>('[data-focus-key]');
    const control = [...controls].find(el => el.dataset.focusKey === this.focusKey);
    if (control) control.focus({ preventScroll: true });
    else focusModal(this.overlay);
  }

  /** Falls back to the grid when the open detail no longer applies to the latest state. */
  private dropStaleView(state: ServerStateMessage, shop: PricedShop, offers: HenchmanOffer[]): void {
    const view = this.view;
    const itemDefs = state.itemDefinitions ?? {};
    const stale =
      (view.kind === 'buy' && (!itemDefs[view.itemId] || ShopPopup.buyPrice(shop, view.itemId) === undefined))
      || (view.kind === 'sell' && (!itemDefs[view.itemId] || this.computeSellable(state, view.itemId) <= 0))
      || (view.kind === 'replace'
        && (ShopPopup.hiredHenchmen(state).length === 0 || !offers.some(o => o.henchmanId === view.henchmanId)));
    if (stale) this.view = { kind: 'grid' };
  }

  private dropStaleSelection(state: ServerStateMessage): void {
    if (!this.selected) return;
    const inventory = state.character?.inventory ?? {};
    const anySellable = saleLines(state, listUnequippedEntries(inventory).map(([itemId]) => itemId)).length > 0;
    if (this.mode !== 'sell' || !anySellable) {
      this.selected = null;
      return;
    }
    this.selected = new Set(saleLines(state, this.selected).map(line => line.itemId));
  }

  private renderKey(state: ServerStateMessage, shop: PricedShop, offers: HenchmanOffer[]): string {
    const char = state.character;
    const view = this.view;
    return JSON.stringify({
      view: view.kind === 'buy' || view.kind === 'sell' ? { kind: view.kind, itemId: view.itemId } : view,
      mode: this.mode,
      selected: this.selected ? [...this.selected] : null,
      loadouts: this.selected ? state.character?.loadouts ?? [] : null,
      notice: this.notice,
      sellPercents: this.mode === 'sell' ? [state.sellPercent, state.bagSellPercent] : null,
      shopId: shop.id,
      shopInv: shop.inventory,
      offers,
      hired: ShopPopup.hiredHenchmen(state).map(h => `${h.instanceId}:${h.name ?? ''}`),
      room: ShopPopup.hasRoomForHire(state),
      cls: char?.className ?? '',
      afford: view.kind === 'buy' ? ShopPopup.affordableCount(char?.gold ?? 0, ShopPopup.buyPrice(shop, view.itemId) ?? 0) : null,
      eq: view.kind === 'buy' ? char?.equipment ?? {} : null,
      inv: this.mode === 'sell' || view.kind === 'sell' ? char?.inventory ?? {} : null,
      kept: this.mode === 'sell' || view.kind === 'sell' ? char?.questKeptItemIds ?? [] : null,
      sets: view.kind === 'buy' || view.kind === 'sell' ? ShopPopup.setProgress(view.itemId, state) : null,
      services: this.mode === 'services' ? { list: shop.services ?? [], gold: char?.gold ?? 0, recipes: Object.keys(state.shopServiceRecipes ?? {}) } : null,
      cosmetics: shop.cosmetics ?? [],
      diceTable: shop.diceTable ?? null,
      dice: this.mode === 'dice' && shop.diceTable ? [this.dice, state.diceStakedToday ?? 0, diceBlockedText(shop.diceTable, this.dice, this.dicePurse(state))] : null,
      locks: this.locksKey(state, shop),
      ownCosmetics: this.mode === 'cosmetics' ? { gold: char?.gold ?? 0, owned: state.cosmetics?.owned.map(c => c.id) ?? [] } : null,
    });
  }

  /** What the gates here say now; the open item also shows how far the player is. */
  private locksKey(state: ServerStateMessage, shop: PricedShop): unknown {
    const reputation = reputationOf(state, this.worldCache);
    const { view } = this;
    const line = view.kind === 'buy' ? shop.inventory.find(({ itemId }) => itemId === view.itemId) : undefined;
    return [
      this.shopLockHtml(shop, state), ...shop.inventory.map(si => shopLock(shop, si, reputation)), ...(shop.cosmetics ?? []).map(c => shopLock(shop, c, reputation)),
      line && shopLock(shop, line, reputation) ? this.lockNote(shop, line, state) : null,
    ];
  }

  /** The whole reason, with the player's standing, or null when the line can be bought. */
  private lockNote(shop: PricedShop, line: Pick<ShopItem, 'requiredReputation'>, state: ServerStateMessage): string | null {
    const reputation = reputationOf(state, this.worldCache);
    const locked = shopLock(shop, line, reputation);
    if (!locked) return null;
    const gate = standingLock(shop.requiredReputation, reputation) ? shop.requiredReputation : line.requiredReputation;
    return `${locked} ${lockProgressText(gate, reputation)}`.trim();
  }

  /** Owned and equipped pieces of the sets `itemId` belongs to: all a detail view shows of the rest of the inventory. */
  private static setProgress(itemId: string, state: ServerStateMessage): { owned: string[]; equipped: string[] } {
    const char = state.character;
    if (!char) return { owned: [], equipped: [] };
    const pieces = new Set(Object.values(state.setDefinitions ?? {})
      .filter(set => set.itemIds.includes(baseItemId(itemId)))
      .flatMap(set => set.itemIds));
    const inSet = (ids: Set<string>) => [...ids].filter(id => pieces.has(baseItemId(id))).sort();
    return {
      owned: inSet(getOwnedItemIds(char.inventory, char.equipment)),
      equipped: inSet(getEquippedItemIds(char.equipment)),
    };
  }

  /** Gold changes on most victories; only its text and the grid's price colors depend on it. */
  private patchGold(state: ServerStateMessage): void {
    const gold = state.character?.gold ?? 0;
    const goldEl = this.overlay.querySelector('.shop-gold');
    if (goldEl) goldEl.textContent = `${gold.toLocaleString()} gold`;
    for (const square of this.overlay.querySelectorAll<HTMLElement>('.shop-items-grid [data-price]')) {
      const tooDear = Number(square.dataset.price) > gold;
      square.querySelector('.shop-item-price')?.classList.toggle('unaffordable', tooDear);
      square.querySelector('.shop-item-short')?.toggleAttribute('hidden', !tooDear);
    }
  }

  private place(): string {
    const view = this.view;
    const itemId = view.kind === 'buy' || view.kind === 'sell' ? view.itemId : '';
    return `${this.mode}|${view.kind}|${itemId}`;
  }

  private readScroll(): { list: number; popup: number } {
    return {
      list: this.overlay.querySelector('.shop-items-grid, .shop-hire-list')?.scrollTop ?? 0,
      popup: this.overlay.querySelector('.shop-popup')?.scrollTop ?? 0,
    };
  }

  private writeScroll(scroll: { list: number; popup: number }): void {
    const list = this.overlay.querySelector('.shop-items-grid, .shop-hire-list');
    if (list) list.scrollTop = scroll.list;
    const popup = this.overlay.querySelector('.shop-popup');
    if (popup) popup.scrollTop = scroll.popup;
  }

  private computeSellable(state: ServerStateMessage, itemId: string): number {
    const char = state.character;
    if (!char || char.questKeptItemIds?.includes(itemId)) return 0;
    return getUnequippedCount(itemId, char.inventory);
  }

  private setNotice(message: string): void {
    this.notice = message;
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.notice = null;
      this.noticeTimer = null;
      deferWhilePressed(this.overlay, () => this.refresh());
    }, 3500);
  }

  /** Pushes also arrive for unrelated reasons, so only the henchman joining ends the wait for a refusal. */
  private settleHire(): void {
    const state = this.gameClient.lastState;
    if (!this.pendingHireId || !state) return;
    if (ShopPopup.hiredHenchmen(state).some(h => h.henchmanId === this.pendingHireId)) this.pendingHireId = null;
  }

  /** Reports the pending buy once every request is answered — never before the server has said yes. */
  private settleBuy(): void {
    const pending = this.pendingBuy;
    const char = this.gameClient.lastState?.character;
    if (!pending || !char) return;
    const bought = Math.max(0, (char.inventory[pending.itemId] ?? 0) - pending.startCount);
    if (bought + pending.refused < pending.qty) return;
    this.pendingBuy = null;
    const noun = bought === 1 ? pending.name : `${bought} ${pending.name}`;
    const success = bought > 0 ? `You bought ${noun} for ${bought * pending.price} gold.` : '';
    if (!pending.refusal) this.setNotice(success);
    else this.setNotice(success ? `${pending.refusal}. ${success}` : pending.refusal);
  }

  private settleOrder(): void {
    const queued = this.gameClient.lastState?.crafting?.queue.jobs.length;
    if (this.pendingOrderQueue === null || queued === undefined || queued <= this.pendingOrderQueue) return;
    this.pendingOrderQueue = null;
    this.setNotice('The artisan is at work. Follow it in your craft queue.');
  }

  private settleCosmetic(): void {
    const pending = this.pendingCosmetic;
    if (!pending || !this.gameClient.lastState?.cosmetics?.owned.some(c => c.id === pending.id)) return;
    this.pendingCosmetic = null;
    this.setNotice(`You bought ${pending.name} for ${pending.price.toLocaleString()} gold. Wear it from Hero, Stats, Look.`);
  }

  private settleSell(): void {
    const pending = this.pendingSell;
    const state = this.gameClient.lastState;
    const char = state?.character;
    if (!pending || !char) return;
    const sold = pending.startCount - getUnequippedCount(pending.itemId, char.inventory);
    if (sold < pending.qty) return;
    this.pendingSell = null;
    const { def, qty } = pending;
    this.setNotice(`You sold ${qty === 1 ? def.name : `${qty} ${def.name}`} for ${qty * itemSellValue(def, state.sellPercent)} gold.`);
  }

  private settleBulkSale(): void {
    const pending = this.pendingBulkSale;
    const state = this.gameClient.lastState;
    const char = state?.character;
    if (!pending || !char) return;
    let waiting = false;
    for (const [itemId, start] of Object.entries(pending.startCounts)) {
      const count = getUnequippedCount(itemId, char.inventory);
      if (count < start) continue;
      waiting = true;
      pending.startCounts[itemId] = count;
    }
    if (waiting) return;
    this.pendingBulkSale = null;
    const count = saleCount(pending.lines);
    const gold = pending.lines.reduce((sum, { def, quantity }) => sum + quantity * itemSellValue(def, state.sellPercent), 0);
    this.setNotice(`You sold ${count === 1 ? '1 item' : `${count.toLocaleString()} items`} for ${gold.toLocaleString()} gold.`);
  }

  private toggleSelected(itemId: string): void {
    const state = this.gameClient.lastState;
    if (!this.selected || !state) return;
    if (this.selected.has(itemId)) this.selected.delete(itemId);
    else if (saleLines(state, [itemId]).length > 0) this.selected.add(itemId);
    this.rerender();
  }

  /** Sells exactly what the prompt listed: if the bags changed meanwhile, nothing is sent. */
  private async sellSelected(): Promise<void> {
    const state = this.gameClient.lastState;
    if (!state || !this.selected) return;
    const seenPercent = state.sellPercent ?? 100;
    const lines = saleLines(state, this.selected);
    if (lines.length === 0) return;
    if (lines.length > MAX_SELL_LINES) {
      this.setNotice(`Sell at most ${MAX_SELL_LINES} kinds of item at once.`);
      this.rerender();
      return;
    }
    if (!await confirmDialog(saleConfirm(lines)) || !this.isOpen()) return;

    const now = this.gameClient.lastState;
    const inventory = now?.character?.inventory ?? {};
    const stillThere = !!now && saleLines(now, lines.map(line => line.itemId)).length === lines.length
      && lines.every(line => getUnequippedCount(line.itemId, inventory) >= line.quantity);
    const sale: SellLine[] = lines.map(({ itemId, quantity }) => ({ itemId, quantity }));
    if (!stillThere) {
      this.setNotice('Your bags changed, so nothing was sold. Check your selection.');
    } else if (this.gameClient.sendShopSellMany(sale, seenPercent)) {
      this.pendingBulkSale = {
        startCounts: Object.fromEntries(lines.map(({ itemId }) => [itemId, getUnequippedCount(itemId, inventory)])),
        lines,
      };
      this.selected = null;
    } else {
      this.setNotice(OFFLINE_NOTICE);
    }
    this.rerender();
  }

  private sellBarHtml(state: ServerStateMessage): string {
    if (!this.selected) {
      return `<div class="shop-detail-controls shop-bulk-bar">
        <button type="button" class="item-popup-btn item-popup-btn-secondary shop-bulk-start" data-focus-key="bulk:start">Sell several</button>
      </div>`;
    }
    const lines = saleLines(state, this.selected);
    const count = saleCount(lines);
    const summary = lines.length === 0
      ? 'Tap items to pick whole stacks'
      : `${count === 1 ? '1 item' : `${count.toLocaleString()} items`} · ${saleTotal(lines).toLocaleString()} gold`;
    return `<div class="shop-detail-controls shop-bulk-bar">
      <div class="shop-detail-total" role="status">${summary}</div>
      <div class="shop-detail-actions">
        <button type="button" class="item-popup-btn item-popup-btn-primary shop-action-confirm shop-bulk-sell" data-focus-key="bulk:sell"${lines.length === 0 ? ' disabled' : ''}>Sell</button>
        <button type="button" class="item-popup-btn item-popup-btn-secondary shop-detail-back shop-bulk-cancel" data-focus-key="bulk:cancel">Cancel</button>
      </div>
    </div>`;
  }

  private dicePurse(state: ServerStateMessage): DicePurse {
    const shop = state.shopDefinition;
    const locked = shop?.diceTable ? shopLock(shop, shop.diceTable, reputationOf(state, this.worldCache)) : null;
    return { gold: state.character?.gold ?? 0, stakedToday: state.diceStakedToday ?? 0, locked };
  }

  private rollDice(): void {
    const state = this.gameClient.lastState;
    const table = state?.shopDefinition?.diceTable;
    const { stake, bet } = this.dice;
    if (this.roll || !state || !table || !bet || diceBlockedText(table, this.dice, this.dicePurse(state))) return;
    if (this.gameClient.sendPlayDice(stake, bet, dicePays(table, bet))) {
      this.spoken.textContent = '';
      this.dice = { ...this.dice, result: null, rolling: true };
      const timer = window.setTimeout(() => {
        this.setNotice(DICE_NO_ANSWER);
        this.endRoll(null);
      }, DICE_ANSWER_MS);
      this.roll = { sentAt: Date.now(), answered: false, timer };
    } else {
      this.setNotice(OFFLINE_NOTICE);
    }
    this.rerender();
  }

  /** Every roll takes `DICE_ROLL_MS`, so the same dice twice still look like two rolls. */
  private answerRoll(result: ServerDiceResultMessage | null): void {
    if (!this.roll) {
      this.endRoll(result);
      return;
    }
    window.clearTimeout(this.roll.timer);
    this.roll.answered = true;
    this.roll.timer = window.setTimeout(() => this.endRoll(result), Math.max(0, this.roll.sentAt + DICE_ROLL_MS - Date.now()));
  }

  private endRoll(result: ServerDiceResultMessage | null): void {
    this.roll = null;
    this.dice = { ...this.dice, result, rolling: false };
    this.spoken.textContent = result ? diceResultText(result) : '';
    deferWhilePressed(this.overlay, () => this.refresh());
  }

  private forgetDice(): void {
    if (this.roll) window.clearTimeout(this.roll.timer);
    this.roll = null;
    this.dice = NO_DICE;
    this.spoken.textContent = '';
  }

  private static sellRateHtml(state: ServerStateMessage): string {
    if (state.bagSellPercent === undefined) return '';
    return `<div class="shop-sell-rate">This shop pays ${state.sellPercent ?? 100}% of an item's value. Elsewhere you get ${state.bagSellPercent}%.</div>`;
  }

  private headerHtml(title: string, gold: number | null): string {
    return `
      <div class="shop-header">
        <span class="shop-title">${escapeHtml(title)}</span>
        ${gold === null ? '' : `<span class="shop-gold">${gold.toLocaleString()} gold</span>`}
        <button type="button" class="player-options-close shop-close" aria-label="Close">×</button>
      </div>
    `;
  }

  private noticeHtml(): string {
    return this.notice ? `<div class="shop-notice" role="status">${escapeHtml(this.notice)}</div>` : '';
  }

  /** Render the main grid view (buy / sell item list, or the hire list). */
  private renderGrid(state: ServerStateMessage, shop: PricedShop): void {
    const char = state.character;
    if (!char) return;
    const itemDefs = state.itemDefinitions ?? {};
    const offers = state.henchmanOffers ?? [];

    const buyActive = this.mode === 'buy' ? ' active' : '';
    const sellActive = this.mode === 'sell' ? ' active' : '';
    const hireActive = this.mode === 'hire' ? ' active' : '';

    const listHtml = this.mode === 'hire'
      ? `<div class="shop-hire-list">${this.renderHireList(offers, state)}</div>`
      : this.mode === 'services'
        ? `<div class="shop-hire-list">${this.renderServices(shop, state)}</div>`
        : this.mode === 'cosmetics'
        ? `<div class="shop-hire-list">${this.cosmeticRows(shop, state)}</div>`
        : this.mode === 'dice' && shop.diceTable
        ? `<div class="shop-hire-list">${diceTableHtml(shop.diceTable, this.dice, this.dicePurse(state))}</div>`
        : `<div class="shop-items-grid">${this.mode === 'buy'
          ? this.renderBuyItems(shop, itemDefs, char.className, char.gold, state)
          : this.renderSellItems(char.inventory, itemDefs, new Set(char.questKeptItemIds ?? []), state.sellPercent)}</div>`;

    const hireToggle = offers.length > 0
      ? `<button class="shop-toggle-btn${hireActive}" data-mode="hire" aria-pressed="${this.mode === 'hire'}" data-focus-key="mode:hire">Hire</button>`
      : '';
    const servicesToggle = (shop.services?.length ?? 0) > 0
      ? `<button class="shop-toggle-btn${this.mode === 'services' ? ' active' : ''}" data-mode="services" aria-pressed="${this.mode === 'services'}" data-focus-key="mode:services">Services</button>`
      : '';

    const cosmeticsToggle = shop.cosmetics
      ? `<button class="shop-toggle-btn${this.mode === 'cosmetics' ? ' active' : ''}" data-mode="cosmetics" aria-pressed="${this.mode === 'cosmetics'}" data-focus-key="mode:cosmetics">Looks</button>`
      : '';
    const diceToggle = shop.diceTable
      ? `<button class="shop-toggle-btn${this.mode === 'dice' ? ' active' : ''}" data-mode="dice" aria-pressed="${this.mode === 'dice'}" data-focus-key="mode:dice">Dice</button>`
      : '';

    const canSell = this.mode === 'sell'
      && saleLines(state, listUnequippedEntries(char.inventory).map(([itemId]) => itemId)).length > 0;

    this.paint(`
      <div class="shop-popup${canSell ? ' shop-has-bar' : ''}" role="dialog" aria-label="${escapeHtml(shop.name)}">
        ${this.headerHtml(shop.name, char.gold)}
        ${this.noticeHtml()}
        <div class="shop-toggle">
          <button class="shop-toggle-btn${buyActive}" data-mode="buy" aria-pressed="${this.mode === 'buy'}" data-focus-key="mode:buy">Buy</button>
          <button class="shop-toggle-btn${sellActive}" data-mode="sell" aria-pressed="${this.mode === 'sell'}" data-focus-key="mode:sell">Sell</button>
          ${hireToggle}
          ${servicesToggle}
          ${cosmeticsToggle}
          ${diceToggle}
        </div>
        ${this.mode === 'sell' ? ShopPopup.sellRateHtml(state) : ''}
        ${this.shopLockHtml(shop, state)}
        ${listHtml}
        ${canSell ? this.sellBarHtml(state) : ''}
      </div>
    `);

    this.overlay.querySelector('.shop-bulk-start')?.addEventListener('click', () => {
      this.selected = new Set();
      this.focusKey = 'bulk:cancel';
      this.rerender();
    });
    this.overlay.querySelector('.shop-bulk-cancel')?.addEventListener('click', () => {
      this.selected = null;
      this.focusKey = 'bulk:start';
      this.rerender();
    });
    this.overlay.querySelector('.shop-bulk-sell')?.addEventListener('click', () => void this.sellSelected());

    for (const btn of this.overlay.querySelectorAll<HTMLElement>('.shop-toggle-btn')) {
      btn.addEventListener('click', () => {
        this.mode = btn.dataset.mode as ShopMode;
        this.selected = null;
        this.view = { kind: 'grid' };
        this.rerender();
      });
    }

    for (const btn of this.overlay.querySelectorAll<HTMLElement>('.shop-service-btn')) {
      btn.addEventListener('click', () => {
        const recipe = btn.dataset.recipeId ? state.shopServiceRecipes?.[btn.dataset.recipeId] : undefined;
        const service = shop.services?.find(sv => sv.recipeId === btn.dataset.recipeId);
        if (recipe && service) this.openServicePicker(shop, recipe, service.price);
      });
    }

    for (const btn of this.overlay.querySelectorAll<HTMLElement>('.dice-choice')) {
      btn.addEventListener('click', () => {
        const { diceStake, diceBet } = btn.dataset;
        if (diceStake) this.dice = { ...this.dice, stake: Number(diceStake) };
        if (isDiceBet(diceBet)) this.dice = { ...this.dice, bet: diceBet };
        this.rerender();
      });
    }
    this.overlay.querySelector('.dice-roll')?.addEventListener('click', () => this.rollDice());

    for (const btn of this.overlay.querySelectorAll<HTMLElement>('.shop-cosmetic-btn')) {
      btn.addEventListener('click', () => {
        const line = shop.cosmetics?.find(({ cosmeticId }) => cosmeticId === btn.dataset.cosmeticId);
        if (line) void this.buyCosmetic(line);
      });
    }

    for (const btn of this.overlay.querySelectorAll<HTMLElement>('.shop-hire-btn')) {
      btn.addEventListener('click', () => {
        const henchmanId = btn.dataset.henchmanId;
        if (!henchmanId) return;
        if (!ShopPopup.hasRoomForHire(state) && ShopPopup.hiredHenchmen(state).length > 0) {
          this.view = { kind: 'replace', henchmanId };
          this.rerender();
          return;
        }
        void this.hire(henchmanId);
      });
    }

    for (const cell of this.overlay.querySelectorAll<HTMLElement>('.shop-item-cell')) {
      if (this.selected) {
        const itemId = cell.querySelector<HTMLElement>('.shop-item-square')?.dataset.itemId ?? '';
        cell.setAttribute('aria-pressed', String(this.selected.has(itemId)));
      }
      const open = () => {
        const el = cell.querySelector<HTMLElement>('.shop-item-square');
        const itemId = el?.dataset.itemId;
        if (!el || !itemId) return;
        if (this.selected) {
          this.toggleSelected(itemId);
          return;
        }
        this.view = this.mode === 'buy'
          ? { kind: 'buy', itemId, qty: 1 }
          : { kind: 'sell', itemId, qty: 1 };
        this.rerender();
      };
      cell.addEventListener('click', open);
      cell.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        open();
      });
    }
  }

  private shopLockHtml(shop: PricedShop, state: ServerStateMessage): string {
    if (this.mode === 'sell' || this.mode === 'hire') return '';
    const note = this.lockNote(shop, this.mode === 'dice' ? { requiredReputation: shop.diceTable?.requiredReputation } : {}, state);
    if (!note) return '';
    const open = !shopLock(shop, undefined, reputationOf(state, this.worldCache)) ? '' : state.henchmanOffers?.length ? ' You can still sell and hire here.' : ' You can still sell here.';
    return `<div class="shop-lock-note">🔒 ${escapeHtml(note)}${open}</div>`;
  }

  /** Under a locked item: the rank in short, since the cell is narrow, and the rest for screen readers. */
  private lineLockHtml(shop: PricedShop, line: ShopItem, state: ServerStateMessage): string {
    const reputation = reputationOf(state, this.worldCache);
    const locked = shopLock(shop, line, reputation);
    if (!locked) return '';
    const gate = line.requiredReputation;
    const rank = gate && !standingLock(shop.requiredReputation, reputation) ? reputation.factionOf(gate.factionId)?.tiers[gate.tier]?.name : undefined;
    return `${rank === undefined ? '' : `<div class="shop-item-needs" aria-hidden="true">🔒 ${escapeHtml(rank)}</div>`}<span class="visually-hidden">${escapeHtml(locked)}</span>`;
  }

  private static itemCell(itemId: string, square: string, name: string, rarity: string | undefined, lock = ''): string {
    const color = RARITY_COLORS[rarity ?? 'common'] ?? RARITY_COLORS.common;
    return `<div class="shop-item-cell${lock ? ' shop-item-locked' : ''}" role="button" tabindex="0" data-focus-key="item:${escapeHtml(itemId)}">${square}<div class="shop-item-name" style="color:${color}">${escapeHtml(name)}</div>${lock}</div>`;
  }

  /** What the class can use first; the authored order holds within each group. */
  private static buyOrder(shop: PricedShop, itemDefs: Record<string, ItemDefinition>, className: string): PricedShop['inventory'] {
    const usable = (itemId: string) => {
      const def = itemDefs[itemId];
      return !def?.equipSlot || canClassEquipItem(def, className);
    };
    return [...shop.inventory.filter(si => usable(si.itemId)), ...shop.inventory.filter(si => !usable(si.itemId))];
  }

  private renderBuyItems(shop: PricedShop, itemDefs: Record<string, ItemDefinition>, className: string, gold: number, state: ServerStateMessage): string {
    return ShopPopup.buyOrder(shop, itemDefs, className).map(si => {
      const lock = this.lineLockHtml(shop, si, state);
      const tooDear = si.price > gold;
      const price = `<span class="shop-item-price${tooDear ? ' unaffordable' : ''}">${si.price}g</span><span class="visually-hidden shop-item-short"${tooDear ? '' : ' hidden'}>not enough gold</span>`;
      const def = itemDefs[si.itemId];
      if (!def) {
        const name = si.itemId;
        return ShopPopup.itemCell(si.itemId, `<div class="item-square shop-item-square" data-item-id="${escapeHtml(si.itemId)}" data-price="${si.price}" data-rarity="common" style="--rarity:var(--rarity-common)" data-tooltip="${escapeHtml(name)}">
          <span class="item-square-initials" aria-hidden="true">${escapeHtml(name.split(' ').map(w => w[0]).join('').slice(0, 2))}</span>
          ${price}
        </div>`, UNKNOWN_ITEM, undefined, lock);
      }
      const restriction = ShopPopup.restrictionLabel(def, className);
      const html = renderItemIcon(si.itemId, def, {
        extraClass: 'shop-item-square',
        dataAttrs: { 'item-id': si.itemId, price: String(si.price) },
        tooltip: restriction ? `${def.name} (${restriction})` : undefined,
      });
      const badge = restriction ? '<span class="shop-item-unusable" aria-hidden="true"></span>' : '';
      return ShopPopup.itemCell(si.itemId, html.replace(/<\/div>$/, `${badge}${price}</div>`), def.name, def.rarity, lock);
    }).join('');
  }

  private renderSellItems(inventory: Record<string, number>, itemDefs: Record<string, ItemDefinition>, questKept: ReadonlySet<string>, sellPercent: number | undefined): string {
    // Sellable = every unequipped copy. `inventory` already excludes equipped copies
    // (`equipItem` removes from inventory on equip), so do NOT subtract equipped counts.
    const entries = listUnequippedEntries(inventory).filter(([itemId]) => !questKept.has(itemId));

    if (entries.length === 0) {
      return '<div class="shop-empty">No items to sell</div>';
    }

    return entries.map(([itemId, qty]) => {
      const def = itemDefs[itemId];
      if (!def) {
        return ShopPopup.itemCell(itemId, `<div class="item-square shop-item-square" data-item-id="${escapeHtml(itemId)}" data-qty="${qty}" data-rarity="common" style="--rarity:var(--rarity-common)" data-tooltip="${escapeHtml(itemId)}">
          <span class="item-square-initials" aria-hidden="true">${escapeHtml(itemId.split(' ').map(w => w[0]).join('').slice(0, 2))}</span>
          <span class="shop-item-price">1g</span>
        </div>`, UNKNOWN_ITEM, undefined);
      }
      const value = itemSellValue(def, sellPercent);
      const html = renderItemIcon(itemId, def, {
        qty,
        extraClass: 'shop-item-square',
        dataAttrs: { 'item-id': itemId, qty: String(qty) },
      });
      return ShopPopup.itemCell(itemId, html.replace(/<\/div>$/, `<span class="shop-item-price">${value}g</span></div>`), itemCellName(def), def.rarity);
    }).join('');
  }

  private renderServices(shop: PricedShop, state: ServerStateMessage): string {
    const gold = state.character?.gold ?? 0;
    const locked = shopLock(shop, undefined, reputationOf(state, this.worldCache)) !== null;
    const rows = (shop.services ?? []).map(service => {
      const recipe = state.shopServiceRecipes?.[service.recipeId];
      if (!recipe) return '';
      const action = recipe.enhance?.action ?? 'upgrade';
      const chance = recipe.requiredCraftLevel == null ? 1 : ARTISAN_SUCCESS_CHANCE;
      const cap = action === 'upgrade' ? `up to +${ARTISAN_MAX_UPGRADE}` : action === 'open_socket' ? 'first socket only' : '';
      const facts = [
        ENHANCE_ACTION_LABELS[action],
        cap,
        formatDuration(recipe.durationSeconds),
        `${percentText(chance)} success`,
      ].filter(Boolean).join(' · ');
      const tooPoor = service.price > gold;
      return `
        <div class="shop-hire-row shop-service-row">
          <div class="shop-hire-portrait shop-service-glyph" aria-hidden="true">${ENHANCE_ACTION_GLYPHS[action] ?? '🛠️'}</div>
          <div class="shop-hire-info">
            <div class="shop-hire-name">${escapeHtml(recipe.name)}</div>
            ${recipe.description ? `<div class="shop-hire-desc">${escapeHtml(recipe.description)}</div>` : ''}
            <div class="shop-hire-stats">${escapeHtml(facts)}</div>
          </div>
          <button class="item-popup-btn item-popup-btn-primary shop-service-btn" data-recipe-id="${escapeHtml(recipe.id)}" data-focus-key="service:${escapeHtml(recipe.id)}" aria-label="${escapeHtml(recipe.name)}, ${service.price}g"${tooPoor || locked ? ' disabled' : ''}>${service.price}g</button>
        </div>
      `;
    }).join('');
    return rows || '<div class="shop-empty">The artisan has nothing to offer right now</div>';
  }

  private cosmeticRows(shop: PricedShop, state: ServerStateMessage): string {
    const gold = state.character?.gold ?? 0;
    const owned = new Set(state.cosmetics?.owned.map(c => c.id));
    const reputation = reputationOf(state, this.worldCache);
    const shut = shopLock(shop, undefined, reputation) !== null;
    return (shop.cosmetics ?? []).map(({ cosmeticId, price, cosmetic, requiredReputation }) => {
      const locked = owned.has(cosmeticId) ? null : shopLock(shop, { requiredReputation }, reputation);
      const button = owned.has(cosmeticId)
        ? '<button class="item-popup-btn item-popup-btn-secondary" disabled>Owned</button>'
        : `<button class="item-popup-btn item-popup-btn-primary shop-cosmetic-btn" data-cosmetic-id="${escapeHtml(cosmeticId)}" data-focus-key="cosmetic:${escapeHtml(cosmeticId)}" aria-label="${escapeHtml(cosmetic.name)}, ${price.toLocaleString()}g"${price > gold || locked ? ' disabled' : ''}>${price.toLocaleString()}g</button>`;
      return `
        <div class="shop-hire-row shop-cosmetic-row">
          ${cosmeticSwatchHtml(cosmetic)}
          <div class="shop-hire-info">
            <div class="shop-hire-name">${escapeHtml(cosmetic.name)}</div>
            ${cosmetic.description ? `<div class="shop-hire-desc">${escapeHtml(cosmetic.description)}</div>` : ''}
            <div class="shop-hire-stats">${cosmeticKindLabel(cosmetic)}</div>
            ${locked && !shut ? `<div class="shop-hire-limit">🔒 ${escapeHtml(locked)}</div>` : ''}
          </div>
          ${button}
        </div>`;
    }).join('');
  }

  private async buyCosmetic({ cosmeticId, price, cosmetic }: PricedShopCosmetic): Promise<void> {
    const go = await confirmDialog({
      title: `Buy ${cosmetic.name}?`,
      body: `It costs ${price.toLocaleString()} gold. It changes how you look and nothing else, and you can't sell or trade it.`,
      confirmLabel: 'Buy',
    });
    if (!go || !this.isOpen()) return;
    if (this.gameClient.sendBuyCosmetic(cosmeticId, price)) this.pendingCosmetic = { id: cosmeticId, name: cosmetic.name, price };
    else this.setNotice(OFFLINE_NOTICE);
    this.rerender();
  }

  private openServicePicker(shop: PricedShop, recipe: RecipeDefinition, price: number): void {
    const state = this.gameClient.lastState;
    const char = state?.character;
    if (!state || !char) return;
    this.closePicker?.();
    this.closePicker = openEnhancePicker({
      recipe,
      mode: {
        kind: 'artisan',
        shopId: shop.id,
        price,
        gold: char.gold,
        queue: state.crafting?.queue ?? { activeStartedAtMs: null, jobs: [] },
      },
      inventory: char.inventory,
      itemDefs: state.itemDefinitions ?? {},
      onConfirm: ({ choice }) => {
        this.pendingOrderQueue = this.gameClient.lastState?.crafting?.queue.jobs.length ?? 0;
        this.gameClient.sendArtisanOrder(recipe.id, choice);
      },
    });
  }

  /** A hire the party's route would leave behind on this map is asked about first. */
  private async hire(henchmanId: string): Promise<void> {
    const state = this.gameClient.lastState;
    if (routeLeavesMap(state)) {
      const name = state?.henchmanOffers?.find(o => o.henchmanId === henchmanId)?.name ?? 'This fighter';
      const go = await confirmDialog({ title: `Hire ${name}?`, body: hireLeftBehindText(name), confirmLabel: 'Hire' });
      if (!go || !this.isOpen()) return;
    }
    this.pendingHireId = henchmanId;
    this.gameClient.sendHireHenchman(henchmanId);
  }

  /** Ask which hired henchman makes room for a new one. */
  private renderReplaceConfirm(henchmanId: string, state: ServerStateMessage): void {
    const offer = (state.henchmanOffers ?? []).find(o => o.henchmanId === henchmanId);
    if (!offer) return;

    const choices = ShopPopup.hiredHenchmen(state)
      .filter(h => h.henchmanId !== henchmanId)
      .map(h => `
        <button class="item-popup-btn item-popup-btn-primary shop-replace-confirm" data-instance-id="${escapeHtml(h.instanceId)}">
          Replace ${escapeHtml(h.name ?? 'henchman')}${h.level !== undefined ? ` · Lv ${h.level}` : ''}
        </button>`)
      .join('');

    this.paint(`
      <div class="shop-popup shop-replace-view" role="dialog" aria-label="Make room for ${escapeHtml(offer.name)}">
        ${this.headerHtml(`Make room for ${offer.name}?`, null)}
        <div class="shop-hire-row">
          <div class="shop-hire-portrait">
            ${ShopPopup.henchmanPortrait(offer)}
          </div>
          <div class="shop-hire-info">
            <div class="shop-hire-name">${escapeHtml(offer.name)}</div>
            <div class="shop-hire-stats">Lv ${offer.level} · ${offer.maxHp} HP · ${offer.baseDamage} DMG</div>
          </div>
        </div>
        <div class="shop-replace-text">
          Your party has no room. Choose who leaves; ${escapeHtml(offer.name)} takes their place in your formation.
        </div>
        ${routeLeavesMap(state) ? `<div class="shop-replace-text shop-route-warning">${escapeHtml(hireLeftBehindText(offer.name))}</div>` : ''}
        <div class="shop-replace-choices">${choices}</div>
        <div class="shop-replace-actions">
          <button class="item-popup-btn item-popup-btn-secondary shop-replace-cancel">Cancel</button>
        </div>
      </div>
    `);

    for (const btn of this.overlay.querySelectorAll<HTMLElement>('.shop-replace-confirm')) {
      btn.addEventListener('click', () => {
        const instanceId = btn.dataset.instanceId;
        if (!instanceId) return;
        this.pendingHireId = henchmanId;
        this.gameClient.sendHireHenchman(henchmanId, instanceId);
        this.view = { kind: 'grid' };
        this.rerender();
      });
    }
    this.overlay.querySelector('.shop-replace-cancel')?.addEventListener('click', () => {
      this.view = { kind: 'grid' };
      this.rerender();
    });
  }

  /** Render the hire list. The combat archetype (className) is deliberately not shown. */
  private renderHireList(offers: HenchmanOffer[], state: ServerStateMessage): string {
    const hired = ShopPopup.hiredHenchmen(state);
    const hiredIds = new Set(hired.map(h => h.henchmanId));
    const hasRoom = ShopPopup.hasRoomForHire(state);
    const partyFull = !hasRoom && hired.length === 0;
    if (offers.length === 0) {
      return '<div class="shop-empty">Nobody here is looking for work</div>';
    }

    return offers.map(o => {
      const description = o.description?.trim();
      const descriptionHtml = description
        ? `<div class="shop-hire-desc">${escapeHtml(description)}</div>`
        : '';
      const limitHtml = o.levelLimitReason
        ? `<div class="shop-hire-limit">${escapeHtml(o.levelLimitReason)}</div>`
        : '';
      return `
        <div class="shop-hire-row">
          <div class="shop-hire-portrait">
            ${ShopPopup.henchmanPortrait(o)}
          </div>
          <div class="shop-hire-info">
            <div class="shop-hire-name">${escapeHtml(o.name)}</div>
            ${descriptionHtml}
            <div class="shop-hire-stats">Lv ${o.level} · ${o.maxHp} HP · ${o.baseDamage} DMG</div>
            ${limitHtml}
          </div>
          ${hiredIds.has(o.henchmanId)
            ? '<button class="item-popup-btn item-popup-btn-secondary" disabled>In party</button>'
            : o.levelLimitReason
              ? '<button class="item-popup-btn item-popup-btn-secondary" disabled>Level too high</button>'
              : partyFull
                ? '<button class="item-popup-btn item-popup-btn-secondary" disabled title="Your party is full of players">Party full</button>'
                : `<button class="item-popup-btn item-popup-btn-primary shop-hire-btn" data-henchman-id="${escapeHtml(o.henchmanId)}">${hasRoom ? 'Hire' : 'Replace'}</button>`}
        </div>
      `;
    }).join('');
  }

  /** Photo layered over an emoji fallback, so a missing or broken image still renders a portrait. */
  private static henchmanPortrait(offer: HenchmanOffer): string {
    const emoji = `<span class="shop-hire-emoji">${escapeHtml(offer.emoji)}</span>`;
    if (!offer.artworkUrl) return emoji;
    return emoji + renderTrackedImg(offer.artworkUrl, { className: 'shop-hire-img', alt: offer.name, lazy: true });
  }

  /** Render a buy detail view inside the shop popup container. */
  private renderBuyDetail(
    view: { itemId: string; qty: number },
    state: ServerStateMessage,
    shop: PricedShop,
  ): void {
    const char = state.character;
    const itemDefs = state.itemDefinitions ?? {};
    const def = itemDefs[view.itemId];
    const { itemId } = view;
    const price = ShopPopup.buyPrice(shop, itemId);
    if (!char || !def || price === undefined) return;

    const lockNote = this.lockNote(shop, shop.inventory.find(line => line.itemId === itemId)!, state);
    const affordable = ShopPopup.affordableCount(char.gold, price);
    const canAfford = affordable >= 1;
    const maxQty = Math.max(1, affordable);
    let qty = Math.min(view.qty, maxQty);
    view.qty = qty;
    const restriction = ShopPopup.restrictionLabel(def, char.className);
    const unusableNote = restriction
      ? `<div class="shop-unusable-note">${escapeHtml(restriction)} — you can still buy it.</div>`
      : '';
    const popupContent = renderItemPopupContent(def, {
      itemDefs,
      setDefs: state.setDefinitions ?? {},
      ownedItemIds: getOwnedItemIds(char.inventory, char.equipment),
      equippedItemIds: getEquippedItemIds(char.equipment),
      className: char.className,
      skills: this.worldCache.getSkillContent().skills,
      extraHtml: unusableNote + renderEquipCompareBlock(def, char.equipment, itemDefs),
      codexLink: true,
    });
    const disabled = canAfford && !lockNote ? '' : ' disabled';

    this.paint(`
      <div class="shop-popup shop-detail-view" role="dialog" aria-label="${escapeHtml(shop.name)}">
        ${this.headerHtml(shop.name, char.gold)}
        ${this.noticeHtml()}
        <div class="shop-detail-content">${popupContent}</div>
        <div class="shop-detail-controls">
          ${lockNote ? `<div class="shop-lock-note">🔒 ${escapeHtml(lockNote)}</div>` : ''}
          <div class="shop-qty-row"${lockNote ? ' hidden' : ''}>
            <button class="shop-qty-btn shop-qty-minus" aria-label="One fewer"${disabled}>-</button>
            <span class="shop-qty-value">${qty}</span>
            <button class="shop-qty-btn shop-qty-plus" aria-label="One more"${disabled}>+</button>
            <button class="shop-qty-btn shop-qty-all"${disabled}>Max</button>
          </div>
          <div class="shop-detail-total">${lockNote ? `Price: ${price} gold` : `Total: ${qty * price} gold`}</div>
          <div class="shop-detail-actions">
            <button class="item-popup-btn item-popup-btn-primary shop-action-confirm"${disabled}>${lockNote ? 'Locked' : canAfford ? 'Buy' : 'Not enough gold'}</button>
            <button class="item-popup-btn item-popup-btn-secondary shop-detail-back">Back</button>
          </div>
        </div>
      </div>
    `);

    const updateQty = () => {
      view.qty = qty;
      const qtyEl = this.overlay.querySelector('.shop-qty-value');
      const totalEl = this.overlay.querySelector('.shop-detail-total');
      if (qtyEl) qtyEl.textContent = String(qty);
      if (totalEl) totalEl.textContent = `Total: ${qty * price} gold`;
    };

    this.overlay.querySelector('.shop-qty-minus')?.addEventListener('click', () => {
      qty = Math.max(1, qty - 1);
      updateQty();
    });
    this.overlay.querySelector('.shop-qty-plus')?.addEventListener('click', () => {
      qty = Math.min(maxQty, qty + 1);
      updateQty();
    });
    this.overlay.querySelector('.shop-qty-all')?.addEventListener('click', () => {
      qty = maxQty;
      updateQty();
    });
    this.overlay.querySelector('.shop-action-confirm')?.addEventListener('click', () => {
      if (!canAfford || lockNote) return;
      const inventory = this.gameClient.lastState?.character?.inventory ?? char.inventory;
      const startCount = inventory[itemId] ?? 0;
      if (!this.gameClient.sendShopBuy(itemId, price)) {
        this.setNotice(OFFLINE_NOTICE);
        this.rerender();
        return;
      }
      this.pendingBuy = { itemId, name: def.name, price, qty, startCount, refused: 0, refusal: null };
      for (let i = 1; i < qty; i++) {
        this.gameClient.sendShopBuy(itemId, price);
      }
      this.view = { kind: 'grid' };
      this.rerender();
    });
    this.overlay.querySelector('.shop-detail-back')?.addEventListener('click', () => {
      this.view = { kind: 'grid' };
      this.rerender();
    });
  }

  /** Render a sell detail view inside the shop popup container. */
  private renderSellDetail(
    view: { itemId: string; qty: number },
    max: number,
    state: ServerStateMessage,
    shop: PricedShop,
  ): void {
    const char = state.character;
    const itemDefs = state.itemDefinitions ?? {};
    const def = itemDefs[view.itemId];
    if (!char || !def) return;
    const { itemId } = view;
    const seenPercent = state.sellPercent ?? 100;
    const value = itemSellValue(def, seenPercent);

    let qty = Math.min(view.qty, max);
    view.qty = qty;

    const popupContent = renderItemPopupContent(def, {
      itemDefs,
      setDefs: state.setDefinitions ?? {},
      ownedItemIds: getOwnedItemIds(char.inventory, char.equipment),
      equippedItemIds: getEquippedItemIds(char.equipment),
      className: char.className,
      skills: this.worldCache.getSkillContent().skills,
      codexLink: true,
    });

    this.paint(`
      <div class="shop-popup shop-detail-view" role="dialog" aria-label="${escapeHtml(shop.name)}">
        ${this.headerHtml(shop.name, char.gold)}
        ${this.noticeHtml()}
        <div class="shop-detail-content">${popupContent}</div>
        <div class="shop-detail-controls">
          <div class="shop-qty-row">
            <button class="shop-qty-btn shop-qty-minus" aria-label="One fewer">-</button>
            <span class="shop-qty-value">${qty}</span>
            <button class="shop-qty-btn shop-qty-plus" aria-label="One more">+</button>
            <button class="shop-qty-btn shop-qty-all">Max</button>
          </div>
          <div class="shop-detail-total">Available: ${max} · Total: ${qty * value} gold</div>
          <div class="shop-detail-actions">
            <button class="item-popup-btn item-popup-btn-primary shop-action-confirm">Sell</button>
            <button class="item-popup-btn item-popup-btn-secondary shop-detail-back">Back</button>
          </div>
        </div>
      </div>
    `);

    const updateQty = () => {
      view.qty = qty;
      const qtyEl = this.overlay.querySelector('.shop-qty-value');
      const totalEl = this.overlay.querySelector('.shop-detail-total');
      if (qtyEl) qtyEl.textContent = String(qty);
      if (totalEl) totalEl.textContent = `Available: ${max} · Total: ${qty * value} gold`;
    };

    this.overlay.querySelector('.shop-qty-minus')?.addEventListener('click', () => {
      qty = Math.max(1, qty - 1);
      updateQty();
    });
    this.overlay.querySelector('.shop-qty-plus')?.addEventListener('click', () => {
      qty = Math.min(max, qty + 1);
      updateQty();
    });
    this.overlay.querySelector('.shop-qty-all')?.addEventListener('click', () => {
      qty = max;
      updateQty();
    });
    this.overlay.querySelector('.shop-action-confirm')?.addEventListener('click', () => {
      const startCount = this.computeSellable(this.gameClient.lastState ?? state, itemId);
      if (this.gameClient.sendShopSell(itemId, qty, seenPercent)) {
        this.pendingSell = { itemId, def, qty, startCount };
      } else {
        this.setNotice(OFFLINE_NOTICE);
      }
      this.view = { kind: 'grid' };
      this.rerender();
    });
    this.overlay.querySelector('.shop-detail-back')?.addEventListener('click', () => {
      this.view = { kind: 'grid' };
      this.rerender();
    });
  }
}
