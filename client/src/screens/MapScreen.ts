import type {
  ClientBoss,
  LockTarget,
  MapTransitionLink,
  OffsetCoord,
  RoomLockInfo,
  ServerLockInfoMessage,
  ServerMoveBlockedMessage,
  ServerRouteConfirmMessage,
  ServerStateMessage,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { cubeToPixel, innOf, isRoomGateEmpty, offsetToCube, sameLockTarget, toShopSummary, townNameOf } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import type { Screen } from './ScreenManager';
import type { ServerForecastMessage } from '@idle-party-rpg/shared';
import { DEFAULT_COMBAT_PREFS } from '@idle-party-rpg/shared';
import { RoomView } from '../ui/RoomView';
import { guildWarFeed } from '../ui/guildWarFeed';
import { bossCard, bossStateText, bossTakesOver, bossTitle, currentBosses, isBossUp } from '../ui/bossText';
import type { BossCard } from '../ui/bossText';
import { leadsParty } from '../ui/partyRole';
import { guildRoomSummary } from '../ui/guildWarText';
import type { GuildRoomSummary } from '../ui/guildWarText';
import { openGuildWar } from '../ui/GuildWarWindow';
import { autoRunTitle } from '../ui/autoRunText';
import { AUTO_RUN_FILL_HTML, AutoRunFill } from '../ui/AutoRunFill';
import type { RoomForecastState } from '../ui/RoomView';
import { isForecastStale } from '../combat/ForecastFormat';
import { RoomStatusPanel } from '../ui/RoomStatusPanel';
import { actionLabel, bindAction, getRoomActions, lockTravel, questMarks } from '../ui/RoomActions';
import type { RoomAction, RoomActionLookups, RoomContents } from '../ui/RoomActions';
import { previewRoomLock, previewTravelLock, roomLockLines, roomRequirements } from '../ui/RoomEntryCheck';
import { ShopPopup } from '../ui/ShopPopup';
import { partyHallStyle } from '../ui/guildHall';
import { roomEffectLines } from '../ui/worldEffects';
import { stationNote, stationOf } from '../ui/craftStation';
import { EmotePanel } from '../ui/EmotePanel';
import { onLiveEmote } from '../ui/emoteMotion';
import { viewIdFromAddress } from '../ui/viewOnly';
import { RoomSheet } from '../ui/RoomSheet';
import type { RoomSheetModel } from '../ui/RoomSheet';
import { lockCardKey, lockCardTitle, showLockDialog } from '../ui/LockCard';
import type { LockCardAction, LockCardContext, LockDialog } from '../ui/LockCard';
import { describeMoveBlock } from '../ui/moveBlockText';
import { kickConfirmOptions } from '../ui/partyInviteActions';
import type { ThreeWorldMap, TileClickInfo } from '../ui/ThreeWorldMap';
import { NpcTalkPopup } from '../ui/NpcTalkPopup';
import { DungeonEntryPopup } from '../ui/DungeonEntryPopup';
import { openDungeonFinder } from '../ui/DungeonFinderWindow';
import type { MapList } from '../ui/MapList';
import type { MapSearch } from '../ui/MapSearch';
import type { WorldView } from '../ui/WorldView';
import { closeHallFloor, openHallFloor } from '../ui/openHallFloor';
import { closeHomes, openHomes } from '../ui/openHomes';
import type { GateWindow } from '../ui/GateWindow';
import type { InnWindow } from '../ui/InnWindow';
import type { WaypointEntry, WaypointList } from '../ui/WaypointList';
import { metMonsterNames } from '../ui/metMonsters';
import { showMapToast } from '../ui/MapToast';
import { CURSOR_KEYS, nextRoom } from '../ui/mapCursor';
import type { CursorDirection } from '../ui/mapCursor';
import { confirmDialog } from '../ui/ConfirmDialog';
import { escapeHtml } from '../ui/ItemIcon';
import { registerDismiss, release } from '../ui/ModalStack';
import { deferWhilePressed, setHtml } from '../ui/render';
import { previewRoute, routePreviewLines, routeUnknown } from '../ui/routePreview';
import type { RoutePreview } from '../ui/routePreview';
import { destinationName, isTravelling, routeCountText } from '../ui/routeSummary';
import { doorHiresText, routeConfirmBody } from '../ui/travelWarnings';
import { runStepsWhenIdle, saveDataRequested } from '../ui/idleSteps';
import { trackerLine } from '../ui/QuestTrackerModel';
import { isLevelDanger, levelBandText, partyBestLevel, travelLevelNote } from '../ui/roomLevels';
import type { LevelNote } from '../ui/roomLevels';

const SHEET_BOTTOM_HEIGHT = 112;
const SHEET_SIDE_WIDTH = 320;
const SIDE_SHEET_MIN_WIDTH = 720;
/** Map height left over the sheet that the five round controls need; then without Search; below that only recentre stays. */
const CONTROLS_FULL_MIN_HEIGHT = 260;
const CONTROLS_MOST_MIN_HEIGHT = 218;
const CONTROLS_RECENTER_MIN_HEIGHT = 56;
/** Where the current room's chips spell out what they do; narrower, a chip shows one word. */
const SPELLED_OUT_CHIPS_QUERY = '(min-width: 768px)';
const BLOCKED_ROOM_TEXT = "You can't walk there";
const CHARTING_TEXT = 'Charting the map…';
const UNVISITED_MAP_TEXT = "You haven't visited that map yet.";
const ROOM_GONE_TEXT = 'That room is gone.';
const OWN_TRAVEL_FOLLOW_MS = 5000;
const MINUTE_MS = 60_000;
const BOSS_REFRESH_MS = 15_000;
/** How long Go and a door wait for the server's answer before the sheet closes and a refusal becomes a toast. */
export const ORDER_ANSWER_MS = 5000;
/** Quick taps across the map shouldn't each ask the server about a lock. */
export const LOCK_INSPECT_DEBOUNCE_MS = 250;
/** A card waiting on another member asks again this often: their quest turn-ins never reach this player's state. */
export const LOCK_REFRESH_MS = 10_000;
const MAP_KEY_PAN_PX = 80;
const MAP_KEYS_TEXT = 'Arrow keys move the cursor from room to room. Enter opens the room. Shift and an arrow key pan the map. Plus and minus zoom. Home goes back to your party.';
const NO_ROOM_TEXT = 'No room that way.';
const MAP_KEY_PAN: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const MAPS_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">'
  + '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z"/><path d="M9 4v13.5M15 6.5V20"/></svg>';

const SEARCH_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">'
  + '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/></svg>';
/** The Codex marker moves with every kill, so a hovered or opened room asks for a newer one only this often. */
export const CODEX_REFRESH_MS = 60_000;

export class MapScreen implements Screen {
  private container: HTMLElement;
  private gameContainer: HTMLElement;
  private gameClient: GameClient;
  private worldCache: WorldCache;
  private map: ThreeWorldMap | null = null;
  private creatingMap = false;
  private active = false;
  private pendingFocusRoomId: string | null = null;
  /** The pending focus room also gets Go once the map is built. */
  private pendingGoRoomId: string | null = null;
  private statusCard?: HTMLElement;
  private unsubscribeState?: () => void;
  private unsubscribeForecast?: () => void;
  private zoomControls?: HTMLElement;
  private recenterButton?: HTMLButtonElement;
  private routeChip?: HTMLElement;
  private viewBanner?: HTMLElement;
  private mapList?: MapList;
  private worldView?: WorldView;
  private mapSearch?: MapSearch;
  private waypointList?: WaypointList;
  private innWindow?: InnWindow;
  private gateWindow?: GateWindow;
  private codexAskedAt: number | null = null;
  private unsubscribeCodex?: () => void;
  private unsubscribeGuildRooms?: () => void;
  private readonly autoRunFill = new AutoRunFill();
  private roomView?: RoomView;
  private roomSheet?: RoomSheet;
  private roomStatus?: RoomStatusPanel;
  private shopPopup?: ShopPopup;
  private npcTalkPopup?: NpcTalkPopup;
  private dungeonEntryPopup?: DungeonEntryPopup;
  private onOpenRecords?: (dungeonId: string) => void;
  private onUserClickCallback?: (username: string, anchor: HTMLElement, tileCol?: number, tileRow?: number) => void;
  private shownForecastKey: string | null = null;
  private sheetMapId: string | null = null;
  /** A map the player is looking at instead of the party's. See docs/architecture/client.md → Multi-map travel. */
  private viewedMapId: string | null = null;
  /** The party's map at the last push this screen saw; null right after it was hidden. */
  private partyMapId: string | null = null;
  /** Until then the next map change is the player's own trip through a door, which the camera follows. */
  private followCrossingUntil = 0;
  private confirmingRoute = false;
  /** Go was sent from the open sheet; the sheet waits for the push or a refusal. */
  private pendingGo: { tileId: string; mapId: string; col: number; row: number; at: number } | null = null;
  private pendingGoTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingBindRoomId: string | null = null;
  /** A door was taken; a gate refusal opens the lock dialog. */
  private pendingTravel: { action: RoomAction; at: number } | null = null;
  /** The sheet's room the lock card was asked for, and the lock preview key it was asked under. */
  private lockRequest: { tileId: string; key: string } | null = null;
  private lockTimer: ReturnType<typeof setTimeout> | undefined;
  private lockRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** `lock` is the server's card on show: null until it arrives, and once the server finds the door open. */
  private lockDialog: { dialog: LockDialog; target: Extract<LockTarget, { kind: 'door' }>; key: string; lock: RoomLockInfo | null } | null = null;
  private openQuestLog?: () => void;
  /** A harvest waiting for its answer, and the newest journal line before it. */
  private pendingHarvest: { name: string; lastLogId: number; sentAt: number } | null = null;
  private harvestTimer: ReturnType<typeof setTimeout> | undefined;
  private bossTimer: ReturnType<typeof setTimeout> | undefined;
  /** "Fight it again" was sent and waits for the push that shows it. */
  private pendingChallenge: { id: string; startsAt: number } | null = null;
  /** The room card opens once the map is built, when the pending focus room is the party's. */
  private pendingOpenRoomId: string | null = null;
  /** The room the player moved the keyboard to or picked, kept while something else has focus; null follows the party. */
  private cursor: (OffsetCoord & { mapId: string }) | null = null;
  /** The map has the keyboard's focus, even while it is still loading. */
  private cursorShown = false;
  /** What the last words were about, so a push speaks only when that changed. */
  private spokenAbout = '';
  /** The sheet was opened from the keyboard, so closing it hands focus back to the map. */
  private sheetFromKeys = false;
  private readonly spokenEl = document.createElement('div');

  constructor(containerId: string, gameClient: GameClient, worldCache: WorldCache) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.gameClient = gameClient;
    this.worldCache = worldCache;

    // The existing #game-container div hosts the canvas.
    const gc = document.getElementById('game-container');
    if (!gc) throw new Error('#game-container not found in DOM');
    this.gameContainer = gc;
    gc.tabIndex = 0;
    gc.setAttribute('role', 'application');
    gc.setAttribute('aria-label', 'World map');
    gc.setAttribute('aria-describedby', 'map-keys');
    gc.addEventListener('keydown', (e) => this.onMapKey(e));
    gc.addEventListener('focus', () => { if (gc.matches(':focus-visible')) this.showCursor(); });
    gc.addEventListener('blur', () => this.hideCursor());
    gc.addEventListener('pointerdown', () => this.hideCursor());
    this.addSpokenText();

    this.gameClient.onMoveBlocked((msg) => { this.onMoveBlocked(msg); });
    this.gameClient.onRouteConfirm((msg) => {
      if (this.pendingGo) this.dismissSheet();
      void this.confirmRoute(msg);
    });
    this.gameClient.onLockInfo((msg) => { this.onLockInfo(msg); });
    onLiveEmote(this.gameClient, this.worldCache, (username, emote) => {
      const own = username === this.gameClient.lastState?.username;
      this.map?.showEmote(username, emote, own);
      this.roomView?.showEmote(username, emote, own);
    });
    this.gameClient.onConnection((connected) => {
      if (connected) this.map?.retryScenery();
      if (!connected && this.takePendingGo()) this.roomSheet?.setNotice(OFFLINE_NOTICE);
    });
    // While the entry popup is open it shows the refusal itself.
    this.gameClient.onServerError((message, code) => {
      if (code === 'dungeon_entry_refused' && !this.dungeonEntryPopup?.isOpen) this.showMoveToast(message);
      if (code === 'travel_refused') this.onTravelRefused(message);
      if (code === 'harvest_refused') {
        this.pendingHarvest = null;
        this.showMoveToast(message);
      }
      if (code === 'boss_refused') {
        this.pendingChallenge = null;
        this.answerOnCard(message);
      }
      if (code === 'item_use_refused' && this.pendingBindRoomId) {
        this.pendingBindRoomId = null;
        this.showMoveToast(message);
      }
    });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.onScreenResize()).observe(this.container);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.syncLockRefresh();
      else this.refreshWaitingCards();
    });
    this.preloadMapCode();
  }

  private onMapKey(e: KeyboardEvent): void {
    if (!this.map || e.target !== this.gameContainer || e.ctrlKey || e.altKey || e.metaKey) return;
    const pan = MAP_KEY_PAN[e.key];
    if (pan && e.shiftKey) this.map.panBy(pan[0] * MAP_KEY_PAN_PX, pan[1] * MAP_KEY_PAN_PX);
    else if (pan) this.moveCursor(CURSOR_KEYS[e.key]);
    else if (e.key === 'Enter' || e.key === ' ') this.openCursorRoom();
    else if (e.key === '+' || e.key === '=') this.map.adjustZoom(1);
    else if (e.key === '-') this.map.adjustZoom(-1);
    else if (e.key === 'Home') {
      this.recenterOnPlayer();
      this.cursor = null;
      this.showCursor();
    } else return;
    e.preventDefault();
  }

  private addSpokenText(): void {
    const keys = document.createElement('div');
    keys.id = 'map-keys';
    keys.hidden = true;
    keys.textContent = MAP_KEYS_TEXT;
    this.spokenEl.className = 'visually-hidden map-spoken';
    this.spokenEl.setAttribute('role', 'status');
    this.container.append(keys, this.spokenEl);
  }

  /** A trailing space makes the same words count as a change, so a live region reads them again. */
  private speak(text: string): void {
    this.spokenEl.textContent = this.spokenEl.textContent === text ? `${text}\u00a0` : text;
  }

  /** The cursor's room, else the party's; on a map without the party, the one the view is centred on. */
  private cursorRoom(): OffsetCoord | null {
    const map = this.map;
    if (!map) return null;
    const cursor = this.cursor;
    if (cursor?.mapId === map.drawnMapId && map.getTileInfo(cursor.col, cursor.row)) return cursor;
    this.cursor = null;
    const party = map.getPartyRoom();
    if (party) return party;
    const centre = map.getCentreRoom();
    this.cursor = centre && { ...centre, mapId: map.drawnMapId };
    return centre;
  }

  /** Never moves the view: focus also comes back to the map by itself, when a window closes. */
  private showCursor(): void {
    this.cursorShown = true;
    const room = this.cursorRoom();
    this.map?.setCursor(room);
    if (!room || !this.map) return;
    this.spokenAbout = this.cursorKey(room);
    this.speak(this.map.describeRoom(room));
  }

  private hideCursor(): void {
    this.cursorShown = false;
    this.map?.setCursor(null);
  }

  /** After a push: another map may be drawn, the room may be gone or found, or the party may have come or left. */
  private refreshCursor(): void {
    if (!this.cursorShown) return;
    const room = this.cursorRoom();
    if (!room) this.map?.setCursor(null);
    else if (this.cursorKey(room) !== this.spokenAbout) this.showCursor();
  }

  private cursorKey(room: OffsetCoord): string {
    const info = this.map?.getTileInfo(room.col, room.row);
    const guildRoom = info?.isUnlocked && this.gameClient.lastState?.guildWarRooms?.find(mark => mark.roomId === info.tileId);
    const boss = info?.isUnlocked && info.tileId ? this.bossIn(info.tileId) : undefined;
    return JSON.stringify([this.map?.drawnMapId, room.col, room.row, info?.isCurrentTile, info?.isUnlocked, guildRoom || null, boss ? [boss.id, boss.startsAt, isBossUp(boss), boss.paid] : null]);
  }

  private moveCursor(direction: CursorDirection): void {
    const from = this.cursorRoom();
    if (!from || !this.map) return;
    const next = nextRoom(this.map.getRooms(), from, direction);
    this.map.keepRoomInView(next ?? from, this.coveredInsets());
    if (next) {
      this.cursor = { col: next.col, row: next.row, mapId: this.map.drawnMapId };
      this.showCursor();
      return;
    }
    this.cursorShown = true;
    this.map.setCursor(from);
    this.speak(NO_ROOM_TEXT);
  }

  /** Unlike a second tap, a second Enter only goes back to the sheet: Go is a button there. */
  private openCursorRoom(): void {
    const room = this.cursorRoom();
    const info = room && this.map?.getTileInfo(room.col, room.row);
    if (!info) return;
    if (info.isCurrentTile) {
      this.dismissSheet();
      this.showRoom(info);
      return;
    }
    if (!this.roomSheet?.isShowing(info.mapId, info.col, info.row)) this.selectRoom(info, true);
    this.sheetFromKeys = true;
    this.roomSheet?.focus();
  }

  private coveredInsets(): { right: number; bottom: number } {
    return this.roomSheet?.isOpen ? this.sheetInsets() : { right: 0, bottom: 0 };
  }

  setOnOpenRecords(open: (dungeonId: string) => void): void {
    this.onOpenRecords = open;
  }

  setOnUserClick(cb: (username: string, anchor: HTMLElement, tileCol?: number, tileRow?: number) => void): void {
    this.onUserClickCallback = cb;
  }

  /** What a lock card's Quest Log button opens. */
  setOpenQuestLog(open: () => void): void {
    this.openQuestLog = open;
  }

  /** Back to the party's map if another is on screen, then centre on the party and follow it. */
  recenterOnPlayer(): void {
    this.endView();
    this.map?.recenterOnPlayer();
  }

  /** Pans to a room and selects it, opening its map when it is another one the player has visited. */
  focusRoom(roomId: string): void {
    this.worldView?.close();
    if (!this.map) {
      this.pendingFocusRoomId = roomId;
      this.pendingGoRoomId = null;
      return;
    }
    const def = this.worldCache.getTileByGuid(roomId);
    if (!def) {
      this.recenterOnPlayer();
      return;
    }
    const info = this.showRoomOnMap(def);
    if (info === undefined) {
      this.showMoveToast(UNVISITED_MAP_TEXT);
      return;
    }
    if (info && !info.isCurrentTile) this.selectRoom(info, false);
  }

  /** Like `focusRoom`, but the party's own room, which has no sheet, opens its card. */
  openRoom(roomId: string): void {
    if (!this.map) this.pendingOpenRoomId = roomId;
    this.focusRoom(roomId);
    const state = this.gameClient.lastState;
    if (this.map && state && this.partyRoomId(state) === roomId) this.openCurrentRoom();
  }

  /** A searched room, with the party in view too when it is on the same map. */
  private showSearchedRoom(roomId: string): void {
    this.focusRoom(roomId);
    const def = this.worldCache.getTileByGuid(roomId);
    if (def && def.mapId === this.gameClient.lastState?.currentMapId) this.map?.focusWithParty(def.col, def.row, this.sheetInsets());
  }

  /** Opens the room's sheet and sends Go from it; before the map is first built, both wait for it. */
  goToRoomById(roomId: string): void {
    this.worldView?.close();
    if (!this.map) {
      this.pendingFocusRoomId = roomId;
      this.pendingGoRoomId = roomId;
      return;
    }
    this.closeLockDialog();
    this.roomView?.hide();
    const def = this.worldCache.getTileByGuid(roomId);
    if (!def) {
      this.showMoveToast(ROOM_GONE_TEXT);
      return;
    }
    const info = this.showRoomOnMap(def);
    if (info?.isCurrentTile) {
      this.dismissSheet();
      this.showRoom(info);
    } else if (info) {
      this.selectRoom(info, false);
      this.goToRoom(info);
    } else if (this.sendOrder(() => this.gameClient.sendMoveTo(roomId, this.coordsOnPartyMap(def.mapId, def)))) {
      this.dismissSheet();
    }
  }

  /** Draws the room's map and pans to it: undefined when that map is one the player hasn't visited. */
  private showRoomOnMap(def: WorldTileDefinition): TileClickInfo | null | undefined {
    if (!this.map) return undefined;
    const state = this.gameClient.lastState;
    if (def.mapId === (state?.currentMapId ?? this.map.drawnMapId)) {
      this.endView();
    } else if (state && this.isViewable(def.mapId, state)) {
      this.viewMap(def.mapId, def.id);
    } else {
      return undefined;
    }
    this.map.focusOn(def.col, def.row);
    return this.map.getTileInfo(def.col, def.row);
  }

  /** Refresh the map from updated WorldCache data. A view of a map that no longer exists ends. */
  refreshWorld(): void {
    const state = this.gameClient.lastState;
    if (this.map) {
      const viewGone = !!this.viewedMapId && !this.mapExists(this.viewedMapId);
      if (viewGone) this.dropGoneView();
      else this.map.rebuildFromCache();
      if (state) this.drawState(state, true);
      else if (viewGone) this.map.rebuildFromCache();
    }
    this.updateRoomStatus(state);
  }

  onActivate(): void {
    this.active = true;
    this.syncScreenLayout();
    if (!this.map) {
      void this.createMap();
    } else {
      this.map.resume();
      const state = this.gameClient.lastState;
      if (state) {
        this.partyMapId = null;
        this.syncView(state);
        this.drawState(state, true);
      }
      if (this.viewBanner && !this.viewBanner.hidden) registerDismiss(this.viewBanner, () => this.backFromView());
      this.updateRoomStatus(state);
      this.updateRouteChip(state);
      this.subscribeToState();
      this.applyPendingFocus();
    }
  }

  /** The view stays, so coming back costs no bake. */
  onDeactivate(): void {
    this.active = false;
    if (this.map) this.map.pause();
    this.hideCursor();
    this.dismissSheet();
    this.closeLockDialog();
    clearTimeout(this.harvestTimer);
    clearTimeout(this.bossTimer);
    this.pendingHarvest = null;
    this.pendingChallenge = null;
    this.pendingOpenRoomId = null;
    this.pendingTravel = null;
    this.pendingGoRoomId = null;
    this.roomView?.hide();
    this.mapList?.close();
    this.worldView?.close();
    this.mapSearch?.close();
    this.waypointList?.close();
    this.innWindow?.close();
    this.gateWindow?.close();
    closeHomes();
    closeHallFloor();
    if (this.viewBanner) release(this.viewBanner);
    this.unsubscribeState?.();
    this.unsubscribeState = undefined;
  }

  private roomForecastState(tileId: string): RoomForecastState {
    const target = { kind: 'room' as const, tileId };
    const fresh = this.gameClient.requestForecast(target);
    if (fresh) return this.toRoomForecastState(fresh, false);
    const previous = this.gameClient.peekForecast(target);
    return previous?.result ? this.toRoomForecastState(previous, true) : 'loading';
  }

  /** Re-asks for the open room's forecast once the party's forecast inputs change (gear, formation, members). */
  private refreshOpenRoomForecast(): void {
    const forecastKey = this.gameClient.lastState?.social?.party?.forecastKey ?? null;
    if (forecastKey === this.shownForecastKey) return;
    this.shownForecastKey = forecastKey;
    const tileId = this.roomView?.visibleForecastTileId;
    if (tileId) this.roomView!.updateForecast(tileId, this.roomForecastState(tileId));
    const sheetTileId = this.roomSheet?.visibleForecastTileId;
    if (sheetTileId) this.roomSheet!.updateForecast(sheetTileId, this.roomForecastState(sheetTileId));
  }

  private toRoomForecastState(msg: ServerForecastMessage, forceStale: boolean): RoomForecastState {
    if (msg.status === 'pending') return 'loading';
    if (msg.status === 'unavailable') {
      const previous = this.gameClient.peekForecast(msg.target);
      return previous ? this.toRoomForecastState(previous, true) : null;
    }
    if (msg.status !== 'ok' || !msg.result) return null;
    const state = this.gameClient.lastState;
    const party = state?.social?.party;
    return {
      result: msg.result,
      stale: forceStale || isForecastStale(msg.result, party?.forecastKey),
      autoRetreat: party?.autoRetreat
        ?? state?.character?.combatPrefs?.autoRetreatBelowPct
        ?? DEFAULT_COMBAT_PREFS.autoRetreatBelowPct,
      viewerLevel: state?.character?.level,
    };
  }

  private canMove(): boolean {
    return leadsParty(this.gameClient.lastState);
  }

  /** Returns whether the order went out. Coordinates ride along only on the party's map, for older servers. */
  private tryMoveTo(info: TileClickInfo): boolean {
    const tileId = info.tileId;
    if (!tileId) {
      this.showMoveToast(BLOCKED_ROOM_TEXT);
      return false;
    }
    return this.sendOrder(() => this.gameClient.sendMoveTo(tileId, this.coordsOnPartyMap(info.mapId, info)));
  }

  private coordsOnPartyMap(mapId: string, room: { col: number; row: number }): { col: number; row: number } | undefined {
    return mapId === this.gameClient.lastState?.currentMapId ? { col: room.col, row: room.row } : undefined;
  }

  /** The server asks before a route that leaves hires behind or has no known way back; Go resends it accepted. */
  private async confirmRoute(msg: ServerRouteConfirmMessage): Promise<void> {
    if (this.confirmingRoute) return;
    this.confirmingRoute = true;
    try {
      const go = await confirmDialog({ title: 'Set off?', body: routeConfirmBody(msg.warnings), confirmLabel: 'Go' });
      if (!go) return;
      const accept = msg.warnings.map(w => w.kind);
      if (msg.toPlayer) {
        const { username, pickUp } = msg.toPlayer;
        this.sendOrder(() => this.gameClient.sendGoToPlayer(username, { pickUp, accept }));
        return;
      }
      const def = this.worldCache.getTileByGuid(msg.tileId);
      const coords = def ? this.coordsOnPartyMap(def.mapId, def) : undefined;
      this.sendOrder(() => this.gameClient.sendMoveTo(msg.tileId, coords, accept));
    } finally {
      this.confirmingRoute = false;
    }
  }

  private stopTravel(): void {
    this.sendOrder(() => this.gameClient.sendStopTravel());
  }

  private sendOrder(send: () => boolean): boolean {
    if (this.gameClient.lastState?.dungeon) {
      this.showMoveToast('Leave the dungeon before traveling');
      return false;
    }
    if (!this.canMove()) {
      this.showMoveToast('Only the party owner or a leader can move');
      return false;
    }
    if (!send()) {
      this.showMoveToast(OFFLINE_NOTICE);
      return false;
    }
    return true;
  }

  /** Over the map while it is on screen, else over whatever is, since a refusal may answer another screen's button. */
  private showMoveToast(message: string): void {
    showMapToast(this.active ? this.container : document.body, message);
  }

  /** For a button on the party's own room card, or a toast once that card is closed. */
  private answerOnCard(message: string): void {
    if (!this.roomView?.showNotice(message)) this.showMoveToast(message);
  }

  private onMoveBlocked(msg: ServerMoveBlockedMessage): void {
    if (this.takePendingGo()) {
      if (msg.lock) this.showSheetLock(msg.lock);
      else this.roomSheet?.setNotice(this.moveBlockText(msg));
      return;
    }
    const travel = this.takePendingTravel();
    const state = this.gameClient.lastState;
    if (travel && msg.lock && state) {
      this.openDoorLock(travel.action, state, msg.lock);
      return;
    }
    this.showMoveToast(this.moveBlockText(msg));
  }

  private onTravelRefused(message: string): void {
    this.pendingTravel = null;
    if (this.takePendingGo()) this.roomSheet?.setNotice(message);
    else this.showMoveToast(message);
  }

  private moveBlockText(msg: ServerMoveBlockedMessage): string {
    const state = this.gameClient.lastState;
    const online = new Set(state?.social?.onlinePlayers ?? []);
    return describeMoveBlock(msg, state?.username ?? '', state?.social?.party, online).text;
  }

  private onLockInfo(msg: ServerLockInfoMessage): void {
    const door = this.lockDialog;
    if (door?.dialog.isOpen && sameLockTarget(door.target, msg.target)) {
      door.lock = msg.lock;
      door.dialog.setLock(msg.lock);
      this.syncLockRefresh();
      return;
    }
    const request = this.lockRequest;
    if (msg.target.kind !== 'room' || request?.tileId !== msg.target.tileId) return;
    if (this.roomSheet?.selectedRoomId !== msg.target.tileId) return;
    this.roomSheet.setLock(msg.lock);
    this.syncLockRefresh();
  }

  /** A card from a refusal is asked for again, like one the sheet asked for, once the party or the viewer changes. */
  private showSheetLock(lock: RoomLockInfo): void {
    const roomId = this.roomSheet?.selectedRoomId;
    if (!roomId) return;
    this.roomSheet!.setLock(lock);
    clearTimeout(this.lockTimer);
    this.lockRequest = { tileId: roomId, key: lockCardKey(this.gameClient.lastState) };
    this.syncLockRefresh();
  }

  /** Runs while a card on screen waits on another member, and the map is shown in a visible page. */
  private syncLockRefresh(): void {
    const waiting = this.cardsWaitingOnOthers();
    if (!waiting.roomId && !waiting.door) {
      clearTimeout(this.lockRefreshTimer);
      this.lockRefreshTimer = undefined;
      return;
    }
    this.lockRefreshTimer ??= setTimeout(() => this.refreshWaitingCards(), LOCK_REFRESH_MS);
  }

  private refreshWaitingCards(): void {
    clearTimeout(this.lockRefreshTimer);
    this.lockRefreshTimer = undefined;
    const { roomId, door } = this.cardsWaitingOnOthers();
    if (roomId) this.requestLockInfo(roomId);
    if (door) this.gameClient.sendInspectLock(door);
    this.syncLockRefresh();
  }

  /** The sheet's room and the door whose cards on screen wait on another member. */
  private cardsWaitingOnOthers(): { roomId: string | null; door: LockTarget | null } {
    if (!this.active || document.visibilityState === 'hidden') return { roomId: null, door: null };
    const sheet = this.roomSheet;
    const open = this.lockDialog;
    return {
      roomId: sheet?.isOpen && this.waitsOnOthers(sheet.shownLock) ? sheet.selectedRoomId : null,
      door: open?.dialog.isOpen && this.waitsOnOthers(open.lock) ? open.target : null,
    };
  }

  private waitsOnOthers(lock: RoomLockInfo | null): boolean {
    const state = this.gameClient.lastState;
    if (!lock || !state || !this.partyHasOthers(state)) return false;
    return lock.requirements.some(req => req.members.some(m => !m.met && m.username !== state.username));
  }

  /** Whether Go was waiting on the room the sheet still shows, and in time; ends the wait either way. */
  private takePendingGo(): boolean {
    const pending = this.pendingGo;
    if (!pending) return false;
    this.endPendingGo();
    return performance.now() - pending.at <= ORDER_ANSWER_MS && !!this.roomSheet?.isShowing(pending.mapId, pending.col, pending.row);
  }

  private takePendingTravel(): { action: RoomAction } | null {
    const pending = this.pendingTravel;
    this.pendingTravel = null;
    return pending && performance.now() - pending.at <= ORDER_ANSWER_MS ? pending : null;
  }

  private startPendingGo(info: TileClickInfo, tileId: string): void {
    this.endPendingGo();
    const pending = { tileId, mapId: info.mapId, col: info.col, row: info.row, at: performance.now() };
    this.pendingGo = pending;
    this.roomSheet?.setPending(true);
    this.pendingGoTimer = setTimeout(() => {
      if (this.pendingGo === pending) this.dismissSheet();
    }, ORDER_ANSWER_MS);
  }

  private endPendingGo(): void {
    if (!this.pendingGo) return;
    this.pendingGo = null;
    clearTimeout(this.pendingGoTimer);
    this.roomSheet?.setPending(false);
  }

  /** The push that shows the party on its way, or already there, answers Go. */
  private arrivedOrOnTheWay(state: ServerStateMessage): boolean {
    const pending = this.pendingGo;
    if (!pending) return false;
    if (state.party.route?.destinationId === pending.tileId) return true;
    if (state.currentMapId !== pending.mapId) return false;
    const at = (spot: { col: number; row: number } | undefined) => spot?.col === pending.col && spot.row === pending.row;
    return at(state.party.path[state.party.path.length - 1]) || at(state.party);
  }

  /** The first tap on Map shouldn't also pay for fetching and parsing three.js. */
  private preloadMapCode(): void {
    if (saveDataRequested() || typeof window.requestIdleCallback !== 'function') return;
    runStepsWhenIdle([() => { void Promise.all([import('../ui/ThreeWorldMap'), import('../ui/MapList'), import('../ui/MapSearch')]).catch(() => {}); }]);
  }

  private async createMap(): Promise<void> {
    if (this.creatingMap || this.map) return;
    this.creatingMap = true;
    this.showStatusCard(CHARTING_TEXT);
    try {
      if (!this.worldCache.isLoaded) {
        await this.worldCache.loadWorld().catch(err => {
          console.warn('[MapScreen] Failed to load world data:', err);
        });
      }
      const { ThreeWorldMap } = await import('../ui/ThreeWorldMap');
      this.map = new ThreeWorldMap(this.gameContainer, this.worldCache);
    } catch (err) {
      console.warn('[MapScreen] Could not start the map:', err);
      this.gameContainer.replaceChildren();
      this.showStatusCard("The map couldn't start on this device.", () => { void this.createMap(); });
      return;
    } finally {
      this.creatingMap = false;
    }
    this.hideStatusCard();
    this.wireMap(this.map);

    if (!this.active) {
      this.map.pause();
      return;
    }
    this.map.resume();
    const state = this.gameClient.lastState;
    if (state) {
      this.viewPendingFocusMap(state);
      this.drawState(state, true);
      this.partyMapId = state.currentMapId;
    }
    this.updateRoomStatus(state);
    this.updateRouteChip(state);
    this.subscribeToState();
    this.applyPendingFocus();
  }

  /** A room to focus on another map: draw that map from the first state, so the map bakes once. */
  private viewPendingFocusMap(state: ServerStateMessage): void {
    const def = this.pendingFocusRoomId ? this.worldCache.getTileByGuid(this.pendingFocusRoomId) : undefined;
    if (!def || def.mapId === state.currentMapId || !this.isViewable(def.mapId, state)) return;
    this.viewedMapId = def.mapId;
    this.map?.setViewedMap(def.mapId);
  }

  private applyPendingFocus(): void {
    const roomId = this.pendingFocusRoomId;
    if (!roomId) return;
    const go = this.pendingGoRoomId === roomId;
    this.pendingFocusRoomId = null;
    this.pendingGoRoomId = null;
    const open = this.pendingOpenRoomId === roomId;
    this.pendingOpenRoomId = null;
    if (go) this.goToRoomById(roomId);
    else if (open) this.openRoom(roomId);
    else this.focusRoom(roomId);
  }

  private wireMap(map: ThreeWorldMap): void {
    map.setOnTileClick((info) => { this.onRoomTap(info); });
    map.setLockCheck({
      room: (tile, state) => previewRoomLock(tile.entryRequirements, state) !== null,
      travel: (link, state) => this.travelLocked(link, state),
    });
    map.setMonsterLookup((room) => this.monstersMetIn(room));
    map.setOnBackgroundClick((blocked) => {
      this.dismissSheet();
      if (blocked) this.showMoveToast(BLOCKED_ROOM_TEXT);
    });
    map.setOnZoomPastEnd(() => { void this.openWorldView(); });
    map.setOnTrackedRoomClick((tileId) => { this.focusRoom(tileId); });

    this.shopPopup = new ShopPopup(this.gameClient, this.worldCache);
    this.npcTalkPopup = new NpcTalkPopup(this.gameClient, this.worldCache);
    this.dungeonEntryPopup = new DungeonEntryPopup(
      this.gameClient, dungeonId => this.onOpenRecords?.(dungeonId), dungeonId => openDungeonFinder(this.gameClient, this.worldCache, dungeonId),
    );
    this.roomView = new RoomView(
      this.container,
      (info) => { this.goFromRoomView(info); },
      (username, anchor, tileCol, tileRow) => { this.onUserClickCallback?.(username, anchor, tileCol, tileRow); },
      (action) => { this.runAction(action); },
      (tileId) => this.roomForecastState(tileId),
    );
    this.roomView.emotePanel = new EmotePanel({
      gameClient: this.gameClient,
      emotes: () => (viewIdFromAddress() ? [] : this.worldCache.getEmotes('emote')),
      notify: (text) => { this.answerOnCard(text); },
      buttonClass: 'room-view-emote',
    });
    this.roomView.onStop = () => this.stopTravel();
    this.roomView.onGuildRoom = (roomId) => { this.openGuildRoom(roomId); };
    this.roomView.onChallengeBoss = () => { this.challengeBoss(); };
    this.roomSheet = new RoomSheet(
      this.container,
      {
        onGo: (info) => { this.goToRoom(info); },
        onDetails: (info) => { this.showRoom(info); },
        onUserClick: (username, anchor, col, row) => { this.onUserClickCallback?.(username, anchor, col, row); },
        onDismiss: () => { this.dismissSheet(); },
        onLockAction: (action) => { this.runLockAction(action); },
        onGuildRoom: (roomId) => { this.openGuildRoom(roomId); },
      },
      (tileId) => this.roomForecastState(tileId),
    );
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.onScreenResize()).observe(this.roomSheet.element);
    }
    this.unsubscribeForecast?.();
    this.unsubscribeForecast = this.gameClient.onForecast((msg) => {
      if (msg.target.kind !== 'room' || msg.status === 'pending') return;
      const state = this.toRoomForecastState(msg, false);
      this.roomView?.updateForecast(msg.target.tileId, state);
      this.roomSheet?.updateForecast(msg.target.tileId, state);
    });
    this.unsubscribeCodex?.();
    this.unsubscribeCodex = this.gameClient.onCodex((codex) => {
      const shown = this.roomView?.roomId ? this.worldCache.getTileByGuid(this.roomView.roomId) : undefined;
      if (shown) this.roomView!.updateMetMonsters(shown.id, metMonsterNames(shown, codex, this.isHall(shown)));
    });
    this.roomStatus = new RoomStatusPanel(
      this.container,
      (action) => { this.runStatusChip(action); },
      () => { this.openCurrentRoom(); },
    );
    this.createRouteChip();
    this.createZoomControls();
    for (const el of [this.zoomControls, this.roomStatus.element, this.routeChip, this.viewBanner]) {
      if (el) map.avoidWithEdgeArrow(el);
    }
    map.setOnFollowChange((following) => {
      if (this.recenterButton) this.recenterButton.dataset.lit = following ? '0' : '1';
    });
  }

  private onRoomTap(info: TileClickInfo): void {
    if (info.isCurrentTile) {
      this.cursor = null;
      this.dismissSheet();
      this.showRoom(info);
    } else if (this.roomSheet?.isShowing(info.mapId, info.col, info.row)) {
      this.goToRoom(info);
    } else {
      this.selectRoom(info, true);
    }
  }

  private selectRoom(info: TileClickInfo, reveal: boolean): void {
    const state = this.gameClient.lastState;
    this.shownForecastKey = state?.social?.party?.forecastKey ?? null;
    if (this.pendingGo && !this.roomSheet?.isShowing(info.mapId, info.col, info.row)) this.endPendingGo();
    const model = this.sheetModel(info);
    this.roomSheet?.show(model);
    this.map?.setSelectedRoom({ col: info.col, row: info.row });
    this.sheetMapId = info.mapId;
    this.cursor = { col: info.col, row: info.row, mapId: info.mapId };
    this.refreshCursor();
    this.syncScreenLayout();
    if (reveal) this.map?.revealRoom(info.col, info.row, this.sheetInsets());
    const tileDef = this.worldCache.getTileOn(info.mapId, info.col, info.row);
    if (tileDef && this.wantsLockInfo(model, tileDef, state)) this.requestLockInfo(tileDef.id);
    else this.dropLockRequest();
    this.syncLockRefresh();
  }

  /** The client's preview can't see other members' quests and gear, so with others along any gate on the way is asked about. */
  private wantsLockInfo(model: RoomSheetModel, tileDef: WorldTileDefinition, state: ServerStateMessage | null): boolean {
    if (!state || state.dungeon || !model.info.isTraversable) return false;
    if (model.lock || model.route?.kind === 'locked') return true;
    if (!this.partyHasOthers(state)) return false;
    return !isRoomGateEmpty(roomRequirements(tileDef, this.worldCache)) || (model.route?.kind === 'doors' && model.route.gated);
  }

  private requestLockInfo(tileId: string): void {
    clearTimeout(this.lockTimer);
    this.lockRequest = { tileId, key: lockCardKey(this.gameClient.lastState) };
    this.lockTimer = setTimeout(() => {
      if (this.roomSheet?.selectedRoomId === tileId) this.gameClient.sendInspectLock({ kind: 'room', tileId });
    }, LOCK_INSPECT_DEBOUNCE_MS);
  }

  private dropLockRequest(): void {
    clearTimeout(this.lockTimer);
    this.lockRequest = null;
  }

  /** A card on show is asked for again once anything the lock depends on may have changed. */
  private refreshLockInfo(): void {
    const request = this.lockRequest;
    if (!request || request.tileId !== this.roomSheet?.selectedRoomId) return;
    if (lockCardKey(this.gameClient.lastState) !== request.key) this.requestLockInfo(request.tileId);
  }

  /** Follows the map's own width rather than the viewport's, because the chat column can take half of it. */
  private sheetLayout(): 'side' | 'bottom' {
    return this.container.clientWidth >= SIDE_SHEET_MIN_WIDTH ? 'side' : 'bottom';
  }

  /** The sheet's layout and what fits around it depend on the map's size, which chat and rotation change without a state push. */
  private syncScreenLayout(): void {
    const open = !!this.roomSheet?.isOpen;
    const layout = this.sheetLayout();
    if (open) this.container.dataset.sheet = layout;
    else delete this.container.dataset.sheet;
    const sheetHeight = this.bottomSheetHeight();
    this.container.style.setProperty('--room-sheet-h', `${sheetHeight}px`);
    const free = this.container.clientHeight - (open && layout === 'bottom' ? sheetHeight : 0);
    this.container.dataset.controls = free >= CONTROLS_FULL_MIN_HEIGHT ? 'full'
      : free >= CONTROLS_MOST_MIN_HEIGHT ? 'most'
      : free >= CONTROLS_RECENTER_MIN_HEIGHT ? 'some' : 'none';
    const covered = layout === 'side' ? { right: SHEET_SIDE_WIDTH, bottom: 0 } : { right: 0, bottom: sheetHeight };
    this.map?.setEdgeArrowInsets(open ? covered : { right: 0, bottom: 0 });
  }

  /** A lock card grows the bottom sheet past its usual height. */
  private bottomSheetHeight(): number {
    return Math.max(SHEET_BOTTOM_HEIGHT, this.roomSheet?.isOpen ? this.roomSheet.height : 0);
  }

  private onScreenResize(): void {
    if (this.container.clientWidth <= 0 || this.container.clientHeight <= 0) return;
    this.syncScreenLayout();
    const col = this.roomSheet?.selectedCol ?? null;
    const row = this.roomSheet?.selectedRow ?? null;
    if (col !== null && row !== null) this.map?.revealRoom(col, row, this.sheetInsets());
  }

  private sheetInsets(): { right: number; bottom: number } {
    return this.sheetLayout() === 'side'
      ? { right: SHEET_SIDE_WIDTH, bottom: 0 }
      : { right: 0, bottom: this.bottomSheetHeight() };
  }

  /** Go keeps the sheet up, saying the party sets off, until a push shows it on its way or the server says why not. */
  private goToRoom(info: TileClickInfo): void {
    const sheet = this.roomSheet;
    const showing = !!sheet?.isShowing(info.mapId, info.col, info.row);
    if (showing && sheet!.isBlocked) {
      sheet!.pulseLock();
      return;
    }
    if (showing && this.pendingGo) return;
    if (!this.tryMoveTo(info)) return;
    if (showing && info.tileId) this.startPendingGo(info, info.tileId);
    else this.dismissSheet();
  }

  /** The room card's Go waits in the sheet behind it, so a refusal shows there too. */
  private goFromRoomView(info: TileClickInfo): void {
    if (this.roomSheet?.isShowing(info.mapId, info.col, info.row)) this.goToRoom(info);
    else if (this.tryMoveTo(info)) this.dismissSheet();
  }

  private dismissSheet(): void {
    this.endPendingGo();
    this.dropLockRequest();
    const focusLost = this.roomSheet?.hasFocus || (this.sheetFromKeys && document.activeElement === document.body);
    this.sheetFromKeys = false;
    this.roomSheet?.hide();
    this.map?.setSelectedRoom(null);
    this.syncScreenLayout();
    this.syncLockRefresh();
    if (focusLost && this.active) this.gameContainer.focus({ preventScroll: true });
  }

  private sheetModel(info: TileClickInfo): RoomSheetModel {
    const state = this.gameClient.lastState;
    const tileDef = this.worldCache.getTileOn(info.mapId, info.col, info.row);
    const route = this.routeTo(tileDef, state);
    const band = tileDef ? this.worldCache.getRoomLevels(tileDef) : undefined;
    const boss = tileDef && info.isUnlocked ? this.bossIn(tileDef.id) : undefined;
    return {
      info,
      actions: info.isUnlocked && tileDef ? this.remoteRoomActions(tileDef, state) : [],
      othersHere: this.map?.countOthersAt(info.col, info.row) ?? 0,
      roomId: tileDef?.id ?? null,
      typeId: tileDef?.type ?? null,
      forecastTileId: this.remoteForecastTileId(info, tileDef, state),
      inDungeon: !!state?.dungeon,
      paysNoXp: !!tileDef?.noXp,
      hall: this.isHall(tileDef) ? { styleId: partyHallStyle(state) } : undefined,
      levels: band ? { text: levelBandText(band), danger: isLevelDanger(band, partyBestLevel(state)) } : null,
      mainStory: info.mainStory?.[0] ?? null,
      partyFog: !!info.partyFog,
      effects: roomEffectLines(tileDef, this.worldCache),
      station: stationOf(tileDef?.type, state, this.worldCache),
      boss: boss && { title: bossTitle(boss), state: bossStateText(boss) },
      guildRoom: this.guildRoomOf(tileDef?.id, state) ?? undefined,
      lock: this.roomLock(tileDef, state),
      route,
      routeLines: routePreviewLines(route, state),
      partyHasOthers: this.partyHasOthers(state),
      lockContext: this.lockContext(state),
    };
  }

  private isHall(room: WorldTileDefinition | undefined): boolean {
    return room !== undefined && !!this.worldCache.getTileTypeDef(room.type)?.guildHall;
  }

  /** Null for any room but a guild room the player has found. Asks for what the mark leaves out. */
  private guildRoomOf(roomId: string | undefined, state: ServerStateMessage | null): GuildRoomSummary | null {
    const mark = roomId ? state?.guildWarRooms?.find(room => room.roomId === roomId) : undefined;
    if (!mark) return null;
    const feed = guildWarFeed(this.gameClient);
    this.unsubscribeGuildRooms ??= feed.onChange(() => this.refreshGuildRoom());
    feed.ensure();
    return guildRoomSummary(mark, feed.data, state?.social?.guild?.id);
  }

  private refreshGuildRoom(): void {
    if (this.gameClient.lastState?.guildWarRooms?.some(room => room.roomId === this.roomSheet?.selectedRoomId)) this.refreshSheet();
    this.refreshRoomViewGuild();
  }

  private refreshRoomViewGuild(): void {
    const shown = this.roomView?.isOpen && this.roomView.guildRoom ? this.guildRoomOf(this.roomView.roomId ?? undefined, this.gameClient.lastState) : null;
    if (shown) this.roomView!.updateGuildRoom(shown);
  }

  private openGuildRoom(roomId: string): void {
    openGuildWar(this.gameClient, {
      roomId,
      showRoom: (id) => {
        this.roomView?.hide();
        this.focusRoom(id);
      },
    });
  }

  private lockContext(state: ServerStateMessage | null): LockCardContext {
    return {
      viewer: state?.username ?? '',
      humans: state?.social?.party?.members ?? [],
      viewerLevel: state?.character?.level ?? 0,
      canMove: this.canMove(),
    };
  }

  /** The server denies forecasts off the party's map, so none is asked for. */
  private remoteForecastTileId(info: TileClickInfo, tileDef: WorldTileDefinition | undefined, state: ServerStateMessage | null): string | null {
    if (!tileDef?.id || !info.isUnlocked || !info.isTraversable || this.isBossNext(tileDef.id)) return null;
    return info.mapId === state?.currentMapId ? tileDef.id : null;
  }

  private routeTo(tileDef: WorldTileDefinition | undefined, state: ServerStateMessage | null): RoutePreview | null {
    return tileDef && state ? previewRoute(state, this.worldCache, tileDef.id) : null;
  }

  private partyHasOthers(state: ServerStateMessage | null): boolean {
    return (state?.social?.party?.members ?? []).some(m => m.username !== state?.username);
  }

  private roomLock(tileDef: WorldTileDefinition | undefined, state: ServerStateMessage | null): string[] | null {
    const failures = tileDef ? previewRoomLock(roomRequirements(tileDef, this.worldCache), state) : null;
    return failures ? roomLockLines(failures, state) : null;
  }

  private remoteRoomActions(tileDef: WorldTileDefinition, state: ServerStateMessage | null): RoomAction[] {
    return this.withTravelLocks(getRoomActions(tileDef, this.worldCache, questMarks(state)), tileDef, state);
  }

  private withTravelLocks(actions: RoomAction[], room: RoomContents, state: ServerStateMessage | null): RoomAction[] {
    return lockTravel(actions, room, link => this.travelLocked(link, state));
  }

  private travelLocked(link: MapTransitionLink, state: ServerStateMessage | null): boolean {
    return previewTravelLock(link, this.worldCache.getTileByGuid(link.tileId), this.worldCache, state) !== null;
  }

  /** A sheet belongs to the map it was opened on, and closes once another is drawn. */
  private refreshSheet(): void {
    if (!this.roomSheet?.isOpen || !this.map) return;
    const col = this.roomSheet.selectedCol;
    const row = this.roomSheet.selectedRow;
    const info = col === null || row === null ? null : this.map.getTileInfo(col, row);
    if (!info || info.isCurrentTile || this.map.drawnMapId !== this.sheetMapId) {
      this.dismissSheet();
      return;
    }
    this.roomSheet.update(this.sheetModel(info));
    this.refreshLockInfo();
  }

  private showStatusCard(message: string, onRetry?: () => void): void {
    if (!this.statusCard) {
      this.statusCard = document.createElement('div');
      this.statusCard.className = 'map-status-card';
      this.statusCard.setAttribute('role', 'status');
      this.container.appendChild(this.statusCard);
    }
    this.statusCard.hidden = false;
    this.statusCard.dataset.kind = onRetry ? 'error' : 'loading';
    this.statusCard.innerHTML = `<div class="map-status-text">${escapeHtml(message)}</div>`
      + (onRetry ? '<button type="button" class="map-status-retry">Try again</button>' : '');
    this.statusCard.querySelector('.map-status-retry')?.addEventListener('click', onRetry ?? (() => {}));
  }

  private hideStatusCard(): void {
    if (this.statusCard) this.statusCard.hidden = true;
  }

  private showRoom(info: TileClickInfo): void {
    if (!this.roomView) return;
    const state = this.gameClient.lastState;
    const tileDef = this.worldCache.getTileOn(info.mapId, info.col, info.row);
    this.roomView.roomId = tileDef?.id ?? null;
    this.roomView.isTraveling = !!state && isTravelling(state.party);
    if (info.isCurrentTile) {
      this.roomView.actions = state ? [...this.currentRoomActions(state), ...(tileDef ? bindAction(tileDef, state) : [])] : [];
      this.roomView.blockedLines = [];
      this.roomView.forecastTileId = tileDef?.id && info.isTraversable && !state?.dungeon && !this.isBossNext(tileDef.id) ? tileDef.id : null;
    } else {
      const route = this.routeTo(tileDef, state);
      const routeBlocks = routeUnknown(route) && !this.partyHasOthers(state);
      const card = this.roomSheet?.isShowing(info.mapId, info.col, info.row) ? this.roomSheet.shownLock : null;
      this.roomView.actions = info.isUnlocked && tileDef ? this.remoteRoomActions(tileDef, state) : [];
      this.roomView.blockedLines = card ? [lockCardTitle(card)] : [
        ...(this.roomLock(tileDef, state) ?? []),
        ...(routeBlocks ? routePreviewLines(route, state) : []),
      ];
      this.roomView.forecastTileId = this.remoteForecastTileId(info, tileDef, state);
    }
    this.shownForecastKey = state?.social?.party?.forecastKey ?? null;
    this.roomView.metMonsters = info.isUnlocked && tileDef ? this.monstersMetIn(tileDef) : null;
    this.roomView.effects = info.isUnlocked || info.isCurrentTile ? roomEffectLines(tileDef, this.worldCache) : [];
    this.roomView.station = info.isUnlocked || info.isCurrentTile ? stationNote(tileDef?.type, state, this.worldCache) : null;
    this.roomView.guildRoom = this.guildRoomOf(tileDef?.id, state);
    this.roomView.guildHall = info.isCurrentTile ? state?.guildHall ?? null : null;
    this.roomView.remoteHall = !info.isCurrentTile && info.isUnlocked && this.isHall(tileDef);
    this.roomView.boss = info.isUnlocked && tileDef ? this.bossCardOf(tileDef.id, state) : null;
    this.roomView.show(info);
  }

  /** Asks for the Codex when there is none yet or it may have aged; what is cached answers meanwhile. */
  private monstersMetIn(room: WorldTileDefinition): string[] | null {
    const now = Date.now();
    if (!this.gameClient.lastCodex || this.codexAskedAt === null || now - this.codexAskedAt >= CODEX_REFRESH_MS) {
      this.codexAskedAt = now;
      this.gameClient.requestCodex();
    }
    return metMonsterNames(room, this.gameClient.lastCodex, this.isHall(room));
  }

  private openCurrentRoom(): void {
    this.endView();
    const state = this.gameClient.lastState;
    const info = state ? this.map?.getTileInfo(state.party.col, state.party.row) : null;
    if (info) this.showRoom(info);
  }

  /** Actions the party can take where it stands: the shop needs its live stock, and a dungeon run locks travel. */
  private currentRoomActions(state: ServerStateMessage): RoomAction[] {
    const tile = this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row);
    if (!tile) return [];
    const shop = state.shopDefinition ? toShopSummary(state.shopDefinition) : undefined;
    const best = partyBestLevel(state);
    const lookups: RoomActionLookups = {
      getNpc: id => this.worldCache.getNpc(id),
      getShop: () => shop,
      getDungeon: id => this.worldCache.getDungeon(id),
      getTileByGuid: id => this.worldCache.getTileByGuid(id),
      getMaps: () => this.worldCache.getMaps(),
      getRoomLevels: def => this.worldCache.getRoomLevels(def),
      isLevelDanger: band => isLevelDanger(band, best),
      getHarvest: () => state.harvest,
      getTileTypeDef: id => this.worldCache.getTileTypeDef(id),
      hasHallFloor: () => !!state.guildHall?.floor,
    };
    const room = state.dungeon ? { npcId: tile.npcId, shopId: shop?.id } : { ...tile, shopId: shop?.id };
    return this.withTravelLocks(getRoomActions(room, lookups, questMarks(state)), room, state);
  }

  /** A round chip shows one word, so a tap that takes the party off this map says where first; a locked exit shows what it needs instead. */
  private runStatusChip(action: RoomAction): void {
    if (action.kind !== 'travel') {
      this.runAction(action);
      return;
    }
    const oneWord = !action.locked && !window.matchMedia?.(SPELLED_OUT_CHIPS_QUERY).matches;
    void this.travelThrough(action, oneWord);
  }

  private runAction(action: RoomAction): void {
    switch (action.kind) {
      case 'npc': this.talkTo(action.targetId); break;
      case 'shop': this.openShop(); break;
      case 'dungeon': this.enterDungeon(action.targetId); break;
      case 'travel': void this.travelThrough(action, false); break;
      case 'bind': this.bindHere(action.targetId); break;
      case 'inn': void this.openInn(); break;
      case 'gate': void this.openGate(); break;
      case 'homes': void openHomes(this.gameClient, { showRoom: roomId => this.openRoom(roomId) }); break;
      case 'hall': {
        const guildId = this.gameClient.lastState?.guildHall?.guildId;
        if (guildId) void openHallFloor(this.gameClient, guildId);
        break;
      }
      case 'waypoint': void this.openWaypoints(); break;
      case 'harvest': this.harvest(action); break;
    }
  }

  private async openInn(): Promise<void> {
    if (!this.innWindow) {
      const loaded = await import('../ui/InnWindow').catch(() => null);
      if (!loaded) {
        this.showMoveToast(OFFLINE_NOTICE);
        return;
      }
      this.innWindow ??= new loaded.InnWindow(this.gameClient, this.worldCache, (username, anchor) => { this.onUserClickCallback?.(username, anchor); });
    }
    if (this.active) this.innWindow.open();
  }

  private async openGate(): Promise<void> {
    if (!this.gateWindow) {
      const loaded = await import('../ui/GateWindow').catch(() => null);
      if (!loaded) {
        this.showMoveToast(OFFLINE_NOTICE);
        return;
      }
      this.gateWindow ??= new loaded.GateWindow(this.gameClient, this.worldCache);
    }
    if (this.active) this.gateWindow.open();
  }

  private async openWaypoints(): Promise<void> {
    if (!this.waypointList) {
      const loaded = await import('../ui/WaypointList').catch(() => null);
      if (!loaded) {
        this.showMoveToast(OFFLINE_NOTICE);
        return;
      }
      this.waypointList ??= new loaded.WaypointList(
        this.gameClient, this.worldCache, () => this.canMove(), (entry) => { void this.travelByWaypoint(entry); },
      );
    }
    if (this.active && this.gameClient.lastState?.waypoints) this.waypointList.open();
  }

  private async travelByWaypoint(entry: WaypointEntry): Promise<void> {
    const state = this.gameClient.lastState;
    const dest = this.worldCache.getTileByGuid(entry.roomId);
    if (!state || !dest) return;
    const hires = doorHiresText(state, this.worldCache.getMaps(), dest.mapId);
    const note = this.exitLevelNote(dest.id, state);
    if (entry.cost > 0 || hires || note?.danger) {
      const go = await confirmDialog({
        title: `Travel to ${entry.name}?`,
        body: [entry.cost > 0 ? `You pay ${entry.cost.toLocaleString('en-US')} gold for the whole party.` : '', hires ?? ''].filter(Boolean).join(' '),
        note: note ?? undefined,
        confirmLabel: 'Travel',
      });
      if (!go) return;
    }
    if (!this.gameClient.sendUseWaypoint(dest.id)) {
      this.showMoveToast(OFFLINE_NOTICE);
      return;
    }
    this.followCrossingUntil = performance.now() + OWN_TRAVEL_FOLLOW_MS;
  }

  private async recall(): Promise<void> {
    const state = this.gameClient.lastState;
    const room = this.worldCache.getTileByGuid(state?.character?.boundRoomId ?? '');
    if (!state || !room) return;
    const hires = doorHiresText(state, this.worldCache.getMaps(), room.mapId);
    const go = await confirmDialog({
      title: `Return to ${townNameOf(room)}?`,
      body: 'Your whole party goes there right away. You can do this again in 30 minutes.',
      note: hires ? { text: hires, danger: true } : undefined,
      confirmLabel: 'Return',
    });
    if (!go) return;
    if (!this.gameClient.sendRecall()) {
      this.showMoveToast(OFFLINE_NOTICE);
      return;
    }
    this.followCrossingUntil = performance.now() + OWN_TRAVEL_FOLLOW_MS;
  }

  private harvest({ name, blocked }: RoomAction): void {
    if (blocked) {
      this.showMoveToast(`${name}: ${blocked.charAt(0).toLowerCase()}${blocked.slice(1)}.`);
      return;
    }
    const now = performance.now();
    if (this.pendingHarvest && now - this.pendingHarvest.sentAt < ORDER_ANSWER_MS) return;
    const lastLogId = Math.max(0, ...(this.gameClient.lastState?.combatLog ?? []).map(({ id }) => id));
    this.pendingHarvest = this.gameClient.sendHarvest() ? { name, lastLogId, sentAt: now } : null;
    if (!this.pendingHarvest) this.showMoveToast(OFFLINE_NOTICE);
  }

  /** The journal line that answers the harvest says what was found. */
  private confirmHarvest(state: ServerStateMessage): void {
    const pending = this.pendingHarvest;
    if (!pending) return;
    const line = state.combatLog?.find(({ id, type, text }) => id > pending.lastLogId && type === 'loot' && text.startsWith(`${pending.name}: `));
    const waitStarted = (state.harvest?.readyAt ?? 0) > Date.now();
    if (!line && !waitStarted) return;
    this.pendingHarvest = null;
    const partial = line && state.combatLog?.some(({ id, text }) => id === line.id + 1 && text.startsWith('Bags full: '));
    this.showMoveToast(line ? `${line.text}${partial ? ". The rest didn't fit in your bags." : ''}` : `${pending.name}: your bags had no room for what you found.`);
  }

  /** Counts the wait down between pushes, on the chip and in the open room card. */
  private refreshHarvest(state: ServerStateMessage | null): void {
    clearTimeout(this.harvestTimer);
    if (!this.active || !state?.harvest) return;
    const action = this.currentRoomActions(state).find(({ kind }) => kind === 'harvest');
    const room = this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row);
    if (action && room) this.roomView?.updateHarvest(room.id, action);
    const wait = (state.harvest.readyAt ?? 0) - Date.now();
    if (wait > 0) this.harvestTimer = setTimeout(() => this.updateRoomStatus(this.gameClient.lastState), wait % MINUTE_MS || MINUTE_MS);
  }

  private partyRoomId(state: ServerStateMessage): string | undefined {
    return this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row)?.id;
  }

  private bossIn(roomId: string): ClientBoss | undefined {
    return currentBosses(this.gameClient.lastState).find(({ tileId }) => tileId === roomId);
  }

  private isBossNext(roomId: string): boolean {
    const boss = this.bossIn(roomId);
    return !!boss && bossTakesOver(boss);
  }

  private bossCardOf(roomId: string, state: ServerStateMessage | null): BossCard | null {
    const boss = this.bossIn(roomId);
    if (!boss || !state) return null;
    return bossCard(boss, {
      here: this.partyRoomId(state) === roomId, travelling: isTravelling(state.party), leads: this.canMove(), inDungeon: !!state.dungeon,
    });
  }

  private challengeBoss(): void {
    const state = this.gameClient.lastState;
    const roomId = state && this.partyRoomId(state);
    const boss = roomId ? this.bossIn(roomId) : undefined;
    if (!boss) return;
    this.pendingChallenge = this.gameClient.sendChallengeBoss() ? { id: boss.id, startsAt: boss.startsAt } : null;
    if (!this.pendingChallenge) this.answerOnCard(OFFLINE_NOTICE);
  }

  private confirmChallenge(state: ServerStateMessage): void {
    const pending = this.pendingChallenge;
    if (!pending) return;
    const boss = state.bosses?.find(({ id, startsAt }) => id === pending.id && startsAt === pending.startsAt);
    if (boss?.stoodDown) return;
    this.pendingChallenge = null;
    if (boss) this.answerOnCard(`Your party fights ${bossTitle(boss)} next.`);
  }

  /** Keeps the time on show right between pushes, on the map, in the sheet and in the room card. */
  private refreshBosses(): void {
    clearTimeout(this.bossTimer);
    const state = this.gameClient.lastState;
    const roomId = this.roomView?.isOpen ? this.roomView.roomId : null;
    if (roomId) this.roomView!.updateBoss(roomId, this.bossCardOf(roomId, state));
    if (!this.active || !state?.bosses) return;
    this.bossTimer = setTimeout(() => {
      this.map?.refreshBosses();
      this.refreshSheet();
      this.refreshCursor();
      this.refreshBosses();
    }, BOSS_REFRESH_MS);
  }

  private bindHere(roomId: string): void {
    this.pendingBindRoomId = this.gameClient.sendBindTown() ? roomId : null;
    if (!this.pendingBindRoomId) this.showMoveToast(OFFLINE_NOTICE);
  }

  private confirmBind(state: ServerStateMessage): void {
    if (!this.pendingBindRoomId || state.character?.boundRoomId !== this.pendingBindRoomId) return;
    const room = this.worldCache.getTileByGuid(this.pendingBindRoomId);
    this.pendingBindRoomId = null;
    this.showMoveToast(room && innOf(room)
      ? `Return to town and town portals now bring you to ${townNameOf(room)}.`
      : 'This is now your town. Town portals and Return to town bring you here.');
  }

  private talkTo(npcId: string): void {
    const npc = this.worldCache.getNpc(npcId);
    if (npc) this.npcTalkPopup?.show(npc);
  }

  private openShop(): void {
    const state = this.gameClient.lastState;
    if (state?.shopDefinition) this.shopPopup?.show(state);
  }

  private enterDungeon(dungeonId: string): void {
    const state = this.gameClient.lastState;
    const dungeon = this.worldCache.getDungeon(dungeonId);
    if (!state || !dungeon) return;
    if (state.dungeon) { this.showMoveToast('Already in a dungeon'); return; }
    this.dungeonEntryPopup?.show(dungeon, state.party.col, state.party.row, { canEnter: this.canMove() });
  }

  /**
   * A locked exit shows what it needs instead; every other way through a door asks first when the party's hires would
   * stay behind on this map, or when the monsters there are far above the party and `shownNote` is not that same warning.
   */
  private async travelThrough(action: RoomAction, askFirst: boolean, shownNote: LevelNote | null = null): Promise<void> {
    const state = this.gameClient.lastState;
    if (!state) return;
    if (state.dungeon) { this.showMoveToast('Already in a dungeon'); return; }
    if (action.locked) {
      this.openDoorLock(action, state);
      return;
    }
    if (!this.canMove()) { this.showMoveToast('Only the party owner or a leader can travel'); return; }
    const hires = doorHiresText(state, this.worldCache.getMaps(), this.exitMapId(state, action.targetId));
    const note = this.exitLevelNote(action.targetId, state);
    const warned = shownNote?.danger === true && shownNote.text === note?.text;
    if (hires || askFirst || (note?.danger && !warned)) {
      const go = await confirmDialog({
        title: `${actionLabel(action)}?`,
        body: hires ?? 'Your party will go there right away.',
        note: note ?? undefined,
        confirmLabel: hires ? 'Go' : 'Travel',
      });
      if (!go) return;
    }
    if (!this.gameClient.sendEnterTransition(action.targetId)) {
      this.showMoveToast(OFFLINE_NOTICE);
      return;
    }
    const now = performance.now();
    this.followCrossingUntil = now + OWN_TRAVEL_FOLLOW_MS;
    this.pendingTravel = { action, at: now };
  }

  /** The lock dialog for an exit of the party's room: the client's own lines first, then the server's card. */
  private openDoorLock(action: RoomAction, state: ServerStateMessage, lock?: RoomLockInfo): void {
    const here = this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row);
    if (!here) return;
    this.closeLockDialog();
    const link = here.transitions?.find(l => l.tileId === action.targetId);
    const failures = link ? previewTravelLock(link, this.worldCache.getTileByGuid(link.tileId), this.worldCache, state) : null;
    const target = { kind: 'door' as const, fromTileId: here.id, tileId: action.targetId };
    const dialog = showLockDialog({
      title: actionLabel(action),
      lines: failures ? roomLockLines(failures, state) : [],
      note: this.exitLevelNote(action.targetId, state),
      context: () => this.lockContext(this.gameClient.lastState),
      onAction: (picked) => { this.runLockAction(picked); },
      onOpen: (shownNote) => { void this.travelThrough({ ...action, locked: false }, false, shownNote); },
      onClose: () => { this.syncLockRefresh(); },
    });
    this.lockDialog = { dialog, target, key: lockCardKey(state), lock: lock ?? null };
    if (lock) dialog.setLock(lock);
    else this.gameClient.sendInspectLock(target);
    this.syncLockRefresh();
  }

  /** The dialog is about a door of the room the party stands in: it closes once the party leaves, and asks again when the lock may have changed. */
  private refreshDoorLock(state: ServerStateMessage): void {
    const open = this.lockDialog;
    if (!open?.dialog.isOpen) return;
    const here = this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row);
    if (here?.id !== open.target.fromTileId) {
      this.closeLockDialog();
      return;
    }
    const key = lockCardKey(state);
    if (key === open.key) return;
    open.key = key;
    open.dialog.setNote(this.exitLevelNote(open.target.tileId, state));
    this.gameClient.sendInspectLock(open.target);
  }

  private closeLockDialog(): void {
    this.lockDialog?.dialog.close();
    this.lockDialog = null;
  }

  private runLockAction(action: LockCardAction): void {
    switch (action.kind) {
      case 'walk':
        this.goToRoomById(action.roomId);
        break;
      case 'show':
        this.closeLockDialog();
        this.roomView?.hide();
        this.focusRoom(action.roomId);
        break;
      case 'quests':
        this.closeLockDialog();
        this.openQuestLog?.();
        break;
      case 'remove':
        void this.confirmRemove(action.username);
        break;
    }
  }

  private async confirmRemove(username: string): Promise<void> {
    if (await confirmDialog(kickConfirmOptions(username, this.gameClient.lastState))) this.gameClient.sendKickPartyMember(username);
  }

  /** How the monsters behind an exit compare with the party, when the room behind it has known levels. */
  private exitLevelNote(tileId: string, state: ServerStateMessage): LevelNote | null {
    const dest = this.worldCache.getTileByGuid(tileId);
    return travelLevelNote(dest ? this.worldCache.getRoomLevels(dest) : undefined, state);
  }

  /** The map an exit of the party's room leads to. */
  private exitMapId(state: ServerStateMessage, tileId: string): string | undefined {
    const here = this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row);
    return here?.transitions?.find(link => link.tileId === tileId)?.mapId ?? this.worldCache.getTileByGuid(tileId)?.mapId;
  }

  private updateRoomStatus(state: ServerStateMessage | null): void {
    this.refreshHarvest(state);
    this.refreshBosses();
    if (!this.roomStatus) return;
    const tile = state?.character
      ? this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row)
      : undefined;
    if (!state || !tile) {
      this.roomStatus.update(null);
      return;
    }
    const run = state.dungeon;
    this.roomStatus.update({
      zoneName: tile.zoneName ?? state.zoneName,
      roomName: tile.name || 'Unnamed Room',
      actions: this.currentRoomActions(state),
      othersHere: this.viewedMapId ? 0 : this.map?.countOthersAt(state.party.col, state.party.row) ?? 0,
      training: !!state.guildHall && !run,
      dungeonRun: run && { name: run.name, floor: run.floor, totalFloors: run.totalFloors },
    });
  }

  private createRouteChip(): void {
    if (this.routeChip) return;
    this.routeChip = document.createElement('div');
    this.routeChip.className = 'map-route-chip';
    this.routeChip.hidden = true;
    const stop = (e: Event) => { e.stopPropagation(); };
    for (const ev of ['pointerdown', 'mousedown', 'click', 'touchstart'] as const) {
      this.routeChip.addEventListener(ev, stop);
    }
    this.routeChip.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const auto = target.closest<HTMLElement>('.map-route-auto');
      if (auto) {
        this.toggleAutoRun(auto);
        return;
      }
      if (target.closest('.map-route-stop')) this.stopTravel();
    });
    this.container.appendChild(this.routeChip);
  }

  private updateRouteChip(state: ServerStateMessage | null): void {
    const chip = this.routeChip;
    if (!chip) return;
    if (!state || !isTravelling(state.party) || state.dungeon) {
      chip.hidden = true;
      return;
    }
    const name = destinationName(state, this.worldCache);
    const nameHtml = name ? `<span class="map-route-name">${escapeHtml(name)}</span><span class="map-route-dot">·</span>` : '';
    const count = routeCountText(state.party);
    const on = state.social?.party?.autoRun === true;
    const locked = !this.canMove();
    const autoTitle = locked
      ? 'Only the party owner or a leader can change Autorun'
      : autoRunTitle(on);
    chip.hidden = false;
    const receivedAt = this.gameClient.lastStateAt;
    deferWhilePressed(chip, () => {
      setHtml(chip, `<span class="map-route-text"><span class="map-route-arrow">→</span>${nameHtml}<span class="map-route-count">${escapeHtml(count)}</span></span>`
        + `<button type="button" class="map-route-auto${on ? ' on' : ''}${locked ? ' locked' : ''}" aria-pressed="${on}" title="${autoTitle}">${AUTO_RUN_FILL_HTML}Autorun</button>`
        + '<button type="button" class="map-route-stop">Stop</button>');
      const auto = chip.querySelector('.map-route-auto');
      if (auto) this.autoRunFill.paint(auto, state.battle, receivedAt);
    });
  }

  private toggleAutoRun(button: HTMLElement): void {
    if (button.classList.contains('locked')) {
      this.showMoveToast('Only the party owner or a leader can change Autorun');
      return;
    }
    if (!this.gameClient.sendSetAutoRun(button.getAttribute('aria-pressed') !== 'true')) this.showMoveToast(OFFLINE_NOTICE);
  }

  private createZoomControls(): void {
    if (this.zoomControls) return;

    this.zoomControls = document.createElement('div');
    this.zoomControls.className = 'map-zoom-controls';
    this.zoomControls.innerHTML = `
      <button type="button" class="map-zoom-btn map-maps-btn" aria-label="Maps and return to town" title="Maps and return to town">${MAPS_ICON}</button>
      <button type="button" class="map-zoom-btn map-search-btn" aria-label="Search the map" title="Search the map">${SEARCH_ICON}</button>
      <button type="button" class="map-zoom-btn map-recenter" aria-label="Recenter on your party" title="Recenter on your party" data-lit="0">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
          <circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>
          <path d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2"/>
        </svg>
      </button>
      <button type="button" class="map-zoom-btn map-zoom-in" aria-label="Zoom in">+</button>
      <button type="button" class="map-zoom-btn map-zoom-out" aria-label="Zoom out">&minus;</button>
    `;
    this.container.appendChild(this.zoomControls);
    this.recenterButton = this.zoomControls.querySelector<HTMLButtonElement>('.map-recenter')!;

    this.zoomControls.querySelector('.map-maps-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.openMapList();
    });

    this.zoomControls.querySelector('.map-search-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.openMapSearch();
    });

    this.recenterButton.addEventListener('click', (e) => {
      e.stopPropagation();
      this.recenterOnPlayer();
    });

    this.zoomControls.querySelector('.map-zoom-in')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.map?.adjustZoom(0.2);
    });

    this.zoomControls.querySelector('.map-zoom-out')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.map?.adjustZoom(-0.2);
    });
  }

  private async openMapList(): Promise<void> {
    if (!this.mapList) {
      const loaded = await import('../ui/MapList').catch(() => null);
      if (!loaded) {
        this.showMoveToast(OFFLINE_NOTICE);
        return;
      }
      this.mapList ??= new loaded.MapList(
        this.gameClient, this.worldCache, () => this.viewedMapId, (mapId) => this.viewMap(mapId),
        { canMove: () => this.canMove(), onRecall: () => { void this.recall(); } },
        () => (this.hasWorldView() ? () => { void this.openWorldView(); } : null),
      );
    }
    if (this.active) this.mapList.open();
  }

  /** A world with one map has nothing to zoom out to. */
  private hasWorldView(): boolean {
    return this.worldCache.roomsFoundByMap([]).size > 1;
  }

  private async openWorldView(): Promise<void> {
    if (!this.gameClient.lastState || !this.hasWorldView()) return;
    if (!this.worldView) {
      const loaded = await import('../ui/WorldView').catch(() => null);
      if (!loaded) {
        this.showMoveToast(OFFLINE_NOTICE);
        return;
      }
      this.worldView ??= new loaded.WorldView(this.container, this.gameClient, this.worldCache, () => this.viewedMapId, (mapId) => this.viewMap(mapId));
    }
    if (!this.active) return;
    this.dismissSheet();
    this.worldView.open();
  }

  private async openMapSearch(): Promise<void> {
    if (!this.mapSearch) {
      const loaded = await import('../ui/MapSearch').catch(() => null);
      if (!loaded) {
        this.showMoveToast(OFFLINE_NOTICE);
        return;
      }
      this.mapSearch ??= new loaded.MapSearch(this.gameClient, this.worldCache, (roomId) => this.showSearchedRoom(roomId));
    }
    if (this.active) this.mapSearch.open();
  }

  private isViewable(mapId: string, state: ServerStateMessage): boolean {
    return this.worldCache.viewableMapIds(state.unlocked ?? []).has(mapId);
  }

  private mapExists(mapId: string): boolean {
    return this.worldCache.getMaps().some(m => m.id === mapId);
  }

  private mapName(mapId: string): string {
    return this.worldCache.getMaps().find(m => m.id === mapId)?.name || mapId;
  }

  /** Look at another map: no token, route or other players on it, and Back or Escape returns to the party. The party's own map recentres. */
  private viewMap(mapId: string, focusTileId?: string): void {
    const state = this.gameClient.lastState;
    if (!this.map || !state) return;
    if (mapId === state.currentMapId) {
      this.recenterOnPlayer();
      return;
    }
    this.dismissSheet();
    this.viewedMapId = mapId;
    this.map.setViewedMap(mapId);
    this.drawState(state, true, this.viewFocus(mapId, focusTileId, state));
    this.showViewBanner(mapId);
  }

  /** The focus room, else the found room nearest the middle of the map's found rooms, else the map's start. */
  private viewFocus(mapId: string, focusTileId: string | undefined, state: ServerStateMessage): { col: number; row: number } | null {
    const focus = focusTileId ? this.worldCache.getTileByGuid(focusTileId) : undefined;
    if (focus?.mapId === mapId) return focus;
    const found: WorldTileDefinition[] = [];
    for (const id of state.unlocked ?? []) {
      const tile = this.worldCache.getTileByGuid(id);
      if (tile?.mapId === mapId) found.push(tile);
    }
    if (found.length === 0) return this.worldCache.getMaps().find(m => m.id === mapId)?.startTile ?? null;
    const points = found.map(tile => cubeToPixel(offsetToCube(tile)));
    const midX = points.reduce((sum, p) => sum + p.x, 0) / points.length;
    const midY = points.reduce((sum, p) => sum + p.y, 0) / points.length;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.hypot(points[i].x - midX, points[i].y - midY) < Math.hypot(points[best].x - midX, points[best].y - midY)) best = i;
    }
    return found[best];
  }

  /** Back to the party's map, centred on the party. Nothing happens while no other map is on screen. */
  private endView(): void {
    if (!this.viewedMapId) return;
    this.stopViewing();
    this.dismissSheet();
    const state = this.gameClient.lastState;
    if (state) this.drawState(state, true);
  }

  /** Back and Escape close the viewed map's sheet before the view itself. */
  private backFromView(): void {
    if (this.roomSheet?.isOpen) this.dismissSheet();
    else this.endView();
  }

  private dropGoneView(): void {
    this.stopViewing();
    this.dismissSheet();
  }

  /** Forget the view without drawing anything: the next applyServerState draws the party's map. */
  private stopViewing(): void {
    this.viewedMapId = null;
    this.map?.setViewedMap(null);
    delete this.container.dataset.viewing;
    if (!this.viewBanner) return;
    this.viewBanner.hidden = true;
    release(this.viewBanner);
  }

  private showViewBanner(mapId: string): void {
    if (!this.viewBanner) {
      const banner = document.createElement('div');
      banner.className = 'map-view-banner';
      const stop = (e: Event) => { e.stopPropagation(); };
      for (const ev of ['pointerdown', 'mousedown', 'click', 'touchstart'] as const) banner.addEventListener(ev, stop);
      banner.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('.map-view-back')) this.recenterOnPlayer();
        else if (target.closest('.map-view-name')) void this.openMapList();
      });
      this.container.appendChild(banner);
      this.viewBanner = banner;
      this.map?.avoidWithEdgeArrow(banner);
    }
    const name = this.mapName(mapId);
    this.viewBanner.hidden = false;
    this.container.dataset.viewing = '1';
    setHtml(this.viewBanner, '<button type="button" class="map-view-back">◀ Your party</button>'
      + `<button type="button" class="map-view-name" aria-label="Maps: viewing ${escapeHtml(name)}">${escapeHtml(name)}</button>`);
    if (this.active) registerDismiss(this.viewBanner, () => this.backFromView());
  }

  /**
   * Before a push is drawn: the party reaching the viewed map ends the view quietly, a viewed map that is gone
   * ends it, and a party that crosses to another map while the player looks elsewhere leaves the old map as a view.
   */
  private syncView(state: ServerStateMessage): void {
    const previousPartyMapId = this.partyMapId;
    this.partyMapId = state.currentMapId;
    if (this.viewedMapId) {
      if (state.currentMapId === this.viewedMapId) this.stopViewing();
      else if (!this.mapExists(this.viewedMapId)) this.dropGoneView();
      return;
    }
    if (!this.map || !previousPartyMapId || previousPartyMapId === state.currentMapId) return;
    const ownTravel = performance.now() < this.followCrossingUntil;
    this.followCrossingUntil = 0;
    if (ownTravel || (!this.roomSheet?.isOpen && this.map.isFollowing)) return;
    this.viewedMapId = previousPartyMapId;
    this.map.setViewedMap(previousPartyMapId);
    this.showViewBanner(previousPartyMapId);
    this.showMoveToast(`Your party traveled to ${this.mapName(state.currentMapId)}.`);
  }

  /** Draws a push, moves the view to `focus` if given, and points the edge arrow at the current main-story room when the drawn map holds it. */
  private drawState(state: ServerStateMessage, snap: boolean, focus: OffsetCoord | null = null): void {
    if (!this.map) return;
    const previousMapId = this.map.drawnMapId;
    this.map.applyServerState(state, snap);
    this.map.setTrackedRoom(this.trackedRoomOnDrawnMap(state));
    if (focus) this.map.focusOn(focus.col, focus.row);
    if (this.map.drawnMapId !== previousMapId) this.cursor = null;
    this.refreshCursor();
  }

  private trackedRoomOnDrawnMap(state: ServerStateMessage): string | null {
    const action = trackerLine(state, this.worldCache)?.action;
    if (action?.type !== 'room' || !this.map) return null;
    return this.worldCache.getTileByGuid(action.roomId)?.mapId === this.map.drawnMapId ? action.roomId : null;
  }

  private subscribeToState(): void {
    this.unsubscribeState?.();
    if (!this.map) return;

    this.unsubscribeState = this.gameClient.subscribe((state) => {
      if (this.map) {
        this.syncView(state);
        this.drawState(state, this.gameClient.isInitialState);
      }
      this.refreshOpenRoomForecast();
      this.confirmBind(state);
      this.confirmHarvest(state);
      this.confirmChallenge(state);
      this.updateRoomStatus(state);
      this.updateRouteChip(state);
      if (this.arrivedOrOnTheWay(state)) this.dismissSheet();
      this.refreshSheet();
      this.refreshRoomViewGuild();
      this.refreshDoorLock(state);
      this.syncLockRefresh();
    });
    this.refreshOpenRoomForecast();
  }
}
