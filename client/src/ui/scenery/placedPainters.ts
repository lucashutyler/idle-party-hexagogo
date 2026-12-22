import { HEX_HEIGHT, HEX_SIZE } from '@idle-party-rpg/shared';
import type { MapPoint, SceneryColor, SceneryMark, SceneryRiver, SceneryRope } from '@idle-party-rpg/shared';
import { mod, paintBars, paintBlots, paintRope } from './roomPainters';
import type { Ctx } from './roomPainters';

export interface Spot { x: number; y: number }

/** Part of a river near one room. `from` is how far along the whole river it starts. */
export interface RiverRun { from: number; points: Spot[] }

const DETAIL_STEP = HEX_SIZE * 1.5 / 6;
const REED_HEIGHT = 10;
const POST_REACH = 27;
const GUST_REACH = { x: 110, y: 52 };

export function spotOf([col, row]: MapPoint): Spot {
  return { x: col * 1.5 * HEX_SIZE, y: row * HEX_HEIGHT };
}

function ropeReach({ from, to, bend, strands, posts }: SceneryRope): number {
  const ends = Math.max(...[from, to, bend].map(([x, y]) => Math.hypot(x, y)));
  return ends + Math.max(...strands.map(([width]) => width)) / 2 + (posts ? POST_REACH : 0);
}

/** How far from its point a mark can draw. Null for a kind this client doesn't know. */
export function markReach(mark: SceneryMark): Spot | null {
  const square = (reach: number): Spot => ({ x: reach, y: reach });
  switch (mark.kind) {
    case 'glow': return square(mark.radius);
    case 'rings': {
      const radius = Math.max(...mark.radii);
      return { x: radius + mark.width / 2, y: radius * mark.squash + mark.width / 2 };
    }
    case 'gusts': return GUST_REACH;
    case 'bars': return square(Math.hypot(mark.length, mark.count * mark.step + mark.width) / 2 + Math.hypot(...(mark.offset ?? [0, 0])));
    case 'blots': return square(Math.max(...mark.items.map(([x, y, rx, ry]) => Math.hypot(x, y) + Math.max(rx, ry))));
    case 'rope': return square(ropeReach(mark));
    default: return null;
  }
}

export function riverReach({ bands, texture, banks }: SceneryRiver): number {
  return Math.max(texture?.width ?? 0, ...bands.map(([width]) => width)) / 2 + (banks ? REED_HEIGHT : 0);
}

function paintGlow(ctx: Ctx, { x, y }: Spot, radius: number, stops: readonly [number, SceneryColor][]): void {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [offset, color] of stops) glow.addColorStop(offset, color);
  ctx.fillStyle = glow;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** Three streaks, turned and stretched by where they are. */
function paintGusts(ctx: Ctx, at: MapPoint, [outer, middle]: [SceneryColor, SceneryColor]): void {
  const [col, row] = at;
  const { x, y } = spotOf(at);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(0.22 * Math.cos(row * 3));
  ctx.scale(0.76 + 0.24 * Math.cos(col), 0.6 + 0.42 * Math.sin(row * 2));
  ctx.globalAlpha = 0.75 + 0.25 * Math.sin(col);
  [0, 7, 13].forEach((v, i) => {
    const u = v * 2;
    ctx.fillStyle = i === 1 ? middle : outer;
    ctx.beginPath();
    ctx.moveTo(u - 87, v + 12);
    ctx.quadraticCurveTo(u - 32, v - 14, u + 4, v - 4);
    ctx.quadraticCurveTo(u + 34, v + 2, u + 75, v - 21);
    ctx.quadraticCurveTo(u + 37, v + 6, u + 4, v - 2);
    ctx.quadraticCurveTo(u - 32, v - 11, u - 87, v + 12);
    ctx.fill();
  });
  ctx.restore();
}

/** Draws a mark at its points, with the context lined up with the whole map. */
export function paintMark(ctx: Ctx, mark: SceneryMark, points: readonly MapPoint[]): void {
  for (const point of points) {
    const spot = spotOf(point);
    if (mark.kind === 'glow') {
      paintGlow(ctx, spot, mark.radius, mark.stops);
    } else if (mark.kind === 'gusts') {
      paintGusts(ctx, point, mark.colors);
    } else if (mark.kind === 'rings') {
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = mark.width;
      for (const radius of mark.radii) {
        ctx.beginPath();
        ctx.ellipse(spot.x, spot.y, radius, radius * mark.squash, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      ctx.save();
      ctx.translate(spot.x, spot.y);
      if (mark.kind === 'bars') {
        paintBars(ctx, mark);
      } else {
        if (mark.angle) ctx.rotate(mark.angle);
        if (mark.kind === 'blots') paintBlots(ctx, mark.items, mark.color);
        else paintRope(ctx, mark);
      }
      ctx.restore();
    }
  }
}

/** Glints and reeds hang on the distance along the whole river, so they stay put as more of it is found. */
function paintBanks(ctx: Ctx, runs: readonly RiverRun[], half: number, { glint, reeds }: NonNullable<SceneryRiver['banks']>): void {
  for (const { from, points } of runs) {
    let start = from;
    for (let p = 1; p < points.length; p++) {
      const [a, b] = [points[p - 1], points[p]];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length === 0) continue;
      const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      for (let i = Math.ceil(start / DETAIL_STEP); i * DETAIL_STEP < start + length; i++) {
        const passed = i * DETAIL_STEP - start;
        const beside = (offset: number): Spot => ({ x: a.x + along.x * passed - along.y * offset, y: a.y + along.y * passed + along.x * offset });
        const shine = beside(Math.sin(i * 52) * half * 0.52);
        ctx.fillStyle = glint;
        ctx.fillRect(shine.x, shine.y, 3 + Math.cos(i) * 2, 1);
        if (i % 6 === 0 || i % 5 === 0) continue;
        paintReeds(ctx, beside(i % 3 ? half * 0.86 : -half * 0.86), i, reeds);
      }
      start += length;
    }
  }
}

function paintReeds(ctx: Ctx, { x, y }: Spot, seed: number, [dark, light]: [SceneryColor, SceneryColor]): void {
  ctx.lineWidth = 1.6;
  for (let j = -3; j <= 3; j++) {
    ctx.strokeStyle = mod(j, 2) ? dark : light;
    ctx.beginPath();
    ctx.moveTo(x + j, y);
    ctx.lineTo(x + j * 2, y - 6 - 4 * Math.sin(seed + j * 7));
    ctx.stroke();
  }
}

/** All runs are one line per band, so that courses join without a seam. */
export function paintRiver(ctx: Ctx, { bands, texture, banks }: SceneryRiver, runs: readonly RiverRun[], picture: HTMLImageElement | null): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const { points } of runs) {
    points.forEach(({ x, y }, i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  }
  for (const [width, color] of bands) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  const pattern = texture && picture ? ctx.createPattern(picture, 'repeat') : null;
  if (texture && pattern) {
    ctx.save();
    ctx.lineWidth = texture.width;
    ctx.globalAlpha = texture.alpha;
    ctx.strokeStyle = pattern;
    ctx.stroke();
    ctx.restore();
  }
  if (banks) paintBanks(ctx, runs, Math.max(...bands.map(([width]) => width)) / 2, banks);
}
