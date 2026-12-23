import type { TileClickInfo } from './ThreeWorldMap';
import type { EmoteDefinition, ForecastResult, ClientGuildHall, PartyAutoRetreatInfo, AutoRetreatPct, PlayerLook } from '@idle-party-rpg/shared';
import { classIconHtml } from '@idle-party-rpg/shared';
import { LEVEL_DANGER_TEXT, LOCKED_DETAIL, ROOM_ICONS, actionLabel, questPipClass } from './RoomActions';
import type { RoomAction } from './RoomActions';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { renderForecastPopover, renderForecastRing } from './ForecastChip';
import { forecastHeadline } from '../combat/ForecastFormat';
import { renderAssetImg, roomBackdropUrls } from './assets';
import { watchOverflow } from './scrollHint';
import type { EmotePanel } from './EmotePanel';
import { playEmoteMotion, showEmoteBubble } from './emoteMotion';
import { deferWhilePressed, setHtml } from './render';
import { WANTS_PARTY_TEXT, playerBadgesHtml, taggedNameHtml } from './guildTag';
import { lookBadgeHtml, lookTitleHtml } from './look';
import { ROOM_EFFECT_ICON } from './worldEffects';
import type { RoomEffectLine } from './worldEffects';
import { MONSTERS_ICON, metMonstersText } from './metMonsters';
import { bossCardHtml, usualForecastText } from './bossText';
import type { BossCard } from './bossText';
import { HALL_ICON, TRAINING_TEXT, hallArtUrls, hallCardHtml } from './guildHall';
import { guildRoomButtonHtml } from './guildWarText';
import type { GuildRoomSummary } from './guildWarText';

const ROOM_VIEW_MONSTERS = 8;
export const ROOM_NOTICE_MS = 6000;

export type RoomForecastState =
  | {
    result: ForecastResult;
    stale?: boolean;
    autoRetreat?: PartyAutoRetreatInfo | AutoRetreatPct | null;
    viewerLevel?: number;
  }
  | 'loading'
  | null;

/** Returns what to show for a room's forecast right now (requesting it when needed). */
export type RoomForecastProvider = (tileId: string) => RoomForecastState;

interface PartyBoxMember { username: string; className?: string; guildTag?: string; wantsParty?: boolean; mentor?: boolean; look?: PlayerLook }

