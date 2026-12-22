import { describe, expect, it } from 'vitest';
import type { CommissionCrafter, ItemDefinition, RecipeDefinition } from '@idle-party-rpg/shared';
import { buildItemKey } from '@idle-party-rpg/shared';
import { clientItemLookup, eligibleCrafters, formatDuration, itemKeyName, percentText } from '../src/ui/EnhancePicker';

const SWORD: ItemDefinition = { id: 'sword', name: 'Sword', rarity: 'common', equipSlot: 'mainhand', material: 'metal', bonusAttackMax: 10 };
const UPGRADE_KEY = buildItemKey({ baseId: 'sword', upgrade: 2, sockets: [], enchantId: null });

describe('clientItemLookup', () => {
  it('resolves a variant key from its base definition', () => {
    const lookup = clientItemLookup({ sword: SWORD });
    const def = lookup(UPGRADE_KEY);
    expect(def?.name).toBe('Sword +2');
    expect(def?.variant?.upgrade).toBe(2);
  });

  it('borrows the base from an owned copy when the base definition is missing', () => {
    const owned = clientItemLookup({ sword: SWORD })(UPGRADE_KEY)!;
    const lookup = clientItemLookup({ [UPGRADE_KEY]: owned });
    const base = lookup('sword');
    expect(base?.name).toBe('Sword');
    expect(base?.equipSlot).toBe('mainhand');
    expect(base?.variant).toBeUndefined();
    const one = buildItemKey({ baseId: 'sword', upgrade: 1, sockets: [], enchantId: null });
    expect(lookup(one)?.name).toBe('Sword +1');
  });
});

describe('itemKeyName', () => {
  it('falls back to the base id when nothing is known about the item', () => {
    const lookup = clientItemLookup({});
    expect(itemKeyName('iron_axe', lookup)).toBe('iron axe');
    expect(itemKeyName(buildItemKey({ baseId: 'iron_axe', upgrade: 1, sockets: [], enchantId: null }), lookup)).toBe('iron axe');
  });
});

describe('eligibleCrafters', () => {
  const recipe: RecipeDefinition = {
    id: 'r', name: 'Upgrade', durationSeconds: 60, ingredients: [],
    classRestriction: ['Archer'], requiredLevel: 10, requiredCraftLevel: 5,
    enhance: { action: 'upgrade', toLevel: 1 },
  };
  const crafter = (username: string, className: string, level: number, craftLevel: number): CommissionCrafter =>
    ({ username, className, level, craftLevel });

  it('keeps only crafters of the right class and level who have a chance', () => {
    const picked = eligibleCrafters(recipe, [
      crafter('ok', 'Archer', 12, 5),
      crafter('wrongClass', 'Mage', 12, 5),
      crafter('tooLow', 'Archer', 8, 5),
    ]);
    expect(picked.map(c => c.username)).toEqual(['ok']);
  });

  it('leaves out crafters who have not learned the work', () => {
    const secret = { ...recipe, mustLearn: true };
    const picked = eligibleCrafters(secret, [crafter('new', 'Archer', 12, 5), { ...crafter('taught', 'Archer', 12, 5), knownRecipeIds: ['r'] }]);
    expect(picked.map(c => c.username)).toEqual(['taught']);
  });
});

describe('formatting', () => {
  it('formats chances and durations for players', () => {
    expect(percentText(0.25)).toBe('25%');
    expect(percentText(1)).toBe('100%');
    expect(formatDuration(45)).toMatch(/45s/);
  });
});
