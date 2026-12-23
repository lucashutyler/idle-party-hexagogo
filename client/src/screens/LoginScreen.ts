import type { FriendInviteLookup } from '@idle-party-rpg/shared';
import type { Screen } from './ScreenManager';
import { noteSubView } from '../network/ActivityTracker';
import { artworkUrl, renderTrackedImg } from '../ui/assets';
import { t, tHtml } from '../i18n';

const CODE_PATTERN = /^\d{6}$/;

export class LoginScreen implements Screen {
  private container: HTMLElement;
  private form!: HTMLFormElement;
  private fields!: HTMLElement;
  private sent!: HTMLElement;
  private sentAddress!: HTMLElement;
  private sentStatus!: HTMLElement;
  private input!: HTMLInputElement;
  private button!: HTMLButtonElement;
  private codeInput!: HTMLInputElement;
  private codeButton!: HTMLButtonElement;
  private resendButton!: HTMLButtonElement;
  private errorEl!: HTMLElement;
  private subtitleEl!: HTMLElement;
  private cancelLink!: HTMLAnchorElement;
  private inviteEl!: HTMLElement;
  private onLoginCallback: (email: string) => void;
  private onCodeCallback: (code: string) => void;
  private lastEmail = '';
  private resending = false;
  private awaitingCode = false;
  private instant = false;
  private invite: FriendInviteLookup | null = null;
  private worldFull = false;

  constructor(containerId: string, onLogin: (email: string) => void, onCode: (code: string) => void) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.onLoginCallback = onLogin;
    this.onCodeCallback = onCode;

