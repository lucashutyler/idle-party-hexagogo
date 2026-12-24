import { MAX_WAYPOINT_COST, ROOM_EDIT_FIELDS, cleanDefendable, cleanInn, cleanRoomEffects, defendableProblems, roomHomePlansProblems, harvestProblems, innProblems, isWaypointCost, roomEffectProblems } from '@idle-party-rpg/shared';
import type {
  DefendableRoom, EncounterTableEntry, HarvestOverride, RoomEffect, RoomEffectsOverride, MapTransitionLink, RoomEntryRequirements, RoomFields, RoomInn, RoomUpdate, RoomWaypoint, StartRoomChange, WorldEdit, WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { WORLD_GATE_SHAPE_ERROR } from './contentChecks.js';

type Raw = Record<string, unknown>;

/**
 * Coerce an untrusted room/transition entry gate from a request body, dropping
 * anything malformed. Returns undefined when nothing survives, so an empty
 * gate is never persisted.
 */
export function normalizeRoomRequirements(raw: unknown): RoomEntryRequirements | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { minLevel?: unknown; requiredItemId?: unknown; requiredQuestIds?: unknown; minGuildLevel?: unknown };
  const out: RoomEntryRequirements = {};
  const minLevel = Number(r.minLevel);
  if (Number.isFinite(minLevel) && minLevel >= 1) out.minLevel = Math.floor(minLevel);
  if (typeof r.requiredItemId === 'string' && r.requiredItemId) out.requiredItemId = r.requiredItemId;
  const questIds = Array.isArray(r.requiredQuestIds)
    ? r.requiredQuestIds.filter((q): q is string => typeof q === 'string' && !!q)
    : [];
  if (questIds.length > 0) out.requiredQuestIds = questIds;
  const minGuildLevel = Number(r.minGuildLevel);
  if (Number.isFinite(minGuildLevel) && minGuildLevel >= 1) out.minGuildLevel = Math.floor(minGuildLevel);
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Map transition links from a request body, without malformed entries; undefined when none are left. */
export function normalizeTransitions(raw: unknown): MapTransitionLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const links = raw
    .filter((t: { mapId?: unknown; tileId?: unknown }) => t && t.mapId && t.tileId)
    .map((t: { mapId: string; tileId: string; entryRequirements?: unknown }) => ({
      mapId: t.mapId,
      tileId: t.tileId,
      entryRequirements: normalizeRoomRequirements(t.entryRequirements),
    }));
  return links.length > 0 ? links : undefined;
}

export const WAYPOINT_SHAPE_ERROR = `waypoint needs a cost: a whole number of gold from 0 to ${MAX_WAYPOINT_COST}.`;

/** A room's waypoint from a request body: undefined for none, null when it is malformed. */
export function normalizeWaypoint(raw: unknown): RoomWaypoint | undefined | null {
  if (raw === undefined || raw === null) return undefined;
  const cost = (raw as { cost?: unknown }).cost;
  return isWaypointCost(cost) ? { cost } : null;
}

/** A room's inn from a request body: undefined for none. */
export function parseInn(raw: unknown): { inn: RoomInn | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { inn: undefined };
  const problems = innProblems(raw);
  return problems.length > 0 ? { error: problems.join(' ') } : { inn: cleanInn(raw as RoomInn) };
}

/** Whether a request body makes the room a world gate: undefined for none. */
export function parseWorldGate(raw: unknown): { worldGate: true | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { worldGate: undefined };
  return raw === true ? { worldGate: true } : { error: WORLD_GATE_SHAPE_ERROR };
}

/** A room's homes from a request body: undefined for none. */
export function parseHomePlanIds(raw: unknown): { homePlanIds: string[] | undefined } | { error: string } {
  if (raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0)) return { homePlanIds: undefined };
  const problems = roomHomePlansProblems(raw);
  return problems.length > 0 ? { error: problems.join(' ') } : { homePlanIds: raw as string[] };
}

/** A room's effects from a request body: undefined for "as its tile type". */
export function parseRoomEffects(raw: unknown): { effects: RoomEffectsOverride | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { effects: undefined };
  if (raw === 'none') return { effects: 'none' };
  const problems = roomEffectProblems(raw);
  if (problems.length > 0) return { error: `Room effects: ${problems.join(' ')}` };
  const effects = cleanRoomEffects(raw as RoomEffect[]);
  return { effects: effects.length > 0 ? effects : undefined };
}

/** A room's harvest node from a request body: undefined for "as its tile type". */
export function parseHarvest(raw: unknown): { harvest: HarvestOverride | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { harvest: undefined };
  if (raw === 'none') return { harvest: 'none' };
  const problems = harvestProblems(raw);
  return problems.length > 0 ? { error: problems.join(' ') } : { harvest: raw as HarvestOverride };
}

/** A room's daily guild battle from a request body: undefined for a room nobody fights over. */
export function parseDefendable(raw: unknown): { defendable: DefendableRoom | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { defendable: undefined };
  const problems = defendableProblems(raw);
  return problems.length > 0 ? { error: problems.join(' ') } : { defendable: cleanDefendable(raw as DefendableRoom) };
}

class BadWorldEdit extends Error {}

function asRecord(raw: unknown, what: string): Raw {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadWorldEdit(`${what} must be an object.`);
  return raw as Raw;
}

function asList(raw: unknown, what: string): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new BadWorldEdit(`${what} must be a list.`);
  return raw;
}

function asId(raw: unknown, what: string): string {
  if (typeof raw !== 'string' || !raw) throw new BadWorldEdit(`${what} is required.`);
  return raw;
}

