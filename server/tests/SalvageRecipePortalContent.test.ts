import { describe, expect, it } from 'vitest';
import type { ItemDefinition, RecipeDefinition } from '@idle-party-rpg/shared';
import { findContentProblems } from '../src/game/ContentValidation.js';
import { findRecipeTeacher } from '../src/game/RecipeTeachers.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { fakeWorldMeta } from './testGrids.js';

const SCRAP = { id: 'scrap', name: 'Scrap', rarity: 'common' } as ItemDefinition;
const SECRET = { id: 'secret', name: 'Secret', durationSeconds: 1, ingredients: [], result: { itemId: 'scrap', quantity: 1 }, mustLearn: true } as unknown as RecipeDefinition;
const OPEN = { ...SECRET, id: 'open', mustLearn: undefined } as RecipeDefinition;

function problems(item: object, extra: object = {}): string {
  return findContentProblems({
    monsters: [], zones: [], encounters: [], skills: [], recipes: [SECRET, OPEN],
    items: [SCRAP, { id: 'thing', name: 'Thing', rarity: 'common', ...item }],
    world: { tiles: [], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
    ...extra,
  } as unknown as ContentSnapshot).filter(p => /thing|set|quest/i.test(p)).join('\n');
}

describe('new item fields', () => {
  it('accepts sound values and an item with none of them', () => {
    expect(problems({})).toBe('');
    expect(problems({ salvage: [{ itemId: 'scrap', quantity: 3, chance: 0.5 }], stunResistPercent: 10, dotResistPercent: 0 })).toBe('');
    expect(problems({ teachesRecipeId: 'secret' })).toBe('');
    expect(problems({ portal: true })).toBe('');
  });

  it.each([
    [{ salvage: [{ itemId: 'gone', quantity: 1 }] }, /unknown item 'gone'/],
    [{ salvage: [{ itemId: 'thing', quantity: 1 }] }, /item itself/],
    [{ salvage: [{ itemId: 'scrap', quantity: 0 }] }, /quantity/],
    [{ salvage: [{ itemId: 'scrap', quantity: 1, chance: 0 }] }, /chance/],
    [{ salvage: 'scrap' }, /must be a list/],
    [{ stunResistPercent: 41 }, /0 to 40/],
    [{ dotResistPercent: 2.5 }, /whole number/],
    [{ teachesRecipeId: 'gone' }, /unknown recipe/],
    [{ teachesRecipeId: 'open' }, /mustLearn/],
    [{ teachesRecipeId: 'secret', portal: true }, /only one use/],
    [{ equipSlot: 'head', portal: true }, /both gear and a scroll/],
  ])('calls %j a problem', (item, message) => {
    expect(problems(item)).toMatch(message);
  });

  it('checks set bonuses and quest rewards too', () => {
    expect(problems({}, { sets: [{ id: 's', name: 'Set', itemIds: ['thing'], breakpoints: [{ piecesRequired: 1, bonuses: { stunResistPercent: 99 } }] }] })).toMatch(/stunResistPercent/);
    const quest = { id: 'q', name: 'Q', description: '', scope: 'solo', objectives: [], rewards: [{ kind: 'recipe', recipeId: 'gone' }] };
    expect(problems({}, { quests: [quest] })).toMatch(/unknown recipe 'gone'/);
  });
});

describe('findRecipeTeacher', () => {
  it('names the scroll or quest that would stop working', () => {
    expect(findRecipeTeacher('secret', [{ ...SCRAP, name: 'Old Page', teachesRecipeId: 'secret' }], [])).toMatch(/Old Page/);
    expect(findRecipeTeacher('secret', [SCRAP], [{ name: 'Lesson', rewards: [{ kind: 'recipe', recipeId: 'secret' }] } as never])).toMatch(/Lesson/);
    expect(findRecipeTeacher('secret', [SCRAP], [])).toBeNull();
  });
});
