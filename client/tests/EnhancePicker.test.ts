import { describe, expect, it, vi } from 'vitest';
import type { CommissionCrafter, ItemDefinition, RecipeDefinition } from '@idle-party-rpg/shared';
import { buildItemKey } from '@idle-party-rpg/shared';
import { clientItemLookup, eligibleCrafters, formatDuration, itemKeyName, openEnhancePicker, percentText } from '../src/ui/EnhancePicker';
import type { EnhancePickerMode } from '../src/ui/EnhancePicker';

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

describe('the confirm button on work that must be learned', () => {
  const secret: RecipeDefinition = { id: 'r', name: 'Upgrade', durationSeconds: 60, ingredients: [], mustLearn: true, enhance: { action: 'upgrade', toLevel: 1 } };
  const self = (knownRecipeIds: string[]): EnhancePickerMode =>
    ({ kind: 'self', queue: { activeStartedAtMs: null, jobs: [] }, className: 'Archer', level: 5, craftLevel: 1, knownRecipeIds });
  const friend: EnhancePickerMode =
    { kind: 'commission', gold: 0, crafters: [{ username: 'taught', className: 'Archer', level: 5, craftLevel: 1, knownRecipeIds: ['r'] }] };

  function press(mode: EnhancePickerMode): ReturnType<typeof vi.fn> {
    const onConfirm = vi.fn();
    const close = openEnhancePicker({ recipe: secret, mode, inventory: { sword: 1 }, itemDefs: { sword: SWORD }, onConfirm });
    for (const kind of ['target', 'crafter']) document.querySelector<HTMLElement>(`[data-pick="${kind}"]`)?.click();
    document.querySelector<HTMLElement>('.enhance-confirm')!.click();
    close();
    return onConfirm;
  }

  it('works for a player who learned it, and for a crafter who did', () => {
    expect(press(self(['r']))).toHaveBeenCalledOnce();
    expect(press(friend)).toHaveBeenCalledOnce();
  });

  it('stays off for a player who has not', () => {
    expect(press(self([]))).not.toHaveBeenCalled();
  });
});

describe('formatting', () => {
  it('formats chances and durations for players', () => {
    expect(percentText(0.25)).toBe('25%');
    expect(percentText(1)).toBe('100%');
    expect(formatDuration(45)).toMatch(/45s/);
  });
});
