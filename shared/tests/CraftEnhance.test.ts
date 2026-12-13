import { describe, it, expect } from 'vitest';
import {
  canQueueRecipe,
  cancelJobAt,
  craftSuccessChance,
  craftXpFor,
  emptyCraftQueue,
  enhanceTargets,
  enqueueRecipe,
  processCompletions,
  type RecipeDefinition,
} from '../src/systems/CraftingTypes';
import { baseItemId, buildItemKey, parseItemKey, resolveItemVariant } from '../src/systems/ItemVariants';
import type { ItemDefinition } from '../src/systems/ItemTypes';
import { computeActiveSetBonuses, type SetDefinition } from '../src/systems/SetTypes';

const ITEMS: Record<string, ItemDefinition> = {
  plate: { id: 'plate', name: 'Plate', rarity: 'common', equipSlot: 'chest', material: 'metal', damageReductionMin: 2, damageReductionMax: 20, value: 10 },
  vest: { id: 'vest', name: 'Vest', rarity: 'common', equipSlot: 'chest', material: 'leather', damageReductionMin: 0, damageReductionMax: 1 },
  ring: { id: 'ring', name: 'Ring', rarity: 'common', equipSlot: 'ring', material: 'jewelry', bonusAttackMax: 1 },
  ruby: { id: 'ruby', name: 'Ruby', rarity: 'common', socketable: true, bonusAttackMin: 1, bonusAttackMax: 2, value: 4 },
  ward: { id: 'ward', name: 'Ward', rarity: 'common', enchantment: true, magicReductionMin: 1, magicReductionMax: 1, grantedSkillIds: ['glow'] },
  hex: { id: 'hex', name: 'Hex', rarity: 'common', enchantment: true, bonusAttackMax: 3 },
  pelt: { id: 'pelt', name: 'Pelt', rarity: 'common' },
  pick: { id: 'pick', name: 'Pick', rarity: 'common' },
};

const lookup = (id: string): ItemDefinition | undefined => ITEMS[id] ?? resolveItemVariant(id, x => ITEMS[x]);

const padPlus1: RecipeDefinition = {
  id: 'pad1', name: 'Pad +1', classRestriction: ['Archer'], requiredCraftLevel: 2, durationSeconds: 10, xpReward: 10,
  ingredients: [{ itemId: 'pelt', quantity: 2 }], enhance: { action: 'upgrade', materials: ['metal'], toLevel: 1 },
};
const padPlus2: RecipeDefinition = { ...padPlus1, id: 'pad2', enhance: { action: 'upgrade', materials: ['metal'], toLevel: 2 } };
const drill: RecipeDefinition = { id: 'drill', name: 'Drill', durationSeconds: 10, ingredients: [], enhance: { action: 'open_socket' } };
const setGem: RecipeDefinition = { id: 'set', name: 'Set', durationSeconds: 10, ingredients: [], enhance: { action: 'insert_gem' } };
const pry: RecipeDefinition = { id: 'pry', name: 'Pry', requiredCraftLevel: 1, durationSeconds: 10, ingredients: [{ itemId: 'pick', quantity: 1 }], enhance: { action: 'remove_gem' } };
const enchant: RecipeDefinition = { id: 'ench', name: 'Enchant', durationSeconds: 10, ingredients: [], enhance: { action: 'enchant' } };
const RECIPES = { pad1: padPlus1, pad2: padPlus2, drill, set: setGem, pry, ench: enchant };

const archer = { craftLevel: 5, lookup };

describe('craftSuccessChance', () => {
  it('follows 10/25/50/100% from the requirement up, and 0 below it', () => {
    expect(craftSuccessChance(4, 5)).toBe(0);
    expect(craftSuccessChance(5, 5)).toBe(0.10);
    expect(craftSuccessChance(6, 5)).toBe(0.25);
    expect(craftSuccessChance(7, 5)).toBe(0.50);
    expect(craftSuccessChance(8, 5)).toBe(1);
    expect(craftSuccessChance(30, 5)).toBe(1);
  });

  it('always succeeds with no requirement', () => {
    expect(craftSuccessChance(1, undefined)).toBe(1);
  });

  it('a failure grants half the craft XP', () => {
    expect(craftXpFor(padPlus1, true)).toBe(10);
    expect(craftXpFor(padPlus1, false)).toBe(5);
  });
});

