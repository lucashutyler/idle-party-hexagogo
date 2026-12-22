import { HEX_HEIGHT, HEX_SIZE, cubeToOffset, getNeighbors, offsetToCube, pixelToCube } from './HexUtils.js';
import type { CubeCoord, OffsetCoord, PixelCoord } from './HexUtils.js';
import type { MapPoint } from '../systems/MapSceneryTypes.js';

/** Index of each room by its place. */
export type CellIndex = ReadonlyMap<string, number>;

const cellKey = ({ col, row }: OffsetCoord) => `${col},${row}`;

export function cellIndex(rooms: readonly OffsetCoord[]): CellIndex {
  return new Map(rooms.map((room, i) => [cellKey(room), i]));
}

export function roomAt(cells: CellIndex, col: number, row: number): number | undefined {
  return cells.get(cellKey({ col, row }));
}

export function pixelOf([col, row]: MapPoint): PixelCoord {
  return { x: col * 1.5 * HEX_SIZE, y: row * HEX_HEIGHT };
}

/** The room a map position is in, or when no room is there, the closest one next to it. */
export function nearestRoom(cells: CellIndex, point: MapPoint): number | undefined {
  const at = pixelOf(point);
  const cell = pixelToCube(at);
  const inside = cells.get(cellKey(cubeToOffset(cell)));
  if (inside !== undefined) return inside;
  let nearest: number | undefined;
  let shortest = Infinity;
  for (const neighbor of getNeighbors(cell)) {
    const room = cells.get(cellKey(cubeToOffset(neighbor)));
    const distance = distanceToCell(at, neighbor);
    if (room === undefined || distance >= shortest) continue;
    nearest = room;
    shortest = distance;
  }
  return nearest;
}

export function neighborsOf(cells: CellIndex, room: OffsetCoord): number[] {
  return getNeighbors(offsetToCube(room)).flatMap(cell => cells.get(cellKey(cubeToOffset(cell))) ?? []);
}

function distanceToCell({ x, y }: PixelCoord, cell: CubeCoord): number {
  return Math.hypot(x - HEX_SIZE * 1.5 * cell.q, y - HEX_HEIGHT * (cell.q / 2 + cell.r));
}
