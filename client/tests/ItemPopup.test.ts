import { describe, expect, it } from 'vitest';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import { renderItemPopupContent } from '../src/ui/ItemPopup';

const CROWN: ItemDefinition = { id: 'crown', name: 'Straw Crown', rarity: 'rare' };

describe('item popup set tiers', () => {
  it('names the look a tier gives', () => {
    const sets = { harvest: { id: 'harvest', name: 'Harvest', itemIds: ['crown'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 }, look: { effect: 'leaves' as const, color: '#d08020', name: 'Falling Leaves' } }] } };
    const root = document.createElement('div');
    root.innerHTML = renderItemPopupContent(CROWN, { setDefs: sets, itemDefs: { crown: CROWN }, className: 'Knight' } as Parameters<typeof renderItemPopupContent>[1]);
    expect(root.querySelector('.item-popup-set-bp')!.textContent).toContain('Look: Falling Leaves');
  });
});

describe('item popup flavor text', () => {
  it('shows the description, escaped, and nothing without one', () => {
    const root = document.createElement('div');
    root.innerHTML = renderItemPopupContent({ ...CROWN, description: 'Smells of <b>harvest</b>.' });
    expect(root.querySelector('.item-popup-flavor')!.textContent).toBe('Smells of <b>harvest</b>.');
    root.innerHTML = renderItemPopupContent(CROWN);
    expect(root.querySelector('.item-popup-flavor')).toBeNull();
  });
});