describe('making recipes that fail', () => {
  const brew: RecipeDefinition = {
    id: 'brew', name: 'Brew', requiredCraftLevel: 3, durationSeconds: 10, ingredients: [{ itemId: 'pelt', quantity: 2 }],
    result: { itemId: 'ruby', quantity: 1 },
  };

  it('refuses a worker below the required craft level', () => {
    expect(canQueueRecipe(brew, { pelt: 5 }, emptyCraftQueue(), 'Mage', 1, { craftLevel: 2 })).toEqual({ ok: false, reason: 'craft_level_too_low' });
  });

  it('uses up the materials and makes nothing on a failed roll', () => {
    const inv: Record<string, number> = { pelt: 2 };
    const q = emptyCraftQueue();
    enqueueRecipe(brew, inv, q, 'Mage', 1, 0, { craftLevel: 4 });
    const events = processCompletions({ brew }, inv, q, 10_000, 4, () => 0.5);
    expect(events).toHaveLength(1);
    expect(events[0].success).toBe(false);
    expect(events[0].outputs).toEqual([]);
    expect(inv).toEqual({});
  });

  it('succeeds when the roll is under the chance', () => {
    const inv: Record<string, number> = { pelt: 2 };
    const q = emptyCraftQueue();
    enqueueRecipe(brew, inv, q, 'Mage', 1, 0, { craftLevel: 4 });
    const events = processCompletions({ brew }, inv, q, 10_000, 4, () => 0.2);
    expect(events[0].success).toBe(true);
    expect(inv).toEqual({ ruby: 1 });
  });
});

describe('item variant keys', () => {
  it('round-trips through build and parse', () => {
    const parts = { baseId: 'plate', upgrade: 2, sockets: ['ruby', null], enchantId: 'ward' };
    const key = buildItemKey(parts);
    expect(key).toBe('plate~u2~sruby,_~eward');
    expect(parseItemKey(key)).toEqual(parts);
    expect(baseItemId(key)).toBe('plate');
    expect(buildItemKey({ baseId: 'plate', upgrade: 0, sockets: [], enchantId: null })).toBe('plate');
  });

  it('rejects malformed keys', () => {
    expect(parseItemKey('plate~u9')).toBeNull();
    expect(parseItemKey('plate~x1')).toBeNull();
    expect(parseItemKey('plate~s')).toBeNull();
  });

  it('raises stats 10% per upgrade level, at least 1, and adds gems and the enchant', () => {
    const def = lookup('plate~u2~sruby,_~eward')!;
    expect(def.name).toBe('Plate +2');
    expect(def.damageReductionMin).toBe(4);
    expect(def.damageReductionMax).toBe(24);
    expect(def.bonusAttackMin).toBe(1);
    expect(def.bonusAttackMax).toBe(2);
    expect(def.magicReductionMax).toBe(1);
    expect(def.grantedSkillIds).toEqual(['glow']);
    expect(def.variant?.baseId).toBe('plate');
  });

  it('skips a gem missing from content instead of failing', () => {
    const def = lookup('plate~sgone')!;
    expect(def.bonusAttackMax).toBeUndefined();
  });

  it('refuses more sockets than the slot allows', () => {
    expect(lookup('ring~s_,_')).toBeUndefined();
  });

  it('counts a variant as its base item for sets', () => {
    const sets: Record<string, SetDefinition> = {
      s: { id: 's', name: 'S', itemIds: ['plate'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 } }] },
    };
    expect(computeActiveSetBonuses({ chest: 'plate~u1' }, sets).bonuses.flatHp).toBe(5);
  });
});

