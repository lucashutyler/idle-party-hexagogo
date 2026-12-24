import {
  HexTile,
  offsetToCube,
  cubeToPixel,
  pixelToCube,
  cubeToOffset,
  cubeEquals,
  getHexCorners,
  getNeighbors,
  getNeighbor,
  TILE_CONFIGS,
  HEX_SIZE,
  MAX_INN_NAME,
  MAX_ROOM_HOME_PLANS,
  MAX_WAYPOINT_COST,
  DEFAULT_MAP_ID,
  toRoomRequirements,
  resolveTileRequirements,
  isRoomGateEmpty,
  diffRoomFields,
  withRoomFields,
  invertWorldEdit,
  isEmptyWorldEdit,
  ANALYTICS_RANGES,
  OUTCOME_MIN_FIGHTS,
  hasHomes,
} from '@idle-party-rpg/shared';
import type {
  CubeCoord,
  TileType,
  WorldData,
  WorldTileDefinition,
  WorldEdit,
  OffsetCoord,
  MapTransitionLink,
  RoomEntryRequirements,
  AnalyticsRange,
  OutcomeFightRow,
  OutcomeReport,
} from '@idle-party-rpg/shared';

import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, fetchAdmin } from '../api';
import { deferWhilePressed } from '../../ui/render';
import { MapHistory } from '../map/mapHistory';
import { NEW_ROOM_NAME, cellKey, cellsInRect, cellsOnLine, floodZone, parseCellKey, planBrush } from '../map/mapFill';
import type { RoomBrush } from '../map/mapFill';
import { wipeColor, wipeLegend, wipeText } from '../map/wipeLayer';
import { MAP_LAYERS, loadMapLayers, saveMapLayers, zoneColors } from '../map/mapLayers';
import type { MapLayerId } from '../map/mapLayers';
import { RoomArt } from '../map/roomArt';
import { applyLabel, renderBulkPanel } from '../map/BulkPanel';
import { copyRooms, pasteBannerHtml, pasteCells, pasteStatus, planPaste } from '../map/mapClipboard';
import type { CopiedRooms, PastePlan } from '../map/mapClipboard';
import { renderEncounterRows } from '../map/EncounterRows';
import { WorldEditRefused, conflictQuestion, postWorldEdit } from '../map/worldEditApi';
import { mountRoomEffects } from '../components/RoomEffects';
import { mountHarvestNode } from '../components/HarvestNode';
import { ROOM_ICONS } from '../../ui/RoomActions';
import { mountDefendableRoom } from '../components/DefendableRoomEditor';
import { entryRequirementsHtml, readEntryRequirements, summarizeEntryRequirements } from '../components/EntryRequirements';

// Maps CUBE_DIRECTIONS index → hex corner indices for the shared edge.
const DIR_TO_EDGE: [number, number][] = [
  [0, 1],
  [5, 0],
  [4, 5],
  [3, 4],
  [2, 3],
  [1, 2],
];

interface AdjacentSlot {
  col: number;
  row: number;
  coord: CubeCoord;
}

type MapTool = 'select' | 'brush' | 'rect' | 'fill';

const TOOLS: { id: MapTool; label: string; title: string }[] = [
  { id: 'select', label: 'Select', title: 'Click a room to edit it, drag to move the map. Shift-click or shift-drag marks several rooms.' },
  { id: 'brush', label: 'Brush', title: 'Drag over rooms to mark them. Start on a marked room to unmark. Middle-drag or two fingers move the map.' },
  { id: 'rect', label: 'Rectangle', title: 'Drag from corner to corner to mark every room between.' },
  { id: 'fill', label: 'Fill zone', title: 'Click a room to mark every connected room of its zone.' },
];

const DRAFT_ONLY = 'Switch to a draft version to edit';
const UNKNOWN_COLOR = '#333333';
const PLAIN_COLOR = '#4a505c';
/** Middle first; the rest for the start room, whose ★ is there. In shares of HEX_SIZE. */
const SPARE_MARK_SPOTS = [[0, 0], [-0.6, 0], [0.6, 0], [0, 0.6], [0, -0.6]] as const;

/** The room open in the sidebar: the draft's copy, and the one the form is changing. */
interface RoomSession {
  base: WorldTileDefinition;
  tile: WorldTileDefinition;
}

interface Stroke {
  kind: 'brush' | 'box' | 'fill';
  start: OffsetCoord;
  last: OffsetCoord;
  unmark: boolean;
  moved: boolean;
  marksBefore: Set<string>;
}

/** `cancelled`: kept someone else's change. `nothing`: the draft was already like that. `failed`: never got an answer. */
type EditOutcome = { status: 'applied'; applied: WorldEdit; skipped: number } | { status: 'cancelled' | 'nothing' | 'refused' | 'failed' };

export class MapTab implements Tab {
  private mapTiles: HexTile[] = [];
  private worldTileDefs = new Map<string, WorldTileDefinition>();
  private adjacentSlots: AdjacentSlot[] = [];

  private mapCanvas: HTMLCanvasElement | null = null;
  private mapCtx: CanvasRenderingContext2D | null = null;
  private mapOffset = { x: 0, y: 0 };
  private mapZoom = 1.0;
  private isDragging = false;
  private dragStart = { x: 0, y: 0 };
  private dragOffsetStart = { x: 0, y: 0 };
  private mapInitialized = false;
  private hasDragged = false;

  private resizeHandler: (() => void) | null = null;
  private canvasObserver: ResizeObserver | null = null;
  private mouseMoveHandler: ((e: MouseEvent) => void) | null = null;
  private mouseUpHandler: (() => void) | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private saveTimeout: ReturnType<typeof setTimeout> | null = null;

  private session: RoomSession | null = null;
  private pendingSave: (() => void) | null = null;
  private readonly art = new RoomArt(() => this.redrawForArt());
  private artFrame = 0;
  private redraw: (() => void) | null = null;
  private writes: Promise<void> = Promise.resolve();
  private history = new MapHistory();
  /** The `?versionId=` query the history, session and marks belong to. */
  private draft = '';

  private tool: MapTool = 'select';
  private marked = new Set<string>();
  private addEmpty = false;
  private stroke: Stroke | null = null;
  private strokeHandled = false;
  private brush: RoomBrush = { type: null, zone: null, encounters: 'keep', encounterTable: [] };
  private layers = loadMapLayers();
  private zoneFill = new Map<string, string>();
  private wipeRange: AnalyticsRange = 30;
  /** By room id, for `range`; undefined until the layer asks for it. */
  private roomFights?: { range: AnalyticsRange; rows: Map<string, OutcomeFightRow> };
  private wipeRequest = 0;
  private messageTimeout: ReturnType<typeof setTimeout> | null = null;

  /** Kept across maps and versions, so rooms can be copied from one to another. */
  private copied: CopiedRooms | null = null;
  /** Set while a paste waits to be placed; a null zone keeps each room's own. */
  private paste: { at: OffsetCoord; zone: string | null } | null = null;
  private tapped = false;

  /** Which map the editor is currently showing. */
  private selectedMapId: string = DEFAULT_MAP_ID;
  /** When set, the next room click becomes the source room's transition target. */
  private pickTransition: { sourceId: string; sourceName: string } | null = null;

  private get selectedTile(): WorldTileDefinition | null {
    return this.session?.tile ?? null;
  }

  cleanup(): void {
    if (this.resizeHandler) window.removeEventListener('resize', this.resizeHandler);
    this.canvasObserver?.disconnect();
    this.canvasObserver = null;
    if (this.mouseMoveHandler) window.removeEventListener('mousemove', this.mouseMoveHandler);
    if (this.mouseUpHandler) window.removeEventListener('mouseup', this.mouseUpHandler);
    if (this.keydownHandler) window.removeEventListener('keydown', this.keydownHandler);
    this.flushSave();
    this.resizeHandler = this.mouseMoveHandler = this.mouseUpHandler = this.keydownHandler = null;
    this.stroke = null;
    cancelAnimationFrame(this.artFrame);
    this.artFrame = 0;
    this.redraw = null;
    this.mapCanvas = null;
    this.mapCtx = null;
    this.mapInitialized = false;
    this.session = null;
  }

  render(container: HTMLElement, ctx: AdminContext): void {
    this.flushSave();
    const draft = ctx.versionQueryParam();
    if (draft !== this.draft) {
      this.draft = draft;
      this.history.clear();
      this.marked.clear();
      this.session = null;
      this.pickTransition = null;
      this.paste = null;
      this.tool = 'select';
      this.brush = { type: null, zone: null, encounters: 'keep', encounterTable: [] };
    }
    this.rebuildMapData(ctx);
    const content = ctx.getDisplayContent();
    const maps = content?.world.maps ?? [];
    const mapOptions = maps.map(m =>
      `<option value="${escapeHtml(m.id)}"${m.id === this.selectedMapId ? ' selected' : ''}>${escapeHtml(m.name)}</option>`
    ).join('');
    container.innerHTML = `
      <div class="admin-page admin-page-map">
        <div class="admin-map-layout">
          <div class="admin-map-canvas-area">
            <div class="admin-map-controls">
              <select id="map-selector" class="admin-select admin-select-sm" title="Switch map">${mapOptions}</select>
              <span id="map-tile-count" class="admin-map-tile-count">${this.mapTiles.length} rooms</span>
              <button class="admin-btn admin-btn-sm" id="map-zoom-in">+</button>
              <button class="admin-btn admin-btn-sm" id="map-zoom-out">−</button>
              <button class="admin-btn admin-btn-sm" id="map-reset">Reset</button>
              <span class="admin-map-tools" role="group" aria-label="Map tools">
                ${TOOLS.map(t => `<button class="admin-btn admin-btn-sm" type="button" data-map-tool="${t.id}">${t.label}</button>`).join('')}
              </span>
              <button class="admin-btn admin-btn-sm" id="map-undo" type="button">↶ Undo</button>
              <button class="admin-btn admin-btn-sm" id="map-redo" type="button">↷ Redo</button>
              <button class="admin-btn admin-btn-sm" id="map-copy" type="button">Copy</button>
              <button class="admin-btn admin-btn-sm" id="map-paste" type="button">Paste</button>
              <span id="map-hover-info" class="admin-map-info"></span>
            </div>
            <div class="admin-map-layers" role="group" aria-label="Map layers">
              <span class="admin-map-layers-label">Layers</span>
              ${MAP_LAYERS.map(l => `<label class="admin-checkbox" title="${escapeHtml(l.title)}"><input type="checkbox" data-map-layer="${l.id}"${this.layers.has(l.id) ? ' checked' : ''}> ${l.label}</label>`).join('')}
              <select id="map-wipe-range" class="admin-select admin-select-sm" aria-label="Lost fights from" style="display:none">
                ${ANALYTICS_RANGES.map(days => `<option value="${days}"${days === this.wipeRange ? ' selected' : ''}>Last ${days} days</option>`).join('')}
              </select>
            </div>
            <div id="map-zone-legend" class="admin-map-legend" style="display:none"></div>
            <div id="map-message" class="admin-map-message" role="status" style="display:none"></div>
            <div id="map-pick-banner" class="admin-map-pick-banner" style="display:none"></div>
            <div id="map-paste-banner" class="admin-map-pick-banner admin-map-paste-banner" style="display:none"></div>
            <canvas id="admin-map-canvas"></canvas>
          </div>
          <div class="admin-map-sidebar" id="admin-map-sidebar"></div>
        </div>
      </div>
    `;
    this.initMapCanvas(ctx);
    this.renderSidebar(ctx);
    this.updatePickBanner();
    if (this.paste) this.startPaste(ctx, this.paste.zone);
    this.updateToolbar(ctx);
    this.updateLegend(ctx);
    this.syncWipeLayer(ctx);
  }

