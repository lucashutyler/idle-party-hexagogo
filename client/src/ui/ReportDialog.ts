import { MAX_REPORT_DETAILS, REPORT_REASONS, isReportReason } from '@idle-party-rpg/shared';
import type { ReportReason } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';

export interface ReportChoice {
  reason: ReportReason;
  details: string;
}

/** Resolves to what the player chose, or null when they back out. */
export function reportDialog(username: string): Promise<ReportChoice | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <form class="confirm-dialog report-dialog" role="dialog" aria-modal="true" aria-label="Report ${escapeHtml(username)}">
        <div class="confirm-title">Report ${escapeHtml(username)}</div>
        <div class="confirm-body">The people who run the game will see your name and the recent messages from this player in your chat. ${escapeHtml(username)} isn't told who reported them.</div>
        <div class="report-reasons" role="radiogroup" aria-label="Reason">
          ${Object.entries(REPORT_REASONS).map(([id, label]) => `
            <label class="report-reason"><input type="radio" name="reason" value="${id}" required> ${escapeHtml(label)}</label>`).join('')}
        </div>
        <textarea class="suspension-textarea report-details" maxlength="${MAX_REPORT_DETAILS}" rows="3" placeholder="What happened? (optional)" aria-label="What happened? (optional)"></textarea>
        <div class="confirm-actions">
          <button type="button" class="pixel-btn confirm-cancel">Cancel</button>
          <button type="submit" class="pixel-btn confirm-ok confirm-ok-danger" disabled>Send report</button>
        </div>
      </form>
    `;
    const form = overlay.querySelector('form')!;
    const send = overlay.querySelector<HTMLButtonElement>('.confirm-ok')!;

    let settled = false;
    const finish = (result: ReportChoice | null): void => {
      if (settled) return;
      settled = true;
      release(overlay);
      overlay.remove();
      resolve(result);
    };

    overlay.addEventListener('click', (e) => e.stopPropagation());
    form.addEventListener('change', () => { send.disabled = !form.querySelector('input:checked'); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const reason = form.querySelector<HTMLInputElement>('input:checked')?.value;
      if (!isReportReason(reason)) return;
      finish({ reason, details: form.querySelector('textarea')!.value.trim() });
    });
    overlay.querySelector('.confirm-cancel')!.addEventListener('click', () => finish(null));

    document.body.appendChild(overlay);
    bringToFront(overlay, () => finish(null));
    overlay.querySelector<HTMLElement>('.confirm-cancel')!.focus({ preventScroll: true });
  });
}
