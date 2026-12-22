import { randomUUID } from 'crypto';
import type { TradeState, TradeOffer, TradeOfferItem } from '@idle-party-rpg/shared';
import { MAX_GOLD, MAX_STACK, isWholeItemCount } from '@idle-party-rpg/shared';

/**
 * TradeSystem manages asynchronous peer-to-peer item trades.
 *
 * Trade lifecycle:
 *   pending   — initiator proposed items; waiting for target to counter
 *   countered — target locked in their items; waiting for initiator to confirm
 *   confirmed — initiator confirmed; caller executes the atomic item swap
 *   cancelled — either player cancelled
 *
 * Rules:
 *   - Each player offers unequipped inventory items (with quantities), gold, or both
 *   - Items stay with their owner until the swap; the gold is already out of the purse. PlayerManager moves it.
 *   - Players can have MULTIPLE active proposed trades (one per partner pair)
 *   - Blocked users cannot trade with each other
 *   - Trades persist across server restarts and movement (asynchronous)
 *   - Trades are NOT cancelled on disconnect
 *
 * `lastUpdatedBy` tracks who took the most recent action — the OTHER player
 * needs to act next. Used by clients to surface "needs my attention" state.
 *
 * Every trade carries a `nonce` that is regenerated on propose and on every
 * counter. `confirmTrade` requires the caller to echo the current nonce, which
 * makes a confirmation bind to the exact offer the player saw: a captured
 * `confirm_trade` frame cannot be replayed, and a partner cannot swap their
 * offer out from under a confirmation that is already in flight.
 *
 * This class is pure stateful logic — no WebSocket sends, no file I/O.
 * PlayerManager wires everything together; TradeStore handles persistence.
 */

export type ConfirmTradeFailure = { success: false; reason: string; affectedPlayer: 'initiator' | 'target' };

/**
 * Returned by `confirmTrade` when the supplied nonce is missing or stale — the
 * offer changed (or the frame is a replay) since the player last saw the trade.
 */
export const TRADE_NONCE_MISMATCH = 'This trade changed — review the updated offer before confirming';

export const INVALID_TRADE_ITEMS = 'Invalid trade items';

/** Returned by `confirmTrade` when a stored offer no longer passes `parseOfferItems`; the trade is cancelled. */
export const TRADE_NO_LONGER_VALID = 'This trade is no longer valid';

/**
 * An offer as whole-number lines, one per item (repeated items are summed).
 * Null when it is empty, any line is malformed, or a summed line is above MAX_STACK.
 */
export function parseOfferItems(raw: unknown): TradeOfferItem[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const merged = new Map<string, number>();
  for (const line of raw) {
    if (typeof line !== 'object' || line === null) return null;
    const { itemId, quantity } = line as Record<string, unknown>;
    if (typeof itemId !== 'string' || itemId === '' || !isWholeItemCount(quantity)) return null;
    merged.set(itemId, (merged.get(itemId) ?? 0) + quantity);
  }
  const items: TradeOfferItem[] = [];
  for (const [itemId, quantity] of merged) {
    if (quantity > MAX_STACK) return null;
    items.push({ itemId, quantity });
  }
  return items;
}

/** Offered gold as a whole amount, 0 for none; null when it is not one. */
export function parseOfferGold(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === 0) return 0;
  return isWholeItemCount(raw) && raw <= MAX_GOLD ? raw : null;
}

export interface ParsedOffer {
  items: TradeOfferItem[];
  gold: number;
}

/** Items, gold or both. Null when it holds neither, or either is malformed. */
export function parseOffer(rawItems: unknown, rawGold: unknown): ParsedOffer | null {
  const gold = parseOfferGold(rawGold);
  if (gold === null) return null;
  if (gold > 0 && Array.isArray(rawItems) && rawItems.length === 0) return { items: [], gold };
  const items = parseOfferItems(rawItems);
  return items && { items, gold };
}

export function hasTradeGold(trade: TradeState): boolean {
  return !!trade.initiator.gold || !!trade.target?.gold;
}

