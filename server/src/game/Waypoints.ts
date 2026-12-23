import { isTileTraversable, waypointOf } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { isGuildHall } from './GuildHalls.js';

const waypointCosts = new WeakMap<ContentStore, { epoch: number; costs: ReadonlyMap<string, number> }>();

/** Every walkable waypoint room and what a trip there costs, rebuilt once per content change. */
export function waypointsOf(content: ContentStore): ReadonlyMap<string, number> {
  const known = waypointCosts.get(content);
  if (known && known.epoch === content.contentEpoch) return known.costs;
  const costs = new Map<string, number>();
  for (const room of content.getWorld().tiles) {
    const waypoint = waypointOf(room);
    if (waypoint && !isGuildHall(content, room) && isTileTraversable(room.type, content.getTileType(room.type))) costs.set(room.id, waypoint.cost);
  }
  waypointCosts.set(content, { epoch: content.contentEpoch, costs });
  return costs;
}
