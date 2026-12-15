import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const BLUSTERS_ART = '/blusters.webp';
const dx = HEX_SIZE * 1.5;
const dy = HEX_SIZE * Math.sqrt(3);
type Ctx = CanvasRenderingContext2D;
const sprite = {
  mill: 0, timber: 1, ruin: 2, sock: 3, rune: 4, stones: 5, arch: 6, heather: 7,
  pub: 8, cottage: 9, ring: 10, cave: 11, bellows: 12, barn: 13, tree: 14, hats: 15,
};
type Prop = [keyof typeof sprite, number, number, number];
const landmarks: Prop[] = [
  ['mill', 13.47, 2.98, 113], ['timber', 11.97, 3.94, 82], ['ruin', 11.06, 5.36, 73],
  ['sock', 15.22, 3.77, 63], ['heather', 16.35, 4.03, 74], ['timber', 17.54, 4.06, 84],
  ['mill', 19.8, 3.03, 107], ['ruin', 21.98, 4.1, 83], ['sock', 22.6, 5.38, 52],
  ['cottage', 18.37, 4.86, 49], ['heather', 13.52, 6.23, 71], ['tree', 19.47, 6.56, 84],
  ['hats', 11.46, 8.21, 81], ['tree', 9.51, 10.2, 79], ['hats', 9.34, 12.23, 82],
  ['heather', 14.5, 9.24, 68], ['heather', 20.58, 9.56, 76], ['sock', 23.76, 10, 63],
  ['tree', 27.23, 11.18, 89], ['heather', 20.03, 13.23, 71], ['tree', 10.24, 14.41, 66],
  ['arch', 16, 11.38, 108], ['stones', 14.62, 11.92, 69], ['rune', 17.34, 11.88, 65],
  ['rune', 14.09, 12.92, 78], ['stones', 17.96, 12.94, 85],
  ['stones', 14.37, 14.07, 78], ['heather', 15.21, 14.56, 61], ['rune', 16.04, 14.64, 82],
  ['arch', 17.52, 14.2, 81],
  ['tree', 11.05, 16.33, 72], ['heather', 15.97, 16.86, 62], ['hats', 10.03, 17.48, 61],
  ['ring', 11.28, 18.12, 91], ['pub', 12.75, 17.23, 73], ['cottage', 14.36, 18.05, 56],
  ['cave', 11, 19.52, 65], ['hats', 10.2, 20.25, 71], ['pub', 13.32, 19.92, 65],
  ['cottage', 11.76, 21.26, 58], ['hats', 12.59, 22, 66], ['tree', 16.66, 22.03, 75],
  ['sock', 17.81, 20.3, 60], ['heather', 18.83, 18.39, 79],
  ['tree', 21.7, 18.6, 94], ['sock', 24.76, 17.58, 65], ['tree', 27.76, 19.84, 100],
  ['cottage', 25.34, 20.32, 61], ['barn', 27.27, 21.02, 74], ['bellows', 27.17, 22.23, 131],
];
const gusts = [[11, 6.26], [16.41, 6.5], [20.15, 7.44], [9.7, 9.5], [17.1, 9.74],
  [22.4, 9.08], [25.7, 10.28], [11.67, 13.1], [19.45, 12.7], [22.49, 14.22],
  [12.2, 15.51], [18.56, 16.51], [15.18, 19.2], [19.6, 18.28], [25.25, 18.7]];

export function blustersGround(room: BakeRoom): string {
  if (room.type === 'water' || room.type === 'bl_tile_heather') return room.type;
  return room.traversable ? 'bl_tile_chalk_track' : 'bl_tile_moor_grass';
}

function wind(ctx: Ctx, room: BakeRoom): void {
  if (room.type === 'bl_tile_dead_calm') return;
  for (const [col, row] of gusts) {
    const x = col * dx - room.x, y = row * dy - room.y;
    if (Math.abs(x) > 144 || Math.abs(y) > 90) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(.22 * Math.cos(row * 3));
    ctx.scale(.76 + .24 * Math.cos(col), .6 + .42 * Math.sin(row * 2));
    ctx.globalAlpha = .75 + .25 * Math.sin(col);
    for (const offset of [0, 7, 13]) {
      const u = offset * 2, v = offset;
      ctx.fillStyle = offset === 7 ? '#e1faffad' : '#d6f1ff70';
      ctx.beginPath();
      ctx.moveTo(u - 87, v + 12);
      ctx.quadraticCurveTo(u - 32, v - 14, u + 4, v - 4);
      ctx.quadraticCurveTo(u + 34, v + 2, u + 75, v - 21);
      ctx.quadraticCurveTo(u + 37, v + 6, u + 4, v - 2);
      ctx.quadraticCurveTo(u - 32, v - 11, u - 87, v + 12);
      ctx.fill();
    }
    ctx.restore();
  }
}

export function paintBlusters(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement): void {
  const type = room.type;
  if (type === 'bl_tile_hat_hedge' || type === 'bl_tile_hedge_bank') {
    ctx.fillStyle = '#29243b83';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (type === 'bl_tile_boxing_green' || type === 'town' || type === 'bl_tile_barn_floor') {
    ctx.fillStyle = type === 'bl_tile_boxing_green' ? '#94844899' : '#ae704d76';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (Math.abs(room.col - 16) < 4 && Math.abs(room.row - 13) < 4) {
    const x = 16 * dx - room.x, y = 13 * dy - room.y;
    const haze = ctx.createRadialGradient(x, y, 0, x, y, 132);
    haze.addColorStop(0, '#e6fffae8');
    haze.addColorStop(.58, '#72d5d480');
    haze.addColorStop(1, '#48899400');
    ctx.fillStyle = haze;
    ctx.fillRect(-41, -41, 82, 82);
    for (const radius of [66, 73, 117]) {
      ctx.beginPath();
      ctx.ellipse(x, y, radius, radius * .95, 0, 0, 2 * Math.PI);
      ctx.strokeStyle = '#d8fff79c';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  if (type === 'water') {
    for (const n of room.neighbors) {
      if (!n || n.type === 'water') continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      const edge = dy / 2;
      const wash = ctx.createLinearGradient(edge - 14, 0, edge, 0);
      wash.addColorStop(0, '#8db1b900');
      wash.addColorStop(1, '#bcd4d5ac');
      ctx.fillStyle = wash;
      ctx.fillRect(edge - 14, -22, 15, 44);
      ctx.restore();
    }
  }
  wind(ctx, room);
  const cell = atlas.naturalWidth / 4;
  for (const [name, col, row, size] of landmarks) {
    const x = col * dx - room.x, y = row * dy - room.y;
    if (Math.max(Math.abs(x), Math.abs(y)) > size / 2 + HEX_SIZE) continue;
    const index = sprite[name];
    ctx.fillStyle = '#1c162e70';
    ctx.beginPath();
    const base = name === 'ring' || name === 'heather' || name === 'cottage' ? .22 : .32;
    ctx.ellipse(x + 2, y + size * base, size * .33, size * .087, -.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
      x - size / 2, y - size / 2, size, size);
  }
}