function toOffer(username: string, { items, gold }: ParsedOffer): TradeOffer {
  return { username, items, ...(gold > 0 ? { gold } : {}) };
}

function isMade(offer: TradeOffer | null): boolean {
  return !!offer && (offer.items.length > 0 || !!offer.gold);
}

export interface TradeInventory {
  removeFromInventory(itemId: string, quantity: number): boolean;
  addToInventory(itemId: string, quantity: number): boolean;
}

export type TradeSwapFailure = 'item_missing' | 'inventory_full';

/** Hand each offer to the other side. On any refusal every step already taken is undone, newest first. */
export function swapTradeItems(
  initiator: TradeInventory,
  initiatorItems: readonly TradeOfferItem[],
  target: TradeInventory,
  targetItems: readonly TradeOfferItem[],
): TradeSwapFailure | null {
  const undo: (() => void)[] = [];
  const rollback = () => {
    for (const step of undo.reverse()) step();
  };
  const take = (from: TradeInventory, items: readonly TradeOfferItem[]): boolean => {
    for (const { itemId, quantity } of items) {
      if (!from.removeFromInventory(itemId, quantity)) return false;
      undo.push(() => from.addToInventory(itemId, quantity));
    }
    return true;
  };
  const give = (to: TradeInventory, items: readonly TradeOfferItem[]): boolean => {
    for (const { itemId, quantity } of items) {
      if (!to.addToInventory(itemId, quantity)) return false;
      undo.push(() => to.removeFromInventory(itemId, quantity));
    }
    return true;
  };

  if (!take(initiator, initiatorItems) || !take(target, targetItems)) {
    rollback();
    return 'item_missing';
  }
  if (!give(target, initiatorItems) || !give(initiator, targetItems)) {
    rollback();
    return 'inventory_full';
  }
  return null;
}

export class TradeSystem {
  /** All active trades by trade ID. */
  private trades = new Map<string, TradeState>();

  /** Quick lookup: username → set of trade IDs the player participates in. */
  private playerTrades = new Map<string, Set<string>>();

  /** Restore trades from persisted data (called at startup). Returns the gold held by those it had to drop. */
  restoreFromSaveData(saved: TradeState[]): { username: string; gold: number }[] {
    const dropped: { username: string; gold: number }[] = [];
    this.trades.clear();
    this.playerTrades.clear();
    for (const trade of saved) {
      // Only restore unfinished trades
      if (trade.status === 'cancelled' || trade.status === 'confirmed') continue;
      const initiatorOffer = storedOffer(trade.initiator);
      const targetOffer = trade.target ? storedOffer(trade.target) : null;
      if (!initiatorOffer || (trade.target && !targetOffer)) {
        console.warn(`[TradeSystem] Dropped saved trade ${trade.id}: invalid offer`);
        for (const side of [trade.initiator, trade.target]) {
          const gold = parseOfferGold(side?.gold);
          if (gold && typeof side?.username === 'string') dropped.push({ username: side.username, gold });
        }
        continue;
      }
      trade.initiator = initiatorOffer;
      trade.target = targetOffer;
      // Trades persisted before nonces existed have none — mint one so they stay
      // confirmable. Clients pick it up from the next state push.
      if (!trade.nonce) trade.nonce = TradeSystem.generateNonce();
      this.trades.set(trade.id, trade);
      this.indexParticipants(trade);
    }
    return dropped;
  }

  /** Moves a player's trades to their new name. */
  rename(oldUsername: string, newUsername: string): void {
    for (const trade of this.getPlayerTrades(oldUsername)) {
      for (const side of [trade.initiator, trade.target]) {
        if (side?.username === oldUsername) side.username = newUsername;
      }
      if (trade.lastUpdatedBy === oldUsername) trade.lastUpdatedBy = newUsername;
      this.deindexUser(oldUsername, trade.id);
      this.indexUser(newUsername, trade.id);
    }
  }

  /** Snapshot all active trades for persistence. */
  getAllTrades(): TradeState[] {
    return Array.from(this.trades.values());
  }

