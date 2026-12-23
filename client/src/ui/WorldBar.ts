import type { ClientBoss } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { bossTimeText, bossTitle, currentBosses } from './bossText';
import { escapeHtml } from './ItemIcon';
import { leadsParty } from './partyRole';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { worldStatus } from './worldEffects';
import type { WorldStatus } from './worldEffects';

const REPAINT_MS = 30_000;

/** The world events and room effects at work, which a tap explains, and the timed bosses, which a tap finds on the map. See docs/architecture/client.md → World events. */
export class WorldBar {
  private status: WorldStatus | null = null;
  private bosses: ClientBoss[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly gameClient: GameClient,
    private readonly worldCache: Pick<WorldCache, 'getTileOn' | 'getTileTypeDef'>,
    private readonly showRoom: (roomId: string) => void = () => {},
  ) {
    root.hidden = true;
    root.addEventListener('click', (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest('.boss-bar')) this.openBosses();
      else if (e.target.closest('.world-bar') && this.status) showWorldStatus(this.status);
    });
    gameClient.subscribe(() => this.repaint(), { replay: true });
    setInterval(() => this.repaint(), REPAINT_MS);
  }

  private repaint(): void {
    deferWhilePressed(this.root, () => {
      this.status = worldStatus(this.gameClient.lastState, this.worldCache);
      this.bosses = currentBosses(this.gameClient.lastState).filter(boss => !boss.paid);
      this.root.hidden = !this.status && this.bosses.length === 0;
      setHtml(this.root, (this.status ? barHtml(this.status) : '') + (this.bosses.length > 0 ? bossBarHtml(this.bosses, leadsParty(this.gameClient.lastState)) : ''));
    });
  }

  private openBosses(): void {
    if (this.bosses.length === 1) this.showRoom(this.bosses[0].tileId);
    else if (this.bosses.length > 1) showBossList(this.bosses, this.showRoom);
  }
}

/** "Lost · 24 min left" once the party has stood down. */
function bossProgressText(boss: ClientBoss, retryHint = ''): string {
  return (boss.stoodDown ? `Lost${retryHint} · ` : '') + bossTimeText(boss);
}

/** What matters most comes first on its line: beside an event on a narrow phone the rest is cut off. */
function bossBarHtml([first, ...others]: ClientBoss[], leads: boolean): string {
  const time = bossProgressText(first, leads && others.length === 0 ? ' · tap to try again' : '');
  const more = others.length > 0 ? ` · +${others.length} more` : '';
  return `<button type="button" class="world-bar boss-bar">`
    + `<span class="world-bar-title">${escapeHtml(bossTitle(first))}</span>`
    + `<span class="world-bar-detail">${escapeHtml(`${time}${more} · ${first.roomName}`)}</span>`
    + `<span class="visually-hidden">${others.length > 0 ? 'Show all timed bosses' : 'Show on the map'}</span></button>`;
}

function showBossList(bosses: readonly ClientBoss[], showRoom: (roomId: string) => void): void {
  const overlay = openListDialog('Timed bosses', bosses.map(boss => `<li class="confirm-list-row">
        <span class="confirm-list-text">${escapeHtml(bossTitle(boss))}</span>
        <span class="confirm-list-detail">${escapeHtml(bossProgressText(boss))}</span>
        <button type="button" class="pixel-btn boss-list-show" data-room-id="${escapeHtml(boss.tileId)}">Show ${escapeHtml(boss.roomName)}</button>
      </li>`).join(''));
  overlay.element.addEventListener('click', (e) => {
    const roomId = (e.target as Element).closest<HTMLElement>('.boss-list-show')?.dataset.roomId;
    if (!roomId) return;
    overlay.close();
    showRoom(roomId);
  });
}

function barHtml({ title, detail }: WorldStatus): string {
  return `<button type="button" class="world-bar" aria-label="${escapeHtml(`${title}. ${detail}`)}">`
    + `<span class="world-bar-title">${escapeHtml(title)}</span>`
    + `<span class="world-bar-detail">${escapeHtml(detail)}</span></button>`;
}

export function showWorldStatus({ rows }: WorldStatus): void {
  openListDialog('What changes your fights', rows.map(row => `<li class="confirm-list-row">
        <span class="confirm-list-text">${escapeHtml(row.title)}</span>
        <span class="confirm-list-warning world-status-text">${escapeHtml(row.text)}</span>
        ${row.time ? `<span class="confirm-list-detail">${escapeHtml(row.time)}</span>` : ''}
      </li>`).join(''));
}

function openListDialog(title: string, rowsHtml: string): { element: HTMLElement; close: () => void } {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `
    <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="confirm-title">${title}</div>
      <ul class="confirm-list" tabindex="0">${rowsHtml}</ul>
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
  return { element: overlay, close };
}
