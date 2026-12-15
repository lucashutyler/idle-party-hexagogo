import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const FURROW_ART = '/long-furrow.webp';
const dx = HEX_SIZE * 1.5;
const dy = HEX_SIZE * Math.sqrt(3);
const sprites = ['mill', 'cottage', 'windmill', 'farm', 'barn', 'stall', 'well', 'hay',
  'straw', 'crow', 'cart', 'cellar', 'elm', 'poplar', 'flowers', 'pier'] as const;
type Prop = [typeof sprites[number], number, number, number];
type Ctx = CanvasRenderingContext2D;

const farms: Prop[] = [
  ['flowers', 5.55, 3, 38], ['poplar', 5.65, 5.55, 87], ['flowers', 5.35, 7.4, 39],
  ['elm', 21.6, 2.69, 101], ['elm', 22.95, 2.81, 91], ['poplar', 21, 3.97, 82],
  ['elm', 23.03, 4.25, 77], ['flowers', 21.26, 4.67, 36],
  ['straw', 20.13, 5.35, 78], ['crow', 23.54, 5.91, 71], ['flowers', 21.35, 5.7, 41],
  ['cart', 20.7, 7.5, 75], ['straw', 24.92, 7.21, 67], ['crow', 21, 8.58, 57],
  ['flowers', 23.5, 8.39, 40], ['flowers', 20.03, 9, 39],
  ['poplar', 15.25, 2.52, 92], ['flowers', 16.87, 3.78, 41], ['flowers', 15.13, 5.81, 40],
  ['poplar', 16.91, 7.92, 92], ['cart', 15.02, 9.22, 56],
  ['hay', 10, 9.25, 92], ['barn', 11.14, 9.96, 90], ['hay', 8.32, 10.18, 63],
  ['farm', 10.18, 10.46, 78], ['well', 10.34, 11.29, 46],
  ['cottage', 5.16, 11.42, 70], ['stall', 6.18, 11.16, 57], ['well', 7.11, 11.48, 39],
  ['windmill', 23.01, 9.83, 115], ['farm', 24.13, 10.23, 77], ['cottage', 23.14, 11.3, 68],
  ['pier', 7, 10.72, 56], ['pier', 25, 13.78, 51],
  ['mill', 8.97, 12.28, 155], ['pier', 10.43, 12.24, 53],
  ['farm', 5.02, 13.54, 82], ['barn', 8.31, 13.53, 88], ['cottage', 7.12, 13.54, 63],
  ['poplar', 9.97, 13.17, 68], ['hay', 6.42, 14.33, 72], ['cart', 7.4, 14.56, 48],
  ['stall', 8.25, 14.31, 55], ['hay', 4.7, 15.25, 91], ['hay', 8.2, 15.17, 61],
  ['cellar', 16, 14.07, 76], ['poplar', 18.45, 14.21, 79],
  ['flowers', 14.7, 15.75, 44], ['flowers', 21.48, 15.48, 48], ['cart', 24, 14.17, 57],
];

function channel(col: number): number {
  return (12.24 + .085 * Math.sin(col * 1.6) + .05 * Math.cos(col * .85)) * dy;
}

function river(ctx: Ctx, room: BakeRoom, water: HTMLImageElement | null): void {
  ctx.beginPath();
  ctx.moveTo(-dx, 12.22 * dy);
  for (let x = 0; x <= 27; x += .25) {
    ctx.lineTo(x * dx, channel(x));
  }
  ctx.moveTo(7 * dx, 0);
  ctx.lineTo(7 * dx, 10.48 * dy);
  ctx.moveTo(12 * dx, 12.24 * dy);
  ctx.quadraticCurveTo(12.1 * dx, 14 * dy, 11.55 * dx, 15.5 * dy);
  ctx.lineTo(12 * dx, 18 * dy);
  ctx.moveTo(25 * dx, 12.25 * dy);
  ctx.lineTo(25 * dx, 13.45 * dy);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [width, color] of [[65, '#706135'], [60, '#a2a145'], [55, '#e6c87e'],
    [50, '#b4d7b1'], [46, '#559b8d'], [35, '#387b79'], [22, '#327276']] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  const waves = water && ctx.createPattern(water, 'repeat');
  if (waves) {
    ctx.save();
    ctx.lineWidth = 46;
    ctx.globalAlpha = .38;
    ctx.strokeStyle = waves;
    ctx.stroke();
    ctx.restore();
  }
  for (let i = room.col * 6 - 6; i <= room.col * 6 + 6; i++) {
    const x = i * dx / 6;
    const y = channel(i / 6);
    if (Math.abs(y - room.y) > 88) continue;
    ctx.fillStyle = '#dbf3d968';
    ctx.fillRect(x, y + Math.sin(i * 52) * 17, 3 + Math.cos(i) * 2, 1);
    if (i % 6 === 0 || i % 5 === 0) continue;
    const bank = y + (i % 3 ? 28 : -28);
    for (let j = -3; j <= 3; j++) {
      ctx.strokeStyle = j % 2 ? '#667432' : '#a7a848';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x + j, bank);
      ctx.lineTo(x + j * 2, bank - 6 - 4 * Math.sin(i + j * 7));
      ctx.stroke();
    }
  }
}

function ford(ctx: Ctx, room: BakeRoom): void {
  if (room.col === 12) ctx.rotate(Math.PI / 2);
  else ctx.translate(0, channel(room.col) - room.y);
  for (let i = -3; i <= 3; i++) {
    const x = Math.sin(i * 2) * 4;
    for (const [offset, color] of [[3, '#234f50'], [1, '#76634a'], [-1, '#eed4a2']] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, i * 9 + offset, 9 + i % 3, 4, .12 * Math.sin(i), 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}

export function paintFurrow(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement, water: HTMLImageElement | null): void {
  if (room.type === 'lf_furrow') {
    ctx.fillStyle = '#673c2299';
    ctx.fillRect(-41, -41, 82, 82);
    for (let x = -24; x <= 24; x += 12) {
      ctx.fillStyle = '#472614ae';
      ctx.fillRect(x, -41, 4, 82);
      for (let y = -32; y <= 32; y += 6) {
        ctx.fillRect(x - 2, y, 3 + Math.cos(x + y), 2);
      }
      ctx.fillStyle = '#e6a75888';
      ctx.fillRect(x + 4, -41, 2, 82);
    }
  }
  ctx.save();
  ctx.translate(-room.x, -room.y);
  if (room.row >= 11 || Math.abs(room.col - 7) <= 1) river(ctx, room, water);
  for (const crossing of [room, ...room.neighbors]) {
    if (crossing?.type !== 'lf_ford') continue;
    ctx.save();
    ctx.translate(crossing.x, crossing.y);
    ford(ctx, crossing);
    ctx.restore();
  }
  const cell = atlas.naturalWidth / 4;
  for (const [name, col, row, size] of farms) {
    const x = col * dx, y = row * dy;
    if (Math.abs(room.x - x) > size / 2 + HEX_SIZE || Math.abs(room.y - y) > size / 2 + HEX_SIZE) continue;
    const index = sprites.indexOf(name);
    ctx.fillStyle = '#30241459';
    ctx.beginPath();
    ctx.ellipse(x, y + size * .32, size * .34, size * .1, -.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
      x - size / 2, y - size / 2, size, size);
  }
  ctx.restore();
}
