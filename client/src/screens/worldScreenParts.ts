import { escapeHtml } from '../ui/ItemIcon';
import { deferWhilePressed, setHtml } from '../ui/render';

export interface WorldScreenButton {
  act: string;
  label: string;
  look?: 'main' | 'plain' | 'link';
}

/** A full-page message with a few buttons, for when no game can be shown. `text` is markup. */
export interface WorldScreenView {
  title: string;
  text: string[];
  buttons: WorldScreenButton[];
}

const BUTTON_CLASSES = { main: 'offline-retry', plain: 'pixel-btn', link: 'world-screen-link' } as const;

export class WorldScreenPage {
  private readonly body: HTMLElement;
  private readonly note: HTMLElement;
  private busy = false;

  constructor(private readonly container: HTMLElement, onAct: (act: string) => void) {
    container.innerHTML = `
      <div class="offline-content world-screen">
        <div class="world-screen-icon" aria-hidden="true">🌐</div>
        <div class="world-screen-body" aria-live="polite"></div>
        <p class="world-screen-note" role="status"></p>
      </div>
    `;
    this.body = container.querySelector('.world-screen-body')!;
    this.note = container.querySelector('.world-screen-note')!;
    container.addEventListener('click', (e) => {
      const button = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (button && button.getAttribute('aria-disabled') !== 'true') onAct(button.dataset.act!);
    });
  }

  show({ title, text, buttons }: WorldScreenView): void {
    const off = this.busy ? ' aria-disabled="true"' : '';
    const html = `<h1 class="offline-title">${escapeHtml(title)}</h1>
      ${text.map(line => `<p class="offline-status">${line}</p>`).join('')}
      ${buttons.length > 0 ? `<div class="world-screen-actions">${buttons.map(({ act, label, look = 'plain' }) =>
        `<button type="button" class="${BUTTON_CLASSES[look]}" data-act="${act}"${off}>${escapeHtml(label)}</button>`).join('')}</div>` : ''}`;
    deferWhilePressed(this.container, () => { setHtml(this.body, html); });
  }

  /** While something is asked for, the buttons wait. Call `show` after it. */
  setBusy(busy: boolean): void {
    this.busy = busy;
  }

  say(text: string): void {
    if (this.note.textContent !== text) this.note.textContent = text;
  }
}
