import { HexGrid, HexTile, cubeToOffset, getNeighbors, offsetToCube } from '@idle-party-rpg/shared';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import { SEA_COLOR } from '../../ui/MapBaker';
import { bakeRoomsOf } from '../../ui/bakeRooms';
import { artworkUrl } from '../../ui/assets';
import { lookBookOf } from '../../ui/tileLooks';
import type { LookBook } from '../../ui/tileLooks';
import { BakeLoop } from './BakeLoop';

const SAMPLE = 'look_sample';
const BUILT_IN_GROUND = 'plains';
const WHOLE_SAMPLE = { x: 0, y: 0, halfW: 1e6, halfH: 1e6 };
const PIXEL_RATIO = 2;
/** Far enough apart that no crossing is another one's neighbour. */
const CROSSING_COLUMNS = [2, 6, 10];

export type TileTypes = Readonly<Record<string, TileTypeDefinition>>;
export interface SampleRoom { col: number; row: number; type: string }

function groundBeside(id: string, look: TileTypeLook, types: TileTypes, looks: LookBook): string | undefined {
  const stands = (other: string | undefined): other is string => !!other && other !== id && !!types[other]?.traversable;
  if (stands(look.ground)) return look.ground;
  const fields = Object.keys(types).filter(other => stands(other) && looks.isField(other));
  return fields.includes(BUILT_IN_GROUND) ? BUILT_IN_GROUND : fields[0];
}

/** Seven rooms of a type with ground on their left and what they have a shore with on their right; three crossings for one that turns. */
export function sampleRooms(id: string, types: TileTypes, looks: LookBook): SampleRoom[] {
  const look = looks.lookOf(id);
  const ground = groundBeside(id, look, types, looks);
  const shores = (look.shore?.types ?? []).filter(type => types[type]);
  const rooms = new Map<string, SampleRoom>();
  const put = (col: number, row: number, type: string | undefined) => {
    if (type && !rooms.has(`${col},${row}`)) rooms.set(`${col},${row}`, { col, row, type });
  };
  const around = (col: number, row: number) => getNeighbors(offsetToCube({ col, row })).map(cubeToOffset);

  if (look.turn) {
    const blocked = shores.find(type => !types[type].traversable);
    CROSSING_COLUMNS.forEach((col, way) => {
      put(col, 2, id);
      around(col, 2).forEach((at, side) => put(at.col, at.row, side % 3 === way ? ground ?? id : blocked));
    });
    return [...rooms.values()];
  }
  const middle = { col: 2, row: 2 };
  const patch = [middle, ...around(middle.col, middle.row)];
  for (const { col, row } of patch) put(col, row, id);
  for (const { col, row } of patch.flatMap(at => around(at.col, at.row))) {
    put(col, row, col > middle.col && shores.length > 0 ? shores[(row + 1) % shores.length] : ground);
  }
  return [...rooms.values()];
}

/** A few rooms of one type, drawn by the painters the game uses. */
export class TileLookPreview {
  private readonly stage = document.createElement('div');
  private readonly loop: BakeLoop = new BakeLoop(() => this.loop.baker.requestArt(WHOLE_SAMPLE), PIXEL_RATIO);
  private last: [TileTypeDefinition, TileTypes] | null = null;

  constructor(host: HTMLElement) {
    this.stage.className = 'tile-look-stage';
    this.stage.style.background = SEA_COLOR;
    host.replaceChildren(this.stage);
  }

  /** `type` stands in for the entry of the same id in `types`. */
  show(type: TileTypeDefinition, types: TileTypes, picturesChanged = false): void {
    const isFirst = !this.last;
    this.last = [type, types];
    const all: TileTypes = { ...types, [type.id]: type };
    const looks = lookBookOf(id => all[id]);
    const grid = new HexGrid();
    for (const { col, row, type: id } of sampleRooms(type.id, all, looks)) {
      grid.addTile(new HexTile(offsetToCube({ col, row }), id, SAMPLE, undefined, undefined, all[id]));
    }
    const { rooms } = bakeRoomsOf(grid, SAMPLE, { icon: id => all[id]?.icon, roomId: () => undefined });
    const { baker } = this.loop;
    baker.setRooms(rooms, new Set(), () => true, isFirst || picturesChanged, looks);
    this.stage.hidden = !baker.bounds;
    if (!baker.bounds) return;
    this.stage.style.aspectRatio = `${baker.bounds.w} / ${baker.bounds.h}`;
    this.loop.bake();
    if (baker.terrainCanvas && !baker.terrainCanvas.isConnected) this.stage.append(baker.terrainCanvas);
  }

  /** Draws again with the picture that was just stored or removed under the type's id. */
  async reloadPicture(): Promise<void> {
    if (!this.last) return;
    const [type] = this.last;
    await fetch(artworkUrl('tile-type', type.id), { cache: 'reload' }).catch(() => null);
    this.loop.baker.forgetFailedArt();
    this.show(...this.last, true);
  }

  destroy(): void {
    this.loop.destroy();
    this.stage.remove();
  }
}
