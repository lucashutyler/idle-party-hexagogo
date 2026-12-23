import { RECALL_COOLDOWN_MS, townNameOf } from '@idle-party-rpg/shared';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

export interface MapListEntry {
  mapId: string;
  name: string;
  found: number;
  total: number;
  partyHere: boolean;
  viewing: boolean;
}

const RECALL_MINUTES = RECALL_COOLDOWN_MS / 60_000;
const RECALL_REFRESH_MS = 10_000;

type MapLookups = Pick<WorldCache, 'roomsFoundByMap'>;

/** The party's map first, then every other map with a found room, in world order. */
export function mapListEntries(state: ServerStateMessage | null, worldCache: MapLookups, viewedMapId: string | null): MapListEntry[] {
  if (!state) return [];
  const entries: MapListEntry[] = [];
  for (const [mapId, rooms] of worldCache.roomsFoundByMap(state.unlocked ?? [])) {
    const partyHere = mapId === state.currentMapId;
    if (!partyHere && rooms.found === 0) continue;
    const entry = { mapId, name: rooms.name, found: rooms.found, total: rooms.total, partyHere, viewing: mapId === viewedMapId };
    if (partyHere) entries.unshift(entry);
    else entries.push(entry);
  }
  return entries;
}

export interface RecallRow {
  roomName: string;
  detail: string;
  ready: boolean;
}

export interface RecallOption {
  canMove: () => boolean;
  onRecall: () => void;
}

/** "Return to town" for this player, or null when they have no town. */
export function recallRow(state: ServerStateMessage | null, rooms: Pick<WorldCache, 'getTileByGuid'>, canMove: boolean, now: number): RecallRow | null {
  const room = rooms.getTileByGuid(state?.character?.boundRoomId ?? '');
  if (!state || !room) return null;
  const roomName = townNameOf(room);
  const refused = (detail: string): RecallRow => ({ roomName, detail, ready: false });
  if (state.dungeon) return refused('Leave the dungeon first.');
  if (state.currentMapId === room.mapId && state.party.col === room.col && state.party.row === room.row) return refused('Your party is here.');
  if (!canMove) return refused('Only the party owner or a leader can do this.');
  const wait = (state.character?.recallReadyAt ?? 0) - now;
  if (wait > 0) return refused(`Ready again in ${Math.min(RECALL_MINUTES, Math.ceil(wait / 60_000))} min.`);
  return { roomName, detail: `Takes your whole party. Free, once every ${RECALL_MINUTES} minutes.`, ready: true };
}

/** The Maps sheet: pick a map to look at, or go back to town. Closes on Back, Escape, a pick or a tap outside. */
export class MapList {
  private overlay: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly gameClient: GameClient,
    private readonly worldCache: WorldCache,
    private readonly viewedMapId: () => string | null,
    private readonly onPick: (mapId: string) => void,
    private readonly recall?: RecallOption,
    /** Opens the world view; null while there is only one map. */
    private readonly worldView: () => (() => void) | null = () => null,
  ) {}

  get isOpen(): boolean {
    return this.overlay !== null;
  }

  open(): void {
    if (this.overlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay map-list-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal map-list-modal" role="dialog" aria-label="Maps">
        <div class="player-options-header">
          <span class="player-options-title">Maps</span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="map-list-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.body = overlay.querySelector('.map-list-body');

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || (e.target instanceof Element && e.target.closest('.player-options-close'))) {
        this.close();
        return;
      }
      if (e.target instanceof Element && e.target.closest('.map-list-recall')) {
        this.close();
        this.recall?.onRecall();
        return;
      }
      if (e.target instanceof Element && e.target.closest('.map-list-world')) {
        this.close();
        this.worldView()?.();
        return;
      }
      const mapId = e.target instanceof Element ? e.target.closest<HTMLElement>('.map-list-item')?.dataset.mapId : undefined;
      if (!mapId) return;
      this.close();
      this.onPick(mapId);
    });
    bringToFront(overlay, () => this.close(), { view: 'map_list' });

    this.render();
    const refresh = () => {
      if (this.body) deferWhilePressed(this.body, () => this.render());
    };
    this.unsubscribe = this.gameClient.subscribe(refresh);
    if (this.recall) this.refreshTimer = setInterval(refresh, RECALL_REFRESH_MS);
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    clearInterval(this.refreshTimer);
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
    this.body = null;
  }

  private render(): void {
    if (!this.body) return;
    const entries = mapListEntries(this.gameClient.lastState, this.worldCache, this.viewedMapId());
    const recall = this.recall ? recallRow(this.gameClient.lastState, this.worldCache, this.recall.canMove(), Date.now()) : null;
    const world = this.worldView() ? '<button type="button" class="map-list-world">See the whole world</button>' : '';
    setHtml(this.body, `${recall ? recallHtml(recall) : ''}${world}<ul class="map-list">${entries.map(entryHtml).join('')}</ul>`);
  }
}

function recallHtml(row: RecallRow): string {
  return `<button type="button" class="map-list-item map-list-recall"${row.ready ? '' : ' disabled'}>`
    + `<span class="map-list-name">Return to ${escapeHtml(row.roomName)}</span>`
    + `<span class="map-list-recall-detail">${escapeHtml(row.detail)}</span></button>`;
}

function entryHtml(entry: MapListEntry): string {
  const share = entry.total > 0 ? Math.min(1, entry.found / entry.total) : 0;
  const tag = entry.partyHere ? '<span class="map-list-tag">Your party is here</span>' : '';
  return `<li><button type="button" class="map-list-item" data-map-id="${escapeHtml(entry.mapId)}"${entry.viewing ? ' aria-current="true"' : ''}>`
    + `<span class="map-list-name">${escapeHtml(entry.name)}</span>${tag}`
    + `<span class="map-list-count">${entry.found} of ${entry.total} rooms</span>`
    + `<span class="map-list-bar" aria-hidden="true"><span class="map-list-fill" style="transform:scaleX(${share.toFixed(3)})"></span></span>`
    + '</button></li>';
}
