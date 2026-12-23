import type { EmoteDefinition } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { escapeHtml } from './ItemIcon';
import { registerDismiss, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const EMOTE_ICON = '👋';
export const EMOTE_COOLDOWN_MS = 1000;
/** "Too fast" can be about anything the player does, so only one this soon after an emote is taken to be about it. */
export const EMOTE_REFUSAL_MS = 3000;
const RING_QUERY = '(min-width: 860px) and (min-height: 600px)';
const RING_MIN = 4;
const RING_MAX = 8;
const GRID_COLS = 4;

export interface EmotePanelOptions {
  gameClient: Pick<GameClient, 'sendUseEmote' | 'onServerError'>;
  emotes: () => EmoteDefinition[];
  /** Tells the player why an emote didn't go out. */
  notify: (text: string) => void;
  onOpen?: () => void;
  buttonClass: string;
}

/** Refusals carry no name of who asked, so the panel used last takes them. */
let lastUsed: EmotePanel | null = null;
let lastUsedAt = 0;
let panelCount = 0;

/** The button and the menu of emotes it opens: a ring on a big screen, a grid on others. The owner puts both on the page. */
export class EmotePanel {
  readonly button = document.createElement('button');
  readonly el = document.createElement('div');
  private offered = true;
  private showsAll = false;
  private cooldown: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: EmotePanelOptions) {
    const { button, el } = this;
    el.id = `emote-panel-${++panelCount}`;
    el.className = 'emote-panel';
    el.setAttribute('role', 'menu');
    el.setAttribute('aria-label', 'Emotes');
    el.hidden = true;
    button.type = 'button';
    button.className = `emote-btn ${options.buttonClass}`;
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', el.id);
    button.innerHTML = `<span aria-hidden="true">${EMOTE_ICON}</span>`;
    button.setAttribute('aria-label', 'Emotes');
    button.title = 'Emotes';
    button.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    el.addEventListener('click', (e) => {
      const id = (e.target as Element).closest<HTMLElement>('.emote-choice')?.dataset.emote;
      if (id !== undefined) this.use(id);
      else if ((e.target as Element).closest('.emote-more')) this.showAll();
    });
    el.addEventListener('keydown', e => this.onKey(e));
    options.gameClient.onServerError((message, code) => {
      if (lastUsed !== this) return;
      if (code === 'emote_refused' || (code === 'rate_limited' && Date.now() - lastUsedAt < EMOTE_REFUSAL_MS)) options.notify(message);
    });
    this.refresh();
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Whether an emote makes sense where the panel is; `refresh` also reads the list again. */
  setOffered(offered: boolean): void {
    this.offered = offered;
    this.refresh();
  }

  refresh(): void {
    this.button.hidden = !this.offered || this.options.emotes().length === 0;
    if (!this.isOpen) return;
    if (this.button.hidden) this.close();
    else deferWhilePressed(this.el, () => this.paint());
  }

  open(): void {
    if (this.isOpen || this.button.hidden) return;
    this.options.onOpen?.();
    this.showsAll = false;
    this.paint();
    this.el.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    registerDismiss(this.el, () => this.close());
    this.items()[0]?.focus({ preventScroll: true });
  }

  close(): void {
    clearTimeout(this.cooldown);
    this.cooldown = undefined;
    if (!this.isOpen) return;
    const hadFocus = this.el.contains(document.activeElement);
    this.el.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    release(this.el);
    if (hadFocus) this.button.focus({ preventScroll: true });
  }

  private use(emoteId: string): void {
    if (this.cooldown !== undefined) return;
    if (!this.options.gameClient.sendUseEmote(emoteId)) {
      this.options.notify(OFFLINE_NOTICE);
      return;
    }
    lastUsed = this;
    lastUsedAt = Date.now();
    for (const item of this.items()) item.setAttribute('aria-disabled', 'true');
    this.cooldown = setTimeout(() => this.close(), EMOTE_COOLDOWN_MS);
  }

  private showAll(): void {
    this.showsAll = true;
    this.paint();
    this.items()[0]?.focus({ preventScroll: true });
  }

  private items(): HTMLElement[] {
    return [...this.el.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  }

  private paint(): void {
    const emotes = this.options.emotes();
    const ring = !this.showsAll && emotes.length >= RING_MIN && (window.matchMedia?.(RING_QUERY).matches ?? false);
    const shown = ring ? emotes.slice(0, RING_MAX) : emotes;
    this.el.toggleAttribute('data-ring', ring);
    const choices = shown.map(({ id, icon, name }, i) =>
      `<button type="button" class="emote-choice" role="menuitem" tabindex="${i === 0 ? 0 : -1}" data-emote="${escapeHtml(id)}" title="${escapeHtml(name)}"${ring ? ` style="--turn:${(i / shown.length).toFixed(4)}turn"` : ''}>`
      + `<span class="emote-choice-icon" aria-hidden="true">${escapeHtml(icon)}</span><span class="emote-choice-name">${escapeHtml(name)}</span></button>`);
    if (shown.length < emotes.length) choices.push(`<button type="button" class="emote-more" role="menuitem" tabindex="-1">More</button>`);
    if (setHtml(this.el, choices.join('')) || this.cooldown !== undefined) return;
    for (const item of this.items()) item.removeAttribute('aria-disabled');
  }

  private onKey(e: KeyboardEvent): void {
    const items = this.items();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const row = this.el.hasAttribute('data-ring') ? 1 : GRID_COLS;
    const last = items.length - 1;
    const to = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      ArrowDown: Math.min(last, at + row),
      ArrowUp: Math.max(0, at - row),
      Home: 0,
      End: last,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    items[at].tabIndex = -1;
    items[to].tabIndex = 0;
    items[to].focus();
  }
}
