import { MARKET_STAFF_SORTS } from '@idle-party-rpg/shared';
import type { MarketListing, MarketSale, MarketStaffSort, MarketStaffView } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { openPlayerInspector } from '../components/PlayerInspector';
import { keepFocus } from '../keepFocus';

const STALE_AFTER_MS = 5_000;
const SEARCH_WAIT_MS = 300;

/** What players sell to each other, with the names only staff see. */
export class MarketTab implements Tab {
  private view: MarketStaffView | null = null;
  private search = '';
  private sort: MarketStaffSort = 'newest';
  private triedAt = 0;
  private error = '';
  private notice = '';
  private busy = false;
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  render(container: HTMLElement, ctx: AdminContext): void {
    keepFocus(container, () => this.draw(container, ctx));
    if (Date.now() - this.triedAt > STALE_AFTER_MS && !this.busy) void this.refresh(ctx);
  }

  cleanup(): void {
    clearTimeout(this.timer);
  }

  private draw(container: HTMLElement, ctx: AdminContext): void {
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Market</h2><button class="admin-btn admin-btn-sm" id="market-refresh">Refresh</button></div>
        <p class="admin-page-subtitle">What players sell to each other. Players never see these names. The fee, the time and the number of lots are under Game Rules, Economy.</p>
        ${this.notice ? `<p class="admin-muted" role="status">${escapeHtml(this.notice)}</p>` : ''}
        ${this.error ? `<p class="admin-error" role="alert">${escapeHtml(this.error)}</p>` : ''}
        <div class="admin-filter-bar">
          <label class="admin-inline-field">Search <input type="search" id="market-search" placeholder="Player or item" autocomplete="off" value="${escapeHtml(this.search)}"></label>
          <label class="admin-inline-field">Order <select id="market-sort">${Object.entries(MARKET_STAFF_SORTS).map(([id, label]) => `<option value="${id}"${id === this.sort ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        </div>
        ${this.view ? marketTablesHtml(this.view, Date.now(), this.busy) : this.error ? '' : '<p class="admin-muted">Loading...</p>'}
      </div>`;
    container.querySelector('#market-refresh')!.addEventListener('click', () => void this.refresh(ctx));
    container.querySelector<HTMLInputElement>('#market-search')!.addEventListener('input', (e) => {
      this.search = (e.target as HTMLInputElement).value;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.refresh(ctx), SEARCH_WAIT_MS);
    });
    container.querySelector<HTMLSelectElement>('#market-sort')!.addEventListener('change', (e) => {
      this.sort = (e.target as HTMLSelectElement).value as MarketStaffSort;
      void this.refresh(ctx);
    });
    container.querySelectorAll<HTMLButtonElement>('[data-inspect]').forEach(btn => {
      btn.addEventListener('click', () => void openPlayerInspector(btn.dataset.inspect!));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-return]').forEach(btn => {
      btn.addEventListener('click', () => void this.takeDown(btn.dataset.return!, ctx));
    });
  }

  private async takeDown(id: string, ctx: AdminContext): Promise<void> {
    const lot = this.view?.listings.find(listing => listing.id === id);
    if (!lot || this.busy) return;
    const what = `${itemName(this.view!, lot.itemId)} x${lot.quantity}`;
    if (!confirm(`Take ${what} off the Market and give it back to ${lot.seller}? They will be told that the game staff did it.`)) return;
    this.busy = true;
    this.notice = '';
    ctx.rerenderTab();
    let failed = '';
    try {
      await postAdmin(`/api/admin/market/${encodeURIComponent(id)}/return`, {});
      this.notice = `${what} went back to ${lot.seller}.`;
    } catch (err) {
      failed = err instanceof Error ? err.message : 'That didn\'t work.';
    }
    this.busy = false;
    await this.refresh(ctx, failed);
  }

  private async refresh(ctx: AdminContext, problem = ''): Promise<void> {
    clearTimeout(this.timer);
    const asked = ++this.asked;
    this.triedAt = Date.now();
    let { view } = this;
    let error = problem;
    try {
      view = await fetchAdmin<MarketStaffView>(`/api/admin/market?${new URLSearchParams({ search: this.search, sort: this.sort })}`);
    } catch (err) {
      error ||= err instanceof Error ? err.message : 'The Market could not be loaded.';
    }
    if (asked !== this.asked) return;
    this.view = view;
    this.error = error;
    if (document.getElementById('market-refresh')) ctx.rerenderTab();
  }
}

function itemName({ items }: MarketStaffView, itemId: string): string {
  return items[itemId]?.name ?? `${itemId} (gone)`;
}

/** What the lot sells for at full value, and how far above that its price is. */
function valueText({ items }: MarketStaffView, { itemId, quantity, price }: Pick<MarketListing, 'itemId' | 'quantity' | 'price'>): string {
  const value = (items[itemId]?.value ?? 0) * quantity;
  if (value < 1) return '-';
  const times = price / value;
  return `${value.toLocaleString('en-US')}g${times >= 2 ? ` (price is ${Math.floor(times).toLocaleString('en-US')} times that)` : ''}`;
}

function playerHtml(username: string): string {
  return `<button class="admin-btn admin-btn-sm" data-inspect="${escapeHtml(username)}" title="Inspect">${escapeHtml(username)}</button>`;
}

function tableHtml(title: string, found: number, heads: readonly string[], rows: readonly string[], none: string): string {
  const some = found > rows.length ? `, the first ${rows.length} shown` : '';
  return `<div class="admin-page-section">
    <h3>${title} (${found.toLocaleString('en-US')}${some})</h3>
    ${rows.length === 0 ? `<p class="admin-muted">${none}</p>` : `<div class="admin-table-wrap"><table class="admin-table">
      <thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody>
    </table></div>`}
  </div>`;
}

export function marketTablesHtml(view: MarketStaffView, now: number, busy = false): string {
  const cells = (lot: MarketListing | MarketSale): string => `<td>${escapeHtml(itemName(view, lot.itemId))} x${lot.quantity}</td><td>${lot.price.toLocaleString('en-US')}g</td><td>${valueText(view, lot)}</td>`;
  const lots = view.listings.map(lot => `<tr>${cells(lot)}
    <td>${playerHtml(lot.seller)}</td><td>${new Date(lot.listedAt).toLocaleString()}</td><td>${lot.expiresAt <= now ? 'Ended' : new Date(lot.expiresAt).toLocaleString()}</td>
    <td><button class="admin-btn admin-btn-sm admin-btn-danger" data-return="${escapeHtml(lot.id)}" aria-label="${escapeHtml(`Give back ${itemName(view, lot.itemId)} to ${lot.seller}`)}"${busy ? ' disabled' : ''}>Give back</button></td></tr>`);
  const sales = view.sales.map(sale => `<tr>${cells(sale)}
    <td>${sale.fee.toLocaleString('en-US')}g</td><td>${playerHtml(sale.seller)}</td><td>${playerHtml(sale.buyer)}</td><td>${new Date(sale.at).toLocaleString()}</td></tr>`);
  return tableHtml('For sale', view.listingsFound, ['Item', 'Price', 'Full value', 'Seller', 'Listed', 'Ends', 'Actions'], lots, 'Nothing is for sale that fits.')
    + tableHtml('Sold in the last 30 days', view.salesFound, ['Item', 'Price', 'Full value', 'Fee', 'Seller', 'Buyer', 'When'], sales, 'No sales that fit.');
}
