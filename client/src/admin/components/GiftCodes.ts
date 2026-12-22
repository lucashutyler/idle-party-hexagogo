import { MAX_GIFT_CODES_PER_SET, MAX_GIFT_CODE_LABEL, MAX_GIFT_CODE_LENGTH, MAX_GIFT_CODE_USES, MIN_GIFT_CODE_LENGTH } from '@idle-party-rpg/shared';
import type { GiftCodeKind, GiftCodeRequest, GiftCodeSetView, GiftCodeStatus, StaffToolOptions } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin, postAdmin } from '../api';
import { keepFocus } from '../keepFocus';
import { toLocalInput } from '../versions/schedule';
import { contentsText, emptyGiftForm, giftContentsHtml, toContents, wireGiftContents } from './GiftContents';

const STALE_AFTER_MS = 5_000;
const DEFAULT_LIFE_MS = 30 * 24 * 60 * 60_000;

const emptyCodeForm = () => ({
  label: '', kind: 'shared' as GiftCodeKind, code: '', uses: '', count: '', startsAt: '', expiresAt: toLocalInput(Date.now() + DEFAULT_LIFE_MS),
  gift: emptyGiftForm(),
});
export type GiftCodeForm = ReturnType<typeof emptyCodeForm>;
type TextField = 'label' | 'code' | 'uses' | 'count' | 'startsAt' | 'expiresAt';

const timeOf = (local: string): number => new Date(local).getTime();

/** What to send to the server, which refuses anything incomplete. */
export function toGiftCodeRequest(form: GiftCodeForm): GiftCodeRequest {
  return {
    label: form.label,
    kind: form.kind,
    ...(form.kind === 'batch' ? { count: Number(form.count) } : { uses: Number(form.uses), ...(form.code.trim() ? { code: form.code } : {}) }),
    contents: toContents(form.gift),
    ...(form.startsAt ? { startsAt: timeOf(form.startsAt) } : {}),
    expiresAt: timeOf(form.expiresAt),
  };
}

/** The most these codes could ever give out, or '' for a form the server will refuse. */
export function mostGivenText(request: GiftCodeRequest, itemName?: string): string {
  const times = (request.kind === 'batch' ? request.count : request.uses) ?? 0;
  const { itemId, quantity = 0, gold = 0 } = request.contents;
  const most = [
    ...(itemId ? [`${(quantity * times).toLocaleString()} ${itemName ?? itemId}`] : []),
    ...(gold ? [`${(gold * times).toLocaleString()} gold`] : []),
  ].join(' and ');
  if (!(times >= 1) || !most) return '';
  return `Up to ${times.toLocaleString()} × ${contentsText(request.contents, itemName)}. That is ${most} at most.`;
}

/** The codes part of the Gifts tab. It keeps its own form, list and messages. */
export class GiftCodesSection {
  private form = emptyCodeForm();
  private sets: GiftCodeSetView[] = [];
  private triedAt = 0;
  private loaded = false;
  private loading = false;
  private loadError = '';
  private error = '';
  private notice = '';
  private busy = false;

