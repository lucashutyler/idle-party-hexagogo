import type { RecipeDefinition } from '@idle-party-rpg/shared';

/** Why a tile type can't be deleted, or null when no recipe has to be started in one of its rooms. */
export function recipeNeedsType(recipes: Iterable<RecipeDefinition>, typeId: string): string | null {
  for (const recipe of recipes) {
    if (recipe.stationTypeIds?.includes(typeId)) return `Cannot delete: recipe "${recipe.name}" has to be started in a room of this tile type.`;
  }
  return null;
}
