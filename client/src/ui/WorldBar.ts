import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { worldStatus } from './worldEffects';
import type { WorldStatus } from './worldEffects';

const REPAINT_MS = 30_000;

/** The world events and room effects at work, on the battle screen. A tap explains them. See docs/architecture/client.md → World events. */
export class WorldBar {
  private status: WorldStatus | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly gameClient: GameClient,
    private readonly worldCache: Pick<WorldCache, 'getTileOn' | 'getTileTypeDef'>,
  ) {
    root.hidden = true;
    root.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('.world-bar') && this.status) showWorldStatus(this.status);
    });
    gameClient.subscribe(() => this.repaint(), { replay: true });
    setInterval(() => this.repaint(), REPAINT_MS);
  }

  private repaint(): void {
    deferWhilePressed(this.root, () => {
      this.status = worldStatus(this.gameClient.lastState, this.worldCache);
      this.root.hidden = !this.status;
      setHtml(this.root, this.status ? barHtml(this.status) : '');
    });
  }
}

function barHtml({ title, detail }: WorldStatus): string {
  return `<button type="button" class="world-bar" aria-label="${escapeHtml(`${title}. ${detail}`)}">`
    + `<span class="world-bar-title">${escapeHtml(title)}</span>`
    + `<span class="world-bar-detail">${escapeHtml(detail)}</span></button>`;
}

export function showWorldStatus({ rows }: WorldStatus): void {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `
    <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="What changes your fights">
      <div class="confirm-title">What changes your fights</div>
      <ul class="confirm-list" tabindex="0">${rows.map(row => `<li class="confirm-list-row">
        <span class="confirm-list-text">${escapeHtml(row.title)}</span>
        <span class="confirm-list-warning world-status-text">${escapeHtml(row.text)}</span>
        ${row.time ? `<span class="confirm-list-detail">${escapeHtml(row.time)}</span>` : ''}
      </li>`).join('')}</ul>
      <div class="confirm-actions"><button type="button" class="pixel-btn confirm-ok">Close</button></div>
    </div>
  `;
  const close = (): void => {
    release(overlay);
    overlay.remove();
  };
  overlay.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === overlay || (e.target as Element).closest('.confirm-ok')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close);
  overlay.querySelector<HTMLElement>('.confirm-ok')!.focus({ preventScroll: true });
}
