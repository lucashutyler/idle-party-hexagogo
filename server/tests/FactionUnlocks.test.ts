import { describe, expect, it } from 'vitest';
import type { FactionDefinition, QuestDefinition, ShopDefinition } from '@idle-party-rpg/shared';
import { factionUnlocks } from '../src/game/FactionUnlocks.js';

const OWLS: FactionDefinition = { id: 'owls', name: 'Owls', description: '', tiers: [{ name: 'Low', at: 0 }, { name: 'High', at: 50 }], min: 0, max: 100, killFloor: 0, killCap: 100 };
const HIGH = { factionId: 'owls', tier: 1 };
const QUESTS: Record<string, QuestDefinition> = {
  favour: { id: 'favour', name: 'Favour', description: '', scope: 'solo', objectives: [], rewards: [], requiredReputation: HIGH },
  second: { id: 'second', name: 'Second Favour', description: '', scope: 'solo', objectives: [], rewards: [], requiredReputation: HIGH, prerequisiteQuestIds: ['first'] },
  other: { id: 'other', name: 'Other', description: '', scope: 'solo', objectives: [], rewards: [], requiredReputation: { factionId: 'rats', tier: 1 } },
};
const STALL: ShopDefinition = { id: 'stall', name: 'Stall', requiredReputation: HIGH, inventory: [{ itemId: 'lamp', price: 1, requiredReputation: HIGH }, { itemId: 'gone', price: 1, requiredReputation: HIGH }] };

function unlocks({ rooms = [] as string[], done = [] as string[], shopIds = [] as string[], factionIds = ['owls', 'gone'] } = {}) {
  const content = {
    contentEpoch: 1, getQuestRevision: () => 1, getQuestCatalog: () => QUESTS, getWorld: () => ({ tiles: [{ id: 'roost', npcId: 'wren' }] }), getAllNpcs: () => ({ wren: { id: 'wren', questIds: Object.keys(QUESTS) } }),
    getFaction: (id: string) => (id === 'owls' ? OWLS : undefined), getShop: (id: string) => (id === 'stall' ? STALL : undefined), getItem: (id: string) => (id === 'lamp' ? { id, name: 'Lamp' } : undefined), getCosmetic: () => undefined,
  };
  return factionUnlocks(content as never, { factionIds, shopIds, completedQuestIds: new Set(done), isRoomFound: id => rooms.includes(id) });
}

describe('what a rank opens', () => {
  it('names nothing the player has not met', () => {
    expect(unlocks()).toBeUndefined();
    expect(unlocks({ rooms: ['elsewhere'], done: ['first'], shopIds: ['unknown'] })).toBeUndefined();
  });

  it('names a quest once its giver is found and the quests before it are done', () => {
    expect(unlocks({ rooms: ['roost'] })).toEqual({ owls: [{ tier: 1, kind: 'quest', name: 'Favour' }] });
    expect(unlocks({ rooms: ['roost'], done: ['first'] })!.owls.map(({ name }) => name)).toEqual(['Favour', 'Second Favour']);
  });

  it('names a shop and its goods, without goods that no longer exist', () => {
    expect(unlocks({ shopIds: ['stall'] })).toEqual({ owls: [{ tier: 1, kind: 'shop', name: 'Stall' }, { tier: 1, kind: 'goods', name: 'Lamp', shop: 'Stall' }] });
  });

  it('says nothing of a faction that has not heard of the player', () => {
    expect(unlocks({ factionIds: [], rooms: ['roost'], shopIds: ['stall'] })).toBeUndefined();
  });
});
