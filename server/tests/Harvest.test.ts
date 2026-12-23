import { describe, expect, it } from 'vitest';
import { MAX_STACK } from '@idle-party-rpg/shared';
import type { HarvestNode, HarvestOverride, ItemDefinition, QuestDefinition, TileTypeDefinition } from '@idle-party-rpg/shared';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { DUNGEON, ROOM, STURDY, setupTravel } from './routeTravelFixture.js';
import type { RoomKey, TravelWorld } from './routeTravelFixture.js';

const MINUTE = 60_000;
const NOW = Date.now();
const ITEMS: Record<string, ItemDefinition> = Object.fromEntries(['ore', 'gem', 'herb'].map(id => [id, { id, name: `Test ${id}`, rarity: 'common' }]));
const ORE_QUEST: QuestDefinition = {
  id: 'q_ore', name: 'Ore', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'ore', count: 2 }], rewards: [],
};

const node = (extra: Partial<HarvestNode> = {}): HarvestNode => ({ name: 'Iron vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1, minQty: 2 }], ...extra });

/** Every plain room has `typeNode`; `rooms` have a say of their own. */
async function mine(usernames: string[], typeNode?: HarvestNode, rooms: Partial<Record<RoomKey, HarvestOverride>> = {}): Promise<TravelWorld> {
  const t = await setupTravel(usernames, { monster: STURDY, quests: [ORE_QUEST] });
  const types: Record<string, TileTypeDefinition> = {
    plains: { ...t.content.getTileType('plains')!, harvest: typeNode },
    cliff: t.content.getTileType('cliff')!,
  };
  Object.assign(t.content, {
    getItem: (id: string) => ITEMS[id], getAllItems: () => ITEMS, itemTable: () => ITEMS,
    getTileType: (id: string) => types[id], getAllTileTypes: () => types,
  });
  for (const [key, harvest] of Object.entries(rooms) as [RoomKey, HarvestOverride][]) t.world.tiles.find(room => room.id === ROOM[key])!.harvest = harvest;
  t.bump();
  return t;
}

const held = (t: TravelWorld, username: string, itemId = 'ore') => t.sessions[username].getInventoryCount(itemId);
const seen = (t: TravelWorld, username: string) => t.sessions[username].getState([]).harvest;
const refused = (message: RegExp) => ({ type: 'error', code: 'harvest_refused', message: expect.stringMatching(message) });
const reload = (t: TravelWorld, username: string, edit: (save: PlayerSaveData) => void = () => {}): PlayerSession => {
  const save = JSON.parse(JSON.stringify(t.sessions[username].toSaveData())) as PlayerSaveData;
  edit(save);
  return PlayerSession.fromSaveData(save, t.grids, t.content);
};

describe('harvesting', () => {
  it('gives the loot, says so and starts the wait', async () => {
    const t = await mine(['ann'], node({ icon: '⛏️', verb: 'Mine' }));
    expect(seen(t, 'ann')).toEqual({ name: 'Iron vein', icon: '⛏️', verb: 'Mine' });
    expect(t.sessions.ann.handleHarvest(NOW)).toBeNull();
    expect(held(t, 'ann')).toBe(2);
    expect(t.logOf('ann')).toContain('Iron vein: 2 Test ore');
    expect(seen(t, 'ann')!.readyAt).toBe(NOW + 60 * MINUTE);

    expect(t.sessions.ann.handleHarvest(NOW + 18 * MINUTE)).toEqual(refused(/^You can use Iron vein again in 42 min\.$/));
    expect(held(t, 'ann')).toBe(2);
    expect(t.sessions.ann.handleHarvest(NOW + 60 * MINUTE)).toBeNull();
    expect(held(t, 'ann')).toBe(4);
  });

  it('calls it Harvest when the node has no word of its own, and never sends the loot', async () => {
    const t = await mine(['ann'], node(), { w1: node({ name: 'Own vein' }) });
    expect(seen(t, 'ann')).toEqual({ name: 'Iron vein', verb: 'Harvest' });
    const { tiles, tileTypes } = JSON.parse(JSON.stringify(t.sessions.ann.getWorldData()));
    expect(tiles.find((r: { id: string }) => r.id === ROOM.w1).harvest).toEqual({ name: 'Own vein', waitMinutes: 60 });
    expect(tileTypes.plains.harvest).toEqual({ name: 'Iron vein', waitMinutes: 60 });
    expect(JSON.stringify([tiles, tileTypes, t.sessions.ann.getState([])])).not.toContain('loot');
    expect(t.world.tiles.find(r => r.id === ROOM.w1)!.harvest).toHaveProperty('loot');
  });

  it('shares one wait between rooms that use the type\'s node, and keeps one per room with its own', async () => {
    const t = await mine(['ann'], node(), { e1: node({ name: 'Own vein' }), e2: 'none' });
    expect(t.sessions.ann.handleHarvest(NOW)).toBeNull();
    t.placeParty('ann', 'w1');
    expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/again in 1 h/));
    t.placeParty('ann', 'e1');
    expect(t.sessions.ann.handleHarvest(NOW)).toBeNull();
    t.placeParty('ann', 'e2');
    expect(seen(t, 'ann')).toBeUndefined();
    expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/nothing to harvest/));
  });

  it('is each party member\'s own, leader or not', async () => {
    const t = await mine(['ann', 'bo'], node());
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    expect(t.sessions.bo.handleHarvest(NOW)).toBeNull();
    expect(seen(t, 'ann')!.readyAt).toBeUndefined();
    expect(t.sessions.ann.handleHarvest(NOW)).toBeNull();
    expect([held(t, 'ann'), held(t, 'bo')]).toEqual([2, 2]);
  });

  it('keeps the wait when the party changes', async () => {
    const t = await mine(['ann', 'bo'], node());
    expect(t.sessions.bo.handleHarvest(NOW)).toBeNull();
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    expect(t.sessions.bo.handleHarvest(NOW)).toEqual(refused(/again in/));
  });

  it('moves collect quests along', async () => {
    const t = await mine(['ann'], node());
    t.sessions.ann.quests.loadFromSaveData({
      active: [{ questId: ORE_QUEST.id, status: 'in_progress', progress: [0], acceptedAt: '' }], completed: [], weeklyCompletions: {},
    });
    expect(t.sessions.ann.handleHarvest(NOW)).toBeNull();
    expect(t.sessions.ann.quests.getProgress(ORE_QUEST.id)?.status).toBe('ready');
  });
});

