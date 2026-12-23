import { describe, expect, it } from 'vitest';
import { itemTableOf, resolveItemVariant } from '@idle-party-rpg/shared';
import type { ItemDefinition, SetDefinition } from '@idle-party-rpg/shared';
import { profileDefinitions } from '../src/game/ItemDefinitions.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const item = (id: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name: `Test ${id}`, rarity: 'common', ...extra });
const ITEMS = Object.fromEntries([
  item('boots', { equipSlot: 'foot', salvage: [{ itemId: 'scrap', quantity: 1 }] }), item('helm', { equipSlot: 'head' }), item('cap', { equipSlot: 'head' }),
  item('ruby', { socketable: true }), item('flame', { enchantment: true }), item('scrap'),
].map(def => [def.id, def]));
const SETS: Record<string, SetDefinition> = {
  walker: { id: 'walker', name: 'Walker', itemIds: ['boots', 'helm'], breakpoints: [] },
  mage_walker: { id: 'mage_walker', name: 'Mage Walker', itemIds: ['boots', 'cap'], breakpoints: [], classRestriction: ['Mage'] },
};
const KEY = 'boots~u1~sruby~eflame';

function testContent() {
  const content = itemRulesContent({ items: ITEMS });
  content.getItem = id => resolveItemVariant(id, key => ITEMS[key]);
  content.itemTable = () => itemTableOf(content.getItem);
  content.getAllSets = () => SETS;
  return content;
}

describe('definitions for enhanced copies', () => {
  it("name a profile's gems, enchant, salvage and sets", () => {
    const { itemDefinitions, setDefinitions } = profileDefinitions(testContent(), { foot: KEY, head: null }, 'Knight');
    expect(Object.keys(itemDefinitions).sort()).toEqual(['boots', KEY, 'flame', 'helm', 'ruby', 'scrap']);
    expect(Object.keys(setDefinitions)).toEqual(['walker']);
  });

  it('reach a player whose only pieces of a set are enhanced, worn or not', async () => {
    const session = await enterAsKnight(itemRulesManager(testContent(), ['hero']), 'hero', { [KEY]: 1 });
    const check = () => {
      const state = session.getState([]);
      expect(Object.keys(state.setDefinitions ?? {})).toEqual(['walker']);
      expect(Object.keys(state.itemDefinitions ?? {})).toEqual(expect.arrayContaining(['boots', KEY, 'flame', 'helm', 'ruby', 'scrap']));
    };
    check();
    expect(session.handleEquipItem(KEY)).toBe(true);
    check();
  });
});
