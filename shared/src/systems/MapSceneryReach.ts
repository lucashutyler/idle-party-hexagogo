import { HEX_HEIGHT, HEX_SIZE } from '../hex/HexUtils.js';
import type { OffsetCoord, PixelCoord } from '../hex/HexUtils.js';
import { pixelOf } from '../hex/RoomCells.js';
import type { MapPoint, SceneryRiver, SceneryShadow, ScenerySprite } from './MapSceneryTypes.js';

/** World units of river between one glint, with its reeds, and the next. */
export const RIVER_DETAIL_STEP = HEX_SIZE / 4;
export const REED_HEIGHT = 10;
const RIVER_STEP = HEX_HEIGHT / 2;
const COLUMN_WIDTH = HEX_SIZE * 1.5;

export function riverReach({ bands, texture, banks }: Pick<SceneryRiver, 'bands' | 'texture' | 'banks'>): number {
  return Math.max(texture?.width ?? 0, ...bands.map(([width]) => width)) / 2 + (banks ? REED_HEIGHT : 0);
}

/** How far from its middle a sprite can draw, with its light, ripples, ground and shadow. */
export function spriteReach({ glow, ripples, pad, shadowDy }: Omit<ScenerySprite, 'name'>, shadow: SceneryShadow | undefined, width: number, height = width): number {
  const tall = height / width;
  const oval = (dy: number, rx: number, ry: number) => Math.abs(dy) * tall + Math.max(rx, ry * tall);
  const shares = [
    0.5 * Math.max(1, tall),
    glow ? Math.abs(glow.dy ?? 0) * tall + glow.radius : 0,
    ripples ? oval(ripples.dy, Math.max(...ripples.radii), Math.max(...ripples.radii) * ripples.squash) + ripples.width / 2 / width : 0,
    pad ? oval(pad.dy, pad.rx, pad.ry) : 0,
    shadow ? oval(shadowDy ?? shadow.dy, shadow.rx, shadow.ry) : 0,
  ];
  return width * Math.max(...shares) + Math.abs(shadow?.dx ?? 0);
}

export interface ColumnSpan { col: number; top: number; bottom: number }

/** Per column, the rows where a room would touch the box around two spots, grown by `reach`. */
export function columnsNear(a: PixelCoord, b: PixelCoord, reach: PixelCoord): ColumnSpan[] {
  const padX = reach.x + HEX_SIZE;
  const padY = reach.y + HEX_HEIGHT / 2;
  const columns: ColumnSpan[] = [];
  for (let col = Math.ceil((Math.min(a.x, b.x) - padX) / COLUMN_WIDTH); col * COLUMN_WIDTH <= Math.max(a.x, b.x) + padX; col++) {
    const shift = Math.abs(col % 2) / 2;
    const top = Math.ceil((Math.min(a.y, b.y) - padY) / HEX_HEIGHT - shift);
    const bottom = Math.floor((Math.max(a.y, b.y) + padY) / HEX_HEIGHT - shift);
    columns.push({ col, top, bottom });
  }
  return columns;
}

/** Every place for a room that touches the box around two spots, grown by `reach`. */
export function placesNear(a: PixelCoord, b: PixelCoord, reach: PixelCoord): OffsetCoord[] {
  return columnsNear(a, b, reach).flatMap(({ col, top, bottom }) => Array.from({ length: bottom - top + 1 }, (_, i) => ({ col, row: top + i })));
}

/** The line in steps of half a room or less, with how far along each one is. */
export function riverSteps(line: readonly MapPoint[]): { from: number; point: MapPoint }[] {
  const steps = [{ from: 0, point: line[0] }];
  let from = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const [start, end] = [pixelOf(a), pixelOf(b)];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const count = Math.ceil(length / RIVER_STEP);
    for (let s = 1; s <= count; s++) {
      const share = s / count;
      steps.push({ from: round(from + length * share), point: [round(a[0] + (b[0] - a[0]) * share), round(a[1] + (b[1] - a[1]) * share)] });
    }
    from += length;
  }
  return steps;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