  private indexParticipants(trade: TradeState): void {
    const participants = [trade.initiator.username];
    if (trade.target?.username) participants.push(trade.target.username);
    // For pending trades with no target offer yet, the target is implicit by the
    // initiator's intended counterparty — we still need to index them so the target
    // can find this trade. Callers populate the second participant via setTarget.
    for (const u of participants) {
      let set = this.playerTrades.get(u);
      if (!set) {
        set = new Set();
        this.playerTrades.set(u, set);
      }
      set.add(trade.id);
    }
  }

  private indexUser(username: string, tradeId: string): void {
    let set = this.playerTrades.get(username);
    if (!set) {
      set = new Set();
      this.playerTrades.set(username, set);
    }
    set.add(tradeId);
  }

  private deindexUser(username: string, tradeId: string): void {
    const set = this.playerTrades.get(username);
    if (!set) return;
    set.delete(tradeId);
    if (set.size === 0) this.playerTrades.delete(username);
  }

  /** Trade IDs the user participates in. */
  private getTradeIdsFor(username: string): Set<string> {
    return this.playerTrades.get(username) ?? new Set();
  }

  /** All active trades involving the given user. */
  getPlayerTrades(username: string): TradeState[] {
    const ids = this.getTradeIdsFor(username);
    const result: TradeState[] = [];
    for (const id of ids) {
      const t = this.trades.get(id);
      if (t) result.push(t);
    }
    return result;
  }

  getTrade(tradeId: string): TradeState | null {
    return this.trades.get(tradeId) ?? null;
  }

  /**
   * Find an existing active trade between two players (in either direction).
   * Used to enforce the "one trade per pair" rule.
   */
  findTradeBetween(a: string, b: string): TradeState | null {
    for (const id of this.getTradeIdsFor(a)) {
      const t = this.trades.get(id);
      if (!t) continue;
      const other = t.initiator.username === a
        ? t.target?.username
        : t.initiator.username;
      if (other === b) return t;
    }
    return null;
  }

  /**
   * Propose a trade. Returns the new TradeState or an error string.
   *
   * `targetUsername` is stored as the initial `target.username` (with empty items)
   * so the target appears in the trade record before they counter.
   */
  proposeTrade(
    initiatorUsername: string,
    targetUsername: string,
    items: TradeOfferItem[],
    hasItemInInventory: (u: string, itemId: string, quantity: number) => boolean,
    isBlocked: (a: string, b: string) => boolean,
    gold = 0,
  ): TradeState | string {
    const offer = parseOffer(items, gold);
    if (!offer) return INVALID_TRADE_ITEMS;
    if (initiatorUsername === targetUsername) return 'Cannot trade with yourself';
    if (isBlocked(initiatorUsername, targetUsername)) return 'Cannot trade with a blocked user';
    if (this.findTradeBetween(initiatorUsername, targetUsername)) {
      return 'You already have a pending trade with that player';
    }

    for (const { itemId, quantity } of offer.items) {
      if (!hasItemInInventory(initiatorUsername, itemId, quantity)) {
        return 'Item not found in your inventory';
      }
    }

    const id = `trade_${randomUUID()}`;
    const trade: TradeState = {
      id,
      status: 'pending',
      initiator: toOffer(initiatorUsername, offer),
      // Target slot is created upfront with the intended counterparty so they can find it.
      target: { username: targetUsername, items: [] },
      timestamp: Date.now(),
      lastUpdatedBy: initiatorUsername,
      nonce: TradeSystem.generateNonce(),
    };

    this.trades.set(id, trade);
    this.indexUser(initiatorUsername, id);
    this.indexUser(targetUsername, id);

    return trade;
  }

