import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const GRISTLE_ART = '/gristle.webp';
const step = HEX_SIZE * Math.sqrt(3);
const stride = HEX_SIZE * 1.5;
const art = {
  gate: 0, tower: 1, houses: 2, chalet: 3, peak: 4, crags: 5, pines: 6, rocks: 7,
  cave: 8, cart: 9, crystal: 10, winch: 11, scope: 12, marker: 13, peg: 14, goat: 15,
};
type Prop = [keyof typeof art, number, number, number];
type Ctx = CanvasRenderingContext2D;
const landmarks: Prop[] = [
  ['peak', 12.87, 4.42, 134], ['peak', 15.6, 5.05, 156], ['crags', 12.35, 6.13, 87],
  ['crags', 17.52, 7.57, 110], ['peak', 16.47, 8.47, 104], ['rocks', 12.57, 8.44, 63],
  ['rocks', 13.37, 9.66, 71], ['peg', 15.79, 9.67, 49], ['pines', 17.31, 13.69, 79],
  ['crags', 9.93, 11.91, 91], ['pines', 15.74, 10.71, 89], ['peak', 10.31, 14.16, 119],
  ['rocks', 13.27, 13.68, 69], ['goat', 5.03, 12.93, 58], ['pines', 3.51, 14.24, 78],
  ['cave', 2, 16, 74], ['marker', 5, 17.49, 102], ['scope', 4.04, 17.2, 52],
  ['scope', 8.09, 17.76, 57], ['pines', 1.19, 19.96, 91], ['rocks', 6.58, 21.02, 63],
  ['peak', 10.37, 16.15, 93], ['pines', 15.16, 16.64, 79], ['rocks', 18.7, 18.14, 60],
  ['rocks', 16.04, 18.35, 68], ['peg', 18.02, 19.1, 49],
  ['crags', 15.21, 19.58, 72], ['pines', 18.54, 22.67, 68],
  ['peak', 9.33, 22.51, 148], ['crags', 7.34, 22.12, 85],
  ['pines', 3.27, 22.83, 76], ['winch', 8.51, 24.45, 73],
  ['crystal', 13.02, 22.91, 52], ['cart', 12.11, 24.11, 49],
  ['crystal', 15.08, 25.53, 57], ['crystal', 10.39, 27.67, 63],
  ['cart', 14, 28.25, 54], ['crystal', 12.23, 30.61, 57],
  ['crags', 5.82, 23.36, 94], ['pines', 3.36, 25.94, 88],
  ['rocks', 4.34, 26.44, 81], ['pines', 1.31, 28.83, 92],
  ['rocks', 6.62, 28.53, 92], ['pines', 5.64, 29.76, 82], ['rocks', 4.31, 31.61, 69],
  ['goat', 2.44, 30.39, 42], ['crags', 8.51, 31.17, 85],
  ['pines', 17, 29.39, 76], ['rocks', 14.34, 31.66, 56],
  ['rocks', 14.38, 29.39, 55], ['peg', 16.85, 31.49, 53],
  ['crags', 15.78, 33.5, 98], ['pines', 11.15, 34.5, 60],
  ['chalet', .7, 33.53, 73], ['houses', 2.48, 34.02, 110], ['pines', 6.1, 34.3, 77],
  ['chalet', 2.21, 36, 58], ['houses', 4.07, 36.09, 94], ['tower', 5.44, 36.39, 61],
  ['tower', 1.19, 37.62, 78], ['houses', 2.89, 38.26, 81], ['chalet', 4.13, 38.04, 59],
  ['chalet', 6.86, 37.59, 62], ['houses', 5.8, 39.16, 99],
  ['chalet', 2.1, 40.1, 59], ['pines', 4.25, 40.56, 79],
  ['crags', 13.78, 35.52, 79], ['pines', 10.14, 37.15, 60],
  ['rocks', 12.01, 38.09, 69], ['peg', 10.37, 39.59, 52],
  ['tower', 4.01, 42.93, 77], ['rocks', 3.04, 41.61, 52],
  ['pines', 9.04, 40.47, 74], ['tower', 7.76, 41.52, 92],
  ['pines', 6.3, 42.16, 66], ['gate', 6.99, 43.22, 157], ['tower', 8.9, 43.16, 96],
  ['rocks', 7.16, 45.06, 63], ['pines', 2.35, 45.86, 69],
];

export function gristleGround(room: BakeRoom): string {
  return room.type === 'gr_tile_high_pasture' ? room.type : 'gr_tile_scree';
}

