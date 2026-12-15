import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const ECHO_ART = '/echo-pass.webp';
const dx = HEX_SIZE * 1.5;
const dy = HEX_SIZE * Math.sqrt(3);
const art = {
  registry: 0, kiosk: 1, dungeon: 2, coach: 3, pavilion: 4, tent: 5, wicket: 6, standard: 7,
  cliff: 8, spires: 9, pines: 10, rocks: 11, crystal: 12, arch: 13, bell: 14, papers: 15,
};
type Prop = [keyof typeof art, number, number, number];
type Ctx = CanvasRenderingContext2D;
const pass: Prop[] = [
  ['rocks', 1.26, 5.45, 55], ['standard', 4.42, 6.63, 52],
  ['pines', 2.57, 5.29, 98], ['cliff', 4.42, 4.46, 114], ['spires', 6.24, .97, 103],
  ['registry', 7.72, 4.12, 162], ['papers', 7.07, 5.52, 44], ['standard', 5.23, 5.96, 65],
  ['dungeon', 8, 6.06, 69], ['bell', 9.84, 5.48, 67], ['standard', 9.54, 6.61, 50],
  ['pines', 4, 9.33, 81], ['cliff', 5.76, 9.67, 91], ['rocks', 9.56, 8.81, 74],
  ['spires', 12.44, 5.53, 109], ['pines', 14.65, 4.53, 120], ['rocks', 15.38, 6.34, 64],
  ['cliff', 15.12, 1.42, 77], ['crystal', 20.67, .5, 49], ['crystal', 17.16, 1.48, 48], ['crystal', 19.8, 3.22, 44],
  ['crystal', 22.44, 1.21, 65], ['crystal', 25.19, 2.97, 58], ['bell', 26.38, 1.83, 59],
  ['arch', 21, 3.23, 54], ['cliff', 18.86, 5.28, 105], ['arch', 21, 6.11, 76],
  ['spires', 23.83, 4.89, 104], ['pines', 26.27, 4.67, 113],
  ['tent', 10.36, 9.85, 76], ['pavilion', 10.69, 11.53, 96], ['tent', 11.15, 12.44, 65],
  ['tent', 13.52, 9.78, 75], ['standard', 14.18, 10.29, 58], ['tent', 13.65, 11.74, 83],
  ['standard', 12, 12.92, 64], ['tent', 16.49, 9.76, 71], ['tent', 16.41, 11.09, 76],
  ['tent', 17.14, 12.34, 64], ['pavilion', 19.73, 9.79, 84], ['tent', 19.45, 11.71, 82],
  ['standard', 18.23, 12.91, 58], ['standard', 21, 9.43, 70], ['tent', 21.55, 10.88, 80],
  ['tent', 22, 12.1, 62], ['pavilion', 25.08, 9.58, 95], ['rocks', 26.34, 10.62, 80],
  ['cliff', 28.55, 1.94, 178], ['spires', 30.71, 2.37, 154], ['pines', 32.77, 2.88, 130],
  ['rocks', 28.89, 4.57, 80], ['cliff', 30.7, 5.02, 101], ['pines', 28.5, 9.97, 103],
  ['rocks', 31.16, 8.97, 83], ['cliff', 33.19, 10.16, 125], ['spires', 35.1, 4.26, 140],
  ['pines', 37.51, 4.26, 101], ['standard', 35.88, 5.13, 62], ['coach', 37.05, 6.09, 68],
  ['wicket', 38.11, 8.05, 78], ['pines', 36.36, 10.29, 126], ['rocks', 38.25, 9.33, 68],
];

export function echoGround(room: BakeRoom): string {
  if (room.type === 'water' || room.type === 'ep_tile_hedgewall') return room.type;
  if (room.type === 'ep_tile_levy_tent') return 'gr_tile_high_pasture';
  return 'gr_tile_scree';
}

