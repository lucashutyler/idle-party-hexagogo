import { RARITY_COLORS, escapeHtml, rarityKey, rarityLabel, rarityNameHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';

export interface ConfirmListItem {
  text: string;
  detail?: string;
  /** Tints the text and says the rarity, unless `warning` already does. */
  rarity?: string;
  /** Marks the row, e.g. "Rare". */
  warning?: string;
}

export interface ConfirmDialogOptions {
  title: string;
  body?: string;
  /** Short lines that each start with a bold label. */
  facts?: { label: string; text: string }[];
  /** What the action covers, in a list that scrolls on its own. */
  list?: ConfirmListItem[];
  /** A line of its own under the body; `danger` shows it as a warning. */
  note?: { text: string; danger?: boolean };
  confirmLabel?: string;
  cancelLabel?: string;
  /** The note should say why. */
  confirmDisabled?: boolean;
  danger?: boolean;
}

/** The note line shared by confirm-shaped dialogs. */
export function confirmNoteHtml(note: { text: string; danger?: boolean } | null | undefined): string {
  if (!note) return '';
  return `<div class="confirm-note" data-danger="${note.danger ? '1' : '0'}">${escapeHtml(note.text)}</div>`;
}

function confirmTextHtml({ text, rarity, warning }: ConfirmListItem): string {
  if (!rarity) return escapeHtml(text);
  if (warning?.includes(rarityLabel(rarity))) return `<span style="color:${RARITY_COLORS[rarityKey(rarity)]}">${escapeHtml(text)}</span>`;
  return rarityNameHtml(text, rarity);
}

function confirmListHtml(list: readonly ConfirmListItem[] | undefined): string {
  if (!list?.length) return '';
  const rows = list.map(item => `<li class="confirm-list-row"${item.warning ? ' data-warning="1"' : ''}>
      <span class="confirm-list-text">${confirmTextHtml(item)}</span>
      ${item.warning ? `<span class="confirm-list-warning">${escapeHtml(item.warning)}</span>` : ''}
      ${item.detail ? `<span class="confirm-list-detail">${escapeHtml(item.detail)}</span>` : ''}
    </li>`).join('');
  return `<ul class="confirm-list" tabindex="0">${rows}</ul>`;
}

function confirmFactsHtml(facts: ConfirmDialogOptions['facts']): string {
  if (!facts?.length) return '';
  return `<ul class="confirm-facts">${facts.map(({ label, text }) => `<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(text)}</li>`).join('')}</ul>`;
}

/** Resolves true on confirm; false on cancel, the backdrop, Back or Escape. */
export function confirmDialog(opts: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-label="${escapeHtml(opts.title)}">
        <div class="confirm-title">${escapeHtml(opts.title)}</div>
        ${opts.body ? `<div class="confirm-body">${escapeHtml(opts.body)}</div>` : ''}
        ${confirmFactsHtml(opts.facts)}
        ${confirmListHtml(opts.list)}
        ${confirmNoteHtml(opts.note)}
        <div class="confirm-actions">
          <button type="button" class="pixel-btn confirm-cancel">${escapeHtml(opts.cancelLabel ?? 'Cancel')}</button>
          <button type="button" class="pixel-btn confirm-ok${opts.danger ? ' confirm-ok-danger' : ''}"${opts.confirmDisabled ? ' disabled' : ''}>${escapeHtml(opts.confirmLabel ?? 'Confirm')}</button>
        </div>
      </div>
    `;

    let settled = false;
    const finish = (result: boolean): void => {
      if (settled) return;
      settled = true;
      release(overlay);
      overlay.remove();
      resolve(result);
    };

    let pressedBackdrop = false;
    overlay.addEventListener('pointerdown', (e) => { pressedBackdrop = e.target === overlay; });
    // Stays inside the dialog so document-level closers leave the panel that asked alone.
    overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === overlay && pressedBackdrop) finish(false);
    });
    overlay.querySelector('.confirm-cancel')!.addEventListener('click', () => finish(false));
    overlay.querySelector('.confirm-ok')!.addEventListener('click', () => finish(true));

    document.body.appendChild(overlay);
    bringToFront(overlay, () => finish(false));
    overlay.querySelector<HTMLElement>('.confirm-cancel')!.focus({ preventScroll: true });
  });
}
