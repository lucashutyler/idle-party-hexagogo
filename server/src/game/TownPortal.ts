import { offsetToCube } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import type { WorldGrids } from './WorldGrids.js';

export const TOWN_ROOM_TYPE = 'town';

/** Id of the bound town room, or of the world's start room when nothing is bound or the bound room is no longer a town. */
export function portalDestination(content: ContentStore, grids: Pick<WorldGrids, 'get'>, boundRoomId: string | null): string | undefined {
  const bound = boundRoomId ? content.getTileById(boundRoomId) : undefined;
  if (bound?.type === TOWN_ROOM_TYPE && grids.get(bound.mapId)?.getTileById(bound.id)?.isTraversable) return bound.id;
  const start = grids.get(content.getWorld().defaultMapId)?.getTile(offsetToCube(content.getStartTile()));
  return start?.isTraversable ? start.id : undefined;
}
