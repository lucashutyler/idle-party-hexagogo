import { HEX_SIZE } from '@idle-party-rpg/shared';

// These labels describe rooms, not the edges a player can move through.
// Keep the family resemblance to nearby terrain but lighten the open ground.
const surfaces = new Map([
  ['bl_tile_chalk_track', { texture: 'bl_tile_moor_grass', wash: '#e6d9bc78' }],
  ['lf_lane', { texture: 'plains', wash: '#e9ce9366' }],
  ['lw_tile_road', { texture: 'plains', wash: '#b57742a8' }],
  ['sm_tile_caravan_road', { texture: 'sm_tile_dune', wash: '#ffedc887' }],
  ['sm_tile_dune_track', { texture: 'sm_tile_dune', wash: '#ffedc887' }],
  ['wo_tile_snow_track', { texture: 'wo_tile_snowdrift', wash: '#d6f6ff8c' }],
]);

export function groundTexture(type: string): string {
  return surfaces.get(type)?.texture ?? type;
}

export function continuousSurface(type: string): boolean {
  return surfaces.has(type) || type === 'bl_tile_moor_grass' || type === 'bl_tile_heather'
    || type === 'sm_tile_dune' || type === 'wo_tile_snowdrift' || type === 'plains';
}

const fields = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

// Wrap the last strip onto the first with a soft fade on each axis.
// This keeps wind, waves and shadows facing the same way across repeats.
function seamless(img: HTMLImageElement): CanvasImageSource {
  const cached = fields.get(img);
  if (cached) return cached;
  const tile = document.createElement('canvas');
  const strip = document.createElement('canvas');
  const size = 256, overlap = 48, period = size - overlap;
  tile.width = tile.height = strip.width = strip.height = size;
  const base = tile.getContext('2d'), edge = strip.getContext('2d');
  if (!base || !edge) return img;
  base.drawImage(img, 0, 0, size, size);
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
  fields.set(img, strip);
  return strip;
}

export function paintField(ctx: CanvasRenderingContext2D, img: HTMLImageElement, type: string,
  x: number, y: number, rand: () => number): void {
  const side = HEX_SIZE * 3.5;
  const radius = HEX_SIZE + 1;
  const field = seamless(img);
  for (let i = Math.floor((x - radius) / side); i * side <= x + radius; i++) {
    for (let j = Math.floor((y - radius) / side); j * side <= y + radius; j++) {
      ctx.drawImage(field, i * side - x - .25, j * side - y - .25, side + .5, side + .5);
    }
  }
  const ground = groundTexture(type);
  if (exposedMoor(ground)) moorLight(ctx, ground, rand);
  const surface = surfaces.get(type);
  if (!surface) return;
  ctx.fillStyle = surface.wash;
  ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius);
  for (let i = 0; i < 110; i++) {
    ctx.fillStyle = i % 2 ? '#fff9e475' : '#413c392e';
    ctx.fillRect(rand() * 80 - 40, rand() * 70 - 35, .6 + rand() * 2, .4 + rand());
  }
}

export function exposedMoor(type: string): boolean {
  return type === 'bl_tile_moor_grass' || type === 'bl_tile_heather' || type === 'bl_tile_hedge_bank'
    || type === 'bl_tile_standing_stone' || type === 'bl_tile_hat_hedge';
}

/** Keep the painted detail under cool storm light. Grass and streaks share a prevailing wind. */
export function moorLight(ctx: CanvasRenderingContext2D, type: string, rand: () => number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'color';
  ctx.fillStyle = type === 'bl_tile_heather' ? '#847592ac' : '#788595ce';
  ctx.fillRect(-40, -40, 80, 80);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#21354c38';
  ctx.fillRect(-40, -40, 80, 80);
  if (type === 'bl_tile_moor_grass' || type === 'bl_tile_heather') {
    for (let i = 0; i < 14; i++) {
      const x = rand() * 60 - 34, y = rand() * 56 - 28, len = 8 + rand() * 25;
      ctx.fillStyle = i % 3 ? '#f9dfb636' : '#daf6ff70';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + len * .55, y - 1, x + len, y - len * .28);
      ctx.quadraticCurveTo(x + len * .55, y - 2.6, x, y);
      ctx.fill();
    }
  }
  ctx.restore();
}
