import type { RecipeDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';

/** Tile type of the room the party stands in; undefined in a dungeon, where work that needs a room can't start. */
export function roomTypeHere(state: ServerStateMessage, worldCache: WorldCache | undefined): string | undefined {
  if (!state.party || state.dungeon) return undefined;
  return worldCache?.getTileOn(state.currentMapId, state.party.col, state.party.row)?.type;
}

/** "🔨 Forge or ⚗️ Alchemy Lab", or '' for a recipe that can be started anywhere. */
export function stationNamesHtml(recipe: RecipeDefinition, worldCache: Pick<WorldCache, 'getTileTypeDef'> | undefined): string {
  if (!recipe.stationTypeIds?.length) return '';
  const names = recipe.stationTypeIds.flatMap(id => {
    const type = worldCache?.getTileTypeDef(id);
    if (!type) return [];
    return [`${type.icon ? `<span aria-hidden="true">${escapeHtml(type.icon)}</span> ` : ''}${escapeHtml(type.name)}`];
  });
  return names.length > 0 ? names.join(' or ') : 'a certain kind of room';
}