function trail(ctx: Ctx, room: BakeRoom, rand: () => number): void {
  const mine = room.type === 'gr_tile_mine_floor';
  const street = room.type === 'gr_tile_cliff_street' || room.type.startsWith('bm_tile_');
  const color = mine ? '#73614f' : street ? '#c39669' : room.type === 'gr_tile_ridge_path' ? '#cfccd0' : '#d6b483';
  const links = room.neighbors.filter(n => n?.traversable);
  for (const [radius, fill] of [[26, '#37291d7c'], [23, mine ? '#4c4036' : '#9a7f60'], [20, color]] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    for (const n of links) {
      if (!n) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      ctx.fillRect(0, -radius, step / 2 + 1, 2 * radius);
      ctx.restore();
    }
  }
  for (const n of room.neighbors) {
    if (!n || n.traversable || mine) continue;
    ctx.save();
    ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
    for (let i = 0; i < 16; i++) {
      const x = 18 + rand() * 13, y = rand() * 34 - 17;
      const size = 1 + rand() * 3.5;
      ctx.fillStyle = '#3f353455';
      ctx.fillRect(x, y, size + 1, size);
      ctx.fillStyle = i % 2 ? '#a48c73' : '#82756b';
      ctx.fillRect(x, y, size, size * .66);
    }
    ctx.restore();
  }
  for (let i = 0; i < 120; i++) {
    const angle = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 32;
    ctx.fillStyle = i % 2 ? '#43321f40' : '#f8e4b74d';
    ctx.beginPath();
    ctx.ellipse(Math.cos(angle) * r, Math.sin(angle) * r, rand() * 3 + 1, rand() + .5, -.33, 0, Math.PI * 2);
    ctx.fill();
  }
  if (mine && room.col === 13 && room.row >= 28) {
    for (let i = -3; i <= 3; i++) {
      ctx.fillStyle = '#443329';
      ctx.fillRect(-13, i * step / 7, 26, 4);
    }
    for (const x of [-9, 8]) {
      ctx.fillStyle = '#ada798';
      ctx.fillRect(x, -step / 2, 2, step);
    }
  }
  if (room.type === 'gr_tile_mine_stair') {
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = '#372920';
      ctx.fillRect(-15, i * 6, 30, 6);
      ctx.fillStyle = '#c3ad8f';
      ctx.fillRect(-15, i * 6, 30, 3);
    }
  }
}

export function paintGristle(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement, rand: () => number): void {
  const type = room.type;
  const mine = type === 'gr_tile_mine_wall' || type === 'gr_tile_mine_floor' || type === 'gr_tile_mine_stair';
  ctx.fillStyle = mine ? '#0b1024dc' : type === 'gr_tile_snow_peak' ? '#d1e6ff91'
    : type === 'gr_tile_granite' ? '#26324796' : type === 'gr_tile_high_pasture' ? '#81843e79' : '#423e4a66';
  ctx.fillRect(-41, -41, 82, 82);
  if (type === 'gr_tile_checkpoint' || type === 'gr_tile_ledge_houses') {
    ctx.fillStyle = '#51312760';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (room.row < 10 || type === 'gr_tile_snow_peak') {
    ctx.fillStyle = '#b7d5ed47';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (room.traversable) trail(ctx, room, rand);
  if (room.row >= 43 && room.row <= 45 && room.col >= 5 && room.col <= 7) {
    ctx.save();
    ctx.translate(5 * stride - room.x, 44.5 * step - room.y);
    ctx.rotate(-.32);
    for (let i = 1; i <= 11; i++) {
      for (let j = -1; j <= 1; j++) {
        ctx.fillStyle = (i + j) % 2 ? '#9c8773' : '#aa9986';
        ctx.fillRect(i * 11 + j * 2, j * 11 - 5, 10, 10);
      }
    }
    ctx.restore();
  }
  if (type === 'gr_tile_mine_wall') {
    for (const n of room.neighbors) {
      if (!n?.traversable) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      ctx.fillStyle = '#342313';
      ctx.fillRect(step / 2 - 7, -20, 7, 40);
      ctx.fillStyle = '#89562d';
      ctx.fillRect(step / 2 - 5, -20, 3, 40);
      ctx.restore();
    }
  }
  const cell = atlas.naturalWidth / 4;
  const draw = (name: keyof typeof art, x: number, y: number, size: number) => {
    const index = art[name];
    if (name === 'crystal' || name === 'cave') {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, size * .72);
      glow.addColorStop(0, name === 'crystal' ? '#29e8fb8a' : '#ed914881');
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.fillRect(x - size, y - size, size * 2, size * 2);
    }
    ctx.fillStyle = '#110d1f6b';
    ctx.beginPath();
    ctx.ellipse(x, y + size * .29, size * .34, size * .1, -.1, 0, 2 * Math.PI);
    ctx.fill();
    ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
      x - size / 2, y - size / 2, size, size);
  };
  if (type === 'gr_tile_survey_peg' && !(room.col === 4 && room.row === 17) && !(room.col === 8 && room.row === 18)) {
    draw('peg', rand() * 10 - 5, -3, 41 + rand() * 10);
  }
  if (type === 'gr_tile_mountain_crossing') draw('peg', 17, -13, 34);
  for (const [name, col, row, size] of landmarks) {
    const x = col * stride - room.x, y = row * step - room.y;
    if (Math.max(Math.abs(x), Math.abs(y)) <= size * .72 + HEX_SIZE) draw(name, x, y, size);
  }
}
