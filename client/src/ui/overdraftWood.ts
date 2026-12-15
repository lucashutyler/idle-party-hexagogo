import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const WOOD_ART = '/overdraft-wood.webp';
const dx = HEX_SIZE * 1.5;
const dy = HEX_SIZE * Math.sqrt(3);
type Ctx = CanvasRenderingContext2D;
const art = {
  vault: 0, hollow: 1, house: 2, crane: 3, oak: 4, amber: 5, snag: 6, stump: 7,
  summit: 8, ridge: 9, cliff: 10, cairn: 11, stag: 12, acorn: 13, dig: 14, fern: 15,
};
type Prop = [keyof typeof art, number, number, number];
const forest: Prop[] = [
  ['oak', 11.52, 1.14, 107], ['house', 13.05, 1.02, 73], ['crane', 15.11, 1.03, 63],
  ['house', 17.17, 1.14, 74], ['oak', 19.44, 1.15, 107], ['crane', 20.92, 2.29, 72],
  ['snag', 9.98, 3.38, 86], ['oak', 11.17, 3.3, 87], ['snag', 14.15, 3.77, 75],
  ['house', 20.75, 3.85, 87], ['hollow', 13, 4.47, 67], ['stump', 10.71, 5.02, 68],
  ['oak', 15.24, 5.02, 102], ['snag', 16.91, 5.43, 88], ['amber', 19.11, 5.68, 115],
  ['snag', 9.67, 7.41, 78], ['stump', 13.49, 7.19, 81], ['snag', 16.04, 7.07, 78],
  ['oak', 18.1, 7.07, 88],
  ['oak', 4, 5.11, 99], ['house', 4.01, 6.44, 83], ['snag', 7.55, 6.34, 74],
  ['stump', 3.17, 7.86, 115], ['vault', 4.65, 8.25, 84], ['crane', 2.02, 8.47, 61],
  ['oak', 1.61, 9.18, 81], ['fern', 2.97, 11.59, 57], ['stump', 5.62, 11.75, 99],
  ['snag', 1.65, 11.8, 75], ['oak', 4.15, 12.64, 122], ['acorn', 5.44, 13.16, 48],
  ['summit', 24.01, 7.45, 157], ['ridge', 26.07, 7.89, 129],
  ['cliff', 21.44, 7.87, 98], ['ridge', 22.81, 8.01, 81], ['summit', 26.06, 9.67, 118],
  ['cairn', 24.39, 9.02, 49], ['cliff', 23.45, 10.71, 111], ['ridge', 24.04, 11.52, 87],
  ['cairn', 20.21, 11.3, 43], ['cliff', 22.48, 12.89, 98],
  ['amber', 15.28, 8.8, 72], ['stag', 17.31, 8.23, 78], ['fern', 18.75, 9.28, 46],
  ['amber', 13.24, 11.5, 69], ['snag', 16.33, 11.86, 72], ['amber', 18.4, 11.62, 87],
  ['fern', 15.98, 13.46, 58], ['stump', 20.07, 13.51, 73],
  ['oak', 10.35, 11.85, 77], ['fern', 8.12, 12.35, 57], ['snag', 10.65, 13.47, 70],
  ['oak', 5.07, 15.63, 109], ['fern', 11.76, 16.22, 71], ['oak', 15.13, 15.92, 112],
  ['crane', 8.73, 16.62, 68], ['stump', 10.07, 18.07, 86], ['fern', 6.27, 18.54, 68],
  ['oak', 14.4, 19.08, 119], ['amber', 8.94, 20.06, 90], ['fern', 11.71, 20.8, 54],
];

export function woodGround(room: BakeRoom): string {
  switch (room.type) {
    case 'mountain': return 'gr_tile_scree';
    case 'ow_tile_rope_bridge': return 'ow_tile_treetops';
    case 'ow_tile_root_bridge': case 'ow_tile_tall_trunk': return 'ow_tile_oak_canopy';
    case 'ow_tile_great_trunk': case 'ow_tile_hollow_floor': case 'ow_tile_vault_door':
    case 'ow_tile_dig_site': case 'dungeon': return 'ow_tile_leaf_litter';
    default: return room.type.startsWith('bm_tile_') ? 'ow_tile_leaf_litter' : room.type;
  }
}

