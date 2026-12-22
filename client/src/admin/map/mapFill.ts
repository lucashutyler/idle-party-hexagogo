import { cubeDistance, cubeRound, cubeToOffset, diffRoomFields, getNeighbors, groupRoomUpdates, offsetToCube, withRoomFields } from '@idle-party-rpg/shared';
import type { EncounterTableEntry, OffsetCoord, RoomFields, RoomUpdate, WorldEdit, WorldTileDefinition } from '@idle-party-rpg/shared';

export type RoomsByCell = ReadonlyMap<string, WorldTileDefinition>;

/** What Apply writes. Null, or 'keep', leaves that part of each room alone. */
export interface RoomBrush {
  type: string | null;
  zone: string | null;
  encounters: 'keep' | 'zone' | 'own';
  encounterTable: EncounterTableEntry[];
}

export interface BrushPlan {
  edit: WorldEdit;
  changed: number;
  added: number;
  /** Why the plan can't be applied, if it can't. */
  problem: string | null;
}

export const NEW_ROOM_NAME = 'New Room';
export const MAX_NEW_ROOMS = 500;
const MAX_FILL_CELLS = 5000;

export const cellKey = (cell: OffsetCoord): string => `${cell.col},${cell.row}`;

export function parseCellKey(key: string): OffsetCoord {
  const [col, row] = key.split(',').map(Number);
  return { col, row };
}

/** Cells between two corners. With `addEmpty`, spots without a room too; null when that is too many. */
export function cellsInRect(rooms: RoomsByCell, a: OffsetCoord, b: OffsetCoord, addEmpty: boolean): string[] | null {
  const minCol = Math.min(a.col, b.col);
  const maxCol = Math.max(a.col, b.col);
  const minRow = Math.min(a.row, b.row);
  const maxRow = Math.max(a.row, b.row);
  if (!addEmpty) {
    return Array.from(rooms.values())
      .filter(r => r.col >= minCol && r.col <= maxCol && r.row >= minRow && r.row <= maxRow)
      .map(cellKey);
  }
  if ((maxCol - minCol + 1) * (maxRow - minRow + 1) > MAX_FILL_CELLS) return null;
  const cells: string[] = [];
  for (let col = minCol; col <= maxCol; col++) {
    for (let row = minRow; row <= maxRow; row++) cells.push(cellKey({ col, row }));
  }
  return cells;
}

/** Every room of the clicked room's zone that can be reached from it without leaving the zone. */
export function floodZone(rooms: RoomsByCell, start: OffsetCoord): string[] {
  const first = rooms.get(cellKey(start));
  if (!first) return [];
  const seen = new Set([cellKey(start)]);
  const queue: OffsetCoord[] = [start];
  for (let cell = queue.pop(); cell; cell = queue.pop()) {
    for (const neighbor of getNeighbors(offsetToCube(cell))) {
      const next = cubeToOffset(neighbor);
      const key = cellKey(next);
      if (seen.has(key) || rooms.get(key)?.zone !== first.zone) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  return Array.from(seen);
}

/** The cells a stroke passes over between two pointer positions, both ends included. */
export function cellsOnLine(from: OffsetCoord, to: OffsetCoord): string[] {
  const a = offsetToCube(from);
  const b = offsetToCube(to);
  const steps = cubeDistance(a, b);
  const cells: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    cells.push(cellKey(cubeToOffset(cubeRound({
      q: a.q + (b.q - a.q) * t + 1e-6,
      r: a.r + (b.r - a.r) * t + 1e-6,
      s: a.s + (b.s - a.s) * t - 2e-6,
    }))));
  }
  return cells;
}

function brushFields(brush: RoomBrush): RoomFields {
  const fields: RoomFields = {};
  if (brush.type) fields.type = brush.type;
  if (brush.zone) fields.zone = brush.zone;
  if (brush.encounters === 'zone') fields.encounterTable = null;
  if (brush.encounters === 'own' && brush.encounterTable.length > 0) fields.encounterTable = brush.encounterTable;
  return fields;
}

/** The one edit that paints the marked cells: only the brush's own fields, only on rooms they change. */
export function planBrush(rooms: RoomsByCell, marked: Iterable<string>, brush: RoomBrush, mapId: string): BrushPlan {
  const fields = brushFields(brush);
  const updates: RoomUpdate[] = [];
  const creates: WorldTileDefinition[] = [];
  for (const key of marked) {
    const room = rooms.get(key);
    if (!room) {
      const { col, row } = parseCellKey(key);
      const blank: WorldTileDefinition = { id: '', mapId, col, row, type: '', zone: '', name: NEW_ROOM_NAME };
      creates.push(withRoomFields(blank, fields));
      continue;
    }
    const change = diffRoomFields(room, withRoomFields(room, fields));
    if (change) updates.push({ ids: [room.id], ...change });
  }

  const edit: WorldEdit = {};
  if (updates.length > 0) edit.updates = groupRoomUpdates(updates);
  if (creates.length > 0) edit.creates = creates;
  let problem: string | null = null;
  if (creates.length > 0 && (!brush.type || !brush.zone)) problem = 'New rooms need a type and a zone.';
  else if (creates.length > MAX_NEW_ROOMS) problem = `At most ${MAX_NEW_ROOMS} new rooms at once.`;
  return { edit, changed: updates.length, added: creates.length, problem };
}
