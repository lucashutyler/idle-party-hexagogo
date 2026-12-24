import { zoneMapConflict } from './MapSchema.js';
import type { WorldData, WorldTileDefinition } from './MapSchema.js';

/** Every room field an edit can change. Id and position never change. */
export const ROOM_EDIT_FIELDS = [
  'name', 'type', 'zone', 'encounterTable', 'shopId', 'npcId', 'dungeonId',
  'requiredItemId', 'entryRequirements', 'transitions', 'waypoint', 'inn', 'worldGate', 'homePlanIds', 'effects', 'harvest', 'defendable',
] as const satisfies readonly (keyof WorldTileDefinition)[];

export type RoomEditField = (typeof ROOM_EDIT_FIELDS)[number];

/** A subset of a room's fields; null means the room has no value there. */
export type RoomFields = { [K in RoomEditField]?: WorldTileDefinition[K] | null };

/** The same field change for one or more rooms. `before` and `after` hold the same keys. */
export interface RoomUpdate {
  ids: string[];
  before: RoomFields;
  after: RoomFields;
}

interface RoomPosition { col: number; row: number }

export interface StartRoomChange {
  mapId: string;
  before: RoomPosition;
  after: RoomPosition;
}

/** One undoable change to a draft's world. See docs/architecture/admin-dashboard.md → Room edits and undo. */
export interface WorldEdit {
  /** An empty `id` gets a new one; a given id is kept, so an undone deletion keeps its links. */
  creates?: WorldTileDefinition[];
  /** The rooms as the editor last saw them. */
  deletes?: WorldTileDefinition[];
  updates?: RoomUpdate[];
  startRooms?: StartRoomChange[];
}

export interface WorldEditConflict {
  name: string;
  mapId: string;
  col: number;
  row: number;
  reason: 'changed' | 'missing' | 'occupied';
}

export type WorldEditOutcome =
  | { ok: true; applied: WorldEdit; skipped: number }
  | { ok: false; error: string }
  | { ok: false; conflicts: WorldEditConflict[] };

/** Key order and the ways of writing "nothing" (absent, '', [], {}) don't count as a difference. */
export function canonicalValue(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value)) return value.length > 0 ? value.map(v => canonicalValue(v) ?? null) : undefined;
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, v]) => [key, canonicalValue(v)] as const)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return entries.length > 0 ? entries : undefined;
  }
  return value;
}

export function sameRoomValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalValue(a)) === JSON.stringify(canonicalValue(b));
}

/** The fields that differ between two versions of a room, or null when none do. */
export function diffRoomFields(
  from: Readonly<Partial<WorldTileDefinition>>,
  to: Readonly<Partial<WorldTileDefinition>>,
): { before: RoomFields; after: RoomFields } | null {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const field of ROOM_EDIT_FIELDS) {
    if (sameRoomValue(from[field], to[field])) continue;
    before[field] = from[field] ?? null;
    after[field] = to[field] ?? null;
  }
  return Object.keys(after).length > 0 ? { before: before as RoomFields, after: after as RoomFields } : null;
}

/** A copy of the room with the given fields set, or removed where they hold nothing. */
export function withRoomFields(room: WorldTileDefinition, fields: RoomFields): WorldTileDefinition {
  const next = { ...room } as unknown as Record<string, unknown>;
  for (const field of ROOM_EDIT_FIELDS) {
    const value = fields[field];
    if (value === undefined) continue;
    if (field !== 'name' && canonicalValue(value) === undefined) delete next[field];
    else next[field] = value ?? '';
  }
  return next as unknown as WorldTileDefinition;
}

/** The edit that takes a world back to where it was before `edit`. */
export function invertWorldEdit(edit: WorldEdit): WorldEdit {
  const inverse: WorldEdit = {};
  if (edit.deletes?.length) inverse.creates = edit.deletes;
  if (edit.creates?.length) inverse.deletes = edit.creates;
  if (edit.updates?.length) inverse.updates = edit.updates.map(u => ({ ids: u.ids, before: u.after, after: u.before })).reverse();
  if (edit.startRooms?.length) inverse.startRooms = edit.startRooms.map(s => ({ mapId: s.mapId, before: s.after, after: s.before }));
  return inverse;
}

export function isEmptyWorldEdit(edit: WorldEdit): boolean {
  return !edit.creates?.length && !edit.deletes?.length && !edit.updates?.length && !edit.startRooms?.length;
}

/** Joins updates that make the same change, so a large fill stays small to send and keep. */
export function groupRoomUpdates(updates: readonly RoomUpdate[]): RoomUpdate[] {
  const groups = new Map<string, RoomUpdate>();
  for (const update of updates) {
    const key = JSON.stringify([update.before, update.after]);
    const group = groups.get(key);
    if (group) group.ids.push(...update.ids);
    else groups.set(key, { ...update, ids: [...update.ids] });
  }
  return Array.from(groups.values());
}

const positionKey = (room: { mapId: string; col: number; row: number }): string => `${room.mapId}:${room.col}:${room.row}`;

function conflictFor(
  room: { mapId: string; col: number; row: number; name: string },
  reason: WorldEditConflict['reason'],
): WorldEditConflict {
  return { name: room.name, mapId: room.mapId, col: room.col, row: room.row, reason };
}

/**
 * Applies an edit to `world`, all or nothing. Where the world no longer matches what the edit expected,
 * nothing is applied and the conflicts are returned; `force` overwrites those rooms instead and skips the
 * ones that are gone or whose spot is taken. `applied` is what really changed, so its inverse is exact.
 */
