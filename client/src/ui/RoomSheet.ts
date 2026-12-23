import { classIconHtml, codexRefKey } from '@idle-party-rpg/shared';
import type { RoomLockInfo } from '@idle-party-rpg/shared';
import { usualForecastText } from './bossText';
import { forecastHeadline, forecastVerdict } from '../combat/ForecastFormat';
import { artworkUrl, placeholderUrl, roomBackdropUrls } from './assets';
import { renderForecastRing } from './ForecastChip';
import { lockCardAction, renderLockCard } from './LockCard';
import type { LockCardAction, LockCardContext } from './LockCard';
import { registerDismiss, release } from './ModalStack';
import { escapeHtml } from './ItemIcon';
import { PARTY_FOG_DETAIL, PARTY_FOG_ICON, PARTY_FOG_NOTE } from './partyFog';
import { STATION_TEXT } from './craftStation';
import type { Station } from './craftStation';
import { deferWhilePressed, setHtml } from './render';
import { LEVEL_DANGER_TEXT, LOCKED_DETAIL, ROOM_ICONS, actionLabel, compactActions, questPipClass } from './RoomActions';
import type { RoomAction } from './RoomActions';
import type { RoomForecastProvider, RoomForecastState } from './RoomView';
import type { TileClickInfo } from './ThreeWorldMap';
import { routeUnknown } from './routePreview';
import type { RoutePreview } from './routePreview';
import type { LevelNote } from './roomLevels';
import { ROOM_EFFECT_ICON } from './worldEffects';
import type { RoomEffectLine } from './worldEffects';
import { WANTS_PARTY_TEXT, playerBadgesHtml, taggedNameHtml } from './guildTag';
import { lookBadgeHtml, lookTitleHtml } from './look';
import { HALL_ICON, hallArtUrls } from './guildHall';
import type { HallNote } from './guildHall';
import { guildRoomButtonHtml } from './guildWarText';
import type { GuildRoomSummary } from './guildWarText';

export const ROOM_SHEET_FORECAST_DEBOUNCE_MS = 250;
export const DUNGEON_TRAVEL_LOCK_TEXT = 'Leave the dungeon before traveling';
export const SETTING_OFF_TEXT = 'Setting off…';
const LOCK_PULSE_CLASS = 'room-sheet-lock-pulse';
const MAIN_STORY_ICON = '★';

export interface RoomSheetModel {
  info: TileClickInfo;
  actions: RoomAction[];
  /** Players outside the viewer's party in this room. */
  othersHere: number;
  roomId: string | null;
  typeId: string | null;
  /** Room to forecast; null hides the chip. */
  forecastTileId: string | null;
  inDungeon: boolean;
  /** No pack this room can roll pays anyone XP. */
  paysNoXp: boolean;
  /** Set for a guild hall, where fights pay nothing at all. */
  hall?: HallNote;
  /** The monsters' levels ("Lv 16–17"); null when the world sends none for the room. */
  levels: LevelNote | null;
  /** Main-story quest the map marks the room in gold for; shown while the room is unexplored. */
  mainStory: string | null;
  /** Explored by the viewer but not by everyone in the party. */
  partyFog?: boolean;
  /** What the room does to fights in it; shown once it is explored. */
  effects?: RoomEffectLine[];
  /** The kind of room this is, when recipes start in it; shown once it is explored. */
  station?: Station | null;
  /** The timed boss that is up here or about to be. */
  boss?: { title: string; state: string };
  /** Who holds the room, when guilds fight over it and the viewer has found it. */
  guildRoom?: GuildRoomSummary;
  /** Why the party can't go in, one line per unmet requirement; null when nothing the client can see stops it. */
  lock: string[] | null;
  /** How the party would get there; null when the client can't tell. */
  route: RoutePreview | null;
  /** What the sheet says about the way there (see routePreviewLines). */
  routeLines: string[];
  /** Another player is in the party: they may know a door the viewer doesn't, so an unknown way keeps Go. */
  partyHasOthers: boolean;
  /** Who reads the lock card, when the server sends one. */
  lockContext: LockCardContext;
}

