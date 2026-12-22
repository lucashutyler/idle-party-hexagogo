import type { ItemDefinition, QuestDefinition } from '@idle-party-rpg/shared';

/** Names the first scroll or quest that teaches the recipe, or null. */
export function findRecipeTeacher(
  recipeId: string,
  items: Iterable<ItemDefinition>,
  quests: Iterable<QuestDefinition>,
): string | null {
  for (const item of items) {
    if (item.teachesRecipeId === recipeId) return `the item "${item.name}"`;
  }
  for (const quest of quests) {
    if (quest.rewards.some(r => r.kind === 'recipe' && r.recipeId === recipeId)) return `the quest "${quest.name}"`;
  }
  return null;
}
