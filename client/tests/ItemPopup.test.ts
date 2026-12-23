import { afterEach, describe, expect, it } from 'vitest';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import { forgetMissingAssets } from '../src/ui/assets';
import { renderItemPopupContent } from '../src/ui/ItemPopup';

const CROWN: ItemDefinition = { id: 'crown', name: 'Straw Crown', rarity: 'rare' };

describe('item popup set tiers', () => {
  it('names the look a tier gives', () => {
    const sets = { harvest: { id: 'harvest', name: 'Harvest', itemIds: ['crown'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 }, look: { effect: 'leaves' as const, color: '#d08020', name: 'Falling Leaves' } }] } };
    const root = document.createElement('div');
    root.innerHTML = renderItemPopupContent(CROWN, { setDefs: sets, itemDefs: { crown: CROWN }, className: 'Knight' } as Parameters<typeof renderItemPopupContent>[1]);
    expect(root.querySelector('.item-popup-set-bp')!.textContent).toContain('Look: Falling Leaves');
  });

  it('says on each higher tier that the look stays, until one has its own', () => {
    const look = (name: string) => ({ effect: 'leaves' as const, color: '#d08020', name });
    const itemIds = ['crown', 'sash', 'boots', 'gloves'];
    const breakpoints = [
      { piecesRequired: 1, bonuses: { flatHp: 1 } }, { piecesRequired: 2, bonuses: { flatHp: 2 }, look: look('Falling Leaves') },
      { piecesRequired: 3, bonuses: { flatHp: 3 } }, { piecesRequired: 4, bonuses: { flatHp: 4 }, look: look('Leaf Storm') },
    ];
    const root = document.createElement('div');
    root.innerHTML = renderItemPopupContent(CROWN, { setDefs: { harvest: { id: 'harvest', name: 'Harvest', itemIds, breakpoints } }, itemDefs: { crown: CROWN }, className: 'Knight' } as Parameters<typeof renderItemPopupContent>[1]);
    expect([...root.querySelectorAll('.item-popup-set-bp')].map(line => line.textContent!.split('Look: ')[1])).toEqual([undefined, 'Falling Leaves', 'Falling Leaves', 'Leaf Storm']);
  });
});

describe('set pictures in the item popup', () => {
  const set = (id: string, name: string) => ({ id, name, itemIds: ['crown'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 } }] });
  const heads = (): HTMLElement[] => {
    document.body.innerHTML = renderItemPopupContent(CROWN, { setDefs: { harvest: set('harvest', 'Harvest'), 'old "road"': set('old "road"', 'Old Road') }, itemDefs: { crown: CROWN }, className: 'Knight' });
    return [...document.querySelectorAll<HTMLElement>('.item-popup-set-head')];
  };
  afterEach(() => { document.body.innerHTML = ''; forgetMissingAssets(); });

  it('puts each picture beside its name, and loads it at once', () => {
    expect(heads().map(head => [head.querySelector('img')!.getAttribute('src'), head.textContent])).toEqual([
      ['/set-artwork/harvest.png', 'Harvest (0/1)'], ['/set-artwork/old%20%22road%22.png', 'Old Road (0/1)'],
    ]);
    for (const img of document.querySelectorAll('.item-popup-set-img')) {
      expect(img.getAttribute('loading'), 'a lazy picture that is not displayed never loads').toBeNull();
      expect(img.getAttribute('alt')).toBe('');
    }
  });

  it('leaves only the name once a picture is missing', () => {
    const img = heads()[0].querySelector('img')!;
    img.dispatchEvent(new Event('error'));
    expect(img.classList.contains('asset-failed')).toBe(true);
    const [harvest, road] = heads();
    expect(harvest.querySelector('img')).toBeNull();
    expect(harvest.textContent).toBe('Harvest (0/1)');
    expect(road.querySelector('img')).not.toBeNull();
  });
});

describe('a combat scroll in the item popup', () => {
  it('says what it is, what it does and how to use it', () => {
    const root = document.createElement('div');
    root.innerHTML = renderItemPopupContent({ id: 'haste', name: 'Haste Scroll', rarity: 'common', consumable: true, combatScroll: { kind: 'reset_skill' } });
    const text = root.textContent!;
    expect(text).toContain('Combat scroll');
    expect(text).toContain('One scroll per fight');
    expect(text).toContain('tap Scroll beside your skills on the Battle screen');
    expect(text).not.toContain('coming soon');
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
