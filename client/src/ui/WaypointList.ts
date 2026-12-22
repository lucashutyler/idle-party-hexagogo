import type { ClientWaypoint, ServerStateMessage, WorldMapMeta, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

export interface WaypointEntry {
  roomId: string;
  name: string;
  place: string;
  cost: number;
  /** Why the party can't go there now, or null when it can. */
  blocked: string | null;
}

interface WaypointLookups {
  getTileByGuid(id: string): WorldTileDefinition | undefined;
  getMaps(): WorldMapMeta[];
}

export const WAYPOINT_LEADERS_ONLY = 'Only the party owner or a leader can travel';

/** The waypoints on offer, the party's map first, then by map, zone and name. */
export function waypointEntries(state: ServerStateMessage | null, lookups: WaypointLookups): WaypointEntry[] {
  const gold = state?.character?.gold ?? 0;
  const maps = new Map(lookups.getMaps().map((m, index) => [m.id, { name: m.name || m.id, index }]));
  const rows: { mapIndex: number; zone: string; entry: WaypointEntry }[] = [];
  for (const waypoint of state?.waypoints ?? []) {
    const room = lookups.getTileByGuid(waypoint.roomId);
    if (!room) continue;
    const here = room.mapId === state?.currentMapId;
    const map = maps.get(room.mapId);
    const zone = room.zoneName ?? '';
    rows.push({
      mapIndex: here ? -1 : map?.index ?? maps.size,
      zone,
      entry: {
        roomId: room.id,
        name: room.name || 'Unnamed Room',
        place: [zone, here ? '' : map?.name ?? ''].filter(Boolean).join(' · '),
        cost: waypoint.cost,
        blocked: blockedText(waypoint, gold),
      },
    });
  }
  rows.sort((a, b) => a.mapIndex - b.mapIndex || a.zone.localeCompare(b.zone) || a.entry.name.localeCompare(b.entry.name));
  return rows.map(row => row.entry);
}

export function waypointCostText(cost: number): string {
  return cost === 0 ? 'Free' : `${cost.toLocaleString('en-US')} gold`;
}

function blockedText(waypoint: ClientWaypoint, gold: number): string | null {
  if (waypoint.waitingOn?.length) {
    return `${waypoint.waitingOn.join(', ')} ${waypoint.waitingOn.length === 1 ? "hasn't" : "haven't"} visited it yet`;
  }
  if (waypoint.locked) return "Your party doesn't meet the room's requirements";
  if (gold < waypoint.cost) return `You need ${(waypoint.cost - gold).toLocaleString('en-US')} more gold`;
  return null;
}

/** The Waypoints sheet, open while the party stands at one. */
export class WaypointList {
  private overlay: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly gameClient: GameClient,
    private readonly worldCache: WorldCache,
    private readonly canMove: () => boolean,
    private readonly onPick: (entry: WaypointEntry) => void,
  ) {}

  open(): void {
    if (this.overlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay map-list-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal map-list-modal" role="dialog" aria-label="Waypoints">
        <div class="player-options-header">
          <span class="player-options-title">Waypoints</span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        <div class="map-list-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.body = overlay.querySelector('.map-list-body');

    overlay.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target === overlay || target?.closest('.player-options-close')) {
        this.close();
        return;
      }
      const roomId = target?.closest<HTMLElement>('.waypoint-item:not([aria-disabled])')?.dataset.roomId;
      const entry = roomId ? waypointEntries(this.gameClient.lastState, this.worldCache).find(e => e.roomId === roomId) : undefined;
      if (!entry || entry.blocked) return;
      this.close();
      this.onPick(entry);
    });
    bringToFront(overlay, () => this.close(), { view: 'waypoints' });

    this.render();
    this.unsubscribe = this.gameClient.subscribe((state) => {
      if (!state.waypoints) this.close();
      else if (this.body) deferWhilePressed(this.body, () => this.render());
    });
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
    this.body = null;
  }

  private render(): void {
    if (!this.body) return;
    const state = this.gameClient.lastState;
    const entries = waypointEntries(state, this.worldCache);
    if (entries.length === 0) {
      setHtml(this.body, '<p class="map-search-note">You haven\'t visited another waypoint yet. Stand in one once and you can travel there from here.</p>');
      return;
    }
    const canMove = this.canMove();
    const gold = `<p class="map-search-note">${canMove ? `You pay for the whole party. You have ${(state?.character?.gold ?? 0).toLocaleString('en-US')} gold.` : `${WAYPOINT_LEADERS_ONLY}.`}</p>`;
    setHtml(this.body, `${gold}<ul class="map-list">${entries.map(entry => entryHtml(entry, canMove)).join('')}</ul>`);
  }
}

function entryHtml(entry: WaypointEntry, canMove: boolean): string {
  const blocked = entry.blocked ? `<span class="waypoint-blocked">${escapeHtml(entry.blocked)}</span>` : '';
  return `<li><button type="button" class="map-list-item waypoint-item" data-room-id="${escapeHtml(entry.roomId)}"${entry.blocked || !canMove ? ' aria-disabled="true"' : ''}>`
    + `<span class="map-list-name">${escapeHtml(entry.name)}</span><span class="map-list-tag">${waypointCostText(entry.cost)}</span>`
    + (entry.place ? `<span class="map-list-count">${escapeHtml(entry.place)}</span>` : '')
    + `${blocked}</button></li>`;
}