describe('refusals start no wait', () => {
  it('needs the level', async () => {
    const t = await mine(['ann'], node({ minLevel: 3 }));
    expect(seen(t, 'ann')).toEqual({ name: 'Iron vein', verb: 'Harvest', lockedLevel: 3 });
    expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/needs level 3/));
    t.levelTo('ann', 3);
    expect(seen(t, 'ann')).toEqual({ name: 'Iron vein', verb: 'Harvest' });
    expect(t.sessions.ann.handleHarvest(NOW)).toBeNull();
  });

  it('is off inside a dungeon', async () => {
    const t = await mine(['ann'], node());
    expect(t.pm.handleEnterDungeon('ann', 0, 0, DUNGEON.id)).toBeNull();
    expect(seen(t, 'ann')).toBeUndefined();
    expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/dungeon/));
    expect(t.sessions.ann.toSaveData().harvestReadyAt).toBeUndefined();
  });

  it('needs something for this class', async () => {
    const t = await mine(['ann'], node({ loot: [{ itemId: 'ore', chance: 1, classRestriction: ['Mage'] }, { itemId: 'gone', chance: 1 }] }));
    expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/your class/));
    expect(seen(t, 'ann')!.readyAt).toBeUndefined();
  });

  it('needs room for at least one thing, and says what was left behind', async () => {
    const t = await mine(['ann'], node({ loot: [{ itemId: 'ore', chance: 1, minQty: 3 }, { itemId: 'gem', chance: 0.5 }] }));
    t.sessions.ann.addToInventory('ore', MAX_STACK - 1);
    t.sessions.ann.addToInventory('gem', MAX_STACK);
    expect(t.sessions.ann.handleHarvest(NOW, () => 0)).toBeNull();
    expect(held(t, 'ann')).toBe(MAX_STACK);
    expect(t.sessions.ann.toSaveData().weekStats!.current).toMatchObject({ monsters: 0, items: 1 });
    expect(t.logOf('ann')).toEqual(expect.arrayContaining(['Iron vein: 1 Test ore', expect.stringMatching(/^Bags full: 3 items/)]));

    expect(t.sessions.ann.handleHarvest(NOW + 60 * MINUTE)).toEqual(refused(/no room/));
    t.sessions.ann.removeFromInventory('gem', 1);
    expect(t.sessions.ann.handleHarvest(NOW + 60 * MINUTE)).toBeNull();
  });
});

