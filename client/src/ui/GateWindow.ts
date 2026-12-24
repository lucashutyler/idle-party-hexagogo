import type { ServerStateMessage, ServerWorldsMessage, WorldRow, WorldTileDefinition } from '@idle-party-rpg/shared';
import { t } from '../i18n';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { isInstalledApp } from './installedApp';
import { showMapToast } from './MapToast';
import { deferWhilePressed, setHtml } from './render';
import { isVisiting, returnHome } from './visiting';

const ANSWER_TIMEOUT_MS = 15_000;
/** The server asks the other world twice, for up to 10 seconds each, and saves in between. */
export const LEAVE_TIMEOUT_MS = 45_000;
/** Player counts and closed worlds change while the window is open. */
export const REFRESH_MS = 15_000;

interface Rooms {
  getTileOn(mapId: string, col: number, row: number): WorldTileDefinition | undefined;
}

export function isAtGate(state: ServerStateMessage | null, rooms: Rooms): boolean {
  if (!state?.party || state.dungeon) return false;
  return rooms.getTileOn(state.currentMapId, state.party.col, state.party.row)?.worldGate === true;
}

function rowHtml({ id, name, playersOnline, closed }: WorldRow, isLeaving: boolean): string {
  const status = closed ?? t('worlds.gate.online', { count: playersOnline ?? 0 });
  return `<li class="gate-row">
      <span class="gate-row-name">${escapeHtml(name)}</span>
      <span class="gate-row-status">${escapeHtml(status)}</span>
      ${closed ? '' : `<button type="button" class="social-action-btn add-friend gate-visit" data-world="${escapeHtml(id)}"${isLeaving ? ' aria-disabled="true"' : ''}>${escapeHtml(t('worlds.gate.visit', { world: name }))}</button>`}
    </li>`;
}

