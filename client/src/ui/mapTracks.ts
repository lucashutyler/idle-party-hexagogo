import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';

interface Track {
  ground: string;
  shoulder: string;
  surface: string;
  width: number;
  ruts?: boolean;
  prints?: boolean;
}

// Only continuous surfaces. A bridge, ferry or landmark has its own authored silhouette.
const tracks = new Map<string, Track>([
  ['bl_tile_chalk_track', { ground: 'bl_tile_moor_grass', shoulder: '#948579', surface: '#d6c8b3', width: 15 }],
  ['lf_lane', { ground: 'plains', shoulder: '#986437', surface: '#dba368', width: 19, ruts: true }],
  ['lw_tile_road', { ground: 'plains', shoulder: '#844427', surface: '#c58149', width: 21, ruts: true }],
  ['sm_tile_caravan_road', { ground: 'sm_tile_dune', shoulder: '#b47e4d', surface: '#f7dab0', width: 19, ruts: true }],
  ['sm_tile_dune_track', { ground: 'sm_tile_dune', shoulder: '#af7037', surface: '#ffd999', width: 10, prints: true }],
  ['wo_tile_snow_track', { ground: 'wo_tile_snowdrift', shoulder: '#e6f5ff', surface: '#8baacb', width: 20 }],
]);

export function trackFor(type: string): Track | undefined {
  return tracks.get(type);
}

// Opposite directions differ by three in shared getNeighbors order.
// Keep both ends in sync. Drop a shortcut only while its two-hop alternative
// still exists, preferring straight runs over small triangular loops.
export function trackMasks(rooms: BakeRoom[]): Map<BakeRoom, number> {
  const masks = new Map<BakeRoom, number>();
  const edges: { from: BakeRoom; to: BakeRoom; dir: number; score: number }[] = [];
  for (const room of rooms) {
    if (room.type !== 'town' && !tracks.has(room.type)) continue;
    let mask = 0;
    room.neighbors.forEach((other, dir) => {
      if (other?.type !== room.type) return;
      mask |= 1 << dir;
      if (dir >= 3) return;
      const score = Number(room.neighbors[dir + 3]?.type === room.type)
        + Number(other.neighbors[dir]?.type === room.type);
      edges.push({ from: room, to: other, dir, score });
    });
    if (mask || room.type !== 'town') masks.set(room, mask);
  }
  edges.sort((a, b) => a.score - b.score || a.from.row - b.from.row || a.from.col - b.from.col || a.dir - b.dir);
  for (const { from, to, dir, score } of edges) {
    const a = masks.get(from)!;
    const b = masks.get(to)!;
    if (score === 2) continue;
    if (((a & (1 << (dir + 1))) && (b & (1 << (dir + 2))))
      || ((a & (1 << ((dir + 5) % 6))) && (b & (1 << ((dir + 4) % 6))))) {
      masks.set(from, a & ~(1 << dir));
      masks.set(to, b & ~(1 << (dir + 3)));
    }
  }
  return masks;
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

/** In world units, inside the sprite's hex clip. Each arm meets the adjacent
 * sprite at the same edge midpoint, perpendicular to the shared edge. */
export function paintTrack(ctx: CanvasRenderingContext2D, track: Track, mask: number, rand: () => number): void {
  const length = HEX_SIZE * Math.sqrt(3) / 2 + 1;
  const arms: number[] = [];
  for (let d = 0; d < 6; d++) if (mask & (1 << d)) arms.push(Math.PI * (1 - d * 2) / 6);
  const path = new Path2D();
  // Split a quadratic bend at its midpoint. The tangent at either
  // border stays radial, even if the next tile bends the other way.
  const points = arms.map(angle => ({ x: length * Math.cos(angle), y: length * Math.sin(angle) }));
  const bend = points.length === 2;
  const endX = bend ? (points[0].x + points[1].x) / 4 : 0;
  const endY = bend ? (points[0].y + points[1].y) / 4 : 0;
  for (const { x, y } of points) {
    path.moveTo(x, y);
    path.quadraticCurveTo(x / 2, y / 2, endX, endY);
  }
  // A single isolated track reads as a clearing rather than a false exit.
  if (!arms.length) { path.moveTo(-5, 1); path.lineTo(5, -1); }
  ctx.lineCap = 'round';
  const stroke = (width: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
  };
  const w = track.width;
  stroke(w + 8, track.shoulder + '40');
  stroke(w + 4, track.shoulder + '80');
  stroke(w + 1, track.surface + '88');
  stroke(w - 2, track.surface + 'c0');
  stroke(w - 5, track.surface);
  if (track.ruts) {
    stroke(w * .65, track.shoulder + 'aa');
    stroke(w * .43, track.surface);
  }
  const samples = points.length ? points : [{ x: 5, y: 0 }];
  for (const { x, y } of samples) {
    // Sample the same curves as the stroke for gravel and footprints.
    const place = (t: number, offset: number) => {
      const dx = x - 2 * t * endX, dy = y - 2 * t * endY;
      const k = offset / Math.hypot(dx, dy);
      return {
        x: x * (1 - t) + t * t * endX - dy * k,
        y: y * (1 - t) + t * t * endY + dx * k,
        angle: Math.atan2(dy, dx),
      };
    };
    for (let i = 0; i < 155; i++) {
      const t = rand();
      const p = place(t, (rand() - .5) * (w + 8));
      ctx.fillStyle = i % 2 ? '#fffcf092' : '#483c3755';
      ctx.fillRect(p.x, p.y, .4 + rand() * 2, .4 + rand() * 1.3);
    }
    if (track.prints) {
      ctx.fillStyle = track.shoulder;
      for (let i = 0; i < 4; i++) {
        const p = place((i + .5) / 4, i % 2 ? 1.7 : -1.7);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, 2.4, 1.2, p.angle, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