export interface RoomSheetHandlers {
  onGo: (info: TileClickInfo) => void;
  onDetails: (info: TileClickInfo) => void;
  onUserClick: (username: string, anchor: HTMLElement, col: number, row: number) => void;
  onDismiss: () => void;
  onGuildRoom: (roomId: string) => void;
  onLockAction: (action: LockCardAction) => void;
}

function isExplored(info: TileClickInfo): boolean {
  return info.isUnlocked || info.isCurrentTile;
}

/** An unknown way withholds Go only from a lone player; with others along, the server judges. */
function routeBlocksGo(model: RoomSheetModel): boolean {
  return routeUnknown(model.route) && !model.partyHasOthers;
}

function blockedLines(model: RoomSheetModel): string[] {
  return [...(model.lock ?? []), ...(routeBlocksGo(model) ? model.routeLines : [])];
}

/** The one line under the name about the way there, when it isn't already in the lock block. */
function routeNote(model: RoomSheetModel): string | null {
  if (routeBlocksGo(model)) return null;
  return model.routeLines[0] ?? null;
}

/** First on the line, so a long name after it is what the ellipsis cuts. */
function levelHtml({ levels }: RoomSheetModel): string {
  if (!levels) return '';
  const danger = levels.danger ? ` data-danger="1" title="${LEVEL_DANGER_TEXT}"` : '';
  return `<span class="room-sheet-sub-level"${danger}>${escapeHtml(levels.text)}</span>`;
}

function effectsHtml(effects: readonly RoomEffectLine[] = []): string {
  const open = effects.filter(effect => effect.open);
  if (open.length === 0) return '';
  const title = open.map(effect => effect.text).join('\n');
  return `<span class="room-sheet-sub-effects" title="${escapeHtml(title)}">${ROOM_EFFECT_ICON} ${escapeHtml(open.map(effect => effect.short).join(', '))}</span>`;
}

/** Last on the line, so it never pushes a warning out; the bottom sheet leaves the kind of room out to fit more of it. */
function stationHtml(station: Station | null | undefined): string {
  if (!station) return '';
  return `<span class="room-sheet-sub-station">${escapeHtml(station.icon)}<span class="room-sheet-station-kind">${escapeHtml(station.name)}: </span>${STATION_TEXT}</span>`;
}

/** Every action by name for the side sheet; the bottom sheet hides those marked as left out and shows their count. */
function actionsHtml(actions: readonly RoomAction[]): string {
  if (actions.length === 0) return '';
  const { shown, more } = compactActions(actions);
  const left = actions.filter(action => !shown.includes(action));
  const icons = actions.map(action => {
    const pip = questPipClass(action);
    const detail = action.locked ? ` · ${LOCKED_DETAIL}` : action.detail ? ` · ${action.detail}` : '';
    const classes = ['room-sheet-action', action.locked ? 'room-sheet-action-locked' : ''].filter(Boolean).join(' ');
    return `<span class="${classes}"${left.includes(action) ? ' data-left-out="1"' : ''} title="${escapeHtml(action.name + detail)}">`
      + `<span class="room-sheet-action-icon${pip ? ` ${pip}` : ''}">${escapeHtml(action.icon)}</span>`
      + `<span class="room-sheet-action-name">${escapeHtml(action.name)}</span></span>`;
  }).join('');
  const count = more > 0 ? `<span class="room-sheet-actions-more" title="${escapeHtml(left.map(({ name }) => name).join(', '))}">+${more}</span>` : '';
  return `<div class="room-sheet-actions">${icons}${count}</div>`;
}

/** Non-modal panel for the selected room, docked in the map screen so the map keeps panning behind it. */
export class RoomSheet {
  private el: HTMLElement;
  private artEl: HTMLElement;
  private headEl: HTMLElement;
  private forecastEl: HTMLElement;
  private playersEl: HTMLElement;
  private lockEl: HTMLElement;
  private guildEl: HTMLElement;
  private goEl: HTMLButtonElement;
  private detailsEl: HTMLButtonElement;
  private codexEl: HTMLButtonElement;
  private handlers: RoomSheetHandlers;
  private forecastProvider: RoomForecastProvider;
  private model: RoomSheetModel | null = null;
  private forecastTimer: ReturnType<typeof setTimeout> | undefined;
  private shownForecastTileId: string | null = null;
  /** The server's lock card; it stays until the sheet closes or another room is shown. */
  private lock: RoomLockInfo | null = null;
  /** A refusal that leaves Go in place, such as one that may pass on a retry. */
  private notice: string | null = null;
  private pending = false;