function road(ctx: Ctx, room: BakeRoom, rand: () => number): void {
  const cave = room.row <= 3 && room.col >= 15;
  const wide = room.type === 'ep_tile_parade_ground' || room.type.startsWith('bm_tile_');
  const width = wide ? 31 : 22;
  const color = cave ? '#76678a' : wide ? '#d4b182' : '#bf956b';
  ctx.save();
  for (const [r, fill] of [[width + 5, '#403134'], [width + 3, '#907158'], [width, color]] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.closePath();
    for (const n of room.neighbors) {
      if (!n?.traversable) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      const edge = (n.type === 'ep_tile_parade_ground' || n.type.startsWith('bm_tile_')) === wide ? r : r + (wide ? -5 : 4);
      ctx.moveTo(0, -r);
      ctx.lineTo(dy / 2 + 1, -edge);
      ctx.lineTo(dy / 2 + 1, edge);
      ctx.lineTo(0, r);
      ctx.closePath();
      ctx.restore();
    }
    ctx.fill();
    if (r === width) ctx.clip();
  }
  if (!cave) {
    ctx.fillStyle = '#533a2f38';
    const spacing = wide ? 13 : 9;
    for (let i = Math.floor((room.y - 41) / spacing); i <= (room.y + 41) / spacing; i++) {
      const y = i * spacing - room.y;
      ctx.fillRect(-41, y, 82, .85);
      for (let j = -3; j <= 3; j++) {
        const x = j * spacing * 2 + (i % 2) * spacing - room.x % (spacing * 2);
        ctx.fillRect(x, y, .85, spacing);
      }
    }
  }
  for (let i = 0; i < 95; i++) {
    const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 33;
    ctx.fillStyle = i % 2 ? '#46333138' : '#fff3ce49';
    ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r, 1 + rand() * 4, 1.6);
  }
  ctx.restore();
}

function ribbon(ctx: Ctx, x1: number, y1: number, x2: number, y2: number): void {
  for (const [x, y] of [[x1, y1], [x2, y2]]) {
    ctx.fillStyle = '#49311f';
    ctx.fillRect(x - 2, y - 16, 5, 27);
    ctx.fillStyle = '#edbc60';
    ctx.fillRect(x - 3, y - 19, 7, 6);
    ctx.fillRect(x - 5, y + 9, 11, 3);
  }
  ctx.beginPath();
  ctx.moveTo(x1, y1 - 12);
  ctx.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 + 8, x2, y2 - 12);
  ctx.strokeStyle = '#821528';
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.strokeStyle = '#f74a48';
  ctx.lineWidth = 4;
  ctx.stroke();
}

export function paintEcho(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement, rand: () => number): void {
  const type = room.type;
  const gallery = room.col >= 15 && room.col <= 27 && room.row <= 3;
  if (type !== 'water') {
    ctx.fillStyle = gallery ? '#201731df' : type === 'ep_tile_levy_tent' ? '#675e3a8c'
      : type === 'ep_tile_hedgewall' ? '#27452270' : '#4846588c';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (gallery && !room.traversable) {
    for (const n of room.neighbors) {
      if (!n?.traversable) continue;
      ctx.save();
      ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
      ctx.fillStyle = '#644c7e77';
      ctx.fillRect(dy / 2 - 8, -20, 8, 40);
      ctx.fillStyle = '#9979b58a';
      ctx.fillRect(dy / 2 - 3, -20, 3, 40);
      ctx.restore();
    }
  }
  if (room.traversable) road(ctx, room, rand);
  if (type === 'ep_tile_queue') {
    for (const side of [-18, 18]) {
      ctx.save();
      for (const y of [-dy / 2, 0]) {
        ctx.beginPath();
        ctx.moveTo(side, y);
        ctx.quadraticCurveTo(side * .7, y + dy / 4, side, y + dy / 2);
        ctx.strokeStyle = '#a41d2e';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = '#683d26';
        ctx.fillRect(side - 2, y, 4, 9);
        ctx.fillStyle = '#edbc60';
        ctx.fillRect(side - 3, y - 3, 6, 6);
      }
      ctx.restore();
    }
  }
  if (type === 'ep_tile_gallery_stair') {
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = '#312440';
      ctx.fillRect(-16, i * 6, 32, 6);
      ctx.fillStyle = '#bd9dd4';
      ctx.fillRect(-16, i * 6, 32, 3);
    }
  }
  if (type === 'ep_tile_red_tape') ribbon(ctx, -23, 0, 23, 0);
  const cell = atlas.naturalWidth / 4;
  const draw = (name: keyof typeof art, x: number, y: number, size: number) => {
    const index = art[name];
    if (name === 'arch' || name === 'crystal') {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, size * .74);
      halo.addColorStop(0, '#c986ffbd');
      halo.addColorStop(1, '#ac76ed00');
      ctx.fillStyle = halo;
      ctx.fillRect(x - size, y - size, size * 2, size * 2);
    }
    ctx.fillStyle = '#25162c73';
    ctx.beginPath();
    ctx.ellipse(x, y + size * .3, size * .36, size * .09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
      x - size / 2, y - size / 2, size, size);
  };
  if (type === 'ep_tile_pass_cliff' && !gallery && rand() < .17) draw('rocks', rand() * 16 - 8, 0, 39);
  if (type === 'ep_tile_form_counter') draw('kiosk', 0, -6, 52);
  for (const [name, col, row, size] of pass) {
    const x = col * dx - room.x, y = row * dy - room.y;
    if (Math.max(Math.abs(x), Math.abs(y)) <= size * .75 + HEX_SIZE) draw(name, x, y, size);
  }
}