  private rebuildMapData(ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    // Default to the world's spawn map; fall back if the selected map was deleted.
    const maps = content.world.maps ?? [];
    if (!maps.some(m => m.id === this.selectedMapId)) {
      this.selectedMapId = content.world.defaultMapId ?? maps[0]?.id ?? DEFAULT_MAP_ID;
    }
    this.worldTileDefs.clear();
    const tiles: HexTile[] = [];
    for (const tileDef of content.world.tiles) {
      if (tileDef.mapId !== this.selectedMapId) continue;
      const coord = offsetToCube({ col: tileDef.col, row: tileDef.row });
      tiles.push(new HexTile(coord, tileDef.type, tileDef.zone));
      this.worldTileDefs.set(`${tileDef.col},${tileDef.row}`, tileDef);
    }
    this.mapTiles = tiles;
    this.zoneFill = zoneColors(tiles.map(t => t.zone));
    if (!this.addEmpty) this.dropEmptyMarks();
    this.computeAdjacentSlots();
  }

  private computeAdjacentSlots(): void {
    const occupied = new Set<string>();
    for (const tile of this.mapTiles) {
      const offset = cubeToOffset(tile.coord);
      occupied.add(`${offset.col},${offset.row}`);
    }
    const adjacent = new Map<string, AdjacentSlot>();
    // A brand-new (empty) map has no tiles to be adjacent to — offer a single
    // starter slot at the origin so the first room can be placed.
    if (this.mapTiles.length === 0) {
      adjacent.set('0,0', { col: 0, row: 0, coord: offsetToCube({ col: 0, row: 0 }) });
      this.adjacentSlots = Array.from(adjacent.values());
      return;
    }
    for (const tile of this.mapTiles) {
      for (const neighborCoord of getNeighbors(tile.coord)) {
        const offset = cubeToOffset(neighborCoord);
        const key = `${offset.col},${offset.row}`;
        if (!occupied.has(key) && !adjacent.has(key)) {
          adjacent.set(key, { col: offset.col, row: offset.row, coord: neighborCoord });
        }
      }
    }
    this.adjacentSlots = Array.from(adjacent.values());
  }

  private initMapCanvas(ctx: AdminContext): void {
    this.cleanup();

    this.mapCanvas = document.getElementById('admin-map-canvas') as HTMLCanvasElement;
    if (!this.mapCanvas) return;
    this.mapCtx = this.mapCanvas.getContext('2d');

    const resizeCanvas = () => {
      if (!this.mapCanvas) return;
      this.mapCanvas.width = this.mapCanvas.clientWidth;
      this.mapCanvas.height = this.mapCanvas.clientHeight;
      if (!this.mapInitialized) {
        const startPixel = this.getStartTilePixel(ctx);
        this.mapOffset = {
          x: this.mapCanvas.width / 2 - startPixel.x * this.mapZoom,
          y: this.mapCanvas.height / 2 - startPixel.y * this.mapZoom,
        };
        this.mapInitialized = true;
      }
      this.draw(ctx);
    };
    this.redraw = () => this.draw(ctx);
    void this.art.refresh();
    this.resizeHandler = resizeCanvas;
    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();
    // The legend and the linking banner change the canvas height without a window resize.
    this.canvasObserver = new ResizeObserver(resizeCanvas);
    this.canvasObserver.observe(this.mapCanvas);

    this.mapCanvas.addEventListener('mousedown', e => {
      this.strokeHandled = false;
      if (e.button > 1) return;
      if (e.button === 0 && this.beginStroke(ctx, this.cellAt(e.clientX, e.clientY), e.shiftKey)) return;
      // Stops the browser's middle-button autoscroll.
      if (e.button === 1) e.preventDefault();
      this.isDragging = true;
      this.hasDragged = false;
      this.dragStart = { x: e.clientX, y: e.clientY };
      this.dragOffsetStart = { ...this.mapOffset };
    });
    this.mouseMoveHandler = (e: MouseEvent) => {
      if (this.stroke) {
        this.extendStroke(ctx, this.cellAt(e.clientX, e.clientY));
        return;
      }
      if (!this.isDragging) return;
      const dx = e.clientX - this.dragStart.x;
      const dy = e.clientY - this.dragStart.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.hasDragged = true;
      this.mapOffset = { x: this.dragOffsetStart.x + dx, y: this.dragOffsetStart.y + dy };
      this.draw(ctx);
    };
    window.addEventListener('mousemove', this.mouseMoveHandler);
    this.mouseUpHandler = () => {
      this.isDragging = false;
      this.finishStroke(ctx);
    };
    window.addEventListener('mouseup', this.mouseUpHandler);

    this.mapCanvas.addEventListener('click', e => {
      const tapped = this.tapped;
      this.tapped = false;
      if (this.strokeHandled || this.hasDragged) return;
      if (this.paste) {
        this.movePaste(ctx, this.cellAt(e.clientX, e.clientY));
        if (!tapped) void this.placePaste(ctx);
        return;
      }
      const rect = this.mapCanvas!.getBoundingClientRect();
      this.handleMapClick(ctx, e.clientX - rect.left, e.clientY - rect.top);
    });

    this.mapCanvas.addEventListener('wheel', e => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      this.mapZoom = Math.max(0.05, Math.min(3, this.mapZoom * delta));
      this.draw(ctx);
    });

    let panFrom: { x: number; y: number } | null = null;
    const touchCenter = (touches: TouchList): { x: number; y: number } => {
      const all = Array.from(touches);
      return {
        x: all.reduce((sum, t) => sum + t.clientX, 0) / all.length,
        y: all.reduce((sum, t) => sum + t.clientY, 0) / all.length,
      };
    };
    this.mapCanvas.addEventListener('touchstart', e => {
      this.tapped = true;
      this.strokeHandled = false;
      if (e.touches.length === 1 && this.beginStroke(ctx, this.cellAt(e.touches[0].clientX, e.touches[0].clientY), false)) return;
      this.cancelStroke(ctx);
      panFrom = touchCenter(e.touches);
      this.dragOffsetStart = { ...this.mapOffset };
    });
    this.mapCanvas.addEventListener('touchmove', e => {
      e.preventDefault();
      if (this.stroke) {
        this.extendStroke(ctx, this.cellAt(e.touches[0].clientX, e.touches[0].clientY));
        return;
      }
      if (!panFrom) return;
      const center = touchCenter(e.touches);
      this.mapOffset = {
        x: this.dragOffsetStart.x + (center.x - panFrom.x),
        y: this.dragOffsetStart.y + (center.y - panFrom.y),
      };
      this.draw(ctx);
    });
    this.mapCanvas.addEventListener('touchend', e => {
      panFrom = null;
      // Without this a tap also arrives as a mouse click and would mark twice.
      if (this.strokeHandled && e.cancelable) e.preventDefault();
      this.finishStroke(ctx);
    });
    this.mapCanvas.addEventListener('touchcancel', () => {
      panFrom = null;
      this.cancelStroke(ctx);
    });

