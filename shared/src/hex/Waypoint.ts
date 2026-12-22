import type { WorldTileDefinition } from './MapSchema.js';

/** A fast-travel stop. Traveling TO this room from another waypoint costs `cost` gold. */
export interface RoomWaypoint {
  cost: number;
}

/** A waypoint the viewer has visited, sent while their party stands at one. */
export interface ClientWaypoint {
  roomId: string;
  cost: number;
  /** Party members who haven't visited it yet. Absent when all have. */
  waitingOn?: string[];
  /** The party doesn't meet the room's entry requirements. */
  locked?: true;
}

export const MAX_WAYPOINT_COST = 1_000_000;

export function isWaypointCost(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_WAYPOINT_COST;
}

/** The room's waypoint, or undefined when it has none or a cost no trip could charge. */
export function waypointOf(room: Pick<WorldTileDefinition, 'waypoint'> | undefined): RoomWaypoint | undefined {
  return room?.waypoint && isWaypointCost(room.waypoint.cost) ? room.waypoint : undefined;
}
