import { describe, expect, it } from 'vitest';
import { indexItemSources } from '../src/systems/ItemSources';
import type { ItemSourceContent } from '../src/systems/ItemSources';

describe('indexItemSources', () => {
  it('lists every way to get an item, and leaves out items nothing gives', () => {
    const content = {
      monsters: [{ id: 'rat', name: 'Rat', drops: [{ itemId: 'hide', chance: 0.2 }] }, { id: 'wisp', name: 'Wisp' }],
      dungeons: [{
        id: 'pit', name: 'Pit',
        floors: [{ floorNumber: 2, rewards: [{ itemId: 'hide', chance: 0.5, minQty: 2, maxQty: 3 }] }, { floorNumber: 1 }],
        firstClearRewards: [{ itemId: 'hide', chance: 1 }],
      }],
      shops: [{ id: 'stall', name: 'Stall', inventory: [{ itemId: 'hide', price: 7 }] }],
      recipes: [{ id: 'tan', name: 'Tan', result: { itemId: 'hide', quantity: 4 } }, { id: 'sharpen', name: 'Sharpen' }],
      quests: [{ id: 'q', name: 'Q', rewards: [{ kind: 'item', itemId: 'hide', quantity: 5 }, { kind: 'gold', amount: 9 }] }],
      items: [{ id: 'boots', name: 'Boots', salvage: [{ itemId: 'hide', quantity: 1 }] }, { id: 'hide', name: 'Hide' }],
      tileTypes: [{ id: 'den', name: 'Den', harvest: { loot: [{ itemId: 'hide', chance: 0.5, maxQty: 2 }] } }, { id: 'road', name: 'Road' }],
      rooms: [{ id: 'r1', name: 'Lair', harvest: { loot: [{ itemId: 'hide', chance: 1 }] } }, { id: 'r2', name: 'Yard', harvest: 'none' }],
    } as unknown as ItemSourceContent;

    const index = indexItemSources(content);
    expect([...index.keys()]).toEqual(['hide']);
    expect(index.get('hide')).toEqual([
      { kind: 'monster', id: 'rat', name: 'Rat', chance: 0.2 },
      { kind: 'dungeon', id: 'pit', name: 'Pit', chance: 0.5, minQty: 2, maxQty: 3, floor: 2 },
      { kind: 'dungeon', id: 'pit', name: 'Pit', chance: 1, minQty: 1, maxQty: 1 },
      { kind: 'shop', id: 'stall', name: 'Stall', price: 7 },
      { kind: 'recipe', id: 'tan', name: 'Tan', minQty: 4, maxQty: 4 },
      { kind: 'quest', id: 'q', name: 'Q', minQty: 5, maxQty: 5 },
      { kind: 'salvage', id: 'boots', name: 'Boots', chance: 1, minQty: 1, maxQty: 1 },
      { kind: 'harvest', id: 'den', name: 'Den', chance: 0.5, minQty: 1, maxQty: 2 },
      { kind: 'harvest', id: 'r1', name: 'Lair', chance: 1, minQty: 1, maxQty: 1 },
    ]);
  });
});