  html(items: StaffToolOptions['items']): string {
    const { label, kind, code, uses, count, startsAt, expiresAt, gift } = this.form;
    const radio = (value: GiftCodeKind, text: string) =>
      `<label class="admin-checkbox"><input type="radio" name="gift-code-kind" value="${value}"${kind === value ? ' checked' : ''}> ${text}</label>`;
    return `<div class="admin-page-section" id="gift-codes">
      <h3>Gift codes</h3>
      <p class="admin-page-subtitle">Players type a code in Settings, and the gift goes to their mailbox. Each account can use one code of a set, once. A code can't be changed after it is made, only turned off.</p>
      <fieldset class="admin-form-fieldset">
        <legend>The code</legend>
        <div class="admin-form-row">${radio('shared', 'One code many players can use')}${radio('batch', 'Many codes that each work once')}</div>
        <div class="admin-form-grid">
          <label>Name, for staff only<input type="text" data-gift-code="label" maxlength="${MAX_GIFT_CODE_LABEL}" value="${escapeHtml(label)}"></label>
          ${kind === 'shared' ? `
          <label>Code<input type="text" data-gift-code="code" autocomplete="off" value="${escapeHtml(code)}" placeholder="Leave empty to make one up"></label>
          <label>Uses in all<input type="number" data-gift-code="uses" min="1" max="${MAX_GIFT_CODE_USES}" step="1" value="${escapeHtml(uses)}"></label>` : `
          <label>How many codes<input type="number" data-gift-code="count" min="1" max="${MAX_GIFT_CODES_PER_SET}" step="1" value="${escapeHtml(count)}"></label>`}
          <label>Works from<input type="datetime-local" data-gift-code="startsAt" value="${escapeHtml(startsAt)}"></label>
          <label>Works until<input type="datetime-local" data-gift-code="expiresAt" value="${escapeHtml(expiresAt)}"></label>
        </div>
        <p class="admin-form-hint">${kind === 'shared' ? `${MIN_GIFT_CODE_LENGTH} to ${MAX_GIFT_CODE_LENGTH} letters and digits. Anyone who hears this word can use it. ` : ''}Without a start it works at once. It can work for at most a year.</p>
      </fieldset>
      ${giftContentsHtml('gift-code', 'What it gives', gift, items)}
      ${this.notice ? `<p class="admin-muted" role="status">${escapeHtml(this.notice)}</p>` : ''}
      ${this.error ? `<p class="admin-error" role="alert">${escapeHtml(this.error)}</p>` : ''}
      <button class="admin-btn admin-btn-primary" id="gift-code-make"${this.busy ? ' disabled' : ''}>Make ${kind === 'shared' ? 'code' : 'codes'}</button>
      <h4>Codes made</h4>
      ${this.loadError ? `<p class="admin-error" role="alert">${escapeHtml(this.loadError)}</p>` : ''}
      ${this.loadError && !this.loaded ? '' : giftCodeListHtml(this.sets, this.loaded, this.busy)}
    </div>`;
  }

  wire(root: HTMLElement, items: StaffToolOptions['items'], ctx: AdminContext): void {
    root.querySelectorAll<HTMLInputElement>('[name="gift-code-kind"]').forEach(radio => radio.addEventListener('change', () => {
      this.form.kind = radio.value as GiftCodeKind;
      keepFocus(root, () => {
        root.querySelector('#gift-codes')!.outerHTML = this.html(items);
        this.wire(root, items, ctx);
      });
    }));
    root.querySelectorAll<HTMLInputElement>('[data-gift-code]').forEach(field => field.addEventListener('input', () => {
      this.form[field.dataset.giftCode as TextField] = field.value;
    }));
    wireGiftContents(root, 'gift-code', this.form.gift, items);
    root.querySelector('#gift-code-make')!.addEventListener('click', () => void this.make(items, ctx));
    root.querySelectorAll<HTMLButtonElement>('[data-codes-copy]').forEach(btn => btn.addEventListener('click', () => void this.copy(btn)));
    root.querySelectorAll<HTMLButtonElement>('[data-codes-off]').forEach(btn => btn.addEventListener('click', () => void this.turnOff(btn.dataset.codesOff!, ctx)));
  }

  refreshIfStale(ctx: AdminContext): void {
    if (Date.now() - this.triedAt > STALE_AFTER_MS && !this.busy && !this.loading) void this.refresh(ctx);
  }

  private async make(items: StaffToolOptions['items'], ctx: AdminContext): Promise<void> {
    const request = toGiftCodeRequest(this.form);
    const most = mostGivenText(request, items.find(item => item.id === request.contents.itemId)?.name);
    if (this.busy) return;
    if (most && !confirm(`${most}\n\nMake ${request.kind === 'batch' ? 'these codes? They' : 'this code? It'} can be turned off, but not changed.`)) return;
    await this.run(ctx, async () => {
      const { set } = await postAdmin<{ set: GiftCodeSetView }>('/api/admin/gift-codes', request);
      this.form = emptyCodeForm();
      this.notice = set.codes.length === 1 ? `Made ${set.codes[0]}.` : `Made ${set.codes.length} codes. Copy them from the list.`;
    });
  }

  private async turnOff(id: string, ctx: AdminContext): Promise<void> {
    const set = this.sets.find(other => other.id === id);
    if (!set || this.busy || !confirm(`Turn off "${set.label}"? It stops working for good. Gifts already sent stay.`)) return;
    await this.run(ctx, async () => {
      await postAdmin(`/api/admin/gift-codes/${encodeURIComponent(id)}/off`, {});
      this.notice = `Turned off "${set.label}".`;
    });
  }

