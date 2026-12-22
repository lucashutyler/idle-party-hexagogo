import { describe, expect, it } from 'vitest';
import { MAX_STACK, resolveItemVariant } from '../src/index';
import type { ItemDefinition, RecipeDefinition } from '../src/index';
import { canQueueRecipe, crafterBlock, emptyCraftQueue, knowsRecipe } from '../src/systems/CraftingTypes';
import { describeSalvage, maxSalvageCount, planSalvage, rollSalvage, salvageTable } from '../src/systems/SalvageTypes';

const DEFS: Record<string, ItemDefinition> = {
  sword: {
    id: 'sword', name: 'Sword', rarity: 'common', equipSlot: 'mainhand', socketCount: 1,
    salvage: [{ itemId: 'scrap', quantity: 2 }, { itemId: 'dust', quantity: 1, chance: 0.25 }],
  } as ItemDefinition,
  scrap: { id: 'scrap', name: 'Iron Scrap', rarity: 'common' },
  dust: { id: 'dust', name: 'Dust', rarity: 'rare' },
  gem: { id: 'gem', name: 'Gem', rarity: 'rare', socketable: true },
  plain: { id: 'plain', name: 'Plain', rarity: 'common' },
  odd: { id: 'odd', name: 'Odd', rarity: 'common', salvage: [{ itemId: 'odd', quantity: 1 }, { itemId: 'gone', quantity: 1 }, { itemId: 'scrap', quantity: 0 }] },
};
const lookup = (id: string) => resolveItemVariant(id, x => DEFS[x]) ?? DEFS[id];

describe('salvage', () => {
  it('works only on items with a table that can pay out', () => {
    expect(planSalvage('plain', 1, { plain: 1 }, lookup)).toEqual({ ok: false, reason: 'not_salvageable' });
    expect(salvageTable(DEFS.odd, lookup)).toEqual([]);
    expect(maxSalvageCount('plain', { plain: 4 }, lookup)).toBe(0);
  });

  it('keeps room for the most it could give', () => {
    expect(planSalvage('sword', 1, { sword: 1, scrap: MAX_STACK - 2 }, lookup).ok).toBe(true);
    expect(planSalvage('sword', 1, { sword: 1, scrap: MAX_STACK - 1 }, lookup)).toEqual({ ok: false, reason: 'no_room', itemId: 'scrap' });
    expect(planSalvage('sword', 1, { sword: 1, dust: MAX_STACK }, lookup)).toMatchObject({ reason: 'no_room', itemId: 'dust' });
    expect(maxSalvageCount('sword', { sword: 9, scrap: MAX_STACK - 7 }, lookup)).toBe(3);
  });

  it('rolls each copy on its own and gives set gems back', () => {
    const plan = planSalvage('sword~sgem', 3, { 'sword~sgem': 3 }, lookup);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.returned).toEqual([{ itemId: 'gem', quantity: 3 }]);
    const rolls = [0.1, 0.9, 0.2];
    expect(rollSalvage(plan.table, plan.returned, 3, () => rolls.shift()!)).toEqual([
      { itemId: 'scrap', quantity: 6 }, { itemId: 'dust', quantity: 2 }, { itemId: 'gem', quantity: 3 },
    ]);
  });

  it('says what one copy gives', () => {
    expect(describeSalvage(DEFS.sword, lookup)).toEqual(['2 Iron Scrap', '1 Dust (25% chance)']);
  });
});

describe('recipes that must be learned', () => {
  const open: RecipeDefinition = { id: 'open', name: 'Open', durationSeconds: 1, ingredients: [], result: { itemId: 'plain', quantity: 1 } } as RecipeDefinition;
  const secret: RecipeDefinition = { ...open, id: 'secret', mustLearn: true };

  it('are closed until learned; every other recipe stays open', () => {
    expect(knowsRecipe(open, undefined)).toBe(true);
    expect(knowsRecipe(secret, ['other'])).toBe(false);
    expect(crafterBlock(secret, 'Knight', 1, 1)).toBe('not_learned');
    expect(crafterBlock(secret, 'Knight', 1, 1, ['secret'])).toBeNull();
    expect(canQueueRecipe(secret, {}, emptyCraftQueue(), 'Knight', 1, { craftLevel: 1 })).toEqual({ ok: false, reason: 'not_learned' });
    expect(canQueueRecipe(secret, {}, emptyCraftQueue(), 'Knight', 1, { craftLevel: 1, knownRecipeIds: ['secret'] }).ok).toBe(true);
  });
});
