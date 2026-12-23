import { isTownLike, offsetToCube } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { isGuildHall } from './GuildHalls.js';
import type { WorldGrids } from './WorldGrids.js';

/** Id of the bound town or inn, or of the world's start room when nothing is bound or the bound room is neither any more. */
export function portalDestination(content: ContentStore, grids: Pick<WorldGrids, 'get'>, boundRoomId: string | null): string | undefined {
  const bound = boundRoomId ? content.getTileById(boundRoomId) : undefined;
  if (bound && isTownLike(bound) && !isGuildHall(content, bound) && grids.get(bound.mapId)?.getTileById(bound.id)?.isTraversable) return bound.id;
  const start = grids.get(content.getWorld().defaultMapId)?.getTile(offsetToCube(content.getStartTile()));
  return start?.isTraversable ? start.id : undefined;
}
