import { VIEW_PARAM, WATCH_PARAM } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { showMapToast } from './MapToast';

/** Read-only view of a player's game, for super admins. See docs/architecture/admin-dashboard.md → View as player. */

/** Chat is left out of a view, and the settings would be the admin's own. */
export const VIEW_ONLY_TABS_HIDDEN: ReadonlySet<string> = new Set(['chat', 'settings']);

export function viewIdFromAddress(search = window.location.search): string | null {
  return new URLSearchParams(search).get(VIEW_PARAM) || null;
}

/** Added to a page load that must answer about the player in the view, not the admin looking. */
export function watchQuery(): string {
  const viewId = viewIdFromAddress();
  return viewId ? `?${WATCH_PARAM}=${encodeURIComponent(viewId)}` : '';
}

export function viewAddress(viewId: string): string {
  return `/?${VIEW_PARAM}=${encodeURIComponent(viewId)}`;
}

/** The page runs with the admin's own cookie and browser storage, so it may change neither. */
export function lockPageForViewing(target: Window & typeof globalThis = window): void {
  const load = target.fetch.bind(target);
  target.fetch = (input, init) => {
    const method = (init?.method ?? (input instanceof target.Request ? input.method : 'GET')).toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return Promise.reject(new TypeError('This page is only for looking.'));
    return load(input, init);
  };
  target.navigator.sendBeacon = () => false;
  for (const change of ['setItem', 'removeItem', 'clear'] as const) target.Storage.prototype[change] = () => {};
}

export class ViewBanner {
  private readonly text: HTMLElement;
  private ended = false;

  constructor(gameClient: GameClient, host: HTMLElement = document.body) {
    document.documentElement.dataset.viewOnly = '';
    host.querySelector('.view-banner')?.remove();
    const el = document.createElement('div');
    el.className = 'view-banner';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span class="view-banner-text"></span><button type="button" class="view-banner-end">End view</button>';
    this.text = el.querySelector('.view-banner-text')!;
    this.text.textContent = 'Opening the view...';
    el.querySelector('button')!.addEventListener('click', () => leaveView());
    host.append(el);

    gameClient.subscribe(state => {
      if (!this.ended) this.show(`Viewing as ${state.username}. Read only.`);
    }, { replay: true });
    gameClient.onServerError((message, code) => {
      if (code === 'view_only') showMapToast(document.body, message);
    });
  }

  end(reason: string): void {
    this.ended = true;
    this.show(reason);
  }

  private show(text: string): void {
    if (this.text.textContent !== text) this.text.textContent = text;
  }
}

/** Browsers only close a tab that a script opened, so the World Manager is the way out when this one stays. */
function leaveView(): void {
  window.close();
  window.location.assign('/admin');
}