export function applyWorldEdit(
  world: WorldData,
  edit: WorldEdit,
  options: { newId: () => string; force?: boolean },
): WorldEditOutcome {
  const original = new Map(world.tiles.map(t => [t.id, t]));
  const byId = new Map(original);
  const occupied = new Set(world.tiles.map(positionKey));
  const conflicts: WorldEditConflict[] = [];
  const creates: WorldTileDefinition[] = [];
  const deletes: WorldTileDefinition[] = [];
  const updates: RoomUpdate[] = [];
  const startRooms: StartRoomChange[] = [];

  for (const expected of edit.deletes ?? []) {
    const current = byId.get(expected.id);
    if (!current) { conflicts.push(conflictFor(expected, 'missing')); continue; }
    if (diffRoomFields(expected, current)) conflicts.push(conflictFor(current, 'changed'));
    byId.delete(current.id);
    occupied.delete(positionKey(current));
    deletes.push(current);
  }

  for (const { ids, before, after } of edit.updates ?? []) {
    const fields = ROOM_EDIT_FIELDS.filter(f => after[f] !== undefined);
    for (const id of ids) {
      const current = byId.get(id);
      if (!current) {
        conflicts.push({ name: '', mapId: '', col: 0, row: 0, reason: 'missing' });
        continue;
      }
      if (fields.some(f => !sameRoomValue(current[f], before[f]) && !sameRoomValue(current[f], after[f]))) {
        conflicts.push(conflictFor(current, 'changed'));
      }
      const next = withRoomFields(current, after);
      const change = diffRoomFields(current, next);
      if (!change) continue;
      byId.set(id, next);
      updates.push({ ids: [id], ...change });
    }
  }

  for (const input of edit.creates ?? []) {
    if (!world.maps.some(m => m.id === input.mapId)) return { ok: false, error: `Map "${input.mapId}" no longer exists.` };
    const room = { ...input, id: input.id || options.newId() };
    if (occupied.has(positionKey(room)) || byId.has(room.id)) { conflicts.push(conflictFor(room, 'occupied')); continue; }
    byId.set(room.id, room);
    occupied.add(positionKey(room));
    creates.push(room);
  }

  for (const change of edit.startRooms ?? []) {
    const meta = world.maps.find(m => m.id === change.mapId);
    if (!meta) return { ok: false, error: `Map "${change.mapId}" no longer exists.` };
    const isDefault = change.mapId === world.defaultMapId;
    const current = isDefault ? world.startTile : meta.startTile;
    const { after } = change;
    if (isDefault && !occupied.has(positionKey({ mapId: change.mapId, ...after }))) {
      return { ok: false, error: 'There is no room there to start in.' };
    }
    if (current.col === after.col && current.row === after.row) continue;
    if (current.col !== change.before.col || current.row !== change.before.row) {
      conflicts.push({ name: `Start room of ${meta.name}`, mapId: change.mapId, ...current, reason: 'changed' });
    }
    startRooms.push({ mapId: change.mapId, before: { ...current }, after: { ...after } });
  }

  if (conflicts.length > 0 && !options.force) return { ok: false, conflicts };

  const createdIds = new Set(creates.map(t => t.id));
  const kept = world.tiles.flatMap(tile => {
    // A draft can hold two rooms with one id: never drop the second.
    if (original.get(tile.id) !== tile) return [tile];
    const current = createdIds.has(tile.id) ? undefined : byId.get(tile.id);
    return current ? [current] : [];
  });
  const tiles = [...kept, ...creates];
  const error = worldEditProblem(world, tiles, { creates, deletes, updates, startRooms });
  if (error) return { ok: false, error };

  world.tiles = tiles;
  for (const { mapId, after } of startRooms) {
    const meta = world.maps.find(m => m.id === mapId);
    if (meta) meta.startTile = { ...after };
    if (mapId === world.defaultMapId) world.startTile = { ...after };
  }

  const applied: WorldEdit = {};
  if (creates.length > 0) applied.creates = creates;
  if (deletes.length > 0) applied.deletes = deletes;
  if (updates.length > 0) applied.updates = groupRoomUpdates(updates);
  if (startRooms.length > 0) applied.startRooms = startRooms;
  return { ok: true, applied, skipped: conflicts.filter(c => c.reason !== 'changed').length };
}

function worldEditProblem(world: WorldData, tiles: readonly WorldTileDefinition[], edit: Required<WorldEdit>): string | null {
  const byId = new Map(tiles.map(t => [t.id, t]));
  const updatedRooms = edit.updates.flatMap(u => u.ids.map(id => byId.get(id)!));
  const touched = [...edit.creates, ...updatedRooms];
  if (touched.some(t => !t.name?.trim())) return 'A room needs a name.';
  if (touched.some(t => !t.type || !t.zone)) return 'A room needs a type and a zone.';

  if (edit.deletes.length > 0) {
    const start = edit.startRooms.find(s => s.mapId === world.defaultMapId)?.after ?? world.startTile;
    if (!tiles.some(t => t.mapId === world.defaultMapId && t.col === start.col && t.row === start.row)
      && edit.deletes.some(t => t.mapId === world.defaultMapId && t.col === start.col && t.row === start.row)) {
      return 'Cannot delete the start room.';
    }
    const deletedIds = new Set(edit.deletes.map(t => t.id));
    const inbound = tiles.find(t => t.transitions?.some(link => deletedIds.has(link.tileId) && !byId.has(link.tileId)));
    if (inbound) return `A transition in "${inbound.name}" links to this room. Remove it first.`;
  }

  const zoneMapKey = (t: { mapId: string; zone: string }): string => JSON.stringify([t.mapId, t.zone]);
  const known = new Set(world.tiles.map(zoneMapKey));
  for (const room of touched) {
    const key = zoneMapKey(room);
    if (known.has(key)) continue;
    known.add(key);
    const conflict = zoneMapConflict(tiles.filter(t => t.mapId !== room.mapId), room);
    if (conflict) return conflict;
  }
  return null;
}