it('starts the wait when the rolls give nothing', async () => {
  const t = await mine(['ann'], node({ loot: [{ itemId: 'ore', chance: 0.5 }] }));
  expect(t.sessions.ann.handleHarvest(NOW, () => 0.9)).toBeNull();
  expect(held(t, 'ann')).toBe(0);
  expect(t.logOf('ann')).toContain('Iron vein: You found nothing this time.');
  expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/again/));
});

describe('the wait in a save', () => {
  it('outlives a restart, and a world without nodes saves nothing', async () => {
    const t = await mine(['ann', 'bo'], node(), { w0: node({ waitMinutes: 90 }) });
    t.sessions.ann.handleHarvest(NOW);
    expect(t.sessions.ann.toSaveData().harvestReadyAt).toEqual({ [`room:${ROOM.w0}`]: NOW + 90 * MINUTE });
    expect(reload(t, 'ann').toSaveData().harvestReadyAt).toEqual({ [`room:${ROOM.w0}`]: NOW + 90 * MINUTE });
    expect(t.sessions.bo.toSaveData()).toMatchObject({ harvestReadyAt: undefined });
  });

  it('drops what is over, malformed or gone, and caps the rest', async () => {
    const t = await mine(['ann'], node());
    const restored = reload(t, 'ann', save => {
      save.harvestReadyAt = {
        'type:plains': NOW + 400 * 24 * 60 * MINUTE, 'type:gone': NOW + MINUTE, 'room:gone': NOW + MINUTE, [`room:${ROOM.w1}`]: NOW - MINUTE,
        [`room:${ROOM.w2}`]: 'soon' as never, plains: NOW + MINUTE, constructor: NOW + MINUTE,
      };
    });
    const waits = restored.toSaveData().harvestReadyAt!;
    expect(Object.keys(waits)).toEqual(['type:plains']);
    expect(waits['type:plains']).toBeLessThanOrEqual(Date.now() + 7 * 24 * 60 * MINUTE);
    for (const bad of [null, 5, 'x', []]) expect(reload(t, 'ann', save => { save.harvestReadyAt = bad as never; }).toSaveData().harvestReadyAt).toBeUndefined();
  });

  it('never lasts longer than one whole wait of the node as it is now', async () => {
    const t = await mine(['ann'], node({ waitMinutes: 600 }));
    t.sessions.ann.handleHarvest(NOW);
    t.content.getTileType('plains')!.harvest!.waitMinutes = 10;
    expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/in 10 min/));
    expect(t.sessions.ann.handleHarvest(NOW + 6 * MINUTE)).toEqual(refused(/in 4 min/));
    expect(t.sessions.ann.handleHarvest(NOW + 10 * MINUTE)).toBeNull();
  });

  it('counts down after the clock is set back', async () => {
    const t = await mine(['ann'], node({ waitMinutes: 10 }));
    t.sessions.ann.handleHarvest(NOW);
    const earlier = NOW - 300 * MINUTE;
    expect(t.sessions.ann.handleHarvest(earlier)).toEqual(refused(/in 10 min/));
    expect(t.sessions.ann.handleHarvest(earlier + 10 * MINUTE)).toBeNull();
  });

  it('is cleared by a master reset', async () => {
    const t = await mine(['ann'], node());
    t.sessions.ann.handleHarvest(NOW);
    t.pm.masterReset();
    expect(t.pm.getSessionByUsername('ann')!.toSaveData().harvestReadyAt).toBeUndefined();
  });
});

it('leaves a world without nodes as it was', async () => {
  const t = await mine(['ann']);
  expect(seen(t, 'ann')).toBeUndefined();
  expect(t.sessions.ann.handleHarvest(NOW)).toEqual(refused(/nothing to harvest/));
  expect(JSON.stringify([t.sessions.ann.toSaveData(), t.sessions.ann.getState([]), t.sessions.ann.getWorldData()])).not.toContain('arvest"');
});
