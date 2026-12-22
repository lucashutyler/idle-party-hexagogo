import { describe, expect, it } from 'vitest';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import { renderItemPopupContent } from '../src/ui/ItemPopup';

const CROWN: ItemDefinition = { id: 'crown', name: 'Straw Crown', rarity: 'rare' };

describe('item popup flavor text', () => {
  it('shows the description, escaped, and nothing without one', () => {
    const root = document.createElement('div');
    root.innerHTML = renderItemPopupContent({ ...CROWN, description: 'Smells of <b>harvest</b>.' });
    expect(root.querySelector('.item-popup-flavor')!.textContent).toBe('Smells of <b>harvest</b>.');
    root.innerHTML = renderItemPopupContent(CROWN);
    expect(root.querySelector('.item-popup-flavor')).toBeNull();
  });
});
