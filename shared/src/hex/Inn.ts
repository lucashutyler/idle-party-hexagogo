import type { WorldTileDefinition } from './MapSchema.js';

/** Makes a room an inn. `open` is required: an edit would read an empty object as no inn. */
export interface RoomInn {
  open: true;
  /** Absent: the inn goes by the room's own name. */
  name?: string;
}

export const MAX_INN_NAME = 40;

const TOWN_ROOM_TYPE = 'town';
const INN_FIELDS: readonly string[] = ['open', 'name'] satisfies (keyof RoomInn)[];

/** What is wrong with a room's `inn`, worded to follow the room's name. Empty when it can be saved. */
export function innProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['inn must be an object.'];
  const { open, name } = raw as Record<string, unknown>;
  const problems = Object.keys(raw).filter(key => !INN_FIELDS.includes(key)).map(key => `inn has an unknown field '${key}'.`);
  if (open !== true) problems.push('inn.open must be true; leave inn out for a room that is none.');
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_INN_NAME)) {
    problems.push(`inn.name must be 1 to ${MAX_INN_NAME} characters; leave it out to use the room's name.`);
  }
  return problems;
}

/** The saved form of a value `innProblems` accepts. */
export function cleanInn({ name }: RoomInn): RoomInn {
  return name === undefined ? { open: true } : { open: true, name: name.trim() };
}

/** The room's inn, or undefined when it has none or a malformed one. */
export function innOf(room: Pick<WorldTileDefinition, 'inn'> | undefined): RoomInn | undefined {
  return room?.inn && innProblems(room.inn).length === 0 ? room.inn : undefined;
}

/** Whether a player can make the room their town: a room of type town, or an inn. */
export function isTownLike(room: Pick<WorldTileDefinition, 'type' | 'inn'>): boolean {
  return room.type === TOWN_ROOM_TYPE || innOf(room) !== undefined;
}

/** What to call the room as a player's town: its inn's name, else its own. */
export function townNameOf(room: Pick<WorldTileDefinition, 'name' | 'inn'>): string {
  return innOf(room)?.name ?? room.name;
}
