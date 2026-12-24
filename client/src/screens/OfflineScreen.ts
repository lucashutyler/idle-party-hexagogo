import type { Screen } from './ScreenManager';
import { t } from '../i18n';
import { openWorld, rememberedHome } from '../network/worldVisits';

export class OfflineScreen implements Screen {
  private container: HTMLElement;
  private retryButton!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private homeButton!: HTMLButtonElement;
  private onRetry: () => void;

  constructor(containerId: string, onRetry: () => void) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.onRetry = onRetry;

    this.buildDOM();
    this.wireEvents();
  }

  onActivate(): void {
    this.setRetrying(false);
    const home = rememberedHome();
    this.homeButton.hidden = !home;
    if (home) this.homeButton.textContent = t('worlds.goTo', { world: home.homeName });
  }

  onDeactivate(): void {
    // no-op
  }

  setRetrying(retrying: boolean): void {
    this.retryButton.disabled = retrying;
    this.retryButton.textContent = retrying ? 'Connecting...' : 'Retry';
    this.statusEl.textContent = retrying
      ? 'Attempting to connect...'
      : 'The server is currently unavailable. This could be due to maintenance, updates, or connectivity issues.';
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="offline-content">
        <div class="offline-icon" aria-hidden="true">!</div>
        <h1 class="offline-title">Server Unavailable</h1>
        <p class="offline-status" role="status">The server is currently unavailable. This could be due to maintenance, updates, or connectivity issues.</p>
        <button class="offline-retry">Retry</button>
        <button type="button" class="pixel-btn offline-home" hidden></button>
      </div>
    `;

    this.retryButton = this.container.querySelector('.offline-retry')!;
    this.statusEl = this.container.querySelector('.offline-status')!;
    this.homeButton = this.container.querySelector('.offline-home')!;
  }

  private wireEvents(): void {
    this.homeButton.addEventListener('click', () => { openWorld(rememberedHome()?.homeUrl); });
    this.retryButton.addEventListener('click', () => {
      this.setRetrying(true);
      this.onRetry();
    });
  }
}
