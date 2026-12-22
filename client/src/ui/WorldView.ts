import { getHexCorners } from '@idle-party-rpg/shared';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';
import type { MapListEntry } from './MapList';
import { bringToFront, release, setRaised } from './ModalStack';
import { deferWhilePressed } from './render';
import { landShape, worldViewModel } from './worldViewModel';
import type { WorldLand } from './worldViewModel';

const ART_WIDTH = 132;
const ART_HEIGHT = 84;
const MAX_PIXEL_RATIO = 2;
const NEW_WHEEL_GESTURE_MS = 250;
const PINCH_IN_RATIO = 1.25;
const UNKNOWN_LAND = '#7a8a6a';

/** The whole world over the map: one shape for each map the player has found. See docs/architecture/client.md → World view. */
export class WorldView {
  private readonly el: HTMLElement;
  private readonly lands: HTMLElement;
  private unsubscribe: (() => void) | null = null;
  private shownKey = '';
  private lastWheelAt = 0;
  private pinchStart = 0;

  constructor(
    container: HTMLElement,
    private readonly gameClient: GameClient,
    private readonly worldCache: WorldCache,
    private readonly viewedMapId: () => string | null,
    private readonly onPick: (mapId: string) => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'world-view';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'World');
    this.el.innerHTML = `
      <div class="world-view-top">
        <h2 class="world-view-title">World</h2>
        <button type="button" class="player-options-close world-view-close" aria-label="Back to the map">×</button>
      </div>
      <div class="world-view-scroll">
        <ul class="world-view-lands"></ul>
        <p class="world-view-fog">Fog covers everything you haven't found yet.</p>
      </div>
    `;
    this.lands = this.el.querySelector('.world-view-lands')!;
    container.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const mapId = target?.closest<HTMLElement>('[data-map-id]')?.dataset.mapId;
      if (target?.closest('.world-view-close')) this.close();
      if (!mapId) return;
      this.close();
      this.onPick(mapId);
    });
    this.wireZoomIn();
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(): void {
    if (this.isOpen) return;
    this.el.hidden = false;
    this.lastWheelAt = performance.now();
    bringToFront(this.el, () => this.close(), { view: 'world' });
    // Docked in the map screen: it must not cover the chat or anything else that sits over the screens.
    setRaised(this.el, false);
    this.render();
    this.lands.querySelector('[aria-current]')?.scrollIntoView({ block: 'center', inline: 'center' });
    this.unsubscribe = this.gameClient.subscribe(() => deferWhilePressed(this.el, () => this.render()));
  }

  close(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (!this.isOpen) return;
    this.el.hidden = true;
    release(this.el);
  }

  private render(): void {
    if (!this.isOpen) return;
    const model = worldViewModel(this.gameClient.lastState, this.worldCache, this.viewedMapId());
    const key = JSON.stringify([this.worldCache.contentGeneration, model]);
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.lands.style.setProperty('--world-columns', String(model.columns));
    this.lands.innerHTML = model.lands.map(landHtml).join('');
    this.drawLands(model.lands);
  }

  private drawLands(lands: readonly WorldLand[]): void {
    const byMap = new Map<string, WorldTileDefinition[]>(lands.map(land => [land.mapId, []]));
    for (const id of this.gameClient.lastState?.unlocked ?? []) {
      const room = this.worldCache.getTileByGuid(id);
      if (room) byMap.get(room.mapId)?.push(room);
    }
    for (const canvas of this.lands.querySelectorAll<HTMLCanvasElement>('.world-land-art')) {
      const mapId = canvas.closest<HTMLElement>('[data-map-id]')!.dataset.mapId!;
      drawLand(canvas, byMap.get(mapId) ?? [], type => this.worldCache.getTileTypeDef(type)?.color ?? UNKNOWN_LAND);
    }
  }

  /** Zooming back in returns to the map: a fresh wheel turn at the top of the list, a pinch out, or +. */
  private wireZoomIn(): void {
    const scroller = this.el.querySelector<HTMLElement>('.world-view-scroll')!;
    this.el.addEventListener('wheel', (e) => {
      // A trackpad pinch arrives as ctrl+wheel, and the one that opened this view would go on to zoom the page.
      if (e.ctrlKey) e.preventDefault();
      const now = performance.now();
      const fresh = now - this.lastWheelAt > NEW_WHEEL_GESTURE_MS;
      this.lastWheelAt = now;
      if (fresh && e.deltaY < 0 && scroller.scrollTop <= 0) this.close();
    }, { passive: false });
    this.el.addEventListener('touchstart', (e) => { this.pinchStart = e.touches.length === 2 ? spread(e.touches) : 0; }, { passive: true });
    this.el.addEventListener('touchmove', (e) => {
      if (this.pinchStart > 0 && e.touches.length === 2 && spread(e.touches) > this.pinchStart * PINCH_IN_RATIO) {
        this.pinchStart = 0;
        this.close();
      }
    }, { passive: true });
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== '+' && e.key !== '=') return;
      e.preventDefault();
      this.close();
    });
  }
}

function spread(touches: TouchList): number {
  return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
}

function countHtml(entry: MapListEntry): string {
  return `<span class="world-land-count">${entry.found} of ${entry.total} rooms</span>`;
}

function landHtml(land: WorldLand): string {
  const current = (entry: MapListEntry): string => (entry.partyHere ? ' aria-current="true"' : '');
  const here = (entry: MapListEntry): string => (entry.partyHere ? '<span class="world-land-here">Your party is here</span>' : '');
  const inside = land.inside.map(entry =>
    `<button type="button" class="world-land-inside" data-map-id="${escapeHtml(entry.mapId)}"${current(entry)}>`
    + `<span class="world-land-name">${escapeHtml(entry.name)}</span>${here(entry)}${countHtml(entry)}</button>`).join('');
  return `<li class="world-land" style="grid-column:${land.col + 1};grid-row:${land.row + 1}">`
    + `<button type="button" class="world-land-btn" data-map-id="${escapeHtml(land.mapId)}"${current(land)}>`
    + '<canvas class="world-land-art" aria-hidden="true"></canvas>'
    + `<span class="world-land-name">${escapeHtml(land.name)}</span>${here(land)}${countHtml(land)}</button>${inside}</li>`;
}

function drawLand(canvas: HTMLCanvasElement, rooms: readonly WorldTileDefinition[], colorOf: (type: string) => string): void {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  canvas.width = ART_WIDTH * ratio;
  canvas.height = ART_HEIGHT * ratio;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  const shape = landShape(rooms, colorOf, ART_WIDTH, ART_HEIGHT);
  const trace = (spots: Iterable<{ x: number; y: number }>, radius: number): void => {
    const corners = getHexCorners(radius);
    ctx.beginPath();
    for (const { x, y } of spots) {
      corners.forEach((c, i) => (i === 0 ? ctx.moveTo(x + c.x, y + c.y) : ctx.lineTo(x + c.x, y + c.y)));
      ctx.closePath();
    }
    ctx.fill();
  };
  ctx.fillStyle = 'rgba(233, 216, 166, 0.55)';
  trace([...shape.byColor.values()].flat(), shape.hexRadius + 2);
  for (const [color, spots] of shape.byColor) {
    ctx.fillStyle = color;
    trace(spots, shape.hexRadius + 0.3);
  }
}
