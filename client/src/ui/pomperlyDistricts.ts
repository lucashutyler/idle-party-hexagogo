import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

export const DISTRICTS = '/pomperly-districts.webp';
const step = HEX_SIZE * Math.sqrt(3);
const stride = HEX_SIZE * 1.5;
const art = {
  ship: 0, boat: 1, pier: 2, crates: 3, warehouse: 4, palace: 5, fountain: 6, garden: 7,
  crypt: 8, tomb: 9, throne: 10, ruins: 11, outlet: 12, grate: 13, lamp: 14, coffin: 15,
};
type Prop = [keyof typeof art, number, number, number, number?];
type Ctx = CanvasRenderingContext2D;

// Art direction for this map only. Positions are continuous columns and
// rows in world space (an odd column's room centre is at row + 0.5).
const harbor: Prop[] = [
  ['pier', 11.55, 23.15, 84, 126], ['pier', 16.2, 22.9, 90, 141],
  ['pier', 22, 20.4, 83, 138], ['pier', 27, 20.7, 63, 99],
  ['warehouse', 11.35, 21.45, 100, 84], ['warehouse', 16.7, 20.92, 108, 90],
  ['crates', 12.15, 22.26, 36], ['crates', 16.45, 22.12, 31], ['crates', 22.4, 19.65, 32],
  ['boat', 10.35, 23.86, 71], ['ship', 14.1, 23.95, 153, 139],
  ['ship', 20.25, 21.12, 129, 120], ['boat', 26.2, 21.52, 68],
  ['lamp', 11.33, 22.24, 28], ['lamp', 15.91, 21.95, 29], ['lamp', 21.72, 19.6, 30],
];
const city: Prop[] = [
  ['palace', 14, 8.92, 193, 166], ['garden', 12.04, 9.1, 61], ['garden', 15.96, 9.1, 61],
  ['garden', 13.1, 10.47, 53], ['garden', 14.9, 10.47, 53],
  ['fountain', 11.6, 11.36, 49], ['fountain', 17.15, 11.16, 46],
  ['garden', 12, 16.87, 101, 86], ['fountain', 12, 16.84, 42],
  ['garden', 16.4, 16.56, 104, 92], ['garden', 16.4, 17.95, 104, 86],
  ['fountain', 16.4, 17.23, 58], ['garden', 19.46, 17.56, 94, 90],
  ['garden', 19, 15.55, 131, 58],
];
for (const row of [11.1, 14, 16.2, 19.9]) {
  for (const col of [13.65, 14.35]) city.push(['lamp', col, row, 28]);
}

const depths: Prop[] = [
  ['crypt', 7, 33.34, 84], ['coffin', 10, 32, 44], ['coffin', 9, 34.5, 43],
  ['ruins', 11, 33.5, 42], ['ruins', 12, 34, 41],
  ['outlet', 19, 34.15, 53], ['outlet', 28, 32.66, 47],
  ['ruins', 27.1, 37.96, 72], ['ruins', 28.87, 38.48, 61], ['coffin', 28, 39, 42],
  ['tomb', 34, 33.93, 72], ['throne', 35.94, 34, 57],
  ['ruins', 35.1, 34.82, 27],
  ['lamp', 35.45, 34.04, 24], ['lamp', 35.48, 34.67, 24],
];
for (const coords of [[13, 33.4], [17, 32.85], [22, 32.35], [25, 32.9], [28, 36.62]]) {
  depths.push(['lamp', coords[0], coords[1], 31]);
}

export function replacesScene(room: BakeRoom): boolean {
  return room.type === 'pm_tile_lilac_roof' || room.type === 'pm_tile_plinth'
    || room.type === 'pm_tile_market_garden' || room.type === 'pm_tile_gilded_seat'
    || room.type === 'pm_tile_manhole' || room.type === 'pm_tile_crypt_wall'
    || room.type === 'pm_tile_drain_wall' || room.type === 'dungeon'
    || (room.type === 'pm_tile_slate_roof' && ((room.col === 11 && room.row === 21)
      || (room.col === 17 && room.row === 20)));
}

