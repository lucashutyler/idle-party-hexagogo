import { isGuildHallType } from '@idle-party-rpg/shared';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

/** Validation keeps shops, NPCs, dungeons and the like out of halls; an edit made straight to the live game can still put one there. */
export function isGuildHall(content: Pick<ContentStore, 'getTileType'>, room: Pick<WorldTileDefinition, 'type'> | undefined): boolean {
  return room !== undefined && isGuildHallType(content.getTileType(room.type));
}