/** The worlds behind a world gate, open while the party stands there. See docs/architecture/worlds.md → Screens. */
export class GateWindow {
  private overlay: HTMLElement | null = null;
  private unsubscribes: (() => void)[] = [];
  private listed: ServerWorldsMessage | undefined;
  private leavingTo: string | undefined;
  private problem = '';
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly gameClient: GameClient, private readonly rooms: Rooms) {}

  open(): void {
    if (this.overlay || !isAtGate(this.gameClient.lastState, this.rooms)) return;
    const title = escapeHtml(t('worlds.gate.title'));
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal gate-modal" role="dialog" aria-label="${title}">
        <div class="player-options-header">
          <span class="player-options-title">${title}</span>
          <button type="button" class="player-options-close" aria-label="${escapeHtml(t('worlds.gate.close'))}">×</button>
        </div>
        <div class="gate-body">
          <p class="gate-note" role="status"></p>
          <div class="gate-worlds"></div>
        </div>
      </div>
    `;
    document.body.append(overlay);
    this.overlay = overlay;
    this.listed = undefined;
    this.leavingTo = undefined;
    this.problem = '';
    overlay.addEventListener('click', (e) => { void this.onClick(e); });
    bringToFront(overlay, () => this.close(), { view: 'world_gate' });
    this.unsubscribes = [
      this.gameClient.onWorlds((message) => {
        clearTimeout(this.answerTimer);
        this.listed = message;
        if (this.problem === t('worlds.gate.noAnswer')) this.problem = '';
        this.render();
      }),
      this.gameClient.onServerError((message, code) => {
        if (code !== 'world_refused' && code !== 'rate_limited') return;
        clearTimeout(this.answerTimer);
        this.leavingTo = undefined;
        this.problem = message;
        this.render();
      }),
      // The answer to a trip goes to the connection that asked.
      this.gameClient.onConnection((connected) => { if (!connected && this.leavingTo) this.fail(); }),
      this.gameClient.subscribe((state) => { if (!this.leavingTo && !isAtGate(state, this.rooms)) this.close(); }),
    ];
    if (!isVisiting()) {
      this.ask();
      this.refreshTimer = setInterval(() => { if (!this.leavingTo && !document.hidden) this.ask(); }, REFRESH_MS);
    }
    this.render();
  }

  close(): void {
    clearTimeout(this.answerTimer);
    clearInterval(this.refreshTimer);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
  }

  private ask(): void {
    clearTimeout(this.answerTimer);
    if (!this.gameClient.sendRequestWorlds()) {
      this.fail();
      return;
    }
    this.answerTimer = setTimeout(() => this.fail(), ANSWER_TIMEOUT_MS);
  }

  private fail(): void {
    clearTimeout(this.answerTimer);
    this.leavingTo = undefined;
    this.problem = t('worlds.gate.noAnswer');
    this.render();
  }

  private async onClick(e: Event): Promise<void> {
    const target = e.target as HTMLElement;
    if (target === this.overlay || target.closest('.player-options-close')) {
      this.close();
      return;
    }
    const button = target.closest<HTMLElement>('button');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    if (button.matches('.gate-return')) void returnHome(this.gameClient);
    if (button.matches('.gate-retry')) {
      this.problem = '';
      this.ask();
      this.render();
    }
    const world = this.listed?.worlds.find(({ id }) => id === button.dataset.world);
    if (world && await this.isSure(world)) this.leave(world);
  }

  private isSure({ name }: WorldRow): Promise<boolean> {
    const notes = [
      ...(this.listed?.hasDeals ? [t('worlds.confirm.deals')] : []),
      ...(isInstalledApp() ? [t('worlds.confirm.installed', { world: name })] : []),
    ];
    return confirmDialog({
      title: t('worlds.confirm.title', { world: name }),
      facts: [
        { label: t('worlds.confirm.comes'), text: t('worlds.confirm.comes.text') },
        { label: t('worlds.confirm.stays'), text: t('worlds.confirm.stays.text') },
        { label: t('worlds.confirm.there'), text: t('worlds.confirm.there.text') },
      ],
      ...(notes.length > 0 ? { note: { text: notes.join(' ') } } : {}),
      confirmLabel: t('worlds.gate.visit', { world: name }),
      cancelLabel: t('worlds.stay'),
    });
  }

  /** Ends with a refusal, or with this page going to the other world. */
  private leave({ id, name }: WorldRow): void {
    // It closes by itself when the party walks off, also behind the question.
    if (!this.overlay) {
      showMapToast(document.body, t('worlds.gate.walkedOff'));
      return;
    }
    clearTimeout(this.answerTimer);
    if (!this.gameClient.sendVisitWorld(id)) {
      this.fail();
      return;
    }
    this.problem = '';
    this.leavingTo = name;
    this.answerTimer = setTimeout(() => this.fail(), LEAVE_TIMEOUT_MS);
    this.render();
  }

  private render(): void {
    const { overlay, listed, leavingTo } = this;
    if (!overlay) return;
    const state = this.gameClient.lastState;
    const guestHome = state?.visiting?.homeName;
    const note = leavingTo ? t('worlds.leaving', { world: leavingTo })
      : this.problem ? this.problem
      : guestHome !== undefined ? t('worlds.gate.guest', { world: guestHome })
      : !listed ? t('worlds.gate.loading')
      : listed.worlds.length === 0 ? t('worlds.gate.none') : t('worlds.gate.text');
    const html = guestHome !== undefined
      ? `<button type="button" class="social-action-btn add-friend gate-return">${escapeHtml(t('worlds.returnTo', { world: guestHome }))}</button>`
      : listed ? `<ul class="gate-rows">${listed.worlds.map(world => rowHtml(world, leavingTo !== undefined)).join('')}</ul>`
      : this.problem ? `<button type="button" class="social-action-btn gate-retry">${escapeHtml(t('worlds.gate.retry'))}</button>` : '';
    deferWhilePressed(overlay, () => {
      setHtml(overlay.querySelector('.gate-note')!, escapeHtml(note));
      setHtml(overlay.querySelector('.gate-worlds')!, html);
    });
  }
}
