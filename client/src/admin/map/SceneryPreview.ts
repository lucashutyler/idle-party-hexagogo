import {
  HEX_HEIGHT, HEX_SIZE, HexGrid, HexTile, cubeToOffset, isTileTraversable, offsetToCube, pixelOf, pixelToCube, prepareScenery, visibleScenery,
} from '@idle-party-rpg/shared';
import type { MapPoint, MapSceneryDefinition, SceneryRoom, TileTypeDefinition, WorldData } from '@idle-party-rpg/shared';
import { MapBaker, SEA_COLOR } from '../../ui/MapBaker';
import { bakeRoomsOf } from '../../ui/bakeRooms';
import { lookBookOf } from '../../ui/tileLooks';

const SLICE_MS = 8;
const MAX_TEXTURE = 8192;

/** `start` is a player who has found nothing but the map's start room. */
export type PreviewReach = 'all' | 'start';

export interface PreviewOptions {
  mapId: string;
  world: WorldData;
  tileTypes: Record<string, TileTypeDefinition>;
  /** A click, as a place on the map and the room it is in. */
  onPick: (at: MapPoint, room: { col: number; row: number }) => void;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** One map drawn by the painters the game uses. */
export class SceneryPreview {
  private readonly stage = document.createElement('div');
  private readonly marker = document.createElement('div');
  private readonly baker = new MapBaker(() => this.schedule());
  private readonly rooms: SceneryRoom[];
  private found: boolean[] = [];
  private startZone = '';
  private foundCells = new Set<string>();
  private reach: PreviewReach = 'all';
  private scenery: MapSceneryDefinition | null = null;
  private sheetUrl: string | null = null;
  private frame = 0;

  constructor(private readonly host: HTMLElement, private readonly options: PreviewOptions) {
    const { mapId, world, tileTypes } = options;
    const tiles = world.tiles.filter(tile => tile.mapId === mapId);
    this.rooms = tiles.map(({ col, row, type }) => ({ col, row, type, walkable: isTileTraversable(type, tileTypes[type]) }));
    const grid = new HexGrid();
    const ids = new Map<string, string>();
    for (const { id, col, row, type, zone } of tiles) {
      grid.addTile(new HexTile(offsetToCube({ col, row }), type, zone, id, undefined, tileTypes[type]));
      ids.set(`${col},${row}`, id);
    }
    const { rooms, landmarks } = bakeRoomsOf(grid, mapId, { icon: type => tileTypes[type]?.icon, roomId: (col, row) => ids.get(`${col},${row}`) });
    this.markFound();
    this.baker.setRooms(rooms, landmarks, room => this.foundCells.has(`${room.col},${room.row}`), true, lookBookOf(type => tileTypes[type]));

    this.stage.className = 'scenery-stage';
    this.stage.style.background = SEA_COLOR;
    this.marker.className = 'scenery-marker';
    this.marker.hidden = true;
    host.replaceChildren(this.stage);
    this.stage.addEventListener('click', e => this.pick(e));
    host.addEventListener('scroll', () => this.requestArt());
    this.setZoom(0);
    this.bake();
    if (this.baker.terrainCanvas) this.stage.append(this.baker.terrainCanvas);
    this.showFog();
    this.stage.append(this.marker);
  }

  get isEmpty(): boolean {
    return this.rooms.length === 0;
  }

  /** The scenery to draw. It has to be free of problems. */
  show(scenery: MapSceneryDefinition): void {
    this.scenery = scenery;
    this.pushView();
  }

  setReach(reach: PreviewReach): void {
    this.reach = reach;
    this.markFound();
    this.pushView();
    this.bake();
    this.showFog();
  }

  /** Screen pixels per world unit, or 0 to fit the width. */
  setZoom(zoom: number): void {
    const { bounds } = this.baker;
    if (!bounds) return;
    this.stage.style.width = zoom > 0 ? `${bounds.w * zoom}px` : '100%';
    this.stage.style.aspectRatio = `${bounds.w} / ${bounds.h}`;
    this.requestArt();
  }

