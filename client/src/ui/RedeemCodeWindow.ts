import type { GiftCodeReward } from '@idle-party-rpg/shared';
import { normalizeGiftCode } from '@idle-party-rpg/shared';
import { formatNumber, t, tHtml } from '../i18n';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { navigate } from './navigate';

const MAX_TYPED = 60;

function rewardText({ contents: { itemId, quantity = 1, gold }, itemName }: GiftCodeReward): string {
  const item = itemId ? t('redeem.item', { name: itemName ?? itemId, count: formatNumber(quantity) }) : '';
  const amount = gold ? t('redeem.gold', { amount: formatNumber(gold) }) : '';
  return item && amount ? t('redeem.both', { item, gold: amount }) : item || amount;
}

/** Null when the server answered with something unreadable. */
async function readBody(res: Response): Promise<(Partial<GiftCodeReward> & { error?: string }) | null> {
  return res.json().catch(() => null);
}

/** Where a player types a gift code. Returns how to close it. See docs/architecture/social.md → Gift codes. */
export function openRedeemCode(): () => void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal redeem-modal" role="dialog" aria-label="${tHtml('redeem.title')}">
      <div class="player-options-header">
        <span class="player-options-title">${tHtml('redeem.title')}</span>
        <button type="button" class="player-options-close" aria-label="${tHtml('redeem.close')}">×</button>
      </div>
      <form class="redeem-form" novalidate>
        <label class="redeem-label" for="redeem-code">${tHtml('redeem.label')}</label>
        <div class="redeem-row">
          <input id="redeem-code" class="social-search redeem-code" type="text" maxlength="${MAX_TYPED}"
            autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="redeem-error">
          <button type="submit" class="pixel-btn confirm-ok redeem-submit">${tHtml('redeem.submit')}</button>
        </div>
        <div id="redeem-error" class="redeem-error" role="alert"></div>
        <div id="redeem-done" class="redeem-done" role="status"></div>
        <button type="button" class="pixel-btn redeem-mailbox" aria-describedby="redeem-done" hidden>${tHtml('redeem.openMailbox')}</button>
      </form>
    </div>
  `;
  const form = overlay.querySelector('form')!;
  const field = overlay.querySelector<HTMLInputElement>('.redeem-code')!;
  const submit = overlay.querySelector<HTMLButtonElement>('.redeem-submit')!;
  const error = overlay.querySelector('.redeem-error')!;
  const done = overlay.querySelector('.redeem-done')!;
  const mailbox = overlay.querySelector<HTMLButtonElement>('.redeem-mailbox')!;
  let busy = false;

  const close = (): void => {
    release(overlay);
    overlay.remove();
  };
  const refuse = (message: string): void => {
    error.textContent = message;
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  };
  const clearResult = (): void => {
    error.textContent = '';
    done.textContent = '';
    mailbox.hidden = true;
    field.removeAttribute('aria-invalid');
  };
  const redeem = async (): Promise<void> => {
    if (busy) return;
    clearResult();
    if (!normalizeGiftCode(field.value)) {
      refuse(t('redeem.empty'));
      return;
    }
    busy = true;
    submit.setAttribute('aria-disabled', 'true');
    submit.textContent = t('redeem.busy');
    try {
      const res = await fetch('/api/gift-codes/redeem', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ code: field.value }),
      });
      const body = await readBody(res);
      if (res.ok && body?.contents) {
        field.value = '';
        done.textContent = t('redeem.done', { gift: rewardText({ ...body, contents: body.contents }) });
        mailbox.hidden = false;
        mailbox.focus();
      } else {
        refuse(res.status === 401 ? t('redeem.signedOut') : body?.error ?? t('redeem.failed'));
      }
    } catch {
      refuse(t('redeem.offline'));
    }
    busy = false;
    submit.removeAttribute('aria-disabled');
    submit.textContent = t('redeem.submit');
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void redeem();
  });
  mailbox.addEventListener('click', () => {
    close();
    navigate('items', 'gear');
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as Element).closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'gift_code' });
  wireFocusOnInteract(overlay);
  if (window.matchMedia?.('(pointer: fine)').matches) field.focus();
  return close;
}