/** The full room card: your own room with its actions, or another room's contents behind the sheet's Details. */
export class RoomView {
  private overlay: HTMLElement;
  private modal: HTMLElement;
  private onMove: (info: TileClickInfo) => void;
  private onUserClick?: (username: string, anchor: HTMLElement, tileCol: number, tileRow: number) => void;
  private onAction?: (action: RoomAction) => void;
  /** What the room offers. Set externally before showing; buttons on the current room, a list on a remote one. */
  actions: RoomAction[] = [];
  /** Names of the monsters met here. Set externally before showing; null hides the line. */
  metMonsters: string[] | null = null;
  /** What the room does to fights in it. */
  effects: RoomEffectLine[] = [];
  /** That recipes start in this kind of room. Set externally before showing. */
  station: string | null = null;
  /** Who holds the room, when guilds fight over it. Set externally before showing. */
  guildRoom: GuildRoomSummary | null = null;
  /** Whose hall the party stands in. Set externally before showing. */
  guildHall: ClientGuildHall | null = null;
  /** The remote room is a guild hall. */
  remoteHall = false;
  onGuildRoom: (roomId: string) => void = () => {};
  /** The timed boss that is up here or about to be. Set externally before showing. */
  boss: BossCard | null = null;
  onChallengeBoss: () => void = () => {};
  /** Offered on the current room's card. */
  emotePanel: EmotePanel | null = null;
  /** Whether the party is walking a route. Set externally before showing. */
  isTraveling = false;
  /** Stop here: end the route in whatever room the party has reached, which may be past this one. */
  onStop: () => void = () => {};
  /** GUID of the room being shown — the per-room artwork override id. Set externally before showing. */
  roomId: string | null = null;
  /** Room to forecast (null hides the forecast). Set externally before showing. */
  forecastTileId: string | null = null;
  /** Why the party can't go to this remote room; any line hides "Go to room". Set externally before showing. */
  blockedLines: string[] = [];
  /** Last shown remote-room key — used to drive the arrival transition. */
  private lastRemoteKey: string | null = null;
  private forecastProvider?: RoomForecastProvider;
  private shownForecastTileId: string | null = null;
  private forecastExpanded = false;
  private stopWatchingOverflow = (): void => {};
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    parent: HTMLElement,
    onMove: (info: TileClickInfo) => void,
    onUserClick?: (username: string, anchor: HTMLElement, tileCol: number, tileRow: number) => void,
    onAction?: (action: RoomAction) => void,
    forecastProvider?: RoomForecastProvider,
  ) {
    this.forecastProvider = forecastProvider;
    this.onMove = onMove;
    this.onUserClick = onUserClick;
    this.onAction = onAction;

    this.overlay = document.createElement('div');
    this.overlay.className = 'room-view-overlay';
    this.overlay.style.display = 'none';
    // Swallow pointer events so they can't bubble to (or be re-targeted at)
    // the canvas underneath. Clicking outside the modal dismisses.
    const stopAll = (e: Event) => { e.stopPropagation(); };
    for (const ev of ['mousedown', 'mouseup', 'click', 'touchstart', 'touchend'] as const) {
      this.overlay.addEventListener(ev, stopAll);
    }
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.hide();
      else if ((e.target as Element).closest('.boss-card-retry')) this.onChallengeBoss();
      else if (this.roomId && (e.target as Element).closest('.guild-room-link')) this.onGuildRoom(this.roomId);
    });
    wireFocusOnInteract(this.overlay);

    this.modal = document.createElement('div');
    this.modal.className = 'room-view';
    this.modal.setAttribute('role', 'dialog');
    this.modal.setAttribute('aria-modal', 'true');
    this.overlay.appendChild(this.modal);
    parent.appendChild(this.overlay);
  }

  private escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  private static classIcon(className?: string): string {
    return classIconHtml(className);
  }

  get isOpen(): boolean {
    return this.overlay.style.display !== 'none';
  }

  /** Room whose forecast is on screen right now (null when hidden or without a forecast). */
  get visibleForecastTileId(): string | null {
    return this.overlay.style.display === 'none' ? null : this.shownForecastTileId;
  }

  /** Patches the forecast slot when `tileId` is the room on screen. */
  updateForecast(tileId: string, state: RoomForecastState): void {
    if (this.overlay.style.display === 'none' || this.shownForecastTileId !== tileId) return;
    const slot = this.modal.querySelector<HTMLElement>('.room-view-forecast');
    if (slot) deferWhilePressed(slot, () => this.fillForecastSlot(slot, state));
  }

  /** Fills the monsters line in once it is known, when `roomId` is the room on screen. */
  updateMetMonsters(roomId: string, names: string[] | null): void {
    if (this.overlay.style.display === 'none' || this.roomId !== roomId) return;
    this.metMonsters = names;
    // On the modal, not the line: showing the line moves every button below it.
    deferWhilePressed(this.modal, () => this.fillMetMonsters());
  }

  /** Follows the guild room on screen, when `summary` is about it. */
  updateGuildRoom(summary: GuildRoomSummary): void {
    if (this.overlay.style.display === 'none' || this.roomId !== summary.roomId) return;
    this.guildRoom = summary;
    const slot = this.modal.querySelector<HTMLElement>('.room-view-guild');
    if (slot) deferWhilePressed(slot, () => setHtml(slot, guildRoomButtonHtml(summary)));
  }

  /** Follows the boss of the room on screen, whose time runs and whose state changes while the card is open. */
  updateBoss(roomId: string, boss: BossCard | null): void {
    if (this.overlay.style.display === 'none' || this.roomId !== roomId) return;
    const relabel = !boss !== !this.boss;
    this.boss = boss;
    if (relabel && this.shownForecastTileId && this.forecastProvider) this.updateForecast(this.shownForecastTileId, this.forecastProvider(this.shownForecastTileId));
    // On the modal, not the slot: a card that comes or goes moves every button below it.
    deferWhilePressed(this.modal, () => this.fillBoss());
  }

  /** By the player's name, on the card of the room the party is in. The card doesn't list the viewer, whose own shows on the button. */
  showEmote(username: string, emote: EmoteDefinition, own = false): void {
    if (!this.isOpen || !this.modal.classList.contains('room-view-current')) return;
    const member = own ? this.emotePanel?.button : [...this.modal.querySelectorAll<HTMLElement>('.room-party-member')].find(el => el.dataset.username === username);
    if (!member) return;
    showEmoteBubble(member, username, emote);
    playEmoteMotion(member, emote.motion);
  }

  /** The answer to something done on the card, on the card itself, which covers the map's toasts. False when the party's room isn't showing. */
  showNotice(text: string): boolean {
    const line = this.isOpen ? this.modal.querySelector<HTMLElement>('.room-view-notice') : null;
    if (!line) return false;
    clearTimeout(this.noticeTimer);
    this.fillNotice(line, text);
    this.noticeTimer = setTimeout(() => this.fillNotice(line, ''), ROOM_NOTICE_MS);
    return true;
  }

  private fillNotice(line: HTMLElement, text: string): void {
    // On the overlay: the line moves every button below it, and the modal may hold back a paint of its own.
    deferWhilePressed(this.overlay, () => { line.textContent = text; });
  }

  private fillBoss(): void {
    const slot = this.modal.querySelector<HTMLElement>('.room-view-boss');
    if (!slot) return;
    const hadFocus = slot.contains(document.activeElement);
    slot.hidden = !this.boss;
    setHtml(slot, this.boss ? bossCardHtml(this.boss) : '');
    if (hadFocus && !slot.contains(document.activeElement)) this.modal.querySelector<HTMLElement>('.room-view-close')?.focus({ preventScroll: true });
  }

  private guildRoomSlotHtml(): string {
    return this.guildRoom ? '<div class="room-view-guild"></div>' : '';
  }

  private fillMetMonsters(): void {
    const line = this.modal.querySelector<HTMLElement>('.room-view-monsters');
    if (!line) return;
    line.hidden = !this.metMonsters;
    line.textContent = this.metMonstersLine();
  }

  /** Repaints the current room's harvest button, whose wait counts down while the card is open. */
  updateHarvest(roomId: string, action: RoomAction): void {
    if (this.overlay.style.display === 'none' || this.roomId !== roomId) return;
    const index = this.actions.findIndex(({ kind }) => kind === 'harvest');
    const button = this.modal.querySelector<HTMLElement>(`[data-action-index="${index}"]`);
    if (!button) return;
    this.actions[index] = action;
    deferWhilePressed(button, () => this.fillHarvestButton(button, action));
  }

  private fillHarvestButton(button: HTMLElement, action: RoomAction): void {
    if (action.blocked) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
    setHtml(button, this.harvestButtonHtml(action));
  }

  private harvestButtonHtml(action: RoomAction): string {
    const wait = action.blocked ? `<span class="room-view-action-wait">${this.escapeHtml(action.blocked)}</span>` : '';
    return `<span class="room-view-action-icon room-view-action-icon-emoji" aria-hidden="true">${this.escapeHtml(action.icon)}</span>`
      + `<span class="room-view-action-lines"><span>${this.escapeHtml(actionLabel(action))}</span>${wait}</span>`;
  }

  private metMonstersLine(): string {
    return this.metMonsters ? `${MONSTERS_ICON} ${metMonstersText(this.metMonsters, ROOM_VIEW_MONSTERS)}` : '';
  }

  private effectsHtml(): string {
    return this.effects.map(effect =>
      `<div class="room-view-meta${effect.open ? '' : ' room-view-meta-dim'}">${ROOM_EFFECT_ICON} ${this.escapeHtml(effect.open ? effect.text : `Not now: ${effect.text}`)}</div>`).join('');
  }

  private stationHtml(): string {
    return this.station ? `<div class="room-view-meta room-view-station">${this.escapeHtml(this.station)}</div>` : '';
  }

  private metMonstersHtml(): string {
    return `<div class="room-view-meta room-view-monsters"${this.metMonsters ? '' : ' hidden'}>${this.escapeHtml(this.metMonstersLine())}</div>`;
  }

  show(info: TileClickInfo): void {
    const isCurrent = info.isCurrentTile;
    this.emotePanel?.close();
    this.modal.setAttribute('aria-label', info.roomName || (info.isUnlocked ? 'Unnamed Room' : 'Unexplored Room'));
    this.shownForecastTileId = this.forecastProvider ? this.forecastTileId : null;
    this.forecastExpanded = false;

    if (isCurrent) {
      this.renderCurrentRoom(info);
    } else {
      this.renderRemoteRoom(info);
    }

    this.overlay.style.display = 'flex';
    this.overlay.classList.toggle('room-view-overlay-current', isCurrent);
    bringToFront(this.overlay, () => this.hide(), { view: 'room', back: () => this.closeEmotes() });
    this.initForecastSlot();
    this.fillBoss();
    if (this.guildRoom) this.updateGuildRoom(this.guildRoom);
    this.watchScrolling();
    this.modal.querySelector('.boss-card-retry')?.scrollIntoView({ block: 'nearest' });

    // If we just transitioned from a remote popup at this same tile, animate
    // the modal expanding from compact → full ("you have arrived").
    if (isCurrent && this.lastRemoteKey === `${info.col},${info.row}`) {
      this.modal.classList.add('room-view-arrival');
      requestAnimationFrame(() => {
        this.modal.classList.add('room-view-arrival-active');
        setTimeout(() => {
          this.modal.classList.remove('room-view-arrival', 'room-view-arrival-active');
        }, 500);
      });
    }
    this.lastRemoteKey = isCurrent ? null : `${info.col},${info.row}`;
  }

  private renderCurrentRoom(info: TileClickInfo): void {
    this.modal.className = 'room-view room-view-current';

    const bgLayers = [...hallArtUrls(this.guildHall?.style?.id), ...roomBackdropUrls(this.roomId, info.zoneId, info.col, info.row)].map(u => `url('${u}')`).join(', ');
    const bgStyle = `background-image: ${bgLayers}; background-size: cover; background-position: center;`;

    const grouped = this.groupPlayersByParty(info.playersHere, info.partyMemberUsernames);

    const partySection = grouped.mine.length > 0
      ? this.renderPartyBox(grouped.mine, 'Your party', 'room-party-self', grouped.mineDungeonName)
      : '';
    const otherBoxes = grouped.others.map(g => this.renderPartyBox(g.members, null, 'room-party-other', g.dungeonName)).join('');
    const otherSection = otherBoxes
      ? `<div class="room-party-other-label">Other parties here</div>${otherBoxes}`
      : '';

    const actions = this.actions;
    const stopButton = this.isTraveling
      ? `<button class="room-view-action room-view-action-stop">Stop here</button>`
      : '';
    const actionButtons = actions.map((action, i) => {
      if (action.kind === 'harvest') return `<button class="room-view-action room-view-action-harvest" data-action-index="${i}"></button>`;
      const danger = action.danger && !action.locked;
      const detail = danger ? `${action.detail} · ${LEVEL_DANGER_TEXT}` : action.detail;
      const title = detail ? ` title="${this.escapeHtml(detail)}"` : '';
      const pip = pipSuffix(action);
      const icon = action.kind === 'shop'
        ? renderAssetImg('shop', action.targetId, { className: 'room-view-action-icon', label: action.name, alt: '' })
        : `<span class="room-view-action-icon room-view-action-icon-emoji${pip}">${this.escapeHtml(action.icon)}</span>`;
      const locked = action.locked
        ? `<span class="room-view-action-lock" role="img" aria-label="${LOCKED_DETAIL}">${ROOM_ICONS.lock}</span>`
        : '';
      const level = action.kind === 'travel' && !action.locked && action.detail
        ? `<span class="room-view-action-level"${danger ? ' data-danger="1"' : ''}>${this.escapeHtml(action.detail)}</span>`
        : '';
      return `<button class="room-view-action room-view-action-${action.kind}${action.locked ? ' room-view-action-locked' : ''}" data-action-index="${i}"${title}>`
        + `${icon}<span>${this.escapeHtml(actionLabel(action))}</span>${level}${locked}</button>`;
    }).join('');

    this.modal.innerHTML = `
      <div class="room-view-bg" style="${bgStyle}"></div>
      <div class="room-view-scrim"></div>
      <div class="room-view-content">
        <button class="room-view-close" aria-label="Close">×</button>
        <div class="room-view-header">
          <div class="room-view-zone">${this.escapeHtml(info.zoneName)}</div>
          <div class="room-view-name">${this.escapeHtml(info.roomName || 'Unnamed Room')}</div>
        </div>
        ${this.infoHtml(`
          ${this.guildHall ? hallCardHtml(this.guildHall) : ''}
          <div class="room-view-boss" hidden></div>
          ${this.forecastSlotHtml()}
          ${this.metMonstersHtml()}
          ${this.effectsHtml()}
          ${this.stationHtml()}
          ${this.guildRoomSlotHtml()}
          <div class="room-view-here-label">You are here</div>
          <div class="room-view-parties" role="group" aria-label="Players here">
            ${partySection}
            ${otherSection}
          </div>
        `)}
        ${this.actionsHtml(stopButton + actionButtons)}
      </div>
    `;

    this.addEmotePanel();

    this.modal.querySelector('.room-view-close')!.addEventListener('click', () => this.hide());

    this.modal.querySelector('.room-view-action-stop')?.addEventListener('click', () => {
      this.onStop();
      this.hide();
    });

    for (const el of this.modal.querySelectorAll<HTMLElement>('[data-action-index]')) {
      const index = Number(el.dataset.actionIndex);
      if (actions[index]?.kind === 'harvest') this.fillHarvestButton(el, actions[index]);
      el.addEventListener('click', () => {
        const action = actions[index];
        if (action?.blocked) return;
        this.hide();
        if (action) this.onAction?.(action);
      });
    }

    for (const el of this.modal.querySelectorAll('.room-party-member')) {
      el.addEventListener('click', () => {
        const username = el.getAttribute('data-username');
        if (username && this.onUserClick) {
          this.onUserClick(username, el as HTMLElement, info.col, info.row);
        }
      });
    }
  }

  private addEmotePanel(): void {
    if (!this.emotePanel) return;
    const { el, button } = this.emotePanel;
    this.emotePanel.refresh();
    this.modal.querySelector('.room-view-close')!.after(button);
    const notice = document.createElement('p');
    notice.className = 'room-view-notice';
    notice.setAttribute('role', 'status');
    this.modal.querySelector('.room-view-header')!.after(el, notice);
  }

  private renderRemoteRoom(info: TileClickInfo): void {
    this.modal.className = 'room-view room-view-remote';

    const grouped = this.groupPlayersByParty(info.playersHere, info.partyMemberUsernames);
    const mineBox = grouped.mine.length > 0
      ? this.renderPartyBox(grouped.mine, 'Your party', 'room-party-self', grouped.mineDungeonName)
      : '';
    const otherBoxes = grouped.others.map(g => this.renderPartyBox(g.members, null, 'room-party-other', g.dungeonName)).join('');
    const partiesBlock = (mineBox || otherBoxes)
      ? `<div class="room-view-parties" role="group" aria-label="Players here">
           ${mineBox}
           ${otherBoxes ? `<div class="room-party-other-label">Other parties here</div>${otherBoxes}` : ''}
         </div>`
      : '';

    const undiscoveredNote = !info.roomName || info.roomName === 'Unexplored Room'
      ? `<div class="room-view-meta room-view-meta-dim">Unexplored — travel here to learn more.</div>`
      : '';

    const blocked = this.blockedLines.length > 0;
    const lockBlock = blocked
      ? `<div class="room-view-lock">${this.blockedLines.map(line => `<div class="room-view-lock-line">${this.escapeHtml(line)}</div>`).join('')}</div>`
      : '';

    this.modal.innerHTML = `
      <button class="room-view-close" aria-label="Close">×</button>
      <div class="room-view-header">
        <div class="room-view-zone">${this.escapeHtml(info.zoneName)}</div>
        <div class="room-view-name">${this.escapeHtml(info.roomName || 'Unexplored Room')}</div>
      </div>
      ${this.infoHtml(`
        ${lockBlock}
        ${this.remoteHall ? `<div class="room-view-meta">${HALL_ICON} Guild hall. ${TRAINING_TEXT}</div>` : ''}
        ${info.isUnlocked ? '<div class="room-view-boss" hidden></div>' : ''}
        ${this.forecastSlotHtml()}
        ${info.isUnlocked ? this.metMonstersHtml() + this.effectsHtml() + this.stationHtml() + this.guildRoomSlotHtml() + this.renderContentsList(this.actions) : ''}
        ${partiesBlock}
        ${undiscoveredNote}
      `)}
      ${this.actionsHtml(`
        ${info.isTraversable && !blocked ? `<button class="room-view-action room-view-action-go">Go to room</button>` : ''}
        <button class="room-view-action room-view-action-cancel">Close</button>
      `)}
    `;

    this.modal.querySelector('.room-view-close')!.addEventListener('click', () => this.hide());
    this.modal.querySelector('.room-view-action-cancel')!.addEventListener('click', () => this.hide());
    this.modal.querySelector('.room-view-action-go')?.addEventListener('click', () => {
      this.onMove(info);
      this.hide();
    });
    // Clickable usernames also work in the remote-room popup.
    for (const el of this.modal.querySelectorAll('.room-party-member')) {
      el.addEventListener('click', () => {
        const username = el.getAttribute('data-username');
        if (username && this.onUserClick) {
          this.onUserClick(username, el as HTMLElement, info.col, info.row);
        }
      });
    }
  }

  private infoHtml(content: string): string {
    return `<div class="room-view-part room-view-part-info"><div class="room-view-info" role="group" aria-label="About this room">${content}</div></div>`;
  }

  private actionsHtml(buttons: string): string {
    return `<div class="room-view-part"><div class="room-view-actions">${buttons}</div></div>`;
  }

  private watchScrolling(): void {
    this.stopWatchingOverflow();
    const stops = ['.room-view-info', '.room-view-actions'].map(part => watchOverflow(this.modal.querySelector<HTMLElement>(part)!));
    this.stopWatchingOverflow = () => stops.forEach(stop => stop());
  }

  private forecastSlotHtml(): string {
    if (!this.shownForecastTileId) return '';
    return `<div class="room-view-forecast" data-tile-id="${this.escapeHtml(this.shownForecastTileId)}"></div>`;
  }

  private initForecastSlot(): void {
    const tileId = this.shownForecastTileId;
    const slot = this.modal.querySelector<HTMLElement>('.room-view-forecast');
    if (!tileId || !slot || !this.forecastProvider) return;
    slot.addEventListener('click', (e) => {
      const toggle = (e.target as HTMLElement).closest('.room-view-forecast-btn');
      if (!toggle || (toggle as HTMLButtonElement).disabled) return;
      this.forecastExpanded = !this.forecastExpanded;
      toggle.setAttribute('aria-expanded', String(this.forecastExpanded));
      const details = slot.querySelector<HTMLElement>('.room-view-forecast-details');
      if (details) details.hidden = !this.forecastExpanded;
    });
    this.fillForecastSlot(slot, this.forecastProvider(tileId));
  }

  private fillForecastSlot(slot: HTMLElement, state: RoomForecastState): void {
    if (state === null) {
      slot.hidden = true;
      setHtml(slot, '');
      return;
    }
    slot.hidden = false;
    if (state === 'loading') {
      slot.dataset.state = 'loading';
      setHtml(slot, `<button type="button" class="room-view-forecast-btn" disabled>${renderForecastRing('loading', { kind: 'room' })}`
        + '<span class="room-view-forecast-text">Estimating your chances…</span></button>');
      return;
    }
    slot.dataset.state = state.stale ? 'stale' : 'ready';
    const headline = forecastHeadline(state.result, 'room') + (state.stale ? ' · updating…' : '');
    const detailsId = `room-forecast-details-${this.shownForecastTileId ?? ''}`;
    setHtml(slot, `<button type="button" class="room-view-forecast-btn" aria-expanded="${this.forecastExpanded}" aria-controls="${this.escapeHtml(detailsId)}">`
      + renderForecastRing(state.result, { kind: 'room', stale: state.stale })
      + `<span class="room-view-forecast-text">${this.escapeHtml(this.boss ? usualForecastText(headline) : headline)}</span>`
      + '<span class="room-view-forecast-more" aria-hidden="true">ⓘ</span></button>'
      + `<div class="room-view-forecast-details" id="${this.escapeHtml(detailsId)}"${this.forecastExpanded ? '' : ' hidden'}>`
      + renderForecastPopover(state.result, {
        kind: 'room',
        autoRetreat: state.autoRetreat,
        viewerLevel: state.viewerLevel,
        stale: state.stale,
      })
      + '</div>');
  }

  /**
   * Group co-located players into "my party" + per-party other-party buckets.
   * `partyMemberUsernames` identifies the viewer's party so members of it
   * always land in `mine` (even if their `partyId` field is briefly stale
   * during join/leave transitions). Other players are bucketed by `partyId`;
   * any without a known partyId share a synthetic 'unknown' bucket so they
   * still appear rather than silently dropping.
   */
  private groupPlayersByParty(
    players: (PartyBoxMember & { partyId?: string; dungeonName?: string })[],
    partyMemberUsernames: string[],
  ): {
    mine: PartyBoxMember[];
    mineDungeonName?: string;
    others: { partyId: string; members: PartyBoxMember[]; dungeonName?: string }[];
  } {
    const myUsernames = new Set(partyMemberUsernames);
    const mine: PartyBoxMember[] = [];
    let mineDungeonName: string | undefined;
    const otherMap = new Map<string, { partyId: string; members: PartyBoxMember[]; dungeonName?: string }>();
    const unknown: PartyBoxMember[] = [];
    let unknownDungeonName: string | undefined;

    for (const p of players) {
      if (myUsernames.has(p.username)) {
        mine.push(p);
        if (p.dungeonName) mineDungeonName = p.dungeonName;
      } else if (p.partyId) {
        let group = otherMap.get(p.partyId);
        if (!group) {
          group = { partyId: p.partyId, members: [] };
          otherMap.set(p.partyId, group);
        }
        group.members.push(p);
        if (p.dungeonName) group.dungeonName = p.dungeonName;
      } else {
        unknown.push(p);
        if (p.dungeonName) unknownDungeonName = p.dungeonName;
      }
    }

    const others = Array.from(otherMap.values());
    if (unknown.length > 0) others.push({ partyId: 'unknown', members: unknown, dungeonName: unknownDungeonName });
    return { mine, mineDungeonName, others };
  }

  private renderContentsList(actions: RoomAction[]): string {
    if (actions.length === 0) return '';
    const items = actions.map(action => {
      const pip = pipSuffix(action);
      const detailText = action.locked ? `${ROOM_ICONS.lock} ${LOCKED_DETAIL}` : action.detail;
      const detail = detailText
        ? `<span class="room-view-contents-detail">${this.escapeHtml(detailText)}</span>`
        : '';
      return `<li class="room-view-contents-item">`
        + `<span class="room-view-contents-icon${pip}">${this.escapeHtml(action.icon)}</span>`
        + `<span class="room-view-contents-name">${this.escapeHtml(action.name)}</span>${detail}</li>`;
    }).join('');
    return `
      <div class="room-view-contents">
        <div class="room-view-contents-label">In this room</div>
        <ul class="room-view-contents-list">${items}</ul>
      </div>
    `;
  }

  /** Render a single party box with optional header label and dungeon tag. */
  private renderPartyBox(
    members: PartyBoxMember[],
    label: string | null,
    partyClass: string,
    dungeonName?: string,
  ): string {
    if (members.length === 0) return '';
    const tiles = members.map(p => `
      <div class="room-party-member" data-username="${this.escapeHtml(p.username)}">
        <span class="room-party-member-icon">${RoomView.classIcon(p.className)}</span>
        <span class="room-party-member-name">${taggedNameHtml(p.username, p.guildTag)}${lookBadgeHtml(p.look)}${lookTitleHtml(p.look)}</span>
        ${playerBadgesHtml(p)}
        ${p.wantsParty ? `<span class="wants-party-tag">${WANTS_PARTY_TEXT}</span>` : ''}
      </div>
    `).join('');
    const dungeonTag = dungeonName
      ? `<div class="room-party-dungeon-tag">${ROOM_ICONS.dungeon} Delving ${this.escapeHtml(dungeonName)}</div>`
      : '';
    const labelHtml = label ? `<div class="room-party-group-label">${this.escapeHtml(label)}</div>` : '';
    return `
      <div class="room-party-group ${partyClass}">
        ${labelHtml}
        ${dungeonTag}
        <div class="room-party-group-tiles">${tiles}</div>
      </div>
    `;
  }

  /** A touch on the card ranks it above its own menu, so Back asks here first. */
  private closeEmotes(): boolean {
    if (!this.emotePanel?.isOpen) return false;
    this.emotePanel.close();
    return true;
  }

  hide(): void {
    this.emotePanel?.close();
    this.overlay.style.display = 'none';
    this.shownForecastTileId = null;
    release(this.overlay);
  }
}

function pipSuffix(action: RoomAction): string {
  const pip = questPipClass(action);
  return pip ? ` ${pip}` : '';
}