  /** Where the sheet was last stored, so that a picture sent again under the same id is loaded again. */
  setSheetUrl(url: string | null): void {
    this.sheetUrl = url;
    this.pushView();
  }

  mark(spot: { at: MapPoint; size: number } | null): void {
    const { bounds } = this.baker;
    const [x, y] = spot ? [pixelOf(spot.at).x, pixelOf(spot.at).y] : [NaN, NaN];
    this.marker.hidden = !spot || !bounds || !Number.isFinite(x + y + spot.size);
    if (this.marker.hidden || !spot || !bounds) return;
    const share = (value: number, of: number) => `${value / of * 100}%`;
    this.marker.style.left = share(x - bounds.minX - spot.size / 2, bounds.w);
    this.marker.style.top = share(y - bounds.minY - spot.size / 2, bounds.h);
    this.marker.style.width = share(spot.size, bounds.w);
    this.marker.style.height = share(spot.size, bounds.h);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
    this.baker.stop();
    this.host.replaceChildren();
  }

  private markFound(): void {
    const { world, mapId } = this.options;
    const start = world.maps.find(map => map.id === mapId)?.startTile;
    const startRoom = this.rooms.find(room => room.walkable && room.col === start?.col && room.row === start?.row) ?? this.rooms.find(room => room.walkable);
    this.found = this.rooms.map(room => room.walkable && (this.reach === 'all' || room === startRoom));
    this.startZone = world.tiles.find(tile => tile.mapId === mapId && tile.col === startRoom?.col && tile.row === startRoom.row)?.zone ?? '';
    this.foundCells = new Set(this.rooms.filter((_, i) => this.found[i]).map(({ col, row }) => `${col},${row}`));
  }

  private pushView(): void {
    if (!this.scenery) return;
    const view = visibleScenery(prepareScenery(this.scenery, this.rooms), this.found);
    if (view.sheet && this.sheetUrl) view.sheet = { ...view.sheet, url: this.sheetUrl };
    this.baker.setScenery(view);
    this.requestArt();
  }

  private bake(): void {
    if (this.baker.beginTerrain(MAX_TEXTURE, window.devicePixelRatio || 1)) this.schedule();
    this.requestArt();
  }

  private showFog(): void {
    this.baker.bakeFog(this.startZone, () => false);
    const fog = this.baker.fogCanvas;
    if (!fog) return;
    fog.classList.add('scenery-fog');
    if (!fog.isConnected) this.baker.terrainCanvas?.after(fog);
    fog.hidden = this.reach === 'all';
  }

  private requestArt(): void {
    const { bounds } = this.baker;
    if (!bounds) return;
    const width = this.stage.clientWidth;
    const zoom = width > 0 ? width / bounds.w : 1;
    const halfW = (this.host.clientWidth || width) / zoom / 2;
    const halfH = (this.host.clientHeight || bounds.h * zoom) / zoom / 2;
    this.baker.requestArt({
      x: bounds.minX + this.host.scrollLeft / zoom + halfW, y: bounds.minY + this.host.scrollTop / zoom + halfH,
      halfW: halfW + HEX_SIZE, halfH: halfH + HEX_SIZE,
    });
  }

  private schedule(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(() => this.step());
  }

  private step(): void {
    this.frame = 0;
    const { baker } = this;
    if (baker.isBaking) baker.stepTerrain(SLICE_MS);
    else if (baker.shouldRebakeForArt()) this.bake();
    else baker.stepArt(SLICE_MS);
    if (baker.isBaking || baker.hasPendingArt) this.schedule();
  }

  private pick(event: MouseEvent): void {
    const { bounds } = this.baker;
    const box = this.stage.getBoundingClientRect();
    if (!bounds || box.width === 0) return;
    const x = bounds.minX + (event.clientX - box.left) / box.width * bounds.w;
    const y = bounds.minY + (event.clientY - box.top) / box.height * bounds.h;
    this.options.onPick([round(x / (HEX_SIZE * 1.5)), round(y / HEX_HEIGHT)], cubeToOffset(pixelToCube({ x, y })));
  }
}
