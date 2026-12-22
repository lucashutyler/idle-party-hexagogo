import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { TileTypeLook } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';
import { legacyCityArt } from './legacyLooks';
import type { LookBook } from './tileLooks';

const BUILT_IN_GROUND = 'plains';
const STAMP_SIZE = 52;
/** Below this width a stamp keeps more of its picture. */
const SMALL_STAMP = 48;

export interface HexArt {
  /** Nothing when a landmark is on a map without any walkable field. */
  ground?: string;
  /** One bit per side that has a shore. */
  shore: number;
  landmark: boolean;
  feature?: boolean;
}

/** The type most of them have; the first one met wins a tie. */
function commonest(rooms: readonly (BakeRoom | null)[], looks: LookBook): string | undefined {
  const votes = new Map<string, number>();
  for (const room of rooms) {
    if (!room?.traversable || !looks.isField(room.type)) continue;
    votes.set(room.type, (votes.get(room.type) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** What a landmark on this map stands on when no field is beside it. */
export function usualGround(rooms: readonly BakeRoom[], looks: LookBook): string | undefined {
  return rooms.some(room => room.type === BUILT_IN_GROUND) ? BUILT_IN_GROUND : commonest(rooms, looks);
}

export function hexArt(room: BakeRoom, looks: LookBook, usual?: string): HexArt {
  const look = looks.lookOf(room.type);
  let shore = 0;
  room.neighbors.forEach((n, d) => {
    if (n && look.shore?.types.includes(n.type)) shore |= 1 << d;
  });
  const legacy = looks.isAuthored(room.type) ? undefined : legacyCityArt(room);
  if (legacy) return { ...legacy, shore };
  if (look.as !== 'stamp') return { ground: room.type, shore, landmark: false };
  const ground = look.ground ?? commonest(room.neighbors, looks) ?? usual;
  return { ...(ground ? { ground } : {}), shore, landmark: true, ...(look.varied ? { feature: true } : {}) };
}

export function stampSize({ size = STAMP_SIZE }: TileTypeLook): number {
  return size;
}

/** How far from the middle a stamp starts to fade, in a picture 128 wide. */
export function stampFade(look: TileTypeLook): number {
  return stampSize(look) < SMALL_STAMP ? 43 : 38;
}

// Flat-top hexes. Angle zero points to the right corner, while neighbor
// zero lies across the lower-right edge. Only edge effects rotate.
export function paintShore(ctx: CanvasRenderingContext2D, mask: number, { color = '#368cb5', surf }: NonNullable<TileTypeLook['shore']>, rand: () => number): void {
  const edge = HEX_SIZE * Math.sqrt(3) / 2;
  const depth = surf ? 10 : 4;
  for (let d = 0; d < 6; d++) {
    if (!(mask & (1 << d))) continue;
    ctx.save();
    ctx.rotate((1 - d * 2) * Math.PI / 6);
    const fade = ctx.createLinearGradient(edge - depth * 1.6, 0, edge, 0);
    fade.addColorStop(0, '#56778000');
    fade.addColorStop(.5, '#71c0c78c');
    fade.addColorStop(1, color);
    ctx.fillStyle = fade;
    ctx.fillRect(edge - depth * 1.6, -30, depth * 1.6 + 2, 60);
    if (surf) {
      const phase = rand() * Math.PI * 2;
      for (let band = 0; band < 2; band++) {
        ctx.beginPath();
        for (let y = -26; y <= 26; y++) {
          const x = edge - 7 + band * 4 + 1.3 * Math.sin(y * .3 + phase) + rand();
          ctx.lineTo(x, y);
        }
        ctx.strokeStyle = band ? '#fff9' : '#fffdf1db';
        ctx.lineWidth = band ? .6 : 1.3;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/** Feather the original square into a small upright vignette. Cached by the baker. */
export function landmarkStamp(img: HTMLImageElement, fadeFrom: number): HTMLCanvasElement {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 128;
  const ctx = stamp.getContext('2d');
  if (!ctx) return stamp;
  ctx.drawImage(img, 0, 0, 128, 128);
  ctx.globalCompositeOperation = 'destination-in';
  const fade = ctx.createRadialGradient(64, 64, fadeFrom, 64, 64, 64);
  fade.addColorStop(0, '#fff');
  fade.addColorStop(1, 'transparent');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 128);
  return stamp;
}

// Rotate only material whose visual axis is known. Never infer a single
// crossing at a branch.
export function crossingRotation(room: BakeRoom, { turn }: TileTypeLook): number {
  if (!turn) return 0;
  const open = room.neighbors.map((n, i) => n?.traversable ? i : -1).filter(i => i >= 0);
  if (open.length !== 2 || open[1] - open[0] !== 3) return 0;
  const angle = (1 - open[0] * 2) * Math.PI / 6;
  return turn === 'across' ? angle + Math.PI / 2 : angle;
}
