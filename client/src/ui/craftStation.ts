import type { RecipeDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';

/** Tile type of the room the party stands in; undefined in a dungeon, where work that needs a room can't start. */
export function roomTypeHere(state: ServerStateMessage, worldCache: WorldCache | undefined): string | undefined {
  if (!state.party || state.dungeon) return undefined;
  return worldCache?.getTileOn(state.currentMapId, state.party.col, state.party.row)?.type;
}

type StationTypes = Pick<WorldCache, 'getTileTypeDef'>;

/** Every tile type some recipe this player can see starts in. */
export function stationTypeIds(state: Pick<ServerStateMessage, 'craftingCatalog'> | null): ReadonlySet<string> {
  const { recipes = [], commissionRecipes = [] } = state?.craftingCatalog ?? {};
  return new Set([...recipes, ...commissionRecipes].flatMap(recipe => recipe.stationTypeIds ?? []));
}

export const STATION_TEXT = 'some recipes start here';

export interface Station {
  /** Its icon and the space after it, or ''. */
  icon: string;
  name: string;
}

/** The kind of room this is, or null when no visible recipe names it. */
export function stationOf(typeId: string | undefined, state: Pick<ServerStateMessage, 'craftingCatalog'> | null, worldCache: StationTypes): Station | null {
  const type = typeId && stationTypeIds(state).has(typeId) ? worldCache.getTileTypeDef(typeId) : undefined;
  return type ? { icon: type.icon ? `${type.icon} ` : '', name: type.name } : null;
}

/** "🔥 Forge: some recipes start here", as plain text, or null for a room no visible recipe names. */
export function stationNote(...room: Parameters<typeof stationOf>): string | null {
  const station = stationOf(...room);
  return station && `${station.icon}${station.name}: ${STATION_TEXT}`;
}

/** "🔨 Forge or ⚗️ Alchemy Lab", or '' for a recipe that can be started anywhere. */
export function stationNamesHtml(recipe: RecipeDefinition, worldCache: StationTypes | undefined, asLinks = false): string {
  if (!recipe.stationTypeIds?.length) return '';
  const names = recipe.stationTypeIds.flatMap(id => {
    const type = worldCache?.getTileTypeDef(id);
    if (!type) return [];
    const name = `${type.icon ? `<span aria-hidden="true">${escapeHtml(type.icon)}</span> ` : ''}${escapeHtml(type.name)}`;
    return [asLinks ? `<button type="button" class="craft-station-find" data-station="${escapeHtml(type.name)}" title="Find one on the map">${name}</button>` : name];
  });
  return names.length > 0 ? names.join(' or ') : 'a certain kind of room';
}
