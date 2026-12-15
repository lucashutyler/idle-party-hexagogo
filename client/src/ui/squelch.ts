import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const SQUELCH_ART = '/squelch.webp';
const dx = HEX_SIZE * 1.5;
const dy = HEX_SIZE * Math.sqrt(3);
type Ctx = CanvasRenderingContext2D;
const sprite = {
  hut: 0, inn: 1, tower: 2, boat: 3, dredger: 4, willow: 5, hollow: 6, lamp: 7,
  trunks: 8, shelf: 9, cage: 10, crates: 11, reeds: 12, tree: 13, cart: 14, rubble: 15,
};
type Prop = [keyof typeof sprite, number, number, number];

const landscape: Prop[] = [
  ['boat', 10.3, 1.34, 54], ['reeds', 12.8, 1.37, 46], ['lamp', 12.35, 2.27, 37],
  ['tower', 14.23, 3.73, 82], ['inn', 11.79, 4.29, 112], ['hut', 13.22, 4.47, 73],
  ['hut', 9.89, 4.16, 82], ['tower', 9.01, 5.37, 72], ['hut', 10.94, 5.47, 79],
  ['willow', 10.08, 6.25, 84], ['boat', 12.17, 6.08, 57], ['hut', 13.16, 6.55, 62],
  ['inn', 17.16, 4.37, 87], ['tower', 17.02, 6.22, 79], ['reeds', 19.37, 5.43, 45],
  ['lamp', 15.38, 4.16, 39], ['lamp', 12.27, 5.33, 38], ['lamp', 16.35, 6.58, 38],
  ['hut', 16.12, 8.35, 80], ['tower', 14, 8.91, 90], ['boat', 16.18, 9.28, 54],
  ['lamp', 14.64, 7.83, 39], ['lamp', 18.4, 5.19, 37],
  ['willow', 8.69, 7.78, 74], ['hollow', 8, 8.98, 71], ['tree', 7.13, 10.33, 73],
  ['willow', 6.33, 12.05, 98], ['reeds', 8.33, 13.18, 47], ['tree', 9.88, 14.3, 74],
  ['reeds', 5.08, 15.71, 46], ['lamp', 11.95, 8.39, 37], ['lamp', 8.6, 11.63, 39],
  ['tree', 20.83, 5.35, 73], ['cart', 20.19, 6.5, 64], ['tree', 24.04, 6.15, 67],
  ['cart', 22.27, 10.27, 63], ['reeds', 25.26, 10.83, 52],
  ['rubble', 13.8, 10.51, 76], ['rubble', 17.36, 10.55, 91], ['crates', 16.38, 11.35, 48],
  ['lamp', 15.36, 10.08, 43], ['dredger', 12.79, 13.11, 173], ['boat', 13.14, 14.55, 62],
  ['tree', 19.21, 13.32, 91], ['rubble', 16.7, 13.61, 60], ['lamp', 18.25, 12.42, 40],
  ['rubble', 14.07, 15.25, 71], ['crates', 17.26, 15.96, 60], ['lamp', 15.64, 17.61, 40],
  ['rubble', 14.49, 17.4, 88], ['tree', 12.21, 18.91, 93], ['reeds', 15.32, 20.65, 53],
  ['boat', 19.34, 20.27, 59], ['reeds', 21.13, 20.57, 52], ['tree', 16.02, 22.11, 80],
  ['reeds', 12.98, 23.54, 54], ['rubble', 18.54, 22.66, 57], ['reeds', 16.82, 24.01, 49],
];
const lights = [[9, 1.8], [19, 4.8], [7.48, 8.69], [5.38, 14.59], [10.47, 10.21],
  [23.19, 7.9], [14.3, 18.61], [18.42, 22], [11.53, 22.34], [21.1, 21.9]];

function deck(room: BakeRoom): boolean {
  return room.type === 'sq_tile_duckboard' || room.type === 'town' || room.type === 'dungeon'
    || (room.type.startsWith('bm_tile_') && room.col < 29);
}

export function squelchGround(room: BakeRoom): string {
  if (room.col >= 29 || room.type === 'sq_tile_dredge_spoil' || room.type.startsWith('sq_tile_peat_')) return 'sq_tile_mudflat';
  if (room.type === 'sq_tile_reedbed') return room.type;
  return 'water';
}

function planks(ctx: Ctx, length: number, width: number): void {
  ctx.fillStyle = '#301f18';
  ctx.fillRect(0, -width / 2, length, width);
  for (let i = 0; i < length; i += 7) {
    ctx.fillStyle = ['#9c6b42', '#b78554', '#ac794d'][(i / 7) % 3];
    ctx.fillRect(i, 1 - width / 2, 6.4, width - 2);
    ctx.fillStyle = '#ebc584';
    ctx.fillRect(i, 1 - width / 2, 1, width - 2);
    ctx.fillStyle = '#493222';
    for (const edge of [-1, 1]) ctx.fillRect(i + 3, edge * (width / 2 - 4), 1.6, 1.6);
  }
}

