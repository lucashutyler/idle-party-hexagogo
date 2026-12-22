import { describe, expect, it } from 'vitest';
import type { ItemDefinition, RecipeDefinition, TileTypeDefinition } from '@idle-party-rpg/shared';
import { DUNGEON, ROOM, STURDY, setupTravel } from './routeTravelFixture.js';
import type { TravelWorld } from './routeTravelFixture.js';

const ITEMS: Record<string, ItemDefinition> = {
  ore: { id: 'ore', name: 'Ore', rarity: 'common' },
  bar: { id: 'bar', name: 'Bar', rarity: 'common' },
  sword: { id: 'sword', name: 'Sword', rarity: 'common', equipSlot: 'mainhand', material: 'metal', bonusAttackMax: 10 },
};
const RECIPES: Record<string, RecipeDefinition> = {
  bar: { id: 'bar', name: 'Bar', durationSeconds: 10, ingredients: [{ itemId: 'ore', quantity: 1 }], result: { itemId: 'bar', quantity: 1 }, stationTypeIds: ['forge'] },
  loose: { id: 'loose', name: 'Loose Bar', durationSeconds: 10, ingredients: [{ itemId: 'ore', quantity: 1 }], result: { itemId: 'bar', quantity: 1 } },
  hone: { id: 'hone', name: 'Hone', durationSeconds: 10, ingredients: [], enhance: { action: 'upgrade', toLevel: 1 }, stationTypeIds: ['forge'] },
};
const AWAY = { ok: false, reason: 'wrong_station' };

/** The room w1 is a forge; the dungeon's entrance is there too when asked. */
async function smithy(usernames: string[], entranceAtForge = false): Promise<TravelWorld> {
  const t = await setupTravel(usernames, { monster: STURDY, ...(entranceAtForge ? { dungeonAt: 'w1' as const } : {}) });
  const types: Record<string, TileTypeDefinition> = {
    plains: t.content.getTileType('plains')!, cliff: t.content.getTileType('cliff')!,
    forge: { id: 'forge', name: 'Forge', icon: '🔥', color: '#aa3300', traversable: true },
  };
  Object.assign(t.content, {
    getItem: (id: string) => ITEMS[id], getAllItems: () => ITEMS, itemTable: () => ITEMS,
    getRecipe: (id: string) => RECIPES[id], getAllRecipes: () => RECIPES,
    getTileType: (id: string) => types[id], getAllTileTypes: () => types,
  });
  t.world.tiles.find(room => room.id === ROOM.w1)!.type = 'forge';
  t.bump();
  for (const username of usernames) t.sessions[username].addToInventory('ore', 5);
  return t;
}

describe('a recipe that starts in a kind of room', () => {
  it('starts only there, keeps running once the party walks on, and can be cancelled anywhere', async () => {
    const t = await smithy(['ann']);
    const { ann } = t.sessions;
    t.placeParty('ann', 'w0');
    expect(ann.handleCraftQueue('bar', 0)).toEqual(AWAY);
    expect(ann.getInventoryCount('ore')).toBe(5);
    expect(ann.handleCraftQueue('loose', 0)).toEqual({ ok: true });

    t.placeParty('ann', 'w1');
    for (let i = 0; i < 2; i++) expect(ann.handleCraftQueue('bar', 0)).toEqual({ ok: true });
    t.placeParty('ann', 'w0');
    expect(ann.handleCraftCancel(2, 1)).toBe(true);
    expect(ann.getInventoryCount('ore')).toBe(3);
    ann.processCraftCompletions(20_000);
    expect(ann.getInventoryCount('bar')).toBe(2);
    expect(ann.handleCraftQueue('bar', 20_000)).toEqual(AWAY);
  });

  it('starts for every party member standing there, leader or not', async () => {
    const t = await smithy(['ann', 'bo']);
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    t.placeParty('ann', 'w1');
    expect(t.sessions.bo.handleCraftQueue('bar', 0)).toEqual({ ok: true });
  });

  it('never starts in a dungeon, even one entered from the right room', async () => {
    const t = await smithy(['ann'], true);
    t.placeParty('ann', 'w1');
    expect(t.pm.handleEnterDungeon('ann', 1, 0, DUNGEON.id)).toBeNull();
    expect(t.sessions.ann.handleCraftQueue('bar', 0)).toEqual(AWAY);
    expect(t.sessions.ann.handleCraftQueue('loose', 0)).toEqual({ ok: true });
  });

  it('lets a friend ask from anywhere, and waits until the crafter is there to accept', async () => {
    const t = await smithy(['ann', 'bo']);
    t.befriend('ann', 'bo');
    t.placeParty('ann', 'w0');
    t.placeParty('bo', 'w0');
    t.sessions.ann.addToInventory('sword', 1);
    expect(t.pm.requestCommission('ann', 'bo', 'hone', { targetKey: 'sword' }, 0, 0)).toBeNull();
    const [{ id }] = t.pm.commissions.all();
    expect(t.pm.respondCommission('bo', id, true, 0)).toMatch(/kind of room/);
    expect(t.pm.commissions.get(id)).toMatchObject({ owner: 'ann' });
    expect(t.pm.commissions.get(id)!.acceptedAt).toBeUndefined();
    t.placeParty('bo', 'w1');
    expect(t.pm.respondCommission('bo', id, true, 0)).toBeNull();
    expect(t.sessions.bo.craftQueueLength()).toBe(1);
  });

  it('doesn\'t bind a town artisan', async () => {
    const t = await smithy(['ann']);
    const { ann } = t.sessions;
    const shop = { id: 'smith', name: 'Smith', inventory: [], services: [{ recipeId: 'hone', price: 5 }] };
    ann.getCurrentShop = () => shop;
    t.placeParty('ann', 'w0');
    ann.addToInventory('sword', 1);
    ann.grantGold(5, 'gold_gifts');
    expect(ann.handleArtisanOrder('hone', { targetKey: 'sword' }, 0)).toBeNull();
  });
});
