import type { ItemDefinition, MarketRules } from '@idle-party-rpg/shared';
import { DEFAULT_MARKET_QUERY, marketFee, marketLowestPrice, marketPriceProblem } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { confirmNoteHtml } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { priceEach } from './marketText';

const ANSWER_TIMEOUT_MS = 8000;

export interface MarketSale {
  itemId: string;
  def: ItemDefinition;
  max: number;
  warning: string | null;
  rules: MarketRules;
}

function wholeNumber(input: HTMLInputElement): number {
  const typed = input.value.trim();
  return /^\d+$/.test(typed) ? Number(typed) : 0;
}

/** Asks for an amount and a price and lists it. `onListed` gets what to tell the player. */
export function openMarketSellForm(gameClient: GameClient, { itemId, def, max, warning, rules }: MarketSale, onListed: (doneText: string) => void): void {
  let { feePercent, hours } = rules;
  const title = `Sell ${def.name}`;
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `
    <div class="confirm-dialog guild-form market-sell" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><form novalidate>
      <div class="confirm-title">${escapeHtml(title)}</div>
      <div class="guild-form-field"${max > 1 ? '' : ' hidden'}>
        <label class="guild-form-label" for="market-sell-quantity">How many, up to ${max}</label>
        <div class="guild-bank-amount">
          <input class="social-search" type="text" inputmode="numeric" pattern="[0-9]*" id="market-sell-quantity" name="quantity" autocomplete="off" value="1" />
          <button type="button" class="social-action-btn guild-bank-max">All</button>
        </div>
      </div>
      <label class="guild-form-field">
        <span class="guild-form-label">Price in gold${max > 1 ? ' for all of it' : ''}</span>
        <input class="social-search" type="text" inputmode="numeric" pattern="[0-9]*" name="price" autocomplete="off" />
      </label>
      <div class="market-sell-facts">
        <div class="market-sell-lowest">Looking up what others ask…</div>
        <div class="market-sell-payout" role="status"></div>
      </div>
      ${confirmNoteHtml(warning ? { text: `${warning}. Once someone buys it, you can't get it back.`, danger: true } : null)}
      <div class="confirm-note guild-form-error" data-danger="1" role="alert" hidden></div>
      <div class="confirm-actions">
        <button type="button" class="pixel-btn confirm-cancel">Cancel</button>
        <button type="submit" class="pixel-btn confirm-ok">List it</button>
      </div>
    </form></div>`;
  const part = <T extends HTMLElement = HTMLElement>(selector: string): T => overlay.querySelector<T>(selector)!;
  const quantityInput = part<HTMLInputElement>('[name="quantity"]');
  const priceInput = part<HTMLInputElement>('[name="price"]');
  const error = part('.guild-form-error');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let doneText = '';

  const showPayout = (): void => {
    const quantity = wholeNumber(quantityInput);
    const price = wholeNumber(priceInput);
    const inTime = `Listed for ${hours === 1 ? '1 hour' : `${hours} hours`}.`;
    const isReady = quantity >= 1 && quantity <= max && !marketPriceProblem(def, quantity, price);
    part('.market-sell-payout').textContent = isReady
      ? `${quantity > 1 ? `${priceEach({ price, quantity })} each. ` : ''}You get ${(price - marketFee(price, feePercent)).toLocaleString('en-US')} gold${feePercent > 0 ? ` after the ${feePercent}% fee` : ''}. ${inTime}`
      : quantity >= 1 && quantity <= max ? `Ask for at least ${marketLowestPrice(def, quantity).toLocaleString('en-US')} gold. ${inTime}` : inTime;
  };
  const fail = (text: string): void => {
    clearTimeout(timer);
    timer = undefined;
    part<HTMLButtonElement>('.confirm-ok').disabled = false;
    error.textContent = text;
    error.hidden = text === '';
  };

  const lowestQuery = { ...DEFAULT_MARKET_QUERY, itemId };
  const unsubscribes = [
    gameClient.onMarketPage(({ view, query, listings, rules: inForce }) => {
      ({ feePercent, hours } = inForce);
      showPayout();
      if (view !== 'browse' || query.itemId !== itemId) return;
      const cheapest = listings.find(listing => !listing.mine) ?? listings[0];
      part('.market-sell-lowest').textContent = cheapest
        ? `Lowest on the Market now: ${priceEach(cheapest)} each${cheapest.mine ? ', and it is yours' : ''}.`
        : 'Nobody else is selling this right now.';
    }),
    gameClient.onMarketResult(({ action, ok, message }) => {
      if (action !== 'list' || !timer) return;
      if (!ok) {
        gameClient.sendRequestMarket('browse', lowestQuery);
        return fail(message ?? 'That didn\'t work.');
      }
      close();
      onListed([doneText, message].filter(Boolean).join(' '));
    }),
    gameClient.onServerError((message, code) => {
      if (timer && (code === 'rate_limited' || code === 'invalid_message' || code === 'view_only')) fail(message);
    }),
  ];
  const close = (): void => {
    clearTimeout(timer);
    for (const unsubscribe of unsubscribes) unsubscribe();
    release(overlay);
    overlay.remove();
  };

  overlay.addEventListener('click', e => e.stopPropagation());
  overlay.addEventListener('input', () => {
    if (!timer) fail('');
    showPayout();
  });
  part('.guild-bank-max').addEventListener('click', () => {
    quantityInput.value = String(max);
    showPayout();
  });
  part('.confirm-cancel').addEventListener('click', close);
  part('form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (timer) return;
    const quantity = wholeNumber(quantityInput);
    const price = wholeNumber(priceInput);
    if (quantity < 1 || quantity > max) return fail(`Type an amount from 1 to ${max}.`);
    const problem = marketPriceProblem(def, quantity, price);
    if (problem) return fail(problem);
    if (!gameClient.sendMarketList(itemId, quantity, price, { feePercent, hours })) return fail(OFFLINE_NOTICE);
    fail('');
    doneText = `${def.name}${quantity > 1 ? ` x${quantity}` : ''} is on the Market for ${price.toLocaleString('en-US')} gold.`;
    part<HTMLButtonElement>('.confirm-ok').disabled = true;
    timer = setTimeout(() => fail('The Market didn\'t answer. Look under My listings before you try again.'), ANSWER_TIMEOUT_MS);
  });

  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'market_sell' });
  showPayout();
  (max > 1 ? quantityInput : priceInput).focus({ preventScroll: true });
  if (max > 1) quantityInput.select();
  if (!gameClient.sendRequestMarket('browse', lowestQuery)) part('.market-sell-lowest').textContent = '';
}
