import type { Screen } from './ScreenManager';
import { approveLogin } from '../network/AuthClient';

export class ApproveScreen implements Screen {
  private container: HTMLElement;
  private messageEl!: HTMLElement;
  private errorEl!: HTMLElement;
  private hintEl!: HTMLElement;
  private backLink!: HTMLAnchorElement;

  constructor(containerId: string) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.buildDOM();
  }

  onActivate(): void {
    this.messageEl.textContent = 'Approving sign-in...';
    this.errorEl.style.display = 'none';
    this.hintEl.style.display = 'none';
    this.backLink.style.display = 'none';

    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');

    // Clean URL so token doesn't linger
    history.replaceState(null, '', '/');

    if (!token) {
      this.showError('No verification token found.');
      return;
    }

    this.approve(token);
  }

  onDeactivate(): void {
    // no-op
  }

  private async approve(token: string): Promise<void> {
    try {
      const result = await approveLogin(token);
      if (result.success) {
        this.showMessage('Sign in approved!', 'Go back to the tab where you asked to sign in. You can close this one.');
      } else if (result.needsCode) {
        this.showMessage(
          'Almost there.',
          'Type the 6-digit code from this email on the screen where you asked to sign in. If you didn\'t ask, ignore the email.',
        );
      } else {
        this.showError(result.error ?? 'Approval failed. The link may have expired.');
      }
    } catch {
      this.showError('Could not connect to server.');
    }
  }

  private showMessage(message: string, hint: string): void {
    this.messageEl.textContent = message;
    this.hintEl.textContent = hint;
    this.hintEl.style.display = 'block';
  }

  private showError(message: string): void {
    this.messageEl.textContent = 'Sign-in failed';
    this.errorEl.textContent = message;
    this.errorEl.style.display = 'block';
    this.backLink.style.display = 'inline-block';
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="login-content">
        <h1 class="login-title">Idle Party RPG</h1>
        <div class="login-form verify-panel">
          <p class="verify-message" role="status">Approving sign-in...</p>
          <div class="login-error" role="alert"></div>
          <p class="approve-close-hint" style="display:none"></p>
          <a href="/" class="verify-back-link" style="display:none">Back to sign in</a>
        </div>
      </div>
    `;

    this.messageEl = this.container.querySelector('.verify-message')!;
    this.errorEl = this.container.querySelector('.login-error')!;
    this.hintEl = this.container.querySelector('.approve-close-hint')!;
    this.backLink = this.container.querySelector('.verify-back-link')!;
  }
}