  /**
   * Counter a trade. Either player can update their offer at any time
   * before confirmation. Status stays 'pending' if either offer is empty;
   * becomes 'countered' once both players have offered something.
   */
  counterTrade(
    tradeId: string,
    actingUsername: string,
    items: TradeOfferItem[],
    hasItemInInventory: (u: string, itemId: string, quantity: number) => boolean,
    gold = 0,
  ): TradeState | string {
    const offer = parseOffer(items, gold);
    if (!offer) return INVALID_TRADE_ITEMS;
    const trade = this.trades.get(tradeId);
    if (!trade) return 'Trade not found';
    if (trade.status === 'cancelled' || trade.status === 'confirmed') return 'Trade is no longer active';

    const isInitiator = trade.initiator.username === actingUsername;
    const isTarget = trade.target?.username === actingUsername;
    if (!isInitiator && !isTarget) return 'Not your trade';

    for (const { itemId, quantity } of offer.items) {
      if (!hasItemInInventory(actingUsername, itemId, quantity)) {
        return 'Item not found in your inventory';
      }
    }

    if (isInitiator) {
      trade.initiator = toOffer(actingUsername, offer);
    } else if (trade.target) {
      trade.target = toOffer(actingUsername, offer);
    }

    // Status: 'countered' once both have offered; otherwise 'pending'
    trade.status = isMade(trade.initiator) && isMade(trade.target) ? 'countered' : 'pending';
    trade.lastUpdatedBy = actingUsername;
    trade.timestamp = Date.now();
    // Rotate the nonce: any confirm the partner already sent for the previous
    // offer is now stale and will be rejected.
    trade.nonce = TradeSystem.generateNonce();

    return trade;
  }

  /**
   * Confirm a trade. Either player can confirm — but only if the OTHER player
   * was the last to update. Re-validates inventory + stack capacity.
   *
   * `nonce` must equal the trade's current nonce, which rotates on every offer
   * change. That binds the confirmation to the exact offer the confirming player
   * was looking at: a replayed `confirm_trade` frame carries a spent nonce, and a
   * partner who counters while a confirm is in flight invalidates it rather than
   * having the stale confirm accept their new offer.
   *
   * Returns:
   *   - `{ trade, initiatorOffer, targetOffer }` on success — caller executes the atomic swap.
   *     The trade is removed from the system before returning.
   *   - `ConfirmTradeFailure` if either player's inventory cannot accept incoming items
   *     → trade is left in `countered` state.
   *   - `string` for other validation errors.
   */
  confirmTrade(
    tradeId: string,
    actingUsername: string,
    nonce: string,
    hasItemInInventory: (u: string, itemId: string, quantity: number) => boolean,
    getInventoryCount: (u: string, itemId: string) => number,
    getGoldRoom: (u: string) => number = () => Infinity,
  ): { trade: TradeState; initiatorOffer: TradeOffer; targetOffer: TradeOffer } | ConfirmTradeFailure | string {
    const trade = this.trades.get(tradeId);
    if (!trade) return 'Trade not found';
    if (trade.status !== 'countered') return 'Both players must offer something before confirming';
    if (!trade.target) return 'Trade has no target offer';

    const isInitiator = trade.initiator.username === actingUsername;
    const isTarget = trade.target.username === actingUsername;
    if (!isInitiator && !isTarget) return 'Not your trade';

    const initiatorParsed = parseOffer(trade.initiator.items, trade.initiator.gold);
    const targetParsed = parseOffer(trade.target.items, trade.target.gold);
    if (!initiatorParsed || !targetParsed) {
      this.cancelTrade(tradeId, actingUsername, TRADE_NO_LONGER_VALID);
      return TRADE_NO_LONGER_VALID;
    }

    // Checked after participation so a non-participant can't probe nonces.
    if (typeof nonce !== 'string' || nonce !== trade.nonce) {
      return TRADE_NONCE_MISMATCH;
    }

    if (trade.lastUpdatedBy === actingUsername) {
      return 'Waiting for the other player to confirm';
    }

    for (const { itemId, quantity } of initiatorParsed.items) {
      if (!hasItemInInventory(trade.initiator.username, itemId, quantity)) {
        return 'An offered item is no longer in inventory';
      }
    }
    for (const { itemId, quantity } of targetParsed.items) {
      if (!hasItemInInventory(trade.target.username, itemId, quantity)) {
        return 'An offered item is no longer in inventory';
      }
    }

    const initiatorOffer = toOffer(trade.initiator.username, initiatorParsed);
    const targetOffer = toOffer(trade.target.username, targetParsed);

    const checkStackCapacity = (
      receiver: string,
      receiving: TradeOfferItem[],
      sending: TradeOfferItem[],
      affectedPlayer: 'initiator' | 'target',
    ): ConfirmTradeFailure | null => {
      const sendMap = new Map<string, number>();
      for (const { itemId, quantity } of sending) {
        sendMap.set(itemId, (sendMap.get(itemId) ?? 0) + quantity);
      }
      for (const { itemId, quantity } of receiving) {
        const netGain = quantity - (sendMap.get(itemId) ?? 0);
        if (netGain > 0) {
          if (getInventoryCount(receiver, itemId) + netGain > MAX_STACK) {
            return { success: false, reason: 'inventory_full', affectedPlayer };
          }
        }
      }
      return null;
    };

    const initiatorFail = checkStackCapacity(
      trade.initiator.username, targetOffer.items, initiatorOffer.items, 'initiator',
    );
    if (initiatorFail) return initiatorFail;

    const targetFail = checkStackCapacity(
      targetOffer.username, initiatorOffer.items, targetOffer.items, 'target',
    );
    if (targetFail) return targetFail;

    if ((targetOffer.gold ?? 0) > getGoldRoom(initiatorOffer.username)) return { success: false, reason: 'purse_full', affectedPlayer: 'initiator' };
    if ((initiatorOffer.gold ?? 0) > getGoldRoom(targetOffer.username)) return { success: false, reason: 'purse_full', affectedPlayer: 'target' };

    trade.status = 'confirmed';
    this.cleanupTrade(tradeId);

    return { trade, initiatorOffer, targetOffer };
  }