function glow(ctx: Ctx, x: number, y: number, radius: number, color: string): void {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

// Each hex samples the same scene. A partial art update can repaint one
// hex without invalidating its neighbors or drawing over custom room art.
export function paintDistrict(ctx: Ctx, room: BakeRoom, sheet: HTMLImageElement): void {
  const below = room.row >= 30;
  if (room.type === 'pm_tile_harbor_water') {
    room.neighbors.forEach((neighbor, d) => {
      if (!neighbor || neighbor.type === 'water' || neighbor.type === room.type) return;
      ctx.save();
      ctx.rotate((1 - 2 * d) * Math.PI / 6);
      const edge = step / 2;
      ctx.fillStyle = '#183c46a8';
      ctx.fillRect(edge - 10, -22, 10, 44);
      for (let i = -20; i < 20; i += 8) {
        ctx.fillStyle = '#70594a';
        ctx.fillRect(edge - 5, i, 6, 7.8);
        ctx.fillStyle = '#ceac7e';
        ctx.fillRect(edge - 2, i, 3, 7.5);
      }
      ctx.restore();
    });
  }
  if (below) {
    ctx.fillStyle = room.type === 'pm_tile_sluice_water' ? '#263e21b0' : '#0c182683';
    ctx.fillRect(-41, -41, 82, 82);
  }
  if (room.type === 'pm_tile_lilac_roof') {
    ctx.fillStyle = '#643b6666';
    ctx.fillRect(-41, -41, 82, 82);
  }
  ctx.save();
  ctx.translate(-room.x, -room.y);
  if (!below && room.col === 14 && room.row === 10) {
    ctx.fillStyle = '#cb974c';
    ctx.fillRect(14 * stride - 10, 9.6 * step, 20, step);
    ctx.fillStyle = '#983754';
    ctx.fillRect(14 * stride - 8, 9.6 * step, 16, step);
  }
  if (below && room.col >= 33) {
    // The second entrance and dais are offset by half a row.
    const runner = new Path2D();
    runner.moveTo(34 * stride, 34 * step);
    runner.quadraticCurveTo(35 * stride, 34.85 * step, 36 * stride, 34 * step);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#cb974c';
    ctx.lineWidth = 21;
    ctx.stroke(runner);
    ctx.strokeStyle = '#862238';
    ctx.lineWidth = 17;
    ctx.stroke(runner);
  }
  const paint = ([name, col, row, w, h = w]: Prop) => {
    const x = col * stride, y = row * step;
    if (Math.abs(x - room.x) > w / 2 + 64 || Math.abs(y - room.y) > h / 2 + 64) return;
    const index = art[name], size = sheet.naturalWidth / 4;
    if (name === 'lamp') glow(ctx, x, y - 6, 31, '#ffb549ac');
    if (name === 'crypt') glow(ctx, x, y, 72, '#1df7deaa');
    if (name === 'tomb') glow(ctx, x, y, 62, '#ff482899');
    if (name === 'ship' || name === 'boat' || name === 'outlet') {
      ctx.strokeStyle = '#bbeae894';
      ctx.lineWidth = 1;
      for (const k of [.36, .43]) {
        ctx.beginPath();
        ctx.ellipse(x, y + .28 * h, w * k, h * k * .39, name === 'outlet' ? 0 : -.38, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#120f1b65';
    ctx.beginPath();
    ctx.ellipse(x, y + .29 * h, w * .43, h * .15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(sheet, (index % 4) * size + 2, Math.floor(index / 4) * size + 2,
      size - 4, size - 4, x - w / 2, y - h / 2, w, h);
  };
  if (below) depths.forEach(paint);
  else {
    if (room.row <= 21) city.forEach(paint);
    if (room.row >= 18) harbor.forEach(paint);
  }
  if (room.type === 'pm_tile_manhole') {
    paint(['grate', room.col, room.row + (room.col & 1) / 2, 30]);
  }
  ctx.restore();
}