describe('enhancement jobs', () => {
  it('only upgrades the material the recipe works, one level at a time', () => {
    expect(canQueueRecipe(padPlus1, { pelt: 2, vest: 1 }, emptyCraftQueue(), 'Archer', 1, archer, { targetKey: 'vest' }))
      .toEqual({ ok: false, reason: 'wrong_material' });
    expect(canQueueRecipe(padPlus2, { pelt: 2, plate: 1 }, emptyCraftQueue(), 'Archer', 1, archer, { targetKey: 'plate' }))
      .toEqual({ ok: false, reason: 'wrong_upgrade_level' });
    expect(canQueueRecipe(padPlus1, { pelt: 2, plate: 1 }, emptyCraftQueue(), 'Archer', 1, archer, { targetKey: 'plate' }))
      .toEqual({ ok: true });
  });

  it('holds the item while working and returns it upgraded on success', () => {
    const inv: Record<string, number> = { pelt: 2, plate: 1 };
    const q = emptyCraftQueue();
    expect(enqueueRecipe(padPlus1, inv, q, 'Archer', 1, 0, archer, { targetKey: 'plate' }).ok).toBe(true);
    expect(inv).toEqual({});
    processCompletions(RECIPES, inv, q, 10_000, 5, () => 0);
    expect(inv).toEqual({ 'plate~u1': 1 });
  });

  it('returns the item unchanged on failure, materials used up', () => {
    const inv: Record<string, number> = { pelt: 2, plate: 1 };
    const q = emptyCraftQueue();
    enqueueRecipe(padPlus1, inv, q, 'Archer', 1, 0, { craftLevel: 2, lookup }, { targetKey: 'plate' });
    const [ev] = processCompletions(RECIPES, inv, q, 10_000, 2, () => 0.99);
    expect(ev.success).toBe(false);
    expect(inv).toEqual({ plate: 1 });
  });

  it('opens sockets up to the slot limit', () => {
    expect(canQueueRecipe(drill, { 'ring~s_': 1 }, emptyCraftQueue(), 'Knight', 1, archer, { targetKey: 'ring~s_' }))
      .toEqual({ ok: false, reason: 'no_socket_room' });
    const inv: Record<string, number> = { plate: 1 };
    const q = emptyCraftQueue();
    enqueueRecipe(drill, inv, q, 'Knight', 1, 0, archer, { targetKey: 'plate' });
    processCompletions(RECIPES, inv, q, 10_000, 1);
    expect(inv).toEqual({ 'plate~s_': 1 });
  });

  it('a failed gem setting loses the gem, never the item', () => {
    const inv: Record<string, number> = { 'plate~s_': 1, ruby: 1 };
    const q = emptyCraftQueue();
    const fragile = { ...setGem, requiredCraftLevel: 1 };
    enqueueRecipe(fragile, inv, q, 'Bard', 1, 0, { craftLevel: 1, lookup }, { targetKey: 'plate~s_', insertItemId: 'ruby' });
    processCompletions({ set: fragile }, inv, q, 10_000, 1, () => 0.5);
    expect(inv).toEqual({ 'plate~s_': 1 });
  });

  it('a failed gem removal uses up the pick and leaves the gem in its socket', () => {
    const inv: Record<string, number> = { 'plate~sruby': 1, pick: 1 };
    const q = emptyCraftQueue();
    enqueueRecipe(pry, inv, q, 'Knight', 1, 0, { craftLevel: 1, lookup }, { targetKey: 'plate~sruby' });
    processCompletions(RECIPES, inv, q, 10_000, 1, () => 0.5);
    expect(inv).toEqual({ 'plate~sruby': 1 });
  });

  it('a successful gem removal hands back the gem', () => {
    const inv: Record<string, number> = { 'plate~sruby': 1, pick: 1 };
    const q = emptyCraftQueue();
    enqueueRecipe(pry, inv, q, 'Knight', 1, 0, { craftLevel: 4, lookup }, { targetKey: 'plate~sruby' });
    processCompletions(RECIPES, inv, q, 10_000, 4, () => 0);
    expect(inv).toEqual({ 'plate~s_': 1, ruby: 1 });
  });

  it('a new enchant replaces the old one', () => {
    const inv: Record<string, number> = { 'plate~eward': 1, hex: 1 };
    const q = emptyCraftQueue();
    enqueueRecipe(enchant, inv, q, 'Priest', 1, 0, archer, { targetKey: 'plate~eward', insertItemId: 'hex' });
    processCompletions(RECIPES, inv, q, 10_000, 5);
    expect(inv).toEqual({ 'plate~ehex': 1 });
  });

  it('cancelling hands back the item, the insert and the materials', () => {
    const inv: Record<string, number> = { 'plate~s_': 1, ruby: 1 };
    const q = emptyCraftQueue();
    enqueueRecipe(setGem, inv, q, 'Bard', 1, 0, archer, { targetKey: 'plate~s_', insertItemId: 'ruby' });
    expect(inv).toEqual({});
    cancelJobAt(0, RECIPES, inv, q, 1);
    expect(inv).toEqual({ 'plate~s_': 1, ruby: 1 });
  });

  it('commission jobs report their outputs without touching the worker\'s bags', () => {
    const inv: Record<string, number> = {};
    const q = { activeStartedAtMs: 0, jobs: [{ recipeId: 'drill', targetKey: 'plate', commission: { id: 'c1', owner: 'ann' } }] };
    const [ev] = processCompletions(RECIPES, inv, q, 10_000, 1);
    expect(ev.outputs).toEqual([{ itemId: 'plate~s_', quantity: 1 }]);
    expect(ev.delivered).toEqual([]);
    expect(inv).toEqual({});
  });

  it('lists the items a recipe could work on', () => {
    expect(enhanceTargets(padPlus1, { plate: 1, vest: 1, 'plate~u1': 1, pelt: 3 }, lookup)).toEqual(['plate']);
  });
});