function crossing(ctx: Ctx, room: BakeRoom, rand: () => number): void {
  const town = room.type === 'town' || room.type.startsWith('bm_tile_');
  if (deck(room)) {
    for (const n of room.neighbors) {
      if (!n?.traversable) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      planks(ctx, 35, town && n.type === 'town' ? 56 : 26);
      ctx.restore();
    }
    const side = town ? 51 : 28;
    ctx.save();
    ctx.translate(-side / 2, 0);
    planks(ctx, side, side);
    ctx.restore();
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) {
        ctx.fillStyle = '#412c1d';
        ctx.beginPath();
        ctx.arc(x * (side / 2 - 2), y * (side / 2 - 2), 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#dcb67b';
        ctx.fillRect(x * (side / 2 - 2) - 1.6, y * (side / 2 - 2) - 2, 3.2, 3);
      }
    }
    return;
  }
  const peat = room.type === 'sq_tile_peat_cut';
  const links = room.neighbors.filter(n => n?.traversable);
  for (const [radius, color] of [[28, '#554630'], [24, '#896a46'], [20, peat ? '#ab8054' : '#ab926e']] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    for (const n of links) {
      if (!n) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      ctx.fillRect(0, -radius, 36, radius * 2);
      ctx.restore();
    }
  }
  for (let i = 0; i < 110; i++) {
    const angle = rand() * 2 * Math.PI;
    const r = Math.sqrt(rand()) * 31;
    ctx.fillStyle = r > 23 ? '#51492bb0' : i % 2 ? '#65442365' : '#f3db9a62';
    ctx.beginPath();
    ctx.ellipse(Math.cos(angle) * r, Math.sin(angle) * r, 1 + rand() * 4, 1 + rand(), -.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function paintSquelch(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement, rand: () => number): void {
  const storage = room.col >= 29;
  const type = room.type;
  ctx.fillStyle = storage ? '#311d20ab' : type === 'water' ? '#12464c8c'
    : type === 'sq_tile_dredge_spoil' ? '#39302ccc' : type.startsWith('sq_tile_peat_') ? '#492915b8'
    : type === 'sq_tile_reedbed' ? '#26472470' : '#0a302bcd';
  ctx.fillRect(-41, -41, 82, 82);
  if (storage) {
    ctx.fillStyle = '#967049';
    for (let y = -40; y < 41; y += 10) ctx.fillRect(-41, y, 82, 9);
    if (!room.traversable) {
      ctx.fillStyle = '#2f1e1baa';
      ctx.fillRect(-41, -41, 82, 82);
    }
  } else if (room.traversable) crossing(ctx, room, rand);
  else if (type === 'sq_tile_black_water' && rand() < .43) {
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? '#649442' : '#527136';
      ctx.beginPath();
      ctx.ellipse(rand() * 33 - 16, rand() * 26 - 13, 3 + rand() * 4, 3, -.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const cell = atlas.naturalWidth / 4;
  const draw = (name: keyof typeof sprite, x: number, y: number, size: number) => {
    const index = sprite[name];
    ctx.fillStyle = '#110f1880';
    ctx.beginPath();
    ctx.ellipse(x, y + size * .29, size * .36, size * .12, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
      x - size / 2, y - size / 2, size, size);
  };
  if (type === 'sq_tile_mudflat') {
    const edge = room.neighbors.find(n => n && !n.traversable);
    if (edge) draw('reeds', (edge.x - room.x) * .35, (edge.y - room.y) * .35, 19);
  }
  if (type === 'sq_tile_peat_bank') {
    for (let i = 0; i < 10; i++) {
      const x = rand() * 46 - 28, y = rand() * 46 - 23;
      ctx.fillStyle = '#3c2b23';
      ctx.fillRect(x, y, 12, 6);
      ctx.fillStyle = '#765039';
      ctx.fillRect(x, y, 12, 3);
    }
  }
  if (type === 'sq_tile_dredge_spoil' && rand() < .4) draw('rubble', 0, 0, 34);
  if (storage && type === 'sq_tile_stacks') {
    const piles = ['shelf', 'trunks', 'crates', 'cage'] as const;
    draw(piles[(room.col + room.row * 2) % 4], 0, 0, 53 + rand() * 10);
  }
  for (const [name, col, row, size] of landscape) {
    const x = col * dx - room.x, y = row * dy - room.y;
    if (Math.max(Math.abs(x), Math.abs(y)) <= size / 2 + HEX_SIZE) draw(name, x, y, size);
  }
  for (const [col, row] of lights) {
    const x = col * dx - room.x, y = row * dy - room.y;
    if (Math.max(Math.abs(x), Math.abs(y)) > 74) continue;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 33);
    glow.addColorStop(0, '#deffff');
    glow.addColorStop(.15, '#59ffebc0');
    glow.addColorStop(1, '#31eee000');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 33, y - 33, 66, 66);
  }
}