function asPosition(raw: unknown, what: string): { col: number; row: number } {
  const { col, row } = asRecord(raw, what);
  if (!Number.isInteger(col) || !Number.isInteger(row)) throw new BadWorldEdit(`${what} needs a whole-number col and row.`);
  return { col: col as number, row: row as number };
}

function cleanEncounterTable(raw: unknown): EncounterTableEntry[] | null {
  const entries = asList(raw, 'encounterTable').map(entry => {
    const { encounterId, weight } = asRecord(entry, 'Each encounter entry');
    if (typeof encounterId !== 'string' || !encounterId || typeof weight !== 'number' || !(weight >= 0)) {
      throw new BadWorldEdit('Each encounter entry requires: encounterId, weight');
    }
    return { encounterId, weight };
  });
  return entries.length > 0 ? entries : null;
}

function cleanWaypoint(raw: unknown): RoomWaypoint | null {
  const waypoint = normalizeWaypoint(raw);
  if (waypoint === null) throw new BadWorldEdit(WAYPOINT_SHAPE_ERROR);
  return waypoint ?? null;
}

function cleanRoomInn(raw: unknown): RoomInn | null {
  const parsed = parseInn(raw);
  if ('error' in parsed) throw new BadWorldEdit(parsed.error);
  return parsed.inn ?? null;
}

function cleanWorldGate(raw: unknown): true | null {
  const parsed = parseWorldGate(raw);
  if ('error' in parsed) throw new BadWorldEdit(parsed.error);
  return parsed.worldGate ?? null;
}

function cleanHomePlanIds(raw: unknown): string[] | null {
  const parsed = parseHomePlanIds(raw);
  if ('error' in parsed) throw new BadWorldEdit(parsed.error);
  return parsed.homePlanIds ?? null;
}

function cleanEffects(raw: unknown): RoomEffectsOverride | null {
  const parsed = parseRoomEffects(raw);
  if ('error' in parsed) throw new BadWorldEdit(parsed.error);
  return parsed.effects ?? null;
}

function cleanHarvest(raw: unknown): HarvestOverride | null {
  const parsed = parseHarvest(raw);
  if ('error' in parsed) throw new BadWorldEdit(parsed.error);
  return parsed.harvest ?? null;
}

function cleanGuildBattle(raw: unknown): DefendableRoom | null {
  const parsed = parseDefendable(raw);
  if ('error' in parsed) throw new BadWorldEdit(parsed.error);
  return parsed.defendable ?? null;
}

function cleanFields(raw: Raw): RoomFields {
  const out: Raw = {};
  for (const field of ROOM_EDIT_FIELDS) {
    const value = raw[field];
    if (value === undefined) continue;
    switch (field) {
      case 'encounterTable': out[field] = cleanEncounterTable(value); break;
      case 'entryRequirements': out[field] = normalizeRoomRequirements(value) ?? null; break;
      case 'defendable': out[field] = cleanGuildBattle(value); break;
      case 'effects': out[field] = cleanEffects(value); break;
      case 'harvest': out[field] = cleanHarvest(value); break;
      case 'waypoint': out[field] = cleanWaypoint(value); break;
      case 'inn': out[field] = cleanRoomInn(value); break;
      case 'worldGate': out[field] = cleanWorldGate(value); break;
      case 'homePlanIds': out[field] = cleanHomePlanIds(value); break;
      case 'transitions': out[field] = normalizeTransitions(value) ?? null; break;
      default:
        if (value !== null && typeof value !== 'string') throw new BadWorldEdit(`${field} must be text.`);
        out[field] = value;
    }
  }
  return out as RoomFields;
}

function parseCreate(raw: unknown): WorldTileDefinition {
  const room = asRecord(raw, 'Each new room');
  const fields = Object.entries(cleanFields(room)).filter(([, value]) => value !== null && value !== '');
  if (room.id !== undefined && typeof room.id !== 'string') throw new BadWorldEdit('id must be text.');
  return {
    id: room.id ?? '',
    mapId: asId(room.mapId, 'mapId'),
    ...asPosition(room, 'Each new room'),
    ...Object.fromEntries(fields),
  } as WorldTileDefinition;
}

function parseDelete(raw: unknown): WorldTileDefinition {
  const room = asRecord(raw, 'Each deleted room');
  asId(room.id, 'id');
  return room as unknown as WorldTileDefinition;
}

function parseUpdate(raw: unknown): RoomUpdate {
  const update = asRecord(raw, 'Each update');
  const ids = asList(update.ids, 'ids').map(id => asId(id, 'id'));
  const before = asRecord(update.before, 'before');
  const after = cleanFields(asRecord(update.after, 'after'));
  const fields = Object.keys(after);
  if (ids.length === 0 || fields.length === 0) throw new BadWorldEdit('Each update needs ids and at least one changed field.');
  if (fields.some(field => before[field] === undefined)) throw new BadWorldEdit('before must hold every field that after changes.');
  return { ids, before: before as RoomFields, after };
}

function parseStartRoom(raw: unknown): StartRoomChange {
  const change = asRecord(raw, 'Each start room');
  return { mapId: asId(change.mapId, 'mapId'), before: asPosition(change.before, 'before'), after: asPosition(change.after, 'after') };
}

/** Checks a request body and cleans the values it would write; `before` stays as sent, for comparing. */
export function parseWorldEdit(raw: unknown): { edit: WorldEdit } | { error: string } {
  try {
    const body = asRecord(raw, 'edit');
    return {
      edit: {
        creates: asList(body.creates, 'creates').map(parseCreate),
        deletes: asList(body.deletes, 'deletes').map(parseDelete),
        updates: asList(body.updates, 'updates').map(parseUpdate),
        startRooms: asList(body.startRooms, 'startRooms').map(parseStartRoom),
      },
    };
  } catch (err) {
    if (err instanceof BadWorldEdit) return { error: err.message };
    throw err;
  }
}