function bridge(ctx: Ctx, room: BakeRoom, roots: boolean): void {
  const links = room.neighbors.filter(n => n?.traversable);
  for (const n of links) {
    if (!n) continue;
    ctx.save();
    ctx.rotate(Math.atan2(n.y - room.y, n.x - room.x));
    ctx.fillStyle = '#21140ecc';
    ctx.fillRect(0, -12, 36, 27);
    if (roots) {
      for (const y of [-10, -5, 0, 5, 10]) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.quadraticCurveTo(16, y + Math.sin(y) * 8, 36, y);
        ctx.strokeStyle = '#765030';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.strokeStyle = '#b89c57';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    } else {
      for (let x = 0; x < 35; x += 7) {
        ctx.fillStyle = x % 2 ? '#b9763e' : '#d09a5e';
        ctx.fillRect(x, -11, 6, 22);
      }
      for (const y of [-12, 12]) {
        ctx.fillStyle = '#452918';
        ctx.fillRect(0, y - 2, 36, 4);
        ctx.fillStyle = '#ffdb92';
        ctx.fillRect(0, y - 1, 36, 1.5);
      }
    }
    ctx.restore();
  }
  if (links.length === 2 && links[0] && links[1]
    && Math.abs(links[0].x + links[1].x - 2 * room.x) < 1
    && Math.abs(links[0].y + links[1].y - 2 * room.y) < 1) return;
  const landing = links.length === 1;
  const radius = landing ? 23 : 16;
  ctx.fillStyle = roots ? '#826037' : '#573419';
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, 2 * Math.PI);
  ctx.fill();
  for (let i = -Math.floor(radius / 6); i <= Math.floor(radius / 6); i++) {
    const half = Math.sqrt(radius * radius - (i * 6) ** 2) - 1;
    ctx.fillStyle = roots ? '#b38c4c' : '#d5a061';
    ctx.fillRect(-half, i * 6 - 2.5, half * 2, 5);
  }
  if (landing) {
    for (const x of [-14, 14]) {
      for (const y of [-14, 14]) {
        ctx.fillStyle = '#432813';
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffdb92';
        ctx.fillRect(x - 2, y - 2, 4, 3);
      }
    }
  }
}

export function paintWood(ctx: Ctx, room: BakeRoom, atlas: HTMLImageElement): void {
  const type = room.type;
  if (type === 'mountain') {
    ctx.fillStyle = '#3a4448a1';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (type === 'ow_tile_great_trunk' || type === 'ow_tile_vault_door') {
    ctx.fillStyle = '#462114bc';
    ctx.fillRect(-41, -41, 82, 82);
    for (let r = 96; r < 280; r += 8) {
      ctx.beginPath();
      ctx.ellipse(4 * dx - room.x, 10 * dy - room.y, r, r * 1.02, 0, 0, 2 * Math.PI);
      ctx.strokeStyle = '#cb885939';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }
  if (type === 'ow_tile_tall_trunk' || type === 'ow_tile_rope_bridge' || type === 'ow_tile_root_bridge') {
    ctx.fillStyle = '#08251eb0';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (type === 'ow_tile_rope_bridge' || type === 'ow_tile_root_bridge') bridge(ctx, room, type === 'ow_tile_root_bridge');
  if (type === 'ow_tile_stag_trail' || type === 'ow_tile_mountain_path') {
    ctx.fillStyle = type === 'ow_tile_stag_trail' ? '#efbf7664' : '#e0ddd58c';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (type === 'ow_tile_stag_trail') {
    ctx.fillStyle = '#754e2b93';
    ctx.save();
    ctx.rotate(Math.sin(room.x + room.y));
    for (const x of [-5, 5]) {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + side * 1.8, x * 1.8, 1.4, 3.6, -.28 * side, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
  const cell = atlas.naturalWidth / 4;
  const draw = (name: keyof typeof art, x: number, y: number, size: number) => {
    const index = art[name];
    ctx.fillStyle = '#18100f63';
    ctx.beginPath();
    ctx.ellipse(x, y + size * .29, size * .36, size * .11, -.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(atlas, index % 4 * cell, Math.floor(index / 4) * cell, cell, cell,
      x - size / 2, y - size / 2, size, size);
  };
  if (type === 'ow_tile_dig_site') {
    const side = (room.col + room.row) % 2 ? -1 : 1;
    ctx.fillStyle = '#50311eaa';
    ctx.beginPath();
    ctx.ellipse(0, 0, 24, 17, .23 * side, 0, 2 * Math.PI);
    ctx.fill();
    draw(room.row % 3 ? 'dig' : 'acorn', side * 6, -3, 43);
  }
  for (const [name, col, row, size] of forest) {
    const x = col * dx - room.x, y = row * dy - room.y;
    if (Math.max(Math.abs(x), Math.abs(y)) <= size / 2 + HEX_SIZE) draw(name, x, y, size);
  }
}
