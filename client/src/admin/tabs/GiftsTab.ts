import { MAX_GIFT_MESSAGE, MAX_STACK, MAX_STAFF_GIFT_GOLD, STAFF_SENDER_NAME } from '@idle-party-rpg/shared';
import type { GiftBatchView, GiftPreview, MailboxContents, StaffToolOptions } from '@idle-party-rpg/shared';
import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { FORM_CHANGED, audienceFieldsHtml, emptyAudienceForm, playerCount, recipientsHtml, toAudience, wireAudienceFields } from '../components/AudiencePicker';

const STALE_AFTER_MS = 5_000;

const emptyGiftForm = () => ({ itemSearch: '', itemId: '', quantity: '1', gold: '', message: '' });

/** Super admins only. The server holds the previewed send, so what was shown is what goes out. */
export class GiftsTab implements Tab {
  private options: StaffToolOptions = { guilds: [], zones: [], items: [] };
  private history: GiftBatchView[] = [];
  private loadedAt = 0;
  private error = '';
  private notice = '';
  private audience = emptyAudienceForm();
  private gift = emptyGiftForm();
  private preview: GiftPreview | null = null;
  private busy = false;

  render(container: HTMLElement, ctx: AdminContext): void {
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header"><h2>Gifts</h2><button class="admin-btn admin-btn-sm" id="gifts-refresh">Refresh</button></div>
        <p class="admin-page-subtitle">Sends an item or gold to players' mailboxes from "${STAFF_SENDER_NAME}". A gift can't be taken back.</p>
        ${this.notice ? `<p class="admin-muted" role="status">${escapeHtml(this.notice)}</p>` : ''}
        ${this.error ? `<p class="admin-error" role="alert">${escapeHtml(this.error)}</p>` : ''}
        ${this.contentsHtml()}
        ${audienceFieldsHtml(this.audience, this.options)}
        <button class="admin-btn admin-btn-primary" id="gift-preview-btn"${this.busy ? ' disabled' : ''}>Preview</button>
        <div id="gift-preview">${this.preview ? giftPreviewHtml(this.preview, this.busy) : ''}</div>
        <div class="admin-page-section">
          <h3>Sent gifts</h3>
          ${giftHistoryHtml(this.history, this.loadedAt > 0)}
        </div>
      </div>`;
    this.wire(container, ctx);
    if (Date.now() - this.loadedAt > STALE_AFTER_MS && !this.busy) void this.refresh(ctx);
  }

  private contentsHtml(): string {
    const { itemSearch, quantity, gold, message } = this.gift;
    return `<fieldset class="admin-form-fieldset">
      <legend>What to send</legend>
      <div class="admin-form-grid">
        <label>Find an item<input type="search" id="gift-item-search" value="${escapeHtml(itemSearch)}" placeholder="Item name"></label>
        <label>Item<select id="gift-item">${this.itemOptionsHtml()}</select></label>
        <label>Quantity<input type="number" id="gift-quantity" min="1" max="${MAX_STACK}" step="1" value="${escapeHtml(quantity)}"></label>
        <label>Gold<input type="number" id="gift-gold" min="1" max="${MAX_STAFF_GIFT_GOLD}" step="1" value="${escapeHtml(gold)}" placeholder="None"></label>
      </div>
      <label class="admin-form-fullrow">Message (optional)
        <input type="text" id="gift-message" maxlength="${MAX_GIFT_MESSAGE}" value="${escapeHtml(message)}"></label>
    </fieldset>`;
  }

  private itemOptionsHtml(): string {
    const search = this.gift.itemSearch.trim().toLowerCase();
    const shown = this.options.items.filter(item => item.id === this.gift.itemId || item.name.toLowerCase().includes(search));
    return `<option value="">No item</option>${shown.map(item => `
      <option value="${escapeHtml(item.id)}"${item.id === this.gift.itemId ? ' selected' : ''}>${escapeHtml(item.name)} (${escapeHtml(item.rarity)})</option>`).join('')}`;
  }

  private wire(container: HTMLElement, ctx: AdminContext): void {
    const edited = () => {
      this.preview = null;
      container.querySelector('#gift-preview')!.innerHTML = '';
    };
    const field = (id: string, apply: (value: string) => void) => container.querySelector<HTMLInputElement | HTMLSelectElement>(id)!
      .addEventListener('input', e => { apply((e.target as HTMLInputElement).value); edited(); });
    container.querySelector<HTMLInputElement>('#gift-item-search')!.addEventListener('input', e => {
      this.gift.itemSearch = (e.target as HTMLInputElement).value;
      container.querySelector('#gift-item')!.innerHTML = this.itemOptionsHtml();
    });
    field('#gift-item', value => { this.gift.itemId = value; });
    field('#gift-quantity', value => { this.gift.quantity = value; });
    field('#gift-gold', value => { this.gift.gold = value; });
    field('#gift-message', value => { this.gift.message = value; });
    wireAudienceFields(container, this.audience, edited, () => { edited(); ctx.rerenderTab(); });

    container.querySelector('#gifts-refresh')!.addEventListener('click', () => void this.refresh(ctx));
    container.querySelector('#gift-preview-btn')!.addEventListener('click', () => void this.run(ctx, async () => {
      const asked = this.request();
      const preview = await postAdmin<GiftPreview>('/api/admin/gifts/preview', asked);
      if (JSON.stringify(this.request()) !== JSON.stringify(asked)) throw new Error(FORM_CHANGED);
      this.preview = preview;
    }));
    const typed = container.querySelector<HTMLInputElement>('#gift-confirmation');
    const send = container.querySelector<HTMLButtonElement>('#gift-send-btn');
    typed?.addEventListener('input', () => { send!.disabled = typed.value !== this.preview?.confirmation; });
    send?.addEventListener('click', () => void this.send(typed?.value, ctx));
    container.querySelectorAll<HTMLButtonElement>('[data-continue]').forEach(btn => btn.addEventListener('click', () => {
      if (!confirm('Send this unfinished gift now? This can\'t be taken back.')) return;
      void this.run(ctx, async () => {
        const { gift } = await postAdmin<{ gift: GiftBatchView }>(`/api/admin/gifts/${encodeURIComponent(btn.dataset.continue!)}/continue`, {});
        this.notice = `Sent to ${playerCount(gift.sentCount ?? 0)}.`;
      });
    }));
  }

  private contents(): MailboxContents {
    const { itemId, quantity, gold, message } = this.gift;
    return {
      ...(itemId ? { itemId, quantity: Number(quantity) } : {}),
      ...(gold ? { gold: Number(gold) } : {}),
      ...(message.trim() ? { message } : {}),
    };
  }

  private request() {
    return { audience: toAudience(this.audience), contents: this.contents() };
  }

  private async send(confirmation: string | undefined, ctx: AdminContext): Promise<void> {
    const preview = this.preview;
    if (!preview || this.busy) return;
    if (!confirm(`Send ${contentsText(preview.contents, preview.itemName)} to ${playerCount(preview.count)}? This can't be taken back.`)) return;
    await this.run(ctx, async () => {
      const { gift } = await postAdmin<{ gift: GiftBatchView }>('/api/admin/gifts', { previewId: preview.previewId, confirmation });
      this.preview = null;
      this.gift = emptyGiftForm();
      this.audience = emptyAudienceForm();
      this.notice = `Sent to ${playerCount(gift.sentCount ?? 0)}.`;
    });
  }