    this.buildDOM();
    this.wireEvents();
  }

  onActivate(): void {
    this.reset();
    // On a phone this would raise the keyboard over the screen before it has been read.
    if (window.matchMedia?.('(pointer: fine)').matches) this.input.focus();
  }

  onDeactivate(): void {
    // no-op
  }

  showError(message: string): void {
    this.errorEl.style.display = 'block';
    this.errorEl.textContent = message;
  }

  /** A refused or failed code, shown in the alert line under the code field. */
  showCodeError(message: string): void {
    this.setCodeBusy(false);
    this.showError(message);
  }

  /** Test servers: the address signs in at once, so nothing may promise an email. */
  useInstantSignIn(): void {
    this.instant = true;
    this.paintHint();
    this.setLoading(this.button.disabled);
  }

  /** New players need an invite, so they are told before they type an address. */
  showWorldFull(): void {
    this.worldFull = true;
    this.paintHint();
    this.paintNotice();
  }

  setLoading(loading: boolean): void {
    this.input.disabled = loading;
    this.button.disabled = loading;
    this.resendButton.disabled = loading;
    this.button.textContent = this.instant
      ? t(loading ? 'login.signingIn' : 'login.signIn')
      : t(loading ? 'login.sending' : 'login.send');
    this.resendButton.textContent = t(loading ? 'login.sending' : 'login.resend');
  }

  showCheckEmail(onCancel?: () => void): void {
    const firstShow = !this.awaitingCode;
    this.awaitingCode = true;
    noteSubView('login', 'code');
    this.subtitleEl.style.display = 'none';
    this.fields.style.display = 'none';
    this.sent.style.display = '';
    this.sentAddress.textContent = this.lastEmail;
    this.sentStatus.textContent = this.resending ? t('login.sent.again') : '';
    this.resending = false;
    this.clearError();
    this.setLoading(false);

    if (onCancel) {
      this.cancelLink.style.display = 'block';
      this.cancelLink.onclick = (e) => {
        e.preventDefault();
        onCancel();
      };
    }

    if (firstShow && window.matchMedia?.('(pointer: fine)').matches) this.codeInput.focus();
  }

  /** Back to the email field; `reason` when the server turned the sign-in down. */
  showExpired(reason?: string): void {
    this.showFields(t(reason ? 'login.tagline' : 'login.expired'));
    if (reason) this.showError(reason);
  }

  /** The address was right, but the server takes in nobody new. */
  showTurnedAway(reason: string): void {
    this.showWorldFull();
    this.showExpired(reason);
    noteSubView('login', 'full');
  }

  /** Who the invite link the player opened is from, or that it no longer works. */
  showInvite(invite: FriendInviteLookup): void {
    this.invite = invite;
    this.paintNotice();
  }

  private paintNotice(): void {
    const line = (key: 'login.full.text' | 'login.invite.text' | 'login.invite.full' | 'login.invite.gone' | 'login.invite.goneFull' | 'login.invite.goneInviteOnly'): string => `<span class="login-invite-text">${tHtml(key)}</span>`;
    const title = (html: string): string => `<strong class="login-invite-title">${html}</strong>`;
    const { invite, worldFull } = this;
    if (invite?.valid) {
      this.inviteEl.innerHTML = title(tHtml('login.invite.title', { name: invite.inviter })) + line('login.invite.text') + (worldFull ? line('login.invite.full') : '');
    } else if (invite) {
      this.inviteEl.innerHTML = line(invite.inviteOnly ? 'login.invite.goneInviteOnly' : worldFull ? 'login.invite.goneFull' : 'login.invite.gone');
    } else {
      this.inviteEl.innerHTML = title(tHtml('login.full.title')) + line('login.full.text');
    }
    this.inviteEl.classList.toggle('gone', !invite?.valid);
    this.inviteEl.hidden = false;
  }

  private paintHint(): void {
    if (this.instant) this.fields.querySelector('.login-hint')!.textContent = t(this.worldFull ? 'login.hint.testFull' : 'login.hint.test');
  }

  private reset(): void {
    noteSubView('login', '');
    this.showFields(t('login.tagline'));
  }

  private showFields(subtitle: string): void {
    this.awaitingCode = false;
    this.subtitleEl.textContent = subtitle;
    this.subtitleEl.style.display = '';
    this.fields.style.display = '';
    this.sent.style.display = 'none';
    this.cancelLink.style.display = 'none';
    this.codeInput.value = '';
    this.resending = false;
    this.clearError();
    this.setLoading(false);
    this.setCodeBusy(false);
  }

  private setCodeBusy(busy: boolean): void {
    this.codeButton.disabled = busy;
    this.codeButton.textContent = t(busy ? 'login.signingIn' : 'login.signIn');
  }

  private clearError(): void {
    this.errorEl.style.display = 'none';
    this.errorEl.textContent = '';
  }

  private buildDOM(): void {
    const logo = renderTrackedImg(artworkUrl('logo', 'idle-party'), { className: 'login-logo', alt: 'Idle Party RPG' });
    this.container.innerHTML = `
      <div class="login-content">
        <div class="login-brand">
          ${logo}
          <h1 class="login-title">Idle Party RPG</h1>
        </div>
        <p class="login-subtitle">${tHtml('login.tagline')}</p>
        <div class="login-invite" role="status" hidden></div>
        <form class="login-form" novalidate>
          <div class="login-fields">
            <label class="login-label" for="login-email">${tHtml('login.email')}</label>
            <input id="login-email" type="email" name="email" class="login-input" placeholder="${tHtml('login.email.example')}"
                   autocomplete="email" autocapitalize="none" spellcheck="false" inputmode="email" enterkeyhint="send" />
            <button type="submit" class="login-button">${tHtml('login.send')}</button>
            <p class="login-hint">${tHtml('login.hint')}</p>
          </div>
          <div class="login-sent" style="display:none">
            <div class="login-sent-title">${tHtml('login.sent.title')}</div>
            <p class="login-sent-text">${tHtml('login.sent.text', { address: { html: '<strong class="login-sent-address"></strong>' } })}</p>
            <label class="login-label" for="login-code">${tHtml('login.code')}</label>
            <input id="login-code" type="text" name="code" class="login-input login-code-input" placeholder="123456"
                   inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" autocapitalize="none" spellcheck="false" />
            <button type="submit" class="login-button login-code-button">${tHtml('login.signIn')}</button>
            <button type="button" class="login-button login-resend">${tHtml('login.resend')}</button>
            <div class="login-sent-status" role="status"></div>
            <a href="#" class="login-cancel-link" style="display:none">${tHtml('login.otherEmail')}</a>
          </div>
          <div class="login-error" role="alert"></div>
        </form>
        <div class="login-legal">
          <p>${tHtml('login.legal')}</p>
          <nav class="login-legal-links" aria-label="${tHtml('login.legal.links')}">
            <a href="/terms.html" target="_blank" rel="noopener">${tHtml('login.legal.terms')}</a>
            <a href="/privacy.html" target="_blank" rel="noopener">${tHtml('login.legal.privacy')}</a>
          </nav>
        </div>
      </div>
    `;

    this.form = this.container.querySelector('.login-form')!;
    this.fields = this.container.querySelector('.login-fields')!;
    this.sent = this.container.querySelector('.login-sent')!;
    this.sentAddress = this.container.querySelector('.login-sent-address')!;
    this.sentStatus = this.container.querySelector('.login-sent-status')!;
    this.input = this.container.querySelector('#login-email')!;
    this.button = this.container.querySelector('.login-fields .login-button')!;
    this.codeInput = this.container.querySelector('#login-code')!;
    this.codeButton = this.container.querySelector('.login-code-button')!;
    this.resendButton = this.container.querySelector('.login-resend')!;
    this.errorEl = this.container.querySelector('.login-error')!;
    this.subtitleEl = this.container.querySelector('.login-subtitle')!;
    this.cancelLink = this.container.querySelector('.login-cancel-link')!;
    this.inviteEl = this.container.querySelector('.login-invite')!;
  }

  private wireEvents(): void {
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.awaitingCode) this.submitCode();
      else this.submit();
    });
    this.input.addEventListener('input', () => this.clearError());
    this.codeInput.addEventListener('input', () => this.clearError());
    this.resendButton.addEventListener('click', () => {
      if (!this.lastEmail) return;
      this.resending = true;
      this.sentStatus.textContent = '';
      this.clearError();
      this.onLoginCallback(this.lastEmail);
    });
  }

  private submit(): void {
    const email = this.input.value.trim();
    if (!email) {
      this.showError(t('login.error.noEmail'));
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.showError(t('login.error.badEmail'));
      return;
    }
    this.clearError();
    this.lastEmail = email;
    this.onLoginCallback(email);
  }

  private submitCode(): void {
    if (this.codeButton.disabled) return;
    const code = this.codeInput.value.replace(/\s+/g, '');
    if (!CODE_PATTERN.test(code)) {
      this.showCodeError(t('login.error.badCode'));
      return;
    }
    this.clearError();
    this.setCodeBusy(true);
    this.onCodeCallback(code);
  }
}
