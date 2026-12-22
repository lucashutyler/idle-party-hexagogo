import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { PictureCrop, TileTypeLook } from '@idle-party-rpg/shared';
import { paintScatter } from './scenery/roomPainters';
import type { LookBook } from './tileLooks';

const fields = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>();

// Wrap the last strip onto the first with a soft fade on each axis.
// This keeps wind, waves and shadows facing the same way across repeats.
function seamless(img: HTMLImageElement, crop: PictureCrop | undefined): CanvasImageSource {
  const key = String(crop);
  const crops = fields.get(img) ?? new Map<string, HTMLCanvasElement>();
  fields.set(img, crops);
  const cached = crops.get(key);
  if (cached) return cached;
  const tile = document.createElement('canvas');
  const strip = document.createElement('canvas');
  const size = 256, overlap = 48, period = size - overlap;
  tile.width = tile.height = strip.width = strip.height = size;
  const base = tile.getContext('2d'), edge = strip.getContext('2d');
  if (!base || !edge) return img;
  if (crop) base.drawImage(img, ...crop, 0, 0, size, size);
  else base.drawImage(img, 0, 0, size, size);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    edge.globalCompositeOperation = 'source-over';
    edge.clearRect(0, 0, size, size);
    edge.drawImage(tile, -dx * period, -dy * period);
    const fade = edge.createLinearGradient(0, 0, dx * overlap, dy * overlap);
    fade.addColorStop(0, '#fff');
    fade.addColorStop(1, 'transparent');
    edge.globalCompositeOperation = 'destination-in';
    edge.fillStyle = fade;
    edge.fillRect(0, 0, size, size);
    base.drawImage(strip, 0, 0);
  }
  strip.width = strip.height = period;
  edge.drawImage(tile, 0, 0);
  crops.set(key, strip);
  return strip;
}

function layTiles(ctx: CanvasRenderingContext2D, field: CanvasImageSource, side: number, u: number, v: number): void {
  const radius = HEX_SIZE + 1;
  for (let i = Math.floor((u - radius) / side); i * side <= u + radius; i++) {
    for (let j = Math.floor((v - radius) / side); j * side <= v + radius; j++) {
      ctx.drawImage(field, i * side - u - .25, j * side - v - .25, side + .5, side + .5);
    }
  }
}

function pixelsOf({ naturalWidth: w, naturalHeight: h }: HTMLImageElement, crop: PictureCrop): PictureCrop {
  return [crop[0] * w, crop[1] * h, crop[2] * w, crop[3] * h];
}

/** Any picture laid without seams. `crop` is in shares of the picture. */
export function paintPicture(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number,
  crop?: PictureCrop, wash?: string): void {
  const field = seamless(img, crop && pixelsOf(img, crop));
  layTiles(ctx, field, HEX_SIZE * (crop ? 2 : 3.5), x, y);
  if (wash) cover(ctx, wash);
}

function cover(ctx: CanvasRenderingContext2D, color: string): void {
  const radius = HEX_SIZE + 1;
  ctx.fillStyle = color;
  ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius);
}

/** A small round cutting of the picture, in some rooms. */
function paintScraps(ctx: CanvasRenderingContext2D, img: HTMLImageElement, { chance, size, cuts }: NonNullable<TileTypeLook['scraps']>, rand: () => number): void {
  if (rand() >= chance) return;
  const [x, y, width, height] = cuts[Math.floor(rand() * cuts.length)];
  const { naturalWidth: w, naturalHeight: h } = img;
  ctx.save();
  ctx.translate(rand() * 32 - 16, rand() * 28 - 14);
  ctx.rotate(rand() * 6);
  ctx.beginPath();
  ctx.arc(0, 0, size / 2, 0, 2 * Math.PI);
  ctx.clip();
  ctx.drawImage(img, x * w, y * h, width * w, height * h, -size / 2, -size / 2, size, size);
  ctx.restore();
}

function paintFinish(ctx: CanvasRenderingContext2D, img: HTMLImageElement, { wash, specks, scraps, light }: TileTypeLook, rand: () => number): void {
  if (wash) cover(ctx, wash);
  if (specks) paintScatter(ctx, specks, rand);
  if (scraps) paintScraps(ctx, img, scraps, rand);
  if (light) paintLight(ctx, light, rand);
}

/** The ground of a type that runs on from room to room. `img` is the picture of `looks.pictureOf(type)`. */
export function paintField(ctx: CanvasRenderingContext2D, img: HTMLImageElement, type: string,
  x: number, y: number, rand: () => number, looks: LookBook): void {
  const ground = looks.pictureOf(type);
  const look = looks.lookOf(ground);
  const field = seamless(img, look.crop && pixelsOf(img, look.crop));
  const side = HEX_SIZE * (look.crop ? 2 : 3.5);
  layTiles(ctx, field, side, x, y);
  // Mix a second world-aligned scale into repetitive natural textures.
  // Stagger the axes so the highlights don't repeat on a square grid.
  if (look.mixed) {
    const angle = .52;
    const c = Math.cos(angle), s = Math.sin(angle);
    ctx.save();
    ctx.rotate(angle);
    ctx.globalAlpha = .41;
    layTiles(ctx, field, side * .73, x * c + y * s, y * c - x * s);
    ctx.restore();
  }
  paintFinish(ctx, img, look, rand);
  if (ground !== type) paintFinish(ctx, img, looks.lookOf(type), rand);
}

/** Keeps the painted detail under cool light. All streaks share a prevailing wind. */
export function paintLight(ctx: CanvasRenderingContext2D, { tint, shade, streaks }: NonNullable<TileTypeLook['light']>, rand: () => number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'color';
  ctx.fillStyle = tint;
  ctx.fillRect(-40, -40, 80, 80);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = shade;
  ctx.fillRect(-40, -40, 80, 80);
  if (streaks) {
    for (let i = 0; i < 14; i++) {
      const x = rand() * 60 - 34, y = rand() * 56 - 28, len = 8 + rand() * 25;
      ctx.fillStyle = streaks[i % 3 ? 0 : 1];
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + len * .55, y - 1, x + len, y - len * .28);
      ctx.quadraticCurveTo(x + len * .55, y - 2.6, x, y);
      ctx.fill();
    }
  }
  ctx.restore();
}
