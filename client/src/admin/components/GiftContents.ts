import { MAX_GIFT_MESSAGE, MAX_STACK, MAX_STAFF_GIFT_GOLD } from '@idle-party-rpg/shared';
import type { MailboxContents, StaffToolOptions } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';

/** What the form holds, as typed. */
export interface GiftForm {
  itemSearch: string;
  itemId: string;
  quantity: string;
  gold: string;
  message: string;
}

export const emptyGiftForm = (): GiftForm => ({ itemSearch: '', itemId: '', quantity: '1', gold: '', message: '' });

/** What to send to the server, which refuses anything incomplete. */
export function toContents({ itemId, quantity, gold, message }: GiftForm): MailboxContents {
  return {
    ...(itemId ? { itemId, quantity: Number(quantity) } : {}),
    ...(gold ? { gold: Number(gold) } : {}),
    ...(message.trim() ? { message } : {}),
  };
}

/** `prefix` starts the field ids, since one page can hold two of these. */
export function giftContentsHtml(prefix: string, legend: string, form: GiftForm, items: StaffToolOptions['items']): string {
  const { itemSearch, quantity, gold, message } = form;
  return `<fieldset class="admin-form-fieldset">
      <legend>${legend}</legend>
      <div class="admin-form-grid">
        <label>Find an item<input type="search" id="${prefix}-item-search" value="${escapeHtml(itemSearch)}" placeholder="Item name"></label>
        <label>Item<select id="${prefix}-item">${itemOptionsHtml(form, items)}</select></label>
        <label>Quantity<input type="number" id="${prefix}-quantity" min="1" max="${MAX_STACK}" step="1" value="${escapeHtml(quantity)}"></label>
        <label>Gold<input type="number" id="${prefix}-gold" min="1" max="${MAX_STAFF_GIFT_GOLD}" step="1" value="${escapeHtml(gold)}" placeholder="None"></label>
      </div>
      <label class="admin-form-fullrow">Message (optional)
        <input type="text" id="${prefix}-message" maxlength="${MAX_GIFT_MESSAGE}" value="${escapeHtml(message)}"></label>
    </fieldset>`;
}

function itemOptionsHtml({ itemSearch, itemId }: GiftForm, items: StaffToolOptions['items']): string {
  const search = itemSearch.trim().toLowerCase();
  const shown = items.filter(item => item.id === itemId || item.name.toLowerCase().includes(search));
  return `<option value="">No item</option>${shown.map(item => `
      <option value="${escapeHtml(item.id)}"${item.id === itemId ? ' selected' : ''}>${escapeHtml(item.name)} (${escapeHtml(item.rarity)})</option>`).join('')}`;
}

export function wireGiftContents(root: HTMLElement, prefix: string, form: GiftForm, items: StaffToolOptions['items'], onChange: () => void = () => {}): void {
  root.querySelector<HTMLInputElement>(`#${prefix}-item-search`)!.addEventListener('input', e => {
    form.itemSearch = (e.target as HTMLInputElement).value;
    root.querySelector(`#${prefix}-item`)!.innerHTML = itemOptionsHtml(form, items);
  });
  const fields = { item: 'itemId', quantity: 'quantity', gold: 'gold', message: 'message' } as const;
  for (const [id, key] of Object.entries(fields)) {
    root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${prefix}-${id}`)!.addEventListener('input', e => {
      form[key] = (e.target as HTMLInputElement).value;
      onChange();
    });
  }
}

export function contentsText({ itemId, quantity, gold }: MailboxContents, itemName?: string): string {
  return [
    ...(itemId ? [`${itemName ?? itemId} x${quantity}`] : []),
    ...(gold ? [`${gold.toLocaleString()} gold`] : []),
  ].join(' and ');
}
