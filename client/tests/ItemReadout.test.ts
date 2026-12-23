import { afterEach, describe, expect, it, vi } from 'vitest';
import { averageTries, effectiveDropChance, oddsWithin } from '@idle-party-rpg/shared';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import { dropOddsText, formatChance, itemPreviewHtml, itemSourcesHtml } from '../src/admin/components/ItemReadout';
import { closeAllModals } from '../src/admin/components/Modal';
import { ItemsTab } from '../src/admin/tabs/ItemsTab';
import type { AdminContext } from '../src/admin/AdminContext';
import type { ContentData } from '../src/admin/types';

const SWORD: ItemDefinition = { id: 'sword', name: 'Sword <b>', rarity: 'common', equipSlot: 'mainhand', bonusAttackMin: 10, bonusAttackMax: 20, value: 8 };

const content = {
  items: { sword: SWORD, scrap: { id: 'scrap', name: 'Scrap', rarity: 'common' } },
  monsters: { rat: { id: 'rat', name: 'Rat <i>', drops: [{ itemId: 'sword', chance: 0.1 }] } },
  shops: { smith: { id: 'smith', name: 'Smith', inventory: [{ itemId: 'sword', price: 50 }] } },
  dungeons: {}, recipes: {}, quests: {}, skills: {}, sets: {}, world: { tiles: [], maps: [] },
} as unknown as ContentData;

const text = (html: string): string => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent!.replace(/\s+/g, ' ');
};

afterEach(() => { closeAllModals(); document.body.innerHTML = ''; });

describe('drop odds', () => {
  it('uses the chance in play, not the one stated', () => {
    const real = effectiveDropChance(0.1);
    expect(real).toBeGreaterThan(0.1);
    expect(dropOddsText(0.1)).toContain(formatChance(real));
    expect(dropOddsText(0.1)).toContain(`1 in ${Number(averageTries(real).toFixed(1))}`);
  });

  it('says when every kill drops it, and nothing for a chance that is not one', () => {
    expect(dropOddsText(1)).toBe('Every kill drops it');
    for (const bad of [0, -1, 1.5, NaN]) expect(dropOddsText(bad)).toBe('');
  });

  it('never rounds a rare chance to zero or a likely one to certain', () => {
    expect(formatChance(0.00001)).toBe('under 0.01%');
    expect(formatChance(0.99999)).toBe('over 99.9%');
    expect(formatChance(1)).toBe('100%');
  });
});

describe('item readouts', () => {
  it('shows what each upgrade makes of the item', () => {
    const shown = text(itemPreviewHtml(SWORD));
    expect(shown).toContain('+3');
    expect(shown).toContain('10–20 avg 15');
    expect(shown).toContain('13–26 avg 19.5');
    expect(shown).toContain('8g');
    expect(shown).toContain('14g');
  });

  it('offers no upgrades for something that is not worn, and flags a backwards range', () => {
    expect(text(itemPreviewHtml(content.items.scrap))).not.toContain('+1');
    expect(text(itemPreviewHtml({ ...SWORD, bonusAttackMin: 30 }))).toContain('The least is higher than the most: Attack');
  });

  it('lists every source with the odds after some kills', () => {
    const html = itemSourcesHtml('sword', content);
    expect(html).toContain('Rat &lt;i&gt;');
    expect(text(html)).toContain('50g each');
    expect(text(html)).toContain(formatChance(oddsWithin(effectiveDropChance(0.1), 10)));
    expect(text(itemSourcesHtml('scrap', content))).toContain('Nothing gives this item yet');
  });
});

describe('ItemsTab readouts', () => {
  const open = (readOnly = false): HTMLElement => {
    const ctx = { getDisplayContent: () => content, isReadOnly: () => readOnly, versionQueryParam: () => '', rerenderTab: vi.fn() } as unknown as AdminContext;
    new ItemsTab().openEntry('sword', ctx);
    return document.querySelector<HTMLElement>('#if-preview')!;
  };

  it('follows what is typed', () => {
    const preview = open();
    expect(preview.textContent).toContain('10–20');
    const max = document.querySelector<HTMLInputElement>('#if-atkMax')!;
    max.value = '40';
    max.dispatchEvent(new Event('input', { bubbles: true }));
    expect(preview.textContent).toContain('10–40');
    const kind = document.querySelector<HTMLSelectElement>('#if-use-kind')!;
    kind.value = 'portal';
    kind.dispatchEvent(new Event('input', { bubbles: true }));
    expect(preview.textContent).toContain('to your town');
    kind.value = 'scroll';
    kind.dispatchEvent(new Event('input', { bubbles: true }));
    expect(preview.textContent).toContain('In a dungeon or against a boss');
  });

  it('shows in a version that cannot be edited', () => {
    expect(open(true).textContent).toContain('10–20');
    expect(document.body.textContent).toContain('Where it comes from');
  });
});
