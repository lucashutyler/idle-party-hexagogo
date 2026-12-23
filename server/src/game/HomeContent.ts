import { furnishingProblems, homePlanCountProblem, homePlanProblems, isTileTraversable, roomHomePlansProblems } from '@idle-party-rpg/shared';
import type { HomePlanDefinition, ItemDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { isGuildHall } from './GuildHalls.js';
import type { ContentSnapshot } from './VersionStore.js';

interface HomePlanIssue {
  id: string;
  message: string;
}

export function findHomePlanIssues(plans: readonly HomePlanDefinition[] = []): HomePlanIssue[] {
  const issues = plans.flatMap((plan, index) => {
    const id = String(plan?.id ?? `#${index}`);
    return homePlanProblems(plan).map(problem => ({ id, message: `Home plan '${id}': ${problem}` }));
  });
  const tooMany = homePlanCountProblem(plans.length);
  return tooMany ? [...issues, { id: '', message: tooMany }] : issues;
}

/** Plans a room names that aren't in `known`. A list that can't be read names none. */
export function unknownHomePlans(room: Pick<WorldTileDefinition, 'homePlanIds'>, known: ReadonlySet<string>): string[] {
  return roomHomePlansProblems(room.homePlanIds).length > 0 ? [] : (room.homePlanIds ?? []).filter(id => !known.has(id));
}

/** Why a home plan can't be deleted, or null. Homes players have on it are no reason: their furniture is kept. */
export function deletedHomePlanProblem(id: string, rooms: readonly WorldTileDefinition[]): string | null {
  const room = rooms.find(({ homePlanIds }) => Array.isArray(homePlanIds) && homePlanIds.includes(id));
  return room ? `Cannot delete: home plan is used by room "${room.name}".` : null;
}

export function isFurniture(item: ItemDefinition): boolean {
  return item.furnishing !== undefined && furnishingProblems(item).length === 0;
}

export interface HomeRooms {
  /** Sound plans by the room they can be lived in at. */
  plansIn: ReadonlyMap<string, readonly HomePlanDefinition[]>;
  /** The rooms each of those plans is in. */
  roomsOf: ReadonlyMap<string, readonly WorldTileDefinition[]>;
}

type HomeContentSource = Pick<ContentStore, 'contentEpoch' | 'getWorld' | 'getTileType' | 'getHomePlan'>;
const known = new WeakMap<HomeContentSource, { epoch: number; rooms: HomeRooms }>();

/** Which rooms have which homes, in the live game. A room or plan that can't be used is left out. */
export function homeRooms(content: HomeContentSource): HomeRooms {
  const found = known.get(content);
  if (found?.epoch === content.contentEpoch) return found.rooms;
  const plansIn = new Map<string, HomePlanDefinition[]>();
  const roomsOf = new Map<string, WorldTileDefinition[]>();
  for (const room of content.getWorld().tiles) {
    if (!room.homePlanIds || roomHomePlansProblems(room.homePlanIds).length > 0) continue;
    if (isGuildHall(content, room) || !isTileTraversable(room.type, content.getTileType(room.type))) continue;
    const plans = room.homePlanIds.flatMap(id => content.getHomePlan(id) ?? []).filter(plan => homePlanProblems(plan).length === 0);
    if (plans.length > 0) plansIn.set(room.id, plans);
    for (const { id } of plans) roomsOf.set(id, [...roomsOf.get(id) ?? [], room]);
  }
  const rooms = { plansIn, roomsOf };
  known.set(content, { epoch: content.contentEpoch, rooms });
  return rooms;
}

export function unusedHomePlans({ homePlans = [], world }: ContentSnapshot): HomePlanDefinition[] {
  const used = new Set(world.tiles.flatMap(({ homePlanIds }) => (Array.isArray(homePlanIds) ? homePlanIds : [])));
  return homePlans.filter(({ id }) => !used.has(id));
}
