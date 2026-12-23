import type { Screen } from './ScreenManager';
import { noteSubView } from '../network/ActivityTracker';
import { t, tHtml } from '../i18n';

const MAX_LENGTH = 20;

export class UsernameScreen implements Screen {
  private container: HTMLElement;
  private input!: HTMLInputElement;
  private button!: HTMLButtonElement;
  private errorEl!: HTMLElement;
  private onSubmitCallback: (username: string) => void;
  private onOtherEmailCallback: () => void;

  constructor(containerId: string, onSubmit: (username: string) => void, onOtherEmail: () => void) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.onSubmitCallback = onSubmit;
    this.onOtherEmailCallback = onOtherEmail;

    this.buildDOM();
    this.wireEvents();
  }

  onActivate(): void {
    this.input.disabled = false;
    this.button.disabled = false;
    this.button.textContent = t('username.continue');
    this.errorEl.style.display = 'none';
    this.input.focus();
  }

  onDeactivate(): void {
    // no-op
  }

  showError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.style.display = 'block';
  }

  /** The server takes in nobody new. */
  showTurnedAway(message: string): void {
    this.showError(message);
    noteSubView('username', 'full');
  }

  setLoading(loading: boolean): void {
    this.input.disabled = loading;
    this.button.disabled = loading;
    this.button.textContent = t(loading ? 'username.saving' : 'username.continue');
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="login-content">
        <h1 class="login-title">${tHtml('username.title')}</h1>
        <p class="login-subtitle">${tHtml('username.sub')}</p>
        <div class="login-form">
          <input type="text" class="login-input" placeholder="${tHtml('username.label')}" aria-label="${tHtml('username.label')}" maxlength="${MAX_LENGTH}" autocomplete="off" spellcheck="false" />
          <button class="login-button">${tHtml('username.continue')}</button>
          <div class="login-error" role="alert"></div>
          <a href="#" class="login-cancel-link">${tHtml('login.otherEmail')}</a>
        </div>
      </div>
    `;

    this.input = this.container.querySelector('.login-input')!;
    this.button = this.container.querySelector('.login-button')!;
    this.errorEl = this.container.querySelector('.login-error')!;
  }

  private wireEvents(): void {
    this.button.addEventListener('click', () => this.submit());
    this.container.querySelector('.login-cancel-link')!.addEventListener('click', (e) => {
      e.preventDefault();
      this.onOtherEmailCallback();
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.submit();
    });

    this.input.addEventListener('input', () => {
      this.errorEl.style.display = 'none';
    });
  }

  private submit(): void {
    const username = this.input.value.trim();
    if (!username) {
      this.showError(t('username.error.empty'));
      return;
    }
    if (username.length > MAX_LENGTH) {
      this.showError(t('username.error.length', { max: MAX_LENGTH }));
      return;
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
      this.showError(t('username.error.letters'));
      return;
    }
    this.errorEl.style.display = 'none';
    this.onSubmitCallback(username);
  }
}
