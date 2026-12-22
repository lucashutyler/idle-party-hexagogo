import type { ServerStateMessage, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';
import { foundRoomHere, searchFoundRooms } from './mapSearchModel';
import type { MapSearchResult } from './mapSearchModel';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import { previewRoomLock, roomRequirements } from './RoomEntryCheck';

const MAX_QUERY_LENGTH = 60;
const LOCKED_CHOICE_TEXT = '🔒 Locked to your party for now';

/** Asks for a room instead of showing one: the party's own room is offered before anything is typed. */
export interface MapSearchChoice {
  title: string;
  note: string;
}

/** The Search sheet: find a room the player has found by its name, zone or what stands in it. */
export class MapSearch {
  private overlay: HTMLElement | null = null;
  private results: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private query = '';
  private shownFor: Pick<ServerStateMessage, 'unlocked' | 'currentMapId'> | null = null;

  constructor(
    private readonly gameClient: GameClient,
    private readonly worldCache: WorldCache,
    private readonly onPick: (roomId: string) => void,
    private readonly choice?: MapSearchChoice,
  ) {}

  /** With `query`, as if the player had typed it. */
  open(query?: string): void {
    if (this.overlay) return;
    if (query !== undefined) this.query = query.slice(0, MAX_QUERY_LENGTH);
    const overlay = document.createElement('div');
    const title = escapeHtml(this.choice?.title ?? 'Search the map');
    overlay.className = 'player-options-overlay map-list-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal map-list-modal map-search-modal" role="dialog" aria-label="${title}">
        <div class="player-options-header">
          <span class="player-options-title">${title}</span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="map-list-body">
          <input type="search" class="items-search-input map-search-input" maxlength="${MAX_QUERY_LENGTH}" autocomplete="off"
            enterkeyhint="search" placeholder="Room, zone or what's there" aria-label="Search rooms you have found">
          <div class="map-search-results" aria-live="polite"></div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.results = overlay.querySelector('.map-search-results');
    const input = overlay.querySelector<HTMLInputElement>('.map-search-input')!;
    input.value = this.query;

    overlay.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target === overlay || target?.closest('.player-options-close')) {
        this.close();
        return;
      }
      const roomId = target?.closest<HTMLElement>('.map-search-item')?.dataset.roomId;
      if (roomId) this.pick(roomId);
    });
    input.addEventListener('input', () => {
      this.query = input.value;
      this.render();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      // Closing gives focus back to the opener, which this same Enter would press again.
      e.preventDefault();
      const first = this.results?.querySelector<HTMLElement>('.map-search-item')?.dataset.roomId;
      if (first) this.pick(first);
    });
    bringToFront(overlay, () => this.close(), { view: 'map_search' });
    input.focus();
    input.select();

    this.render();
    this.unsubscribe = this.gameClient.subscribe((state) => {
      const same = this.shownFor?.unlocked === state.unlocked && this.shownFor?.currentMapId === state.currentMapId;
      if (!same && this.results) deferWhilePressed(this.results, () => this.render());
    });
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
    this.results = null;
  }

  private pick(roomId: string): void {
    this.close();
    this.onPick(roomId);
  }

  private render(): void {
    if (!this.results) return;
    const state = this.gameClient.lastState;
    this.shownFor = state;
    const isLocked = (room: WorldTileDefinition) => previewRoomLock(roomRequirements(room, this.worldCache), state) !== null;
    if (!this.query.trim()) {
      const here = this.choice && !state?.dungeon ? foundRoomHere(state, this.worldCache, isLocked) : null;
      const list = here ? `<ul class="map-list">${resultHtml(here, true)}</ul>` : '';
      setHtml(this.results, `${list}<p class="map-search-note">${escapeHtml(this.choice?.note ?? 'Finds any room you have found, on every map.')}</p>`);
      return;
    }
    const { shown, total } = searchFoundRooms(this.query, state, this.worldCache, isLocked);
    if (total === 0) {
      setHtml(this.results, '<p class="map-search-note">No room you have found matches.</p>');
      return;
    }
    const more = total > shown.length ? `<p class="map-search-note">${total - shown.length} more. Type more to narrow it down.</p>` : '';
    setHtml(this.results, `<ul class="map-list">${shown.map(result => resultHtml(result, !!this.choice)).join('')}</ul>${more}`);
  }
}

function resultHtml(result: MapSearchResult, choosing: boolean): string {
  const tag = result.partyHere ? `<span class="map-list-tag">${choosing ? 'This room' : 'Your party is here'}</span>` : '';
  const lines = [result.place, result.contents.join(', '), choosing && result.locked ? LOCKED_CHOICE_TEXT : ''].filter(Boolean);
  return `<li><button type="button" class="map-list-item map-search-item" data-room-id="${escapeHtml(result.roomId)}">`
    + `<span class="map-list-name">${escapeHtml(result.name)}</span>${tag}`
    + lines.map(line => `<span class="map-list-count">${escapeHtml(line)}</span>`).join('')
    + '</button></li>';
}
