import type { ServerStateMessage } from '@idle-party-rpg/shared';
import { classIconHtml } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { artworkUrl, renderTrackedImg } from './assets';
import { playerNameHtml } from './guildTag';
import { deferWhilePressed, setHtml } from './render';
import { isTravelling, routeSummary } from './routeSummary';

/** Gold chip text: full number below 10 000, otherwise `12.3k` / `1.2M`. */
export function formatGoldChip(gold: number): string {
  if (gold < 10_000) return gold.toLocaleString();
  if (gold < 1_000_000) return `${trimDecimal(gold / 1_000)}k`;
  if (gold < 1_000_000_000) return `${trimDecimal(gold / 1_000_000)}M`;
  return `${trimDecimal(gold / 1_000_000_000)}B`;
}

function trimDecimal(n: number): string {
  const floored = Math.floor(n * 10) / 10;
  return floored >= 100 ? String(Math.floor(floored)) : floored.toFixed(1).replace(/\.0$/, '');
}

export interface HudStatus {
  room: string;
  detail: string;
}

/** The HUD's two status lines. A walking destination is named only once it has been explored. */
export function hudStatus(
  state: ServerStateMessage,
  worldCache: Pick<WorldCache, 'getTileOn' | 'getTileByGuid'>,
  connected: boolean,
): HudStatus {
  const { col, row } = state.party;
  const room = worldCache.getTileOn(state.currentMapId, col, row)?.name ?? state.zoneName;
  if (!connected) return { room, detail: 'Reconnecting…' };
  if (isTravelling(state.party)) return { room, detail: `→ ${routeSummary(state, worldCache)}` };
  if (state.dungeon) {
    return { room, detail: `${state.dungeon.name} · Floor ${state.dungeon.floor}/${state.dungeon.totalFloors}` };
  }
  return { room, detail: state.zoneName };
}

const GEAR_ICON = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M6.9 1h2.2l.3 1.9 1.2.5 1.6-1.1 1.5 1.5-1.1 1.6.5 1.2 1.9.3v2.2l-1.9.3-.5 1.2 1.1 1.6-1.5 1.5-1.6-1.1-1.2.5-.3 1.9H6.9l-.3-1.9-1.2-.5-1.6 1.1-1.5-1.5 1.1-1.6-.5-1.2L1 9.1V6.9l1.9-.3.5-1.2-1.1-1.6 1.5-1.5 1.6 1.1 1.2-.5zM8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"/></svg>';

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Top bar: avatar and level (Settings), status lines (Map), gold (Hero), notification bell slot. */
export class TopHud {
  private container: HTMLElement;
  private avatarEl: HTMLElement;
  private levelEl: HTMLElement;
  private roomEl: HTMLElement;
  private detailEl: HTMLElement;
  private zoneEl: HTMLElement;
  private nameEl: HTMLElement;
  private playerBtn: HTMLElement;
  private goldNameEl: HTMLElement;
  private goldEl: HTMLElement;
  private forcedHidden = false;
  private hasCharacter = false;
  private connected = true;

  constructor(private gameClient: GameClient, private worldCache: WorldCache) {
    this.container = document.getElementById('top-hud')!;
    this.container.innerHTML = `
      <button type="button" class="top-hud-player" data-nav="settings" aria-label="Settings">
        <span class="top-hud-avatar"></span>
        <span class="top-hud-level">1</span>
        <span class="top-hud-gear">${GEAR_ICON}</span>
      </button>
      <button type="button" class="top-hud-status" data-nav="map">
        <span class="visually-hidden">Open map</span>
        <span class="top-hud-status-lines">
          <span class="top-hud-room"></span>
          <span class="top-hud-detail"></span>
          <span class="top-hud-zone"></span>
        </span>
        <span class="top-hud-name"></span>
      </button>
      <button type="button" class="top-hud-gold" data-nav="items">
        <span class="top-hud-gold-coin"></span>
        <span class="top-hud-gold-amount" aria-hidden="true">0</span>
        <span class="top-hud-gold-name visually-hidden"></span>
      </button>
      <div class="top-hud-bell-slot"></div>
    `;
    this.avatarEl = this.container.querySelector('.top-hud-avatar')!;
    this.levelEl = this.container.querySelector('.top-hud-level')!;
    this.roomEl = this.container.querySelector('.top-hud-room')!;
    this.detailEl = this.container.querySelector('.top-hud-detail')!;
    this.zoneEl = this.container.querySelector('.top-hud-zone')!;
    this.nameEl = this.container.querySelector('.top-hud-name')!;
    this.playerBtn = this.container.querySelector('.top-hud-player')!;
    this.goldNameEl = this.container.querySelector('.top-hud-gold-name')!;
    this.goldEl = this.container.querySelector('.top-hud-gold-amount')!;

    gameClient.subscribe(() => this.paint(), { replay: true });
    gameClient.onConnection((connected) => {
      this.connected = connected;
      this.paint();
    });
  }

  setVisible(visible: boolean): void {
    this.forcedHidden = !visible;
    this.applyVisibility();
  }

  private paint(): void {
    const state = this.gameClient.lastState;
    const char = state?.character;
    this.hasCharacter = !!char;
    this.applyVisibility();
    if (!state || !char) return;

    const status = hudStatus(state, this.worldCache, this.connected);
    setText(this.roomEl, status.room);
    setText(this.detailEl, status.detail);
    setText(this.zoneEl, state.zoneName);
    this.detailEl.toggleAttribute('data-route', isTravelling(state.party) && !state.dungeon);
    this.playerBtn.setAttribute('aria-label', `Settings, level ${char.level}`);
    this.container.toggleAttribute('data-offline', !this.connected);
    setHtml(this.nameEl, playerNameHtml(state.username));
    setText(this.levelEl, String(char.level));
    setText(this.goldEl, formatGoldChip(char.gold));
    setText(this.goldNameEl, `${char.gold.toLocaleString()} gold`);
    deferWhilePressed(this.container, () => setHtml(
      this.avatarEl,
      renderTrackedImg(artworkUrl('class', char.className), { className: 'top-hud-avatar-img', alt: char.className })
        + `<span class="top-hud-avatar-icon">${classIconHtml(char.className)}</span>`,
    ));
  }

  private applyVisibility(): void {
    this.container.style.display = this.hasCharacter && !this.forcedHidden ? '' : 'none';
  }
}