  constructor(parent: HTMLElement, handlers: RoomSheetHandlers, forecastProvider: RoomForecastProvider) {
    this.handlers = handlers;
    this.forecastProvider = forecastProvider;

    this.el = document.createElement('section');
    this.el.className = 'room-sheet';
    this.el.tabIndex = -1;
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="room-sheet-art" aria-hidden="true"></div>
      <button type="button" class="room-sheet-close" aria-label="Close">×</button>
      <div class="room-sheet-head"></div>
      <div class="room-sheet-forecast" hidden></div>
      <div class="room-sheet-guild" hidden></div>
      <div class="room-sheet-players"></div>
      <div class="room-sheet-buttons">
        <div class="room-sheet-lock" role="status" hidden></div>
        <button type="button" class="room-sheet-go">Go</button>
        <button type="button" class="room-sheet-details">Details</button>
        <button type="button" class="room-sheet-codex" aria-label="Open in the Codex" hidden><span aria-hidden="true">📖</span><span class="room-sheet-codex-label" aria-hidden="true">Codex</span></button>
      </div>
    `;
    this.artEl = this.el.querySelector('.room-sheet-art')!;
    this.headEl = this.el.querySelector('.room-sheet-head')!;
    this.forecastEl = this.el.querySelector('.room-sheet-forecast')!;
    this.playersEl = this.el.querySelector('.room-sheet-players')!;
    this.lockEl = this.el.querySelector('.room-sheet-lock')!;
    this.lockEl.addEventListener('animationend', () => this.lockEl.classList.remove(LOCK_PULSE_CLASS));
    this.guildEl = this.el.querySelector('.room-sheet-guild')!;
    this.goEl = this.el.querySelector('.room-sheet-go')!;
    this.detailsEl = this.el.querySelector('.room-sheet-details')!;
    this.codexEl = this.el.querySelector('.room-sheet-codex')!;

    const stop = (e: Event) => { e.stopPropagation(); };
    for (const ev of ['pointerdown', 'mousedown', 'click', 'touchstart'] as const) {
      this.el.addEventListener(ev, stop);
    }
    this.el.addEventListener('click', (e) => this.onClick(e));
    parent.appendChild(this.el);
  }

  get isOpen(): boolean {
    return this.model !== null;
  }

  isShowing(mapId: string, col: number, row: number): boolean {
    const info = this.model?.info;
    return info?.mapId === mapId && info.col === col && info.row === row;
  }

  get selectedMapId(): string | null {
    return this.model?.info.mapId ?? null;
  }

  get selectedRoomId(): string | null {
    return this.model?.roomId ?? null;
  }

  get selectedCol(): number | null {
    return this.model?.info.col ?? null;
  }

  get selectedRow(): number | null {
    return this.model?.info.row ?? null;
  }

  get visibleForecastTileId(): string | null {
    return this.shownForecastTileId;
  }

  /** The shown room is locked or out of walking reach, so Go is withheld. */
  get isBlocked(): boolean {
    return this.model !== null && (this.lock !== null || blockedLines(this.model).length > 0);
  }

  get element(): HTMLElement {
    return this.el;
  }

  get hasFocus(): boolean {
    return this.el.contains(document.activeElement);
  }

  focus(): void {
    this.el.focus({ preventScroll: true });
  }

  get shownLock(): RoomLockInfo | null {
    return this.lock;
  }

  /** Rendered height; 0 before layout. */
  get height(): number {
    return this.el.hidden ? 0 : this.el.offsetHeight;
  }

  /** Show the server's lock card in place of the preview lines, or drop it (null) and fall back to them. */
  setLock(lock: RoomLockInfo | null): void {
    if (!this.model) return;
    this.lock = lock;
    this.notice = null;
    this.repaint();
  }

  /** A refusal shown where the lock lines go; Go stays for another try. */
  setNotice(text: string | null): void {
    if (!this.model) return;
    this.notice = text;
    this.pending = false;
    this.repaint();
  }

  /** Go was sent and the sheet waits for the server: Go says so and can't be pressed again. */
  setPending(pending: boolean): void {
    if (!this.model || this.pending === pending) return;
    this.pending = pending;
    if (pending) this.notice = null;
    // Go is about to be disabled, which would drop focus to the page.
    if (pending && document.activeElement === this.goEl) this.focus();
    this.repaint();
  }

  /** Draws the eye back to why the room can't be entered. */
  pulseLock(): void {
    if (this.lockEl.hidden) return;
    this.lockEl.classList.remove(LOCK_PULSE_CLASS);
    void this.lockEl.offsetWidth; // the reflow between remove and add is what restarts the animation
    this.lockEl.classList.add(LOCK_PULSE_CLASS);
  }

  show(model: RoomSheetModel): void {
    const sameRoom = this.model !== null && this.isShowing(model.info.mapId, model.info.col, model.info.row);
    if (!sameRoom) {
      this.lockEl.classList.remove(LOCK_PULSE_CLASS);
      this.lock = null;
      this.notice = null;
      this.pending = false;
      this.el.scrollTop = 0;
      this.lockEl.scrollTop = 0;
    }
    this.model = model;
    this.el.hidden = false;
    this.el.dataset.explored = isExplored(model.info) ? '1' : '0';
    registerDismiss(this.el, () => this.handlers.onDismiss());
    this.paint(model);
    if (!sameRoom) this.startForecast(model.forecastTileId);
  }

  /** Repaints from a state push. The forecast restarts only if the room's own forecast target changed. */
  update(model: RoomSheetModel): void {
    if (!this.model) return;
    const relabel = !model.boss !== !this.model.boss;
    this.model = model;
    if (model.forecastTileId !== this.shownForecastTileId || relabel) this.startForecast(model.forecastTileId);
    this.repaint();
  }

  updateForecast(tileId: string, state: RoomForecastState): void {
    if (this.shownForecastTileId !== tileId) return;
    deferWhilePressed(this.forecastEl, () => this.fillForecast(state));
  }

  hide(): void {
    clearTimeout(this.forecastTimer);
    this.model = null;
    this.shownForecastTileId = null;
    this.lock = null;
    this.notice = null;
    this.pending = false;
    this.el.hidden = true;
    release(this.el);
  }

  private repaint(): void {
    deferWhilePressed(this.el, () => {
      if (this.model) this.paint(this.model);
    });
  }

  private onClick(e: Event): void {
    const target = e.target as HTMLElement;
    const model = this.model;
    if (!model) return;
    const lockAction = lockCardAction(target);
    if (lockAction) {
      this.handlers.onLockAction(lockAction);
    } else if (target.closest('.guild-room-link')) {
      if (model.guildRoom) this.handlers.onGuildRoom(model.guildRoom.roomId);
    } else if (target.closest('.room-sheet-close')) {
      this.handlers.onDismiss();
    } else if (target.closest('.room-sheet-go')) {
      if (!model.inDungeon && !this.pending) this.handlers.onGo(model.info);
    } else if (target.closest('.room-sheet-details, .room-sheet-forecast')) {
      this.handlers.onDetails(model.info);
    } else {
      const player = target.closest<HTMLElement>('[data-username]');
      const username = player?.dataset.username;
      if (player && username) this.handlers.onUserClick(username, player, model.info.col, model.info.row);
    }
  }

  private paint(model: RoomSheetModel): void {
    const { info } = model;
    const explored = isExplored(info);
    this.el.setAttribute('aria-label', `Selected room: ${info.roomName || 'Unnamed Room'}`);
    setHtml(this.headEl, explored ? this.exploredHead(model) : this.unexploredHead(model));
    setHtml(this.playersEl, explored ? this.playerList(info) : '');
    this.paintArt(model, explored);
    this.paintLock(model);
    this.el.dataset.guild = model.guildRoom ? '1' : '0';
    this.el.dataset.boss = explored && model.boss ? '1' : '0';
    this.guildEl.hidden = !model.guildRoom;
    setHtml(this.guildEl, model.guildRoom ? guildRoomButtonHtml(model.guildRoom) : '');
    this.detailsEl.hidden = !explored;
    this.paintCodexLink(model);
    this.goEl.disabled = model.inDungeon || this.pending;
    const goText = model.inDungeon ? DUNGEON_TRAVEL_LOCK_TEXT : this.pending ? SETTING_OFF_TEXT : 'Go';
    if (this.goEl.textContent !== goText) this.goEl.textContent = goText;
    this.goEl.dataset.locked = model.inDungeon ? '1' : '0';
    this.goEl.dataset.pending = this.pending ? '1' : '0';
  }

  private paintCodexLink({ info, roomId }: RoomSheetModel): void {
    const value = info.isUnlocked && roomId ? codexRefKey({ kind: 'room', id: roomId }) : null;
    this.codexEl.hidden = value === null;
    if (this.codexEl.getAttribute('data-codex') === value) return;
    if (value === null) this.codexEl.removeAttribute('data-codex');
    else this.codexEl.setAttribute('data-codex', value);
  }

  private paintLock(model: RoomSheetModel): void {
    const card = this.lock;
    const lines = card ? [] : blockedLines(model);
    const blocked = card !== null || lines.length > 0;
    this.el.dataset.blocked = blocked ? '1' : '0';
    this.el.dataset.lock = card ? '1' : '0';
    this.el.dataset.notice = !card && this.notice !== null ? '1' : '0';
    this.lockEl.hidden = !blocked && this.notice === null;
    this.goEl.hidden = blocked;
    const lineHtml = (line: string, kind: string) => `<div class="room-sheet-lock-line" data-kind="${kind}">${escapeHtml(line)}</div>`;
    setHtml(this.lockEl, card
      ? renderLockCard(card, model.lockContext)
      : lines.map(line => lineHtml(line, 'lock')).join('') + (this.notice ? lineHtml(this.notice, 'notice') : ''));
  }

  /** The room itself is locked, not just the way there. */
  private roomLocked(model: RoomSheetModel): boolean {
    if (this.lock) return !this.lock.onRoute && !this.lock.unreachable;
    return model.lock !== null;
  }

  private nameHtml(name: string, locked: boolean): string {
    const padlock = locked ? `<span class="room-sheet-name-lock" aria-hidden="true">${ROOM_ICONS.lock}</span>` : '';
    return `<div class="room-sheet-name">${padlock}${escapeHtml(name)}</div>`;
  }

  private unexploredHead(model: RoomSheetModel): string {
    const note = this.lock ? null : routeNote(model);
    const parts = [
      levelHtml(model),
      model.mainStory ? `<span class="room-sheet-sub-main">${MAIN_STORY_ICON} Main story: ${escapeHtml(model.mainStory)}</span>` : '',
      note ? `<span class="room-sheet-sub-route">${escapeHtml(note)}</span>` : '',
    ].filter(Boolean);
    return this.nameHtml(model.info.roomName || 'Unexplored Room', this.roomLocked(model))
      + (parts.length > 0 ? `<div class="room-sheet-sub">${parts.join('')}</div>` : '');
  }

  private exploredHead(model: RoomSheetModel): string {
    const { info, actions, othersHere, paysNoXp } = model;
    const count = othersHere > 0 ? ` · ${othersHere} ${othersHere === 1 ? 'player' : 'players'}` : '';
    const known = actions.find(action => !action.unknownDoor);
    const first = known ? `<span class="room-sheet-sub-action">${escapeHtml(actionLabel(known))}</span>` : '';
    const note = this.lock ? null : routeNote(model);
    const route = note ? `<span class="room-sheet-sub-route">${escapeHtml(note)}</span>` : '';
    const noXp = model.hall ? `<span class="room-sheet-sub-noxp">${HALL_ICON} Training, pays nothing</span>` : paysNoXp ? '<span class="room-sheet-sub-noxp">Fights here pay no XP</span>' : '';
    const partyFog = model.partyFog
      ? `<span class="room-sheet-sub-party-fog" title="${escapeHtml(PARTY_FOG_NOTE)}">${PARTY_FOG_ICON} ${PARTY_FOG_DETAIL}</span>`
      : '';
    const boss = model.boss ? `<div class="room-sheet-boss"><span class="room-sheet-boss-name">${escapeHtml(model.boss.title)}</span><span class="room-sheet-boss-time"> · ${escapeHtml(model.boss.state)}</span></div>` : '';
    return this.nameHtml(info.roomName || 'Unnamed Room', this.roomLocked(model))
      + boss
      + `<div class="room-sheet-sub">${levelHtml(model)}${effectsHtml(model.effects)}${partyFog}${noXp}${first}<span class="room-sheet-sub-zone">${escapeHtml(info.zoneName)}${count}</span>${route}${stationHtml(model.station)}</div>`
      + actionsHtml(actions);
  }

  private playerList(info: TileClickInfo): string {
    if (info.playersHere.length === 0) return '';
    return '<div class="room-sheet-players-label">Here now</div>'
      + info.playersHere.map(p =>
        `<button type="button" class="room-sheet-player" data-username="${escapeHtml(p.username)}">`
        + `<span class="room-sheet-player-icon">${classIconHtml(p.className)}</span>`
        + `<span class="room-sheet-player-name">${taggedNameHtml(p.username, p.guildTag)}${lookBadgeHtml(p.look)}${lookTitleHtml(p.look)}</span>${playerBadgesHtml(p)}${p.wantsParty ? `<span class="wants-party-tag">${WANTS_PARTY_TEXT}</span>` : ''}</button>`).join('');
  }

  private paintArt({ info, roomId, typeId, hall }: RoomSheetModel, explored: boolean): void {
    if (!explored) {
      this.artEl.style.backgroundImage = '';
      return;
    }
    const url = (href: string) => `url("${href}")`;
    const layers = [
      ...hallArtUrls(hall?.styleId).map(url),
      ...roomBackdropUrls(roomId, info.zoneId, info.col, info.row).map(url),
      roomId ? url(artworkUrl('tile', roomId)) : '',
      typeId ? url(artworkUrl('tile-type', typeId)) : '',
      url(placeholderUrl(info.zoneName, { w: 640, h: 360 })),
    ].filter(Boolean).join(', ');
    if (this.artEl.dataset.layers !== layers) {
      this.artEl.dataset.layers = layers;
      this.artEl.style.backgroundImage = layers;
    }
  }

  /** Quick taps across the map shouldn't each cost the server a simulation. */
  private startForecast(tileId: string | null): void {
    clearTimeout(this.forecastTimer);
    this.shownForecastTileId = tileId;
    this.forecastEl.hidden = !tileId;
    setHtml(this.forecastEl, '');
    if (!tileId) return;
    this.fillForecast('loading');
    this.forecastTimer = setTimeout(() => {
      if (this.shownForecastTileId === tileId) this.fillForecast(this.forecastProvider(tileId));
    }, ROOM_SHEET_FORECAST_DEBOUNCE_MS);
  }

  private fillForecast(state: RoomForecastState): void {
    if (state === null) {
      this.forecastEl.hidden = true;
      setHtml(this.forecastEl, '');
      return;
    }
    this.forecastEl.hidden = false;
    if (state === 'loading') {
      setHtml(this.forecastEl, renderForecastRing('loading', { kind: 'room', compact: true }));
      return;
    }
    const headline = forecastHeadline(state.result, 'room') + (state.stale ? ' · updating…' : '');
    const boss = this.model?.boss;
    setHtml(this.forecastEl,
      (boss ? '<span class="room-sheet-forecast-usual">Usual:</span>' : '')
      + renderForecastRing(state.result, { kind: 'room', compact: true, stale: state.stale })
      + `<span class="room-sheet-forecast-word">${forecastVerdict(state.result, 'room').label}</span>`
      + `<span class="room-sheet-forecast-text">${escapeHtml(boss ? usualForecastText(headline) : headline)}</span>`);
  }
}