  /**
   * Cancel a trade. Either participant can cancel.
   * Returns the cancelled TradeState, or null if no such trade or actor not a participant.
   */
  cancelTrade(tradeId: string, actingUsername: string, reason?: string): TradeState | null {
    const trade = this.trades.get(tradeId);
    if (!trade) return null;
    const isParticipant = trade.initiator.username === actingUsername
      || trade.target?.username === actingUsername;
    if (!isParticipant) return null;

    trade.status = 'cancelled';
    if (reason) trade.cancelReason = reason;
    this.cleanupTrade(tradeId);
    return trade;
  }

  /** Cancel ALL trades a player participates in (e.g. on suspension). */
  cancelAllForPlayer(username: string, reason?: string): TradeState[] {
    const cancelled: TradeState[] = [];
    const ids = Array.from(this.getTradeIdsFor(username));
    for (const id of ids) {
      const t = this.cancelTrade(id, username, reason);
      if (t) cancelled.push(t);
    }
    return cancelled;
  }

  /** Get the other participant of this trade. */
  getTradePartner(tradeId: string, username: string): string | null {
    const trade = this.trades.get(tradeId);
    if (!trade) return null;
    if (trade.initiator.username === username) return trade.target?.username ?? null;
    if (trade.target?.username === username) return trade.initiator.username;
    return null;
  }

  /** Fresh confirmation token. Rotated on every change to a trade's offers. */
  private static generateNonce(): string {
    return randomUUID();
  }

  private cleanupTrade(tradeId: string): void {
    const trade = this.trades.get(tradeId);
    if (trade) {
      this.deindexUser(trade.initiator.username, tradeId);
      if (trade.target) this.deindexUser(trade.target.username, tradeId);
    }
    this.trades.delete(tradeId);
  }
}

/** A saved side of a trade; the target's side stays empty until they counter. */
function storedOffer(raw: TradeOffer | undefined): TradeOffer | null {
  if (!raw) return null;
  const empty = Array.isArray(raw.items) && raw.items.length === 0 && parseOfferGold(raw.gold) === 0;
  const offer = empty ? { items: [], gold: 0 } : parseOffer(raw.items, raw.gold);
  return offer && toOffer(raw.username, offer);
}
