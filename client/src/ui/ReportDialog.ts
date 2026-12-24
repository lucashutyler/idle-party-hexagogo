import { MAX_REPORT_DETAILS, REPORT_REASONS, isReportReason } from '@idle-party-rpg/shared';
import type { ReportReason } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';
import { OFFLINE_NOTICE } from '../network/GameClient';
import { bringToFront, release } from './ModalStack';

export interface ReportChoice {
  reason: ReportReason;
  details: string;
}

/** `send` returns false when it couldn't go out; the dialog then stays open with what was typed. */
export function reportDialog(username: string, send: (choice: ReportChoice) => boolean): void {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `
    <div class="confirm-dialog report-dialog" role="dialog" aria-modal="true" aria-label="Report ${escapeHtml(username)}"><form>
      <div class="confirm-title">Report ${escapeHtml(username)}</div>
      <div class="confirm-body">The people who run the game will see your name and the recent messages from this player in your chat. ${escapeHtml(username)} isn't told who reported them.</div>
      <div class="report-reasons" role="radiogroup" aria-label="Reason">
        ${Object.entries(REPORT_REASONS).map(([id, label]) => `
          <label class="report-reason"><input type="radio" name="reason" value="${id}" required> ${escapeHtml(label)}</label>`).join('')}
      </div>
      <textarea class="suspension-textarea report-details" maxlength="${MAX_REPORT_DETAILS}" rows="3" placeholder="What happened? (optional)" aria-label="What happened? (optional)"></textarea>
      <div class="confirm-note report-error" data-danger="1" role="alert" hidden></div>
      <div class="confirm-actions">
        <button type="button" class="pixel-btn confirm-cancel">Cancel</button>
        <button type="submit" class="pixel-btn confirm-ok confirm-ok-danger" disabled>Send report</button>
      </div>
    </form></div>
  `;
  const form = overlay.querySelector('form')!;
  const sendButton = overlay.querySelector<HTMLButtonElement>('.confirm-ok')!;

  const close = (): void => {
    release(overlay);
    overlay.remove();
  };

  overlay.addEventListener('click', (e) => e.stopPropagation());
  form.addEventListener('change', () => { sendButton.disabled = !form.querySelector('input:checked'); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const reason = form.querySelector<HTMLInputElement>('input:checked')?.value;
    if (!isReportReason(reason)) return;
    if (send({ reason, details: form.querySelector('textarea')!.value.trim() })) {
      close();
      return;
    }
    const error = form.querySelector<HTMLElement>('.report-error')!;
    error.textContent = OFFLINE_NOTICE;
    error.hidden = false;
  });
  overlay.querySelector('.confirm-cancel')!.addEventListener('click', close);

  document.body.appendChild(overlay);
  bringToFront(overlay, close);
  overlay.querySelector<HTMLElement>('.confirm-cancel')!.focus({ preventScroll: true });
}