  private async copy(btn: HTMLButtonElement): Promise<void> {
    const set = this.sets.find(other => other.id === btn.dataset.codesCopy);
    if (!set) return;
    try {
      await navigator.clipboard.writeText(codesToCopy(set).join('\n'));
      btn.textContent = 'Copied';
    } catch {
      btn.textContent = 'Copy them from the Code column';
    }
  }

  private async run(ctx: AdminContext, work: () => Promise<void>): Promise<void> {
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

  async refresh(ctx: AdminContext): Promise<void> {
    this.loading = true;
    try {
      this.sets = (await fetchAdmin<{ sets: GiftCodeSetView[] }>('/api/admin/gift-codes')).sets;
      this.loaded = true;
      this.loadError = '';
    } catch (err) {
      this.loadError = err instanceof Error ? err.message : 'Gift codes could not be loaded.';
    }
    this.loading = false;
    this.triedAt = Date.now();
    if (document.getElementById('gift-codes')) ctx.rerenderTab();
  }
}

const STATUS_TEXT: Record<GiftCodeStatus, string> = {
  waiting: 'Not started', on: 'On', used_up: 'Used up', ended: 'Ended', off: 'Turned off',
};

const isBatch = (set: GiftCodeSetView): boolean => set.codes.length > 1;

function unusedCodes(set: GiftCodeSetView): string[] {
  const used = new Set(set.uses.map(use => use.code));
  return set.codes.filter(code => !used.has(code));
}

const codesToCopy = (set: GiftCodeSetView): string[] => (isBatch(set) ? unusedCodes(set) : set.codes);

function codesHtml(set: GiftCodeSetView): string {
  if (!isBatch(set)) return `<code>${escapeHtml(set.codes[0])}</code>`;
  const unused = new Set(unusedCodes(set));
  const lines = set.codes.map(code => escapeHtml(code) + (unused.has(code) ? '' : ' (used)'));
  return `<details><summary>${set.codes.length} codes, ${unused.size} unused</summary><code class="gift-code-list">${lines.join('\n')}</code></details>`;
}

export function giftCodeListHtml(sets: readonly GiftCodeSetView[], loaded: boolean, busy: boolean): string {
  if (sets.length === 0) return `<p class="admin-muted">${loaded ? 'No codes yet.' : 'Loading...'}</p>`;
  const time = (at: number) => new Date(at).toLocaleString();
  const rows = sets.map(set => {
    const isOver = set.status === 'off' || set.status === 'ended';
    const canCopy = !isBatch(set) || (!isOver && unusedCodes(set).length > 0);
    const rest = set.useCount - set.uses.length;
    return `<tr>
      <td>${escapeHtml(set.label)}<div class="admin-muted">${escapeHtml(set.by)}, ${time(set.createdAt)}</div></td>
      <td>${codesHtml(set)}</td>
      <td>${escapeHtml(contentsText(set.contents, set.itemName))}${set.contents.message ? `<div class="admin-muted">${escapeHtml(set.contents.message)}</div>` : ''}</td>
      <td>${set.useCount.toLocaleString()} of ${(set.codes.length * set.usesPerCode).toLocaleString()}
        ${set.uses.length > 0 ? `<details><summary>Who used it</summary><ul class="gift-code-uses">${set.uses.map(use =>
          `<li>${escapeHtml(use.username)}, ${time(use.at)}${isBatch(set) ? ` <code>${escapeHtml(use.code)}</code>` : ''}</li>`).join('')}${rest > 0 ? `<li>and ${rest.toLocaleString()} more</li>` : ''}</ul></details>` : ''}</td>
      <td>${set.startsAt ? `${time(set.startsAt)} to ` : ''}${time(set.expiresAt)}</td>
      <td>${STATUS_TEXT[set.status]}${set.offBy ? `<div class="admin-muted">${escapeHtml(set.offBy)}, ${time(set.offAt!)}</div>` : ''}</td>
      <td>${canCopy ? `<button class="admin-btn admin-btn-sm" data-codes-copy="${escapeHtml(set.id)}">Copy ${isBatch(set) ? 'unused codes' : 'code'}</button>` : ''}
        ${!isOver ? `<button class="admin-btn admin-btn-sm admin-btn-danger" data-codes-off="${escapeHtml(set.id)}"${busy ? ' disabled' : ''}>Turn off</button>` : ''}</td>
    </tr>`;
  }).join('');
  return `<div class="admin-table-wrap"><table class="admin-table">
    <thead><tr><th>Name</th><th>Code</th><th>Gives</th><th>Used</th><th>Works until</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows}</tbody>
  </table></div>`;
}