  private async run(ctx: AdminContext, work: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    ctx.rerenderTab();
    try {
      await work();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'That didn\'t work.';
    }
    this.busy = false;
    await this.refresh(ctx);
  }

  private async refresh(ctx: AdminContext): Promise<void> {
    try {
      const [options, { gifts }] = await Promise.all([
        fetchAdmin<StaffToolOptions>('/api/admin/staff-options'),
        fetchAdmin<{ gifts: GiftBatchView[] }>('/api/admin/gifts'),
      ]);
      this.options = options;
      this.history = gifts;
    } catch (err) {
      this.error ||= err instanceof Error ? err.message : 'Gifts could not be loaded.';
    }
    this.loadedAt = Date.now();
    if (document.getElementById('gifts-refresh')) ctx.rerenderTab();
  }
}

export function contentsText({ itemId, quantity, gold }: MailboxContents, itemName?: string): string {
  return [
    ...(itemId ? [`${itemName ?? itemId} x${quantity}`] : []),
    ...(gold ? [`${gold.toLocaleString()} gold`] : []),
  ].join(' and ');
}

export function giftPreviewHtml(preview: GiftPreview, busy: boolean): string {
  const { contents, itemName, confirmation, count } = preview;
  return `<div class="admin-info-box">
    <strong>Check this before you send it</strong>
    <p>Each player gets ${escapeHtml(contentsText(contents, itemName))}.</p>
    ${contents.message ? `<p>"${escapeHtml(contents.message)}"</p>` : ''}
    ${recipientsHtml(preview)}
    ${confirmation && count > 0 ? `<label class="admin-form-fullrow">This goes to every player. Type ${escapeHtml(confirmation)} to send it.
      <input type="text" id="gift-confirmation" autocomplete="off"></label>` : ''}
    <div class="admin-modal-actions">
      <button class="admin-btn admin-btn-danger" id="gift-send-btn"${busy || count === 0 || confirmation ? ' disabled' : ''}>Send to ${playerCount(count)}</button>
    </div>
  </div>`;
}

export function giftHistoryHtml(history: readonly GiftBatchView[], loaded: boolean): string {
  if (history.length === 0) return `<p class="admin-muted">${loaded ? 'Nothing has been sent yet.' : 'Loading...'}</p>`;
  const rows = history.map(gift => `<tr>
    <td>${new Date(gift.createdAt).toLocaleString()}</td>
    <td>${escapeHtml(gift.by)}</td>
    <td>${escapeHtml(contentsText(gift.contents, gift.itemName))}${gift.contents.message ? `<div class="admin-muted">${escapeHtml(gift.contents.message)}</div>` : ''}</td>
    <td>${escapeHtml(gift.audienceLabel)}</td>
    <td>${gift.status === 'sent'
      ? `Sent to ${playerCount(gift.sentCount ?? 0)}`
      : `Not finished: nobody has it yet. <button class="admin-btn admin-btn-sm" data-continue="${escapeHtml(gift.id)}">Send to ${playerCount(gift.recipientCount)}</button>`}</td>
  </tr>`).join('');
  return `<div class="admin-table-wrap"><table class="admin-table">
    <thead><tr><th>When</th><th>Sent by</th><th>Gift</th><th>For</th><th>Result</th></tr></thead><tbody>${rows}</tbody>
  </table></div>`;
}