    this.keydownHandler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && this.copyPasteKey(ctx, e.key.toLowerCase())) {
        e.preventDefault();
        return;
      }
      if (ctx.isReadOnly()) return;
      if (e.key === 'Escape' && this.paste) {
        e.preventDefault();
        this.cancelPaste(ctx);
        return;
      }
      if (e.key === 'Escape' && this.pickTransition) {
        e.preventDefault();
        this.pickTransition = null;
        this.updatePickBanner();
        this.renderSidebar(ctx);
        return;
      }
      if (e.key === 'Escape' && (this.stroke || this.marked.size > 0)) {
        e.preventDefault();
        this.cancelStroke(ctx);
        this.clearMarks(ctx);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        const redo = key === 'y' || (key === 'z' && e.shiftKey);
        if ((!redo && key !== 'z') || isTextField(document.activeElement)) return;
        e.preventDefault();
        void this.stepHistory(ctx, redo ? 'redo' : 'undo');
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const tag = (document.activeElement?.tagName ?? '').toLowerCase();
        if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
        if (this.marked.size > 0) {
          e.preventDefault();
          void this.deleteMarked(ctx);
        } else if (this.selectedTile) {
          e.preventDefault();
          void this.deleteSelectedTile(ctx);
        }
      }
    };
    window.addEventListener('keydown', this.keydownHandler);

    document.getElementById('map-zoom-in')?.addEventListener('click', () => {
      this.mapZoom = Math.min(3, this.mapZoom * 1.3);
      this.draw(ctx);
    });
    document.getElementById('map-zoom-out')?.addEventListener('click', () => {
      this.mapZoom = Math.max(0.05, this.mapZoom * 0.7);
      this.draw(ctx);
    });
    document.getElementById('map-reset')?.addEventListener('click', () => {
      this.mapZoom = 1.0;
      const startPixel = this.getStartTilePixel(ctx);
      this.mapOffset = {
        x: this.mapCanvas!.width / 2 - startPixel.x * this.mapZoom,
        y: this.mapCanvas!.height / 2 - startPixel.y * this.mapZoom,
      };
      this.draw(ctx);
    });
    (document.getElementById('map-selector') as HTMLSelectElement | null)?.addEventListener('change', (e) => {
      this.switchMap(ctx, (e.target as HTMLSelectElement).value);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-map-tool]').forEach(btn => {
      btn.addEventListener('click', () => this.setTool(ctx, btn.dataset.mapTool as MapTool));
    });
    document.getElementById('map-copy')?.addEventListener('click', () => this.copy(ctx));
    document.getElementById('map-paste')?.addEventListener('click', () => this.startPaste(ctx));
    document.getElementById('map-undo')?.addEventListener('click', () => void this.stepHistory(ctx, 'undo'));
    document.getElementById('map-redo')?.addEventListener('click', () => void this.stepHistory(ctx, 'redo'));
    document.querySelectorAll<HTMLInputElement>('[data-map-layer]').forEach(box => {
      box.addEventListener('change', () => {
        const id = box.dataset.mapLayer as MapLayerId;
        if (box.checked) this.layers.add(id); else this.layers.delete(id);
        saveMapLayers(this.layers);
        this.updateLegend(ctx);
        this.syncWipeLayer(ctx);
        this.draw(ctx);
      });
    });
    document.getElementById('map-wipe-range')?.addEventListener('change', e => {
      this.wipeRange = Number((e.target as HTMLSelectElement).value) as AnalyticsRange;
      this.syncWipeLayer(ctx);
    });

    this.mapCanvas.addEventListener('mousemove', e => {
      if (this.isDragging) return;
      if (this.paste) this.movePaste(ctx, this.cellAt(e.clientX, e.clientY));
      const rect = this.mapCanvas!.getBoundingClientRect();
      this.updateHoverInfo(e.clientX - rect.left, e.clientY - rect.top);
    });
  }

  private getStartTilePixel(ctx: AdminContext): { x: number; y: number } {
    const content = ctx.getDisplayContent();
    if (content) {
      const meta = content.world.maps?.find(m => m.id === this.selectedMapId);
      const { col, row } = meta?.startTile ?? content.world.startTile;
      return cubeToPixel(offsetToCube({ col, row }));
    }
    return { x: 0, y: 0 };
  }

  private updateHoverInfo(mx: number, my: number): void {
    const infoEl = document.getElementById('map-hover-info');
    if (!infoEl) return;
    const zoom = this.mapZoom;
    const worldX = (mx - this.mapOffset.x) / zoom;
    const worldY = (my - this.mapOffset.y) / zoom;
    const hoveredCube = pixelToCube({ x: worldX, y: worldY });
    const hoveredOffset = cubeToOffset(hoveredCube);
    const tileDef = this.worldTileDefs.get(`${hoveredOffset.col},${hoveredOffset.row}`);
    if (tileDef) {
      const fights = this.layers.has('wipes') && this.roomFights ? ` · ${wipeText(this.roomFights.rows.get(tileDef.id))}` : '';
      infoEl.textContent = `${tileDef.name} — ${tileDef.zone} (${hoveredOffset.col}, ${hoveredOffset.row})${fights}`;
      return;
    }
    const slot = this.adjacentSlots.find(s => cubeEquals(s.coord, hoveredCube));
    if (slot) {
      infoEl.textContent = `+ New room (${slot.col}, ${slot.row})`;
    } else {
      infoEl.textContent = '';
    }
  }

  private updateMapTileCount(): void {
    const el = document.getElementById('map-tile-count');
    if (el) el.textContent = `${this.mapTiles.length} rooms`;
  }

  /** Show/hide the "click a room to link" banner while in transition-pick mode. */
  private updatePickBanner(): void {
    const banner = document.getElementById('map-pick-banner');
    if (!banner) return;
    if (this.pickTransition) {
      banner.style.display = '';
      banner.textContent = `Linking "${this.pickTransition.sourceName}" — switch maps if needed, then click the destination room. (Esc to cancel)`;
    } else {
      banner.style.display = 'none';
      banner.textContent = '';
    }
  }

  /** Switch the editor to a different map (full re-render keeps the selector in sync). */
  private switchMap(ctx: AdminContext, mapId: string): void {
    if (mapId === this.selectedMapId) return;
    this.flushSave();
    this.selectedMapId = mapId;
    this.session = null;
    this.marked.clear();
    this.mapInitialized = false; // re-center on the new map's start
    ctx.rerenderTab();
  }

  /** Finish a transition pick: link the source room to the clicked target room. */
  private async completeTransitionPick(ctx: AdminContext, target: WorldTileDefinition): Promise<void> {
    const pick = this.pickTransition;
    if (!pick) return;
    this.pickTransition = null;
    this.updatePickBanner();
    if (target.id === pick.sourceId) {
      this.renderSidebar(ctx);
      return; // a room can't transition to itself
    }
    await this.runEdit(ctx, `Link "${pick.sourceName}"`, () => {
      const source = this.findRoom(ctx, pick.sourceId);
      if (!source) return null;
      const links = source.transitions ?? [];
      if (links.some(t => t.tileId === target.id && t.mapId === target.mapId)) return null;
      const change = diffRoomFields(source, { ...source, transitions: [...links, { mapId: target.mapId, tileId: target.id }] });
      return change && { updates: [{ ids: [source.id], ...change }] };
    });
    const source = this.findRoom(ctx, pick.sourceId);
    if (source && this.mapCanvas) this.showRoom(ctx, source);
  }

  private handleMapClick(ctx: AdminContext, mx: number, my: number): void {
    const zoom = this.mapZoom;
    const worldX = (mx - this.mapOffset.x) / zoom;
    const worldY = (my - this.mapOffset.y) / zoom;
    const clickedCube = pixelToCube({ x: worldX, y: worldY });
    const clickedOffset = cubeToOffset(clickedCube);
    const clickedKey = `${clickedOffset.col},${clickedOffset.row}`;

    const tileDef = this.worldTileDefs.get(clickedKey);

    // Transition pick mode: the next room click becomes the source tile's target.
    if (this.pickTransition && tileDef) {
      this.completeTransitionPick(ctx, tileDef);
      return;
    }

    if (this.marked.size > 0) this.clearMarks(ctx);
    if (tileDef) {
      this.openRoom(tileDef);
      this.draw(ctx);
      this.renderSidebar(ctx);
      return;
    }
    if (!ctx.isReadOnly()) {
      const slot = this.adjacentSlots.find(s => cubeEquals(s.coord, clickedCube));
      if (slot) {
        void this.addTileAtSlot(ctx, slot);
        return;
      }
    }
    this.openRoom(null);
    this.draw(ctx);
    this.renderSidebar(ctx);
  }

  // ---- Marking rooms ----

  private setTool(ctx: AdminContext, tool: MapTool): void {
    if (ctx.isReadOnly()) return;
    this.tool = tool;
    this.pickTransition = null;
    if (this.paste) this.cancelPaste(ctx);
    if (tool !== 'select') this.openRoom(null);
    this.updatePickBanner();
    this.updateToolbar(ctx);
    this.draw(ctx);
    this.renderSidebar(ctx);
  }

  private cellAt(clientX: number, clientY: number): OffsetCoord {
    const rect = this.mapCanvas!.getBoundingClientRect();
    return cubeToOffset(pixelToCube({
      x: (clientX - rect.left - this.mapOffset.x) / this.mapZoom,
      y: (clientY - rect.top - this.mapOffset.y) / this.mapZoom,
    }));
  }

  /** Starts marking if the tool (or shift) says so; false leaves the press to pan or select. */
  private beginStroke(ctx: AdminContext, cell: OffsetCoord, shift: boolean): boolean {
    if (ctx.isReadOnly() || this.pickTransition || this.paste) return false;
    if (this.tool === 'select' && !shift) return false;
    this.strokeHandled = true;
    const marksBefore = new Set(this.marked);
    if (this.tool === 'select' && this.selectedTile) {
      this.marked.add(cellKey(this.selectedTile));
      this.openRoom(null);
    }
    this.stroke = {
      kind: this.tool === 'brush' || this.tool === 'fill' ? this.tool : 'box',
      start: cell,
      last: cell,
      unmark: (this.tool === 'brush' || this.tool === 'select') && this.marked.has(cellKey(cell)),
      moved: false,
      marksBefore,
    };
    if (this.stroke.kind === 'brush') this.markCells([cellKey(cell)], this.stroke.unmark);
    this.draw(ctx);
    return true;
  }

  private extendStroke(ctx: AdminContext, cell: OffsetCoord): void {
    const stroke = this.stroke;
    if (!stroke || (cell.col === stroke.last.col && cell.row === stroke.last.row)) return;
    if (stroke.kind === 'brush') this.markCells(cellsOnLine(stroke.last, cell), stroke.unmark);
    stroke.last = cell;
    stroke.moved = true;
    this.draw(ctx);
  }

  private finishStroke(ctx: AdminContext): void {
    const stroke = this.stroke;
    if (!stroke) return;
    this.stroke = null;
    // On release, so a second finger can still turn the touch into moving the map.
    if (stroke.kind === 'fill') this.markCells(floodZone(this.worldTileDefs, stroke.start), false);
    if (stroke.kind === 'box') {
      const cells = cellsInRect(this.worldTileDefs, stroke.start, stroke.last, this.addEmpty);
      if (cells) this.markCells(cells, stroke.unmark && !stroke.moved);
      else this.showMessage('That area is too big to mark with empty spots. Mark a smaller one.', true);
    }
    this.marksChanged(ctx);
  }

  private cancelStroke(ctx: AdminContext): void {
    if (!this.stroke) return;
    this.marked = this.stroke.marksBefore;
    this.stroke = null;
    this.marksChanged(ctx);
  }

  private markCells(keys: string[], unmark: boolean): void {
    for (const key of keys) {
      if (unmark) this.marked.delete(key);
      else if (this.addEmpty || this.worldTileDefs.has(key)) this.marked.add(key);
    }
  }

  private clearMarks(ctx: AdminContext): void {
    this.marked.clear();
    this.marksChanged(ctx);
  }

  private dropEmptyMarks(): void {
    for (const key of this.marked) if (!this.worldTileDefs.has(key)) this.marked.delete(key);
  }

  private marksChanged(ctx: AdminContext): void {
    this.draw(ctx);
    this.renderSidebar(ctx);
  }

  private markedRooms(): WorldTileDefinition[] {
    return Array.from(this.marked).flatMap(key => this.worldTileDefs.get(key) ?? []);
  }

  private async applyBrush(ctx: AdminContext): Promise<void> {
    const mapId = this.selectedMapId;
    const marked = new Set(this.marked);
    const planned = (): ReturnType<typeof planBrush> => planBrush(this.worldTileDefs, marked, this.brush, mapId);
    const plan = planned();
    if (plan.problem || isEmptyWorldEdit(plan.edit)) return;
    const label = applyLabel(plan);
    const outcome = await this.runEdit(ctx, label, () => (this.selectedMapId === mapId ? planned().edit : null));
    if (outcome?.status !== 'applied') return;
    this.clearMarks(ctx);
    this.showMessage(`${label}: done.${skippedNote(outcome.skipped)}`, outcome.skipped > 0);
  }

  // ---- Copy and paste ----

  private copyPasteKey(ctx: AdminContext, key: string): boolean {
    if ((key !== 'c' && key !== 'v') || isTextField(document.activeElement)) return false;
    if (key === 'v') return this.startPaste(ctx);
    // Text picked out on the page is what the reader means to copy.
    if (window.getSelection()?.toString()) return false;
    return this.copy(ctx);
  }

  /** Copies the marked rooms, or the open one, as last shown. */
  private copy(ctx: AdminContext): boolean {
    const rooms = this.marked.size > 0 ? this.markedRooms() : this.selectedTile ? [this.selectedTile] : [];
    const copied = copyRooms(rooms);
    if (!copied) {
      this.showMessage('Open or mark the rooms to copy first.', true);
      return false;
    }
    this.copied = copied;
    this.updateToolbar(ctx);
    const some = rooms.length === 1 ? 'Copied 1 room' : `Copied ${rooms.length} rooms`;
    this.showMessage(`${some}. Shops, NPCs, dungeons and links to other rooms aren't copied.`);
    return true;
  }

  private startPaste(ctx: AdminContext, zone: string | null = null): boolean {
    const canvas = this.mapCanvas;
    if (!this.copied || !canvas || ctx.isReadOnly()) return false;
    const rect = canvas.getBoundingClientRect();
    this.paste = { at: this.cellAt(rect.left + canvas.width / 2, rect.top + canvas.height / 2), zone };
    this.pickTransition = null;
    this.updatePickBanner();
    this.openRoom(null);
    this.clearMarks(ctx);
    this.renderPasteBanner(ctx);
    return true;
  }

  private cancelPaste(ctx: AdminContext): void {
    this.paste = null;
    this.renderPasteBanner(ctx);
    this.draw(ctx);
  }

  private movePaste(ctx: AdminContext, at: OffsetCoord): void {
    if (!this.paste || cellKey(this.paste.at) === cellKey(at)) return;
    this.paste.at = at;
    this.updatePasteStatus(ctx);
    this.draw(ctx);
  }

  private pastePlan(ctx: AdminContext): PastePlan | null {
    const content = ctx.getDisplayContent();
    if (!this.paste || !this.copied || !content) return null;
    return planPaste(this.copied, this.paste.at, this.selectedMapId, this.paste.zone, content);
  }

  private renderPasteBanner(ctx: AdminContext): void {
    const banner = document.getElementById('map-paste-banner');
    if (!banner) return;
    const content = ctx.getDisplayContent();
    const shown = !!this.paste && !!this.copied && !!content;
    banner.style.display = shown ? '' : 'none';
    banner.innerHTML = shown ? pasteBannerHtml(this.copied!, this.paste!.zone, content!, this.selectedMapId) : '';
    if (!shown) return;
    const zone = banner.querySelector<HTMLSelectElement>('#map-paste-zone')!;
    zone.addEventListener('change', () => {
      if (this.paste) this.paste.zone = zone.value || null;
      this.updatePasteStatus(ctx);
    });
    banner.querySelector('#map-paste-place')!.addEventListener('click', () => void this.placePaste(ctx));
    banner.querySelector('#map-paste-cancel')!.addEventListener('click', () => this.cancelPaste(ctx));
    this.updatePasteStatus(ctx);
  }

  private updatePasteStatus(ctx: AdminContext): void {
    const status = document.getElementById('map-paste-status');
    const plan = this.pastePlan(ctx);
    if (!status || !plan) return;
    const text = pasteStatus(plan);
    if (status.textContent !== text) status.textContent = text;
  }

  private async placePaste(ctx: AdminContext): Promise<void> {
    const plan = this.pastePlan(ctx);
    if (!plan || !this.copied || !this.paste) return;
    if (plan.problem) {
      this.showMessage(plan.problem, true);
      return;
    }
    const free = plan.creates.length;
    if (plan.taken > 0 && !confirm(`${plan.taken} of ${plan.taken + free} spots already have a room, which stays as it is. Paste only the ${free} free one${free === 1 ? '' : 's'}?`)) return;
    const copied = this.copied;
    const paste = this.paste;
    const mapId = this.selectedMapId;
    const label = `Paste ${free} room${free === 1 ? '' : 's'}`;
    this.cancelPaste(ctx);
    const outcome = await this.runEdit(ctx, label, () => {
      const content = ctx.getDisplayContent();
      const latest = content && planPaste(copied, paste.at, mapId, paste.zone, content);
      return latest && !latest.problem ? { creates: latest.creates } : null;
    });
    if (outcome?.status !== 'applied') return;
    this.showMessage(`${label}: done.${skippedNote(outcome.skipped)}`, outcome.skipped > 0);
    if (this.selectedMapId !== mapId || !this.mapCanvas) return;
    this.openRoom(null);
    this.marked = new Set((outcome.applied.creates ?? []).map(cellKey));
    this.marksChanged(ctx);
  }

  private async deleteMarked(ctx: AdminContext): Promise<void> {
    const rooms = this.markedRooms();
    if (rooms.length === 0) return;
    if (rooms.some(r => this.isStartRoom(ctx, r))) {
      this.showMessage('The start room is marked. Unmark it, or set another start room first.', true);
      return;
    }
    const count = `${rooms.length} room${rooms.length === 1 ? '' : 's'}`;
    if (!confirm(`Delete ${count}? You can undo this.`)) return;
    const outcome = await this.runEdit(ctx, `Delete ${count}`, () => ({ deletes: rooms.flatMap(r => this.findRoom(ctx, r.id) ?? []) }));
    if (outcome?.status === 'applied') this.clearMarks(ctx);
  }

  // ---- Drawing ----

  private draw(ctx: AdminContext): void {
    const c = this.mapCtx;
    const canvas = this.mapCanvas;
    if (!c || !canvas) return;

    c.clearRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#1a1d23';
    c.fillRect(0, 0, canvas.width, canvas.height);

    const content = ctx.getDisplayContent();
    const corners = getHexCorners(HEX_SIZE);
    const zoom = this.mapZoom;
    const ox = this.mapOffset.x;
    const oy = this.mapOffset.y;

    const zoneMap = new Map<string, string>();
    for (const tile of this.mapTiles) {
      const off = cubeToOffset(tile.coord);
      zoneMap.set(`${off.col},${off.row}`, tile.zone);
    }
    const selectedZone = this.selectedTile
      ? zoneMap.get(`${this.selectedTile.col},${this.selectedTile.row}`) ?? null
      : null;

    const otherTiles: HexTile[] = [];
    const zoneTiles: HexTile[] = [];
    let selectedHexTile: HexTile | null = null;
    for (const tile of this.mapTiles) {
      const off = cubeToOffset(tile.coord);
      const isSelected = this.selectedTile && this.selectedTile.col === off.col && this.selectedTile.row === off.row;
      if (isSelected) selectedHexTile = tile;
      else if (selectedZone && tile.zone === selectedZone) zoneTiles.push(tile);
      else otherTiles.push(tile);
    }

    // Adjacent slots (only when editable)
    const showSlots = !ctx.isReadOnly() && this.tool === 'select';
    for (const slot of (showSlots ? this.adjacentSlots : [])) {
      const pixel = cubeToPixel(slot.coord);
      const sx = pixel.x * zoom + ox;
      const sy = pixel.y * zoom + oy;
      if (!this.inBounds(sx, sy, canvas, zoom)) continue;
      this.drawHex(c, corners, sx, sy, zoom);
      c.fillStyle = 'rgba(255,255,255,0.04)';
      c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.15)';
      c.lineWidth = 1;
      c.setLineDash([4, 4]);
      c.stroke();
      c.setLineDash([]);
      const plusSize = 14 * zoom;
      c.strokeStyle = 'rgba(255,255,255,0.35)';
      c.lineWidth = Math.max(1.5, 3 * zoom);
      c.beginPath();
      c.moveTo(sx - plusSize, sy); c.lineTo(sx + plusSize, sy);
      c.moveTo(sx, sy - plusSize); c.lineTo(sx, sy + plusSize);
      c.stroke();
    }

    for (const tile of otherTiles) {
      this.drawTile(c, tile, corners, ox, oy, zoom, content);
    }

    if (selectedZone) {
      const all = selectedHexTile ? [...zoneTiles, selectedHexTile] : zoneTiles;
      const edges: { x0: number; y0: number; x1: number; y1: number }[] = [];
      for (const tile of all) {
        const pixel = cubeToPixel(tile.coord);
        const sx = pixel.x * zoom + ox;
        const sy = pixel.y * zoom + oy;
        if (!this.inBounds(sx, sy, canvas, zoom, 4)) continue;
        for (let dir = 0; dir < 6; dir++) {
          const neighbor = getNeighbor(tile.coord, dir);
          const nOff = cubeToOffset(neighbor);
          const nZone = zoneMap.get(`${nOff.col},${nOff.row}`);
          if (nZone === selectedZone) continue;
          const [ei0, ei1] = DIR_TO_EDGE[dir];
          edges.push({
            x0: sx + corners[ei0].x * zoom, y0: sy + corners[ei0].y * zoom,
            x1: sx + corners[ei1].x * zoom, y1: sy + corners[ei1].y * zoom,
          });
        }
      }
      c.save();
      c.lineCap = 'round';
      const passes = [
        { width: Math.max(20, 40 * zoom), alpha: 0.04 },
        { width: Math.max(14, 28 * zoom), alpha: 0.08 },
        { width: Math.max(8, 16 * zoom), alpha: 0.15 },
        { width: Math.max(4, 8 * zoom), alpha: 0.25 },
        { width: Math.max(2, 4 * zoom), alpha: 0.4 },
      ];
      for (const pass of passes) {
        c.strokeStyle = `rgba(255,255,255,${pass.alpha})`;
        c.lineWidth = pass.width;
        c.beginPath();
        for (const e of edges) { c.moveTo(e.x0, e.y0); c.lineTo(e.x1, e.y1); }
        c.stroke();
      }
      c.restore();
    }

    for (const tile of zoneTiles) {
      this.drawTile(c, tile, corners, ox, oy, zoom, content);
    }

    // Yellow zone-boundary edges
    const borderTiles = this.layers.has('zones') ? this.mapTiles : [];
    c.save();
    c.strokeStyle = '#ffc845';
    c.lineWidth = Math.max(1.5, 2.5 * zoom);
    c.lineCap = 'round';
    for (const tile of borderTiles) {
      const pixel = cubeToPixel(tile.coord);
      const sx = pixel.x * zoom + ox;
      const sy = pixel.y * zoom + oy;
      if (!this.inBounds(sx, sy, canvas, zoom, 3)) continue;
      const tileZone = tile.zone;
      for (let dir = 0; dir < 6; dir++) {
        const neighbor = getNeighbor(tile.coord, dir);
        const nOff = cubeToOffset(neighbor);
        const nZone = zoneMap.get(`${nOff.col},${nOff.row}`);
        if (nZone === undefined || nZone === tileZone) continue;
        const [ei0, ei1] = DIR_TO_EDGE[dir];
        c.beginPath();
        c.moveTo(sx + corners[ei0].x * zoom, sy + corners[ei0].y * zoom);
        c.lineTo(sx + corners[ei1].x * zoom, sy + corners[ei1].y * zoom);
        c.stroke();
      }
    }
    c.restore();

    if (selectedHexTile) {
      const pixel = cubeToPixel(selectedHexTile.coord);
      const sx = pixel.x * zoom + ox;
      const sy = pixel.y * zoom + oy;
      c.save();
      c.shadowColor = 'rgba(0,0,0,0.5)';
      c.shadowBlur = Math.max(4, 8 * zoom);
      c.shadowOffsetY = Math.max(1, 3 * zoom);
      this.drawHex(c, corners, sx, sy, zoom, 1.08);
      c.fillStyle = this.fillFor(selectedHexTile, content);
      c.fill();
      c.restore();
      this.drawArt(c, selectedHexTile, sx, sy, zoom * 1.08);
      this.drawHex(c, corners, sx, sy, zoom, 1.08);
      c.strokeStyle = 'rgba(255,255,255,0.25)';
      c.lineWidth = Math.max(1, 1.5 * zoom);
      c.stroke();
      const tileZone = selectedHexTile.zone;
      const scale = 1.08;
      c.strokeStyle = '#ffc845';
      c.lineWidth = Math.max(2, 3 * zoom);
      c.lineCap = 'round';
      for (let dir = 0; dir < 6 && this.layers.has('zones'); dir++) {
        const neighbor = getNeighbor(selectedHexTile.coord, dir);
        const nOff = cubeToOffset(neighbor);
        const nZone = zoneMap.get(`${nOff.col},${nOff.row}`);
        if (nZone === undefined || nZone === tileZone) continue;
        const [ei0, ei1] = DIR_TO_EDGE[dir];
        c.beginPath();
        c.moveTo(sx + corners[ei0].x * zoom * scale, sy + corners[ei0].y * zoom * scale);
        c.lineTo(sx + corners[ei1].x * zoom * scale, sy + corners[ei1].y * zoom * scale);
        c.stroke();
      }
      this.drawMarkers(c, selectedHexTile, sx, sy, zoom, content);
    }

    this.drawMarks(c, corners, ox, oy, zoom);
    this.drawPaste(c, corners, ox, oy, zoom);
  }

  private drawMarks(c: CanvasRenderingContext2D, corners: { x: number; y: number }[], ox: number, oy: number, zoom: number): void {
    const keys = new Set(this.marked);
    if (this.stroke?.kind === 'box') {
      for (const key of cellsInRect(this.worldTileDefs, this.stroke.start, this.stroke.last, this.addEmpty) ?? []) keys.add(key);
    }
    c.save();
    c.fillStyle = 'rgba(77,163,255,0.4)';
    c.strokeStyle = '#e8f3ff';
    c.lineWidth = Math.max(1, 2 * zoom);
    for (const key of keys) {
      const pixel = cubeToPixel(offsetToCube(parseCellKey(key)));
      const sx = pixel.x * zoom + ox;
      const sy = pixel.y * zoom + oy;
      if (!this.inBounds(sx, sy, this.mapCanvas!, zoom)) continue;
      this.drawHex(c, corners, sx, sy, zoom, 0.94);
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  private drawPaste(c: CanvasRenderingContext2D, corners: { x: number; y: number }[], ox: number, oy: number, zoom: number): void {
    if (!this.paste || !this.copied) return;
    c.save();
    c.lineWidth = Math.max(1, 2 * zoom);
    for (const cell of pasteCells(this.copied, this.paste.at)) {
      const taken = this.worldTileDefs.has(cellKey(cell));
      const pixel = cubeToPixel(offsetToCube(cell));
      c.fillStyle = taken ? 'rgba(255,80,80,0.45)' : 'rgba(90,220,130,0.45)';
      c.strokeStyle = taken ? '#ff9a9a' : '#c8ffd9';
      c.setLineDash(taken ? [4, 4] : []);
      this.drawHex(c, corners, pixel.x * zoom + ox, pixel.y * zoom + oy, zoom, 0.94);
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  private fillFor(tile: HexTile, content: ReturnType<AdminContext['getDisplayContent']>): string {
    if (this.layers.has('wipes') && this.roomFights) {
      const room = this.worldTileDefs.get(cellKey(cubeToOffset(tile.coord)));
      return wipeColor(room && this.roomFights.rows.get(room.id));
    }
    if (this.layers.has('types')) {
      const own = content?.tileTypes?.[tile.type]?.color;
      if (own) return own;
      const seeded = TILE_CONFIGS[tile.type as TileType]?.color;
      return seeded === undefined ? UNKNOWN_COLOR : '#' + seeded.toString(16).padStart(6, '0');
    }
    if (this.layers.has('zones')) return this.zoneFill.get(tile.zone) ?? PLAIN_COLOR;
    return PLAIN_COLOR;
  }

  private redrawForArt(): void {
    this.artFrame ||= requestAnimationFrame(() => {
      this.artFrame = 0;
      this.redraw?.();
    });
  }

  private drawArt(c: CanvasRenderingContext2D, tile: HexTile, sx: number, sy: number, zoom: number): boolean {
    const hidden = !this.layers.has('art') || !this.layers.has('types') || (this.layers.has('wipes') && this.roomFights);
    if (hidden) return false;
    const room = this.worldTileDefs.get(cellKey(cubeToOffset(tile.coord)));
    const sprite = this.art.spriteOf(room?.id, tile.type);
    if (!sprite) return false;
    const half = HEX_SIZE * zoom;
    c.drawImage(sprite, sx - half, sy - half, 2 * half, 2 * half);
    return true;
  }

  private drawMarkers(
    c: CanvasRenderingContext2D, tile: HexTile, sx: number, sy: number, zoom: number,
    content: ReturnType<AdminContext['getDisplayContent']>,
  ): void {
    if (this.layers.has('types')) this.drawNonTraversableMarker(c, tile, sx, sy, zoom, content);
    const isStart = this.drawStartMarker(c, tile, sx, sy, zoom, content);
    const def = this.worldTileDefs.get(cellKey(cubeToOffset(tile.coord)));
    if (!def) return;
    const taken = new Set(isStart ? ['0,0'] : []);
    const glyph = (layer: MapLayerId, text: string | null | undefined, dx: number, dy: number): void => {
      if (!text || !this.layers.has(layer)) return;
      taken.add(`${dx},${dy}`);
      c.save();
      c.font = `${Math.max(8, 14 * zoom)}px sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ffffff';
      c.fillText(text, sx + HEX_SIZE * dx * zoom, sy + HEX_SIZE * dy * zoom);
      c.restore();
    };
    const gate = resolveTileRequirements(def, content?.tileTypes?.[def.type]);
    glyph('transitions', def.transitions?.length ? '🕳️' : null, -0.4, -0.4);
    glyph('npcs', def.npcId ? content?.npcs?.[def.npcId]?.emoji : null, 0.4, -0.4);
    glyph('shops', def.shopId ? '🛒' : null, -0.4, 0.4);
    glyph('dungeons', def.dungeonId ? '🏰' : null, 0.4, 0.4);
    glyph('encounters', def.encounterTable?.length ? '⚔️' : null, 0, 0.6);
    glyph('waypoints', def.waypoint ? '💠' : null, 0.6, 0);
    glyph('guildRooms', def.defendable ? '🚩' : null, -0.6, 0);
    glyph('gates', isRoomGateEmpty(gate) ? null : '🔒', 0, -0.6);
    const spareGlyph = (layer: MapLayerId, text: string | null | undefined): void => {
      const [dx, dy] = SPARE_MARK_SPOTS.find(spot => !taken.has(spot.join(','))) ?? SPARE_MARK_SPOTS[0];
      glyph(layer, text, dx, dy);
    };
    spareGlyph('inns', def.inn ? ROOM_ICONS.inn : null);
    spareGlyph('worldGates', def.worldGate ? ROOM_ICONS.gate : null);
    spareGlyph('homes', hasHomes(def, content?.tileTypes?.[def.type]) ? ROOM_ICONS.homes : null);
    spareGlyph('harvest', def.harvest === 'none' ? '🚫' : def.harvest && (def.harvest.icon ?? ROOM_ICONS.harvest));
  }

  private drawTile(
    c: CanvasRenderingContext2D, tile: HexTile, corners: { x: number; y: number }[],
    ox: number, oy: number, zoom: number,
    content: ReturnType<AdminContext['getDisplayContent']>,
  ): void {
    const canvas = this.mapCanvas!;
    const pixel = cubeToPixel(tile.coord);
    const sx = pixel.x * zoom + ox;
    const sy = pixel.y * zoom + oy;
    if (!this.inBounds(sx, sy, canvas, zoom)) return;
    this.drawHex(c, corners, sx, sy, zoom);
    c.fillStyle = this.fillFor(tile, content);
    c.fill();
    if (this.drawArt(c, tile, sx, sy, zoom)) this.drawHex(c, corners, sx, sy, zoom);
    c.strokeStyle = '#2a2e36';
    c.lineWidth = 0.5;
    c.stroke();
    this.drawMarkers(c, tile, sx, sy, zoom, content);
  }

  private drawHex(c: CanvasRenderingContext2D, corners: { x: number; y: number }[], sx: number, sy: number, zoom: number, scale = 1.0): void {
    c.beginPath();
    for (let i = 0; i < corners.length; i++) {
      const cx = sx + corners[i].x * zoom * scale;
      const cy = sy + corners[i].y * zoom * scale;
      if (i === 0) c.moveTo(cx, cy); else c.lineTo(cx, cy);
    }
    c.closePath();
  }

  private inBounds(sx: number, sy: number, canvas: HTMLCanvasElement, zoom: number, pad = 2): boolean {
    const margin = HEX_SIZE * zoom * pad;
    return sx > -margin && sx < canvas.width + margin && sy > -margin && sy < canvas.height + margin;
  }

  private drawNonTraversableMarker(
    c: CanvasRenderingContext2D, tile: HexTile, sx: number, sy: number, zoom: number,
    content: ReturnType<AdminContext['getDisplayContent']>,
  ): void {
    const tt = content?.tileTypes?.[tile.type];
    const isTraversable = tt ? tt.traversable : (TILE_CONFIGS[tile.type as TileType]?.traversable ?? true);
    if (isTraversable) return;
    const size = Math.max(5, 10 * zoom);
    c.save();
    c.strokeStyle = 'rgba(255,60,60,0.7)';
    c.lineWidth = Math.max(1.5, 2.5 * zoom);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(sx - size, sy - size); c.lineTo(sx + size, sy + size);
    c.moveTo(sx + size, sy - size); c.lineTo(sx - size, sy + size);
    c.stroke();
    c.restore();
  }

  private drawStartMarker(
    c: CanvasRenderingContext2D, tile: HexTile, sx: number, sy: number, zoom: number,
    content: ReturnType<AdminContext['getDisplayContent']>,
  ): boolean {
    if (!content) return false;
    const offset = cubeToOffset(tile.coord);
    const meta = content.world.maps?.find(m => m.id === this.selectedMapId);
    const start = meta?.startTile ?? content.world.startTile;
    const isStart = start.col === offset.col && start.row === offset.row;
    if (isStart) {
      c.save();
      c.font = `${Math.max(10, 16 * zoom)}px sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ffc845';
      c.strokeStyle = '#1a1d24';
      c.lineWidth = Math.max(2, 4 * zoom);
      c.lineJoin = 'round';
      c.strokeText('★', sx, sy);
      c.fillText('★', sx, sy);
      c.restore();
    }
    return isStart;
  }

  // ---- Sidebar ----

  private renderSidebar(ctx: AdminContext): void {
    const sidebar = document.getElementById('admin-map-sidebar');
    if (!sidebar) return;
    const readOnly = ctx.isReadOnly();
    const tile = this.selectedTile;

    if (!readOnly && (this.tool !== 'select' || this.marked.size > 0)) {
      renderBulkPanel(sidebar, {
        content: ctx.getDisplayContent(),
        brush: this.brush,
        markedRooms: this.markedRooms().length,
        markedTotal: this.marked.size,
        addEmpty: this.addEmpty,
        plan: () => planBrush(this.worldTileDefs, this.marked, this.brush, this.selectedMapId),
        onAddEmpty: on => {
          this.addEmpty = on;
          if (!on) this.dropEmptyMarks();
          this.marksChanged(ctx);
        },
        onApply: () => void this.applyBrush(ctx),
        onDelete: () => void this.deleteMarked(ctx),
        onClear: () => this.clearMarks(ctx),
      });
      return;
    }

    if (!tile) {
      const hint = readOnly
        ? 'Click a room to view details. This version is read-only.'
        : 'Click a room to edit, or click + to add a new room. Shift-click or shift-drag marks several rooms.';
      sidebar.innerHTML = `
        <div class="admin-map-sidebar-header">Room Editor</div>
        <div class="admin-map-sidebar-placeholder">${hint}</div>
      `;
      return;
    }

    this.renderSidebarEditor(sidebar, ctx, tile);
  }

  private renderSidebarEditor(sidebar: HTMLElement, ctx: AdminContext, tile: WorldTileDefinition): void {
    const content = ctx.getDisplayContent();
    const zones = content ? Object.values(content.zones) : [];
    const mapMeta = content?.world.maps?.find(m => m.id === this.selectedMapId);
    const startTile = mapMeta?.startTile ?? content?.world.startTile;
    const isStart = !!startTile && startTile.col === tile.col && startTile.row === tile.row;
    const tileTypeDefs = content ? Object.values(content.tileTypes ?? {}) : [];
    const tileTypeDef = content?.tileTypes?.[tile.type];
    const isHall = tileTypeDef?.guildHall === true;
    const homePlans = Object.values(content?.homePlans ?? {}).filter(plan => (plan.kind === 'guild') === isHall || tile.homePlanIds?.includes(plan.id)).sort((a, b) => a.name.localeCompare(b.name));
    const isTraversable = tileTypeDef ? tileTypeDef.traversable : (TILE_CONFIGS[tile.type as TileType]?.traversable ?? false);
    const readOnly = ctx.isReadOnly();
    const disabled = readOnly ? ' disabled' : '';

    const typeOptions = tileTypeDefs
      .filter(t => t.id !== 'void')
      .map(t => {
        const prefix = !t.traversable ? '(X) ' : '';
        return `<option value="${t.id}"${t.id === tile.type ? ' selected' : ''}>${prefix}${escapeHtml(t.name)}</option>`;
      }).join('');
    const zoneOptions = zones.map(z =>
      `<option value="${z.id}"${z.id === tile.zone ? ' selected' : ''}>${escapeHtml(z.displayName)}</option>`
    ).join('');
    const shops = content ? Object.values(content.shops ?? {}) : [];
    const shopOptions = `<option value="">(none)</option>` + shops.map(s =>
      `<option value="${s.id}"${s.id === (tile.shopId ?? '') ? ' selected' : ''}>${escapeHtml(s.name)}</option>`
    ).join('');
    const npcs = content ? Object.values(content.npcs ?? {}) : [];
    const npcOptions = `<option value="">(none)</option>` + npcs.map(n =>
      `<option value="${n.id}"${n.id === (tile.npcId ?? '') ? ' selected' : ''}>${escapeHtml(`${n.emoji} ${n.name}`)}</option>`
    ).join('');
    const dungeons = content ? Object.values(content.dungeons ?? {}) : [];
    const dungeonOptions = `<option value="">(none)</option>` + dungeons.map(d =>
      `<option value="${d.id}"${d.id === (tile.dungeonId ?? '') ? ' selected' : ''}>${escapeHtml(d.name)}</option>`
    ).join('');

    // Map transitions — a room may link to several rooms on other maps.
    const links = tile.transitions ?? [];
    const itemName = (id: string): string => content?.items?.[id]?.name ?? id;
    const questName = (id: string): string => content?.quests?.[id]?.name ?? id;
    const linkRow = (link: MapTransitionLink, idx: number): string => {
      const destTile = content?.world.tiles.find(t => t.id === link.tileId);
      const destMap = content?.world.maps?.find(m => m.id === link.mapId);
      // Per-transition gates are authored via MCP; surface them here so an
      // admin can at least see one exists.
      const gate = summarizeEntryRequirements(link.entryRequirements, itemName, questName);
      const gateLabel = gate ? ` <span class="admin-form-hint" title="Gate on this exit">🔒 ${escapeHtml(gate)}</span>` : '';
      const label = `→ ${escapeHtml(destMap?.name ?? link.mapId)}: ${escapeHtml(destTile?.name ?? '(missing room)')}${gateLabel}`;
      return readOnly
        ? `<div class="admin-form-hint">${label}</div>`
        : `<div class="admin-map-transition-row"><span class="admin-form-hint">${label}</span><button class="admin-btn admin-btn-sm" data-remove-transition="${idx}" type="button">Remove</button></div>`;
    };
    const linksHtml = links.length
      ? links.map(linkRow).join('')
      : `<div class="admin-form-hint">No transitions. Link this room to rooms on other maps.</div>`;
    const addTransitionBtn = `<button class="admin-btn admin-btn-sm" id="sidebar-link-transition" type="button"${readOnly ? ' disabled title="Switch to a draft version to edit"' : ''}>${this.pickTransition ? 'Cancel linking…' : '+ Add transition'}</button>`;
    const transitionSectionHtml = `<div class="admin-map-transition">
          <div class="admin-form-label-text">Map Transitions</div>
          ${linksHtml}
          ${addTransitionBtn}
        </div>`;

    let startBtnHtml = '';
    if (!readOnly) {
      startBtnHtml = isStart
        ? `<div class="admin-pill admin-pill-gold">★ Start Room</div>`
        : isTraversable
          ? `<button class="admin-btn" id="sidebar-set-start" type="button">Set as Start Room</button>`
          : '';
    }
    const deleteBtnHtml = readOnly ? '' : (isStart
      ? `<button class="admin-btn admin-btn-danger" disabled title="Cannot delete the start room">Delete Room</button>
         <div class="admin-form-hint">Assign a different start room before deleting.</div>`
      : `<button class="admin-btn admin-btn-danger" id="sidebar-delete" type="button">Delete Room</button>`);

    sidebar.innerHTML = `
      <div class="admin-map-sidebar-header">
        <span>${readOnly ? 'Room Info' : 'Edit Room'}</span>
        ${isStart ? '<span class="admin-pill admin-pill-gold">★ Start</span>' : ''}
      </div>
      <div class="admin-map-sidebar-fields">
        <label>Room Name<input type="text" id="sidebar-name" value="${escapeHtml(tile.name)}"${disabled}></label>
        <label>Type<select id="sidebar-type"${disabled}>${typeOptions}</select></label>
        <label>Zone<select id="sidebar-zone"${disabled}>${zoneOptions}</select></label>
        <label>Shop<select id="sidebar-shop"${disabled}>${shopOptions}</select></label>
        <label>NPC<select id="sidebar-npc"${disabled}>${npcOptions}</select></label>
        <label>Dungeon<select id="sidebar-dungeon"${disabled}>${dungeonOptions}</select></label>
        ${transitionSectionHtml}
        ${entryRequirementsHtml({
          idPrefix: 'sidebar-req',
          current: this.tileGate(tile),
          items: Object.values(content?.items ?? {}),
          quests: Object.values(content?.quests ?? {}),
          readOnly,
          itemLabel: 'Required Item (override)',
          itemNoneLabel: '(use type default)',
          hint: 'Every party member must satisfy every requirement to enter this room. Unset fields fall back to the tile type.',
        })}
        <label class="admin-form-checkbox">
          <input type="checkbox" id="sidebar-waypoint" ${tile.waypoint ? 'checked' : ''}${disabled}>
          Waypoint
        </label>
        <label id="sidebar-waypoint-cost-row"${tile.waypoint ? '' : ' hidden'}>Gold to travel here
          <input type="number" id="sidebar-waypoint-cost" min="0" max="${MAX_WAYPOINT_COST}" step="1" value="${tile.waypoint?.cost ?? 0}"${disabled}>
        </label>
        <div class="admin-form-hint">Parties at one waypoint can travel to any other that every member has stood in.</div>
        <label class="admin-form-checkbox">
          <input type="checkbox" id="sidebar-inn" ${tile.inn ? 'checked' : ''}${disabled}>
          Inn
        </label>
        <label id="sidebar-inn-name-row"${tile.inn ? '' : ' hidden'}>Inn name (empty: the room's name)
          <input type="text" id="sidebar-inn-name" maxlength="${MAX_INN_NAME}" value="${escapeHtml(tile.inn?.name ?? '')}"${disabled}>
        </label>
        <div class="admin-form-hint">Inns share a notice board for finding a party. Players can also make one their town, where Return to town and town portals lead.</div>
        <label class="admin-form-checkbox">
          <input type="checkbox" id="sidebar-world-gate" ${tile.worldGate ? 'checked' : ''}${disabled}>
          World gate
        </label>
        <div class="admin-form-hint">Players can visit linked worlds from here. Needs linked worlds in this server's settings.</div>
        <fieldset class="admin-form-fieldset" id="sidebar-homes">
          <legend>${isHall ? 'Floors for the guild hall' : 'Homes'}</legend>
          ${homePlans.length > 0 ? homePlans.map(plan => `<label class="admin-form-checkbox">
            <input type="checkbox" value="${escapeHtml(plan.id)}" ${tile.homePlanIds?.includes(plan.id) ? 'checked' : ''}${disabled}>
            ${escapeHtml(plan.name)}
          </label>`).join('') : ''}
          <div class="admin-form-hint">${homePlans.length > 0 ? `${isHall ? 'Guilds can lay these here, with gold from their bank.' : 'Players can move into these here, and visit each other.'} At most ${MAX_ROOM_HOME_PLANS}.` : isHall ? 'Add a floor for guild halls on the Homes tab first.' : 'Add a home on the Homes tab first.'}</div>
        </fieldset>
        <label>Fight effects
          <select id="sidebar-effects-mode"${disabled}>
            <option value=""${tile.effects ? '' : ' selected'}>As the room type (${tileTypeDef?.effects?.length ?? 0})</option>
            <option value="none"${tile.effects === 'none' ? ' selected' : ''}>None in this room</option>
            <option value="own"${Array.isArray(tile.effects) ? ' selected' : ''}>Its own</option>
          </select>
        </label>
        <div id="sidebar-effects"></div>
        <label>Harvest
          <select id="sidebar-harvest-mode"${disabled}>
            <option value=""${tile.harvest ? '' : ' selected'}>As the room type (${escapeHtml(tileTypeDef?.harvest?.name ?? 'none')})</option>
            <option value="none"${tile.harvest === 'none' ? ' selected' : ''}>None in this room</option>
            <option value="own"${tile.harvest && tile.harvest !== 'none' ? ' selected' : ''}>Its own</option>
          </select>
        </label>
        <div id="sidebar-harvest"></div>
        <div id="sidebar-defendable"></div>
        <div class="admin-form-coords">Coordinates (${tile.col}, ${tile.row})</div>
        <label class="admin-form-checkbox">
          <input type="checkbox" id="sidebar-custom-encounters" ${tile.encounterTable?.length ? 'checked' : ''}${disabled}>
          Custom Encounters
        </label>
        <div id="sidebar-encounters-section" style="${tile.encounterTable?.length ? '' : 'display:none'}"></div>
        ${startBtnHtml}
        <div class="admin-map-sidebar-spacer"></div>
        ${deleteBtnHtml}
      </div>
    `;

    const nameInput = document.getElementById('sidebar-name') as HTMLInputElement;
    nameInput?.addEventListener('input', () => {
      if (this.selectedTile) { this.selectedTile.name = nameInput.value; this.scheduleSave(ctx); }
    });
    const typeSelect = document.getElementById('sidebar-type') as HTMLSelectElement;
    typeSelect?.addEventListener('change', () => {
      if (this.selectedTile) { this.selectedTile.type = typeSelect.value; this.scheduleSave(ctx); this.renderSidebar(ctx); }
    });
    const zoneSelect = document.getElementById('sidebar-zone') as HTMLSelectElement;
    zoneSelect?.addEventListener('change', () => {
      if (this.selectedTile) { this.selectedTile.zone = zoneSelect.value; this.scheduleSave(ctx); }
    });
    const shopSelect = document.getElementById('sidebar-shop') as HTMLSelectElement;
    shopSelect?.addEventListener('change', () => {
      if (!this.selectedTile) return;
      if (shopSelect.value) this.selectedTile.shopId = shopSelect.value;
      else delete this.selectedTile.shopId;
      this.scheduleSave(ctx);
    });
    const npcSelect = document.getElementById('sidebar-npc') as HTMLSelectElement;
    npcSelect?.addEventListener('change', () => {
      if (!this.selectedTile) return;
      if (npcSelect.value) this.selectedTile.npcId = npcSelect.value;
      else delete this.selectedTile.npcId;
      this.scheduleSave(ctx);
      this.draw(ctx);
    });
    const dungeonSelect = document.getElementById('sidebar-dungeon') as HTMLSelectElement;
    dungeonSelect?.addEventListener('change', () => {
      if (!this.selectedTile) return;
      if (dungeonSelect.value) this.selectedTile.dungeonId = dungeonSelect.value;
      else delete this.selectedTile.dungeonId;
      this.scheduleSave(ctx);
    });
    const waypointCheck = document.getElementById('sidebar-waypoint') as HTMLInputElement;
    const waypointCost = document.getElementById('sidebar-waypoint-cost') as HTMLInputElement;
    const applyWaypoint = (): void => {
      if (!this.selectedTile) return;
      const cost = Math.min(MAX_WAYPOINT_COST, Math.max(0, Math.round(Number(waypointCost.value) || 0)));
      if (waypointCheck.checked) this.selectedTile.waypoint = { cost };
      else delete this.selectedTile.waypoint;
      document.getElementById('sidebar-waypoint-cost-row')!.hidden = !waypointCheck.checked;
      this.scheduleSave(ctx);
      this.draw(ctx);
    };
    waypointCheck?.addEventListener('change', applyWaypoint);
    waypointCost?.addEventListener('input', applyWaypoint);
    const innCheck = document.getElementById('sidebar-inn') as HTMLInputElement;
    const innName = document.getElementById('sidebar-inn-name') as HTMLInputElement;
    const applyInn = (): void => {
      if (!this.selectedTile) return;
      const name = innName.value.trim();
      if (innCheck.checked) this.selectedTile.inn = { open: true, ...(name ? { name } : {}) };
      else delete this.selectedTile.inn;
      document.getElementById('sidebar-inn-name-row')!.hidden = !innCheck.checked;
      this.scheduleSave(ctx);
      this.draw(ctx);
    };
    innCheck?.addEventListener('change', applyInn);
    innName?.addEventListener('input', applyInn);
    document.getElementById('sidebar-world-gate')?.addEventListener('change', (e) => {
      if (!this.selectedTile) return;
      if ((e.target as HTMLInputElement).checked) this.selectedTile.worldGate = true;
      else delete this.selectedTile.worldGate;
      this.scheduleSave(ctx);
      this.draw(ctx);
    });
    const homes = document.getElementById('sidebar-homes');
    homes?.addEventListener('change', () => {
      if (!this.selectedTile) return;
      const boxes = [...homes.querySelectorAll('input')];
      const ids = boxes.filter(box => box.checked).map(box => box.value);
      for (const box of boxes) box.disabled = !box.checked && ids.length >= MAX_ROOM_HOME_PLANS;
      if (ids.length > 0) this.selectedTile.homePlanIds = ids;
      else delete this.selectedTile.homePlanIds;
      this.scheduleSave(ctx);
      this.draw(ctx);
    });
    this.wireRoomEffects(ctx);
    this.wireRoomHarvest(ctx);
    mountDefendableRoom(document.getElementById('sidebar-defendable')!, {
      defendable: tile.defendable,
      items: Object.values(content?.items ?? {}),
      readOnly,
      onChange: defendable => {
        if (!this.selectedTile) return;
        if (defendable) this.selectedTile.defendable = defendable;
        else delete this.selectedTile.defendable;
        this.scheduleSave(ctx);
        this.draw(ctx);
      },
    });
    const applyEntryRequirements = (): void => {
      if (!this.selectedTile) return;
      const reqs = readEntryRequirements('sidebar-req');
      if (reqs) this.selectedTile.entryRequirements = reqs;
      else delete this.selectedTile.entryRequirements;
      // The legacy scalar is folded into the gate at read time — clear it so a
      // room never carries two competing item requirements.
      delete this.selectedTile.requiredItemId;
      this.scheduleSave(ctx);
    };
    document.getElementById('sidebar-req-item')?.addEventListener('change', applyEntryRequirements);
    document.getElementById('sidebar-req-min-level')?.addEventListener('change', applyEntryRequirements);
    for (const el of document.querySelectorAll('[data-sidebar-req-quest]')) {
      el.addEventListener('change', applyEntryRequirements);
    }
    const customEncCheck = document.getElementById('sidebar-custom-encounters') as HTMLInputElement;
    customEncCheck?.addEventListener('change', () => {
      const section = document.getElementById('sidebar-encounters-section');
      if (!section || !this.selectedTile) return;
      if (customEncCheck.checked) {
        if (!this.selectedTile.encounterTable || this.selectedTile.encounterTable.length === 0) {
          this.selectedTile.encounterTable = [];
        }
        section.style.display = '';
        this.renderRoomEncounters(ctx);
      } else {
        delete this.selectedTile.encounterTable;
        section.style.display = 'none';
        this.scheduleSave(ctx);
      }
    });

    this.renderRoomEncounters(ctx);
    document.getElementById('sidebar-set-start')?.addEventListener('click', () => this.setAsStartTile(ctx));
    document.getElementById('sidebar-delete')?.addEventListener('click', () => this.deleteSelectedTile(ctx));
    document.getElementById('sidebar-link-transition')?.addEventListener('click', () => {
      if (ctx.isReadOnly()) return;
      if (this.paste) this.cancelPaste(ctx);
      this.pickTransition = this.pickTransition ? null : (this.selectedTile ? { sourceId: this.selectedTile.id, sourceName: this.selectedTile.name } : null);
      this.updatePickBanner();
      this.renderSidebar(ctx);
    });
    for (const el of document.querySelectorAll('[data-remove-transition]')) {
      el.addEventListener('click', () => {
        if (!this.selectedTile?.transitions) return;
        const idx = Number(el.getAttribute('data-remove-transition'));
        this.selectedTile.transitions.splice(idx, 1);
        if (this.selectedTile.transitions.length === 0) delete this.selectedTile.transitions;
        this.scheduleSave(ctx);
        this.draw(ctx);
        this.renderSidebar(ctx);
      });
    }
  }

  /**
   * The room's own gate for editing, with any legacy top-level
   * `requiredItemId` folded in so the form shows one value, not two.
   */
  private tileGate(tile: WorldTileDefinition): RoomEntryRequirements | undefined {
    return toRoomRequirements(tile.entryRequirements, tile.requiredItemId);
  }

  private wireRoomEffects(ctx: AdminContext): void {
    const mode = document.getElementById('sidebar-effects-mode') as HTMLSelectElement | null;
    const host = document.getElementById('sidebar-effects');
    if (!mode || !host) return;
    const showOwn = (): void => {
      host.innerHTML = '';
      if (mode.value !== 'own') return;
      const current = this.selectedTile?.effects;
      mountRoomEffects(host, {
        effects: Array.isArray(current) ? current : undefined,
        monsters: Object.values(ctx.getDisplayContent()?.monsters ?? {}),
        readOnly: ctx.isReadOnly(),
        onChange: ({ effects, problems }) => {
          if (!this.selectedTile || problems.length > 0) return;
          if (effects) this.selectedTile.effects = effects;
          else delete this.selectedTile.effects;
          this.scheduleSave(ctx);
        },
      });
    };
    mode.addEventListener('change', () => {
      if (!this.selectedTile) return;
      if (mode.value === 'none') this.selectedTile.effects = 'none';
      else delete this.selectedTile.effects;
      this.scheduleSave(ctx);
      showOwn();
    });
    showOwn();
  }

  private wireRoomHarvest(ctx: AdminContext): void {
    const mode = document.getElementById('sidebar-harvest-mode') as HTMLSelectElement | null;
    const host = document.getElementById('sidebar-harvest');
    if (!mode || !host) return;
    const showOwn = (): void => {
      host.innerHTML = '';
      if (mode.value !== 'own') return;
      const current = this.selectedTile?.harvest;
      mountHarvestNode(host, {
        harvest: current === 'none' ? undefined : current,
        items: Object.values(ctx.getDisplayContent()?.items ?? {}),
        readOnly: ctx.isReadOnly(),
        onChange: ({ harvest }) => {
          if (!this.selectedTile || !harvest) return;
          this.selectedTile.harvest = harvest;
          this.scheduleSave(ctx);
        },
      });
    };
    mode.addEventListener('change', () => {
      const room = this.selectedTile;
      if (!room) return;
      const typeNode = ctx.getDisplayContent()?.tileTypes?.[room.type]?.harvest;
      if (mode.value === 'none') room.harvest = 'none';
      else if (mode.value === 'own' && typeNode) room.harvest = structuredClone(typeNode);
      else delete room.harvest;
      this.scheduleSave(ctx);
      showOwn();
    });
    showOwn();
  }

  private renderRoomEncounters(ctx: AdminContext): void {
    const section = document.getElementById('sidebar-encounters-section');
    if (!section) return;
    const entries = (): NonNullable<WorldTileDefinition['encounterTable']> => {
      const tile = this.selectedTile;
      if (!tile) return [];
      return ctx.isReadOnly() ? tile.encounterTable ?? [] : (tile.encounterTable ??= []);
    };
    const encounters = Object.values(ctx.getDisplayContent()?.encounters ?? {});
    renderEncounterRows(section, entries, encounters, ctx.isReadOnly(), () => this.scheduleSave(ctx));
  }

  // ---- Saving ----

  private scheduleSave(ctx: AdminContext): void {
    const session = this.session;
    if (!session || ctx.isReadOnly()) return;
    if (this.saveTimeout) clearTimeout(this.saveTimeout);
    const draft = this.draft;
    this.pendingSave = () => void this.saveRoom(ctx, session, draft);
    this.saveTimeout = setTimeout(() => this.flushSave(), 300);
  }

  /** Sends a waiting autosave now, so nothing typed is lost to a click, an undo or a version change. */
  private flushSave(): void {
    if (this.saveTimeout) clearTimeout(this.saveTimeout);
    this.saveTimeout = null;
    const save = this.pendingSave;
    this.pendingSave = null;
    save?.();
  }

  private saveRoom(ctx: AdminContext, session: RoomSession, draft: string): Promise<void> {
    return this.enqueue(async () => {
      const change = diffRoomFields(session.base, session.tile);
      if (!change) return;
      if (!session.tile.name.trim()) {
        this.showMessage('A room needs a name.', true);
        return;
      }
      const { id } = session.base;
      const outcome = await this.sendEdit(ctx, draft, { updates: [{ ids: [id], ...change }] }, session);
      if (outcome.status === 'cancelled' || outcome.status === 'refused') this.discardChanges(ctx, session);
      if (outcome.status !== 'applied' || draft !== this.draft) return;
      const mergeKey = `${id}:${Object.keys(change.after).sort().join()}`;
      this.history.record(`Edit "${session.base.name}"`, outcome.applied, { mergeKey });
      this.updateToolbar(ctx);
    });
  }

  /** Runs writes one at a time, so each is built on what the one before it left. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writes.then(task);
    this.writes = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Builds, sends and records one undoable edit. Null when there was nothing to do. */
  private runEdit(ctx: AdminContext, label: string, build: () => WorldEdit | null): Promise<EditOutcome | null> {
    if (ctx.isReadOnly()) return Promise.resolve(null);
    this.flushSave();
    const draft = this.draft;
    return this.enqueue(async () => {
      if (draft !== this.draft) return null;
      const edit = build();
      if (!edit || isEmptyWorldEdit(edit)) return null;
      const outcome = await this.sendEdit(ctx, draft, edit);
      if (outcome.status !== 'applied' || draft !== this.draft) return outcome;
      this.history.record(label, outcome.applied);
      this.updateToolbar(ctx);
      return outcome;
    });
  }

  /** Posts an edit, asking before it overwrites someone else's change, and shows the draft it left. */
  private async sendEdit(ctx: AdminContext, draft: string, edit: WorldEdit, session?: RoomSession): Promise<EditOutcome> {
    try {
      let reply = await postWorldEdit(draft, edit, false);
      if (reply.kind === 'conflict') {
        this.acceptWorld(ctx, draft, reply.world, session);
        if (!confirm(conflictQuestion(reply.conflicts))) return { status: 'cancelled' };
        reply = await postWorldEdit(draft, edit, true);
      }
      this.acceptWorld(ctx, draft, reply.world, session);
      if (reply.kind === 'conflict') return { status: 'cancelled' };
      if (isEmptyWorldEdit(reply.applied)) return { status: 'nothing' };
      if (reply.skipped > 0) this.showMessage(skippedNote(reply.skipped).trim(), true);
      return { status: 'applied', applied: reply.applied, skipped: reply.skipped };
    } catch (err) {
      if (draft === this.draft) this.showMessage(err instanceof Error ? err.message : 'Network error', true);
      return { status: err instanceof WorldEditRefused ? 'refused' : 'failed' };
    }
  }

  private stepHistory(ctx: AdminContext, direction: 'undo' | 'redo'): Promise<void> {
    if (ctx.isReadOnly()) return Promise.resolve();
    this.flushSave();
    const draft = this.draft;
    return this.enqueue(async () => {
      if (draft !== this.draft) return;
      const step = direction === 'undo' ? this.history.nextUndo : this.history.nextRedo;
      if (!step) return;
      const edit = direction === 'undo' ? invertWorldEdit(step.edit) : step.edit;
      const outcome = await this.sendEdit(ctx, draft, edit);
      if (outcome.status === 'failed' || outcome.status === 'refused' || draft !== this.draft) return;
      const applied = outcome.status === 'applied' ? outcome.applied : null;
      if (direction === 'undo') this.history.settleUndo(applied); else this.history.settleRedo(applied);
      this.updateToolbar(ctx);
      if (outcome.status === 'applied') {
        this.showEdit(ctx, outcome.applied);
        const verb = direction === 'undo' ? 'Undone' : 'Redone';
        this.showMessage(`${verb}: ${step.label}.${skippedNote(outcome.skipped)}`, outcome.skipped > 0);
      } else {
        this.showMessage(`Skipped: ${step.label}`);
      }
    });
  }

  /** Brings the rooms an undo or redo touched into view, on their own map. */
  private showEdit(ctx: AdminContext, edit: WorldEdit): void {
    if (!this.mapCanvas) return;
    const world = ctx.getDisplayContent()?.world;
    const start = edit.startRooms?.[0];
    const rooms = [
      ...edit.creates ?? [],
      ...(edit.updates ?? []).flatMap(u => u.ids).flatMap(id => this.findRoom(ctx, id) ?? []),
      ...(start ? world?.tiles.filter(t => t.mapId === start.mapId && t.col === start.after.col && t.row === start.after.row) ?? [] : []),
    ];
    const target = rooms[0] ?? edit.deletes?.[0];
    if (!target) return;
    if (rooms.length === 1 && this.tool === 'select' && this.marked.size === 0) {
      this.showRoom(ctx, rooms[0]);
      return;
    }
    this.switchMap(ctx, target.mapId);
    this.bringIntoView(target);
    this.draw(ctx);
    this.renderSidebar(ctx);
  }

  openEntry(id: string, ctx: AdminContext): void {
    const room = this.findRoom(ctx, id);
    if (room) this.showRoom(ctx, room);
  }

  private showRoom(ctx: AdminContext, room: WorldTileDefinition): void {
    this.switchMap(ctx, room.mapId);
    this.openRoom(this.findRoom(ctx, room.id));
    this.bringIntoView(room);
    this.draw(ctx);
    this.renderSidebar(ctx);
  }

  private bringIntoView(cell: OffsetCoord): void {
    const canvas = this.mapCanvas;
    if (!canvas) return;
    const pixel = cubeToPixel(offsetToCube(cell));
    const x = pixel.x * this.mapZoom + this.mapOffset.x;
    const y = pixel.y * this.mapZoom + this.mapOffset.y;
    if (x >= 0 && x <= canvas.width && y >= 0 && y <= canvas.height) return;
    this.mapOffset = { x: canvas.width / 2 - pixel.x * this.mapZoom, y: canvas.height / 2 - pixel.y * this.mapZoom };
  }

  private findRoom(ctx: AdminContext, id: string): WorldTileDefinition | null {
    return ctx.getDisplayContent()?.world.tiles.find(t => t.id === id) ?? null;
  }

  /** Opens a room in the sidebar on a copy, so the draft's own copy stays the "before". */
  private openRoom(room: WorldTileDefinition | null): void {
    this.flushSave();
    this.session = room ? { base: room, tile: structuredClone(room) } : null;
  }

  private isStartRoom(ctx: AdminContext, room: WorldTileDefinition): boolean {
    const world = ctx.getDisplayContent()?.world;
    const start = world?.maps?.find(m => m.id === room.mapId)?.startTile ?? world?.startTile;
    return !!start && start.col === room.col && start.row === room.row;
  }

  private async addTileAtSlot(ctx: AdminContext, slot: AdjacentSlot): Promise<void> {
    if (ctx.isReadOnly()) return;

    const neighbors = getNeighbors(slot.coord);
    const selectedZone = this.selectedTile?.zone;
    let defaultZone = 'unknown';
    let fallbackZone = 'unknown';
    for (const neighborCoord of neighbors) {
      const offset = cubeToOffset(neighborCoord);
      const neighborDef = this.worldTileDefs.get(`${offset.col},${offset.row}`);
      if (neighborDef) {
        if (fallbackZone === 'unknown') fallbackZone = neighborDef.zone;
        if (selectedZone && neighborDef.zone === selectedZone) {
          defaultZone = selectedZone;
          break;
        }
      }
    }
    if (defaultZone === 'unknown') defaultZone = fallbackZone;
    // First room on a fresh map has no neighbors to inherit from — fall back to any zone.
    if (defaultZone === 'unknown') {
      const content = ctx.getDisplayContent();
      defaultZone = Object.keys(content?.zones ?? {})[0] ?? 'unknown';
    }

    const room: WorldTileDefinition = {
      id: '',
      mapId: this.selectedMapId,
      col: slot.col,
      row: slot.row,
      type: this.selectedTile?.type ?? 'plains',
      zone: defaultZone,
      name: NEW_ROOM_NAME,
      encounterTable: this.selectedTile?.encounterTable ? [...this.selectedTile.encounterTable] : undefined,
    };

    const outcome = await this.runEdit(ctx, 'Add room', () => {
      const taken = ctx.getDisplayContent()?.world.tiles.some(t => t.mapId === room.mapId && t.col === room.col && t.row === room.row);
      return taken ? null : { creates: [room] };
    });
    const created = outcome?.status === 'applied' ? outcome.applied.creates?.[0] : undefined;
    if (!created || !this.mapCanvas) return;
    this.showRoom(ctx, created);
    const input = document.getElementById('sidebar-name') as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }

  private async deleteSelectedTile(ctx: AdminContext): Promise<void> {
    const tile = this.selectedTile;
    if (!tile) return;
    if (this.isStartRoom(ctx, tile)) {
      this.showMessage('Set another start room before deleting this one.', true);
      return;
    }
    await this.runEdit(ctx, `Delete "${tile.name}"`, () => {
      const room = this.findRoom(ctx, tile.id);
      return room && { deletes: [room] };
    });
  }

  private async setAsStartTile(ctx: AdminContext): Promise<void> {
    const tile = this.selectedTile;
    if (!tile) return;
    await this.runEdit(ctx, `Start in "${tile.name}"`, () => {
      const world = ctx.getDisplayContent()?.world;
      const before = tile.mapId === world?.defaultMapId
        ? world.startTile
        : world?.maps.find(m => m.id === tile.mapId)?.startTile;
      return before ? { startRooms: [{ mapId: tile.mapId, before, after: { col: tile.col, row: tile.row } }] } : null;
    });
    this.renderSidebar(ctx);
  }

  /** Shows the draft as the server now has it, keeping anything typed since the edit was sent. */
  private acceptWorld(ctx: AdminContext, draft: string, world: WorldData, session?: RoomSession): void {
    if (draft !== this.draft || draft !== ctx.versionQueryParam()) return;
    ctx.patchVersionContent({ world });
    this.rebuildMapData(ctx);
    if (session && session !== this.session) this.rebase(ctx, session);
    const formChanged = this.session ? this.rebase(ctx, this.session) : false;
    if (!this.mapCanvas) return;
    this.draw(ctx);
    this.updateMapTileCount();
    this.updateLegend(ctx);
    if (formChanged || this.marked.size > 0) this.repaintSidebar(ctx);
  }

  private repaintSidebar(ctx: AdminContext): void {
    const sidebar = document.getElementById('admin-map-sidebar');
    if (sidebar) deferWhilePressed(sidebar, () => this.renderSidebar(ctx));
  }

  /** Moves a session onto the draft's latest copy of its room. True when the open form is out of date. */
  private rebase(ctx: AdminContext, session: RoomSession): boolean {
    const latest = this.findRoom(ctx, session.base.id);
    if (!latest) {
      if (session === this.session) this.session = null;
      return true;
    }
    const typed = diffRoomFields(session.base, session.tile);
    const merged = typed ? withRoomFields(latest, typed.after) : latest;
    session.base = latest;
    if (!diffRoomFields(session.tile, merged)) return false;
    session.tile = structuredClone(merged);
    return true;
  }

  private discardChanges(ctx: AdminContext, session: RoomSession): void {
    session.tile = structuredClone(session.base);
    if (session === this.session && this.mapCanvas) this.repaintSidebar(ctx);
  }

  // ---- Toolbar ----

  private updateToolbar(ctx: AdminContext): void {
    const readOnly = ctx.isReadOnly();
    document.querySelectorAll<HTMLButtonElement>('[data-map-tool]').forEach(btn => {
      const tool = TOOLS.find(t => t.id === btn.dataset.mapTool);
      const active = tool?.id === this.tool;
      btn.classList.toggle('admin-btn-primary', active && !readOnly);
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = readOnly;
      btn.title = readOnly ? DRAFT_ONLY : tool?.title ?? '';
    });
    this.mapCanvas?.classList.toggle('is-marking', !readOnly && this.tool !== 'select');
    const wire = (id: string, verb: string, keys: string, step: { label: string } | null): void => {
      const btn = document.getElementById(id) as HTMLButtonElement | null;
      if (!btn) return;
      btn.disabled = readOnly || !step;
      btn.title = readOnly ? DRAFT_ONLY : step ? `${verb}: ${step.label} (${keys})` : `Nothing to ${verb.toLowerCase()}`;
    };
    const copyButton = document.getElementById('map-copy');
    if (copyButton) copyButton.title = 'Copy the marked rooms, or the open one (Ctrl+C)';
    const pasteButton = document.getElementById('map-paste') as HTMLButtonElement | null;
    if (pasteButton) {
      pasteButton.disabled = readOnly || !this.copied;
      pasteButton.title = readOnly ? DRAFT_ONLY : this.copied ? 'Paste the copied rooms (Ctrl+V)' : 'Copy some rooms first';
    }
    wire('map-undo', 'Undo', 'Ctrl+Z', this.history.nextUndo);
    wire('map-redo', 'Redo', 'Ctrl+Y', this.history.nextRedo);
  }

  /** Reads the live game's room totals when the layer is on. They follow room ids, so a draft shows them too. */
  private syncWipeLayer(ctx: AdminContext): void {
    const on = this.layers.has('wipes');
    const select = document.getElementById('map-wipe-range');
    if (select) select.style.display = on ? '' : 'none';
    if (!on) {
      this.roomFights = undefined;
      this.wipeRequest++;
      return;
    }
    if (this.roomFights?.range === this.wipeRange) return;
    const range = this.wipeRange;
    const request = ++this.wipeRequest;
    fetchAdmin<OutcomeReport>(`/api/admin/analytics/outcomes?days=${range}`).then(report => {
      if (request !== this.wipeRequest) return;
      this.roomFights = { range, rows: new Map(report.rooms.map(row => [row.id, row])) };
      this.updateLegend(ctx);
      this.draw(ctx);
    }).catch(() => {
      if (request === this.wipeRequest) this.showMessage('The lost fights could not be loaded.', true);
    });
  }

  private updateLegend(ctx: AdminContext): void {
    const legend = document.getElementById('map-zone-legend');
    if (!legend) return;
    if (this.layers.has('wipes') && this.roomFights) {
      legend.style.display = '';
      legend.innerHTML = wipeLegend(OUTCOME_MIN_FIGHTS).map(({ label, color }) =>
        `<span class="admin-map-legend-item"><i style="background:${color}"></i>${label}</span>`).join('');
      return;
    }
    const shown = this.layers.has('zones') && !this.layers.has('types') && this.mapTiles.length > 0;
    legend.style.display = shown ? '' : 'none';
    if (!shown) { legend.innerHTML = ''; return; }
    const counts = new Map<string, number>();
    for (const tile of this.mapTiles) counts.set(tile.zone, (counts.get(tile.zone) ?? 0) + 1);
    const zones = ctx.getDisplayContent()?.zones;
    legend.innerHTML = Array.from(this.zoneFill, ([id, color]) =>
      `<span class="admin-map-legend-item"><i style="background:${color}"></i>${escapeHtml(zones?.[id]?.displayName ?? id)} (${counts.get(id) ?? 0})</span>`
    ).join('');
  }

  private showMessage(message: string, isError = false): void {
    const el = document.getElementById('map-message');
    if (!el) return;
    if (this.messageTimeout) clearTimeout(this.messageTimeout);
    el.textContent = message;
    el.classList.toggle('is-error', isError);
    el.style.display = '';
    this.messageTimeout = setTimeout(() => { el.style.display = 'none'; }, isError ? 8000 : 4000);
  }
}

function skippedNote(skipped: number): string {
  return skipped > 0 ? ` ${skipped} skipped: gone, or the spot is taken.` : '';
}

function isTextField(el: Element | null): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio';
}
