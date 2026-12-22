import { describe, expect, it } from 'vitest';
import { resolveItemVariant } from '@idle-party-rpg/shared';
import type { ItemDefinition, RecipeDefinition } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { DUNGEON, ROOM, STURDY, setupTravel } from './routeTravelFixture.js';
import type { RoomKey, TravelOptions, TravelWorld } from './routeTravelFixture.js';

const RUNE: ItemDefinition = { id: 'rune', name: 'Teleport Rune', rarity: 'common', value: 25, rune: true };
const DUST: ItemDefinition = { id: 'dust', name: 'Dust', rarity: 'common' };
const CARVE: RecipeDefinition = { id: 'carve', name: 'Carve a Rune', durationSeconds: 10, ingredients: [{ itemId: 'dust', quantity: 1 }], result: { itemId: 'rune', quantity: 1 } };
const keyOf = (room: RoomKey) => `rune~t${ROOM[room]}`;

async function runeWorld(usernames: string[], opts: TravelOptions = {}): Promise<TravelWorld> {
  const t = await setupTravel(usernames, { monster: STURDY, ...opts });
  const items: Record<string, ItemDefinition> = { rune: RUNE, dust: DUST };
  Object.assign(t.content, {
    getItem: (id: string) => resolveItemVariant(id, key => items[key]), getAllItems: () => items, itemTable: () => items,
    getRecipe: (id: string) => (id === 'carve' ? CARVE : undefined), getAllRecipes: () => ({ carve: CARVE }),
  });
  for (const username of usernames) t.sessions[username].addToInventory('dust', 5);
  return t;
}

const carve = (t: TravelWorld, username: string, roomId?: string) => t.sessions[username].handleCraftQueue('carve', 0, undefined, roomId);

function together(t: TravelWorld): void {
  t.befriend('ann', 'bo');
  t.join('ann', 'bo');
}

function refused(t: TravelWorld, username: string, message: RegExp, room: RoomKey = 'e1'): void {
  const from = t.roomOf(username);
  expect(t.pm.handleUsePortal(username, keyOf(room))).toEqual({ success: false, error: expect.stringMatching(message) });
  expect(t.roomOf(username)).toBe(from);
  expect(t.sessions[username].getInventoryCount(keyOf(room))).toBe(1);
}

describe('crafting a teleport rune', () => {
  it('leads to any walkable room the crafter has found, on any map, and to nothing else', async () => {
    const t = await runeWorld(['ann'], { walls: ['nook'] });
    t.reveal('ann', 'b0', 'nook');
    for (const roomId of [undefined, ROOM.p1, ROOM.nook, 'nowhere', '__proto__', 7 as never]) {
      expect(carve(t, 'ann', roomId)).toEqual({ ok: false, reason: 'no_destination' });
    }
    expect(t.sessions.ann.getInventoryCount('dust')).toBe(5);
    expect(carve(t, 'ann', ROOM.b0)).toEqual({ ok: true });
    t.sessions.ann.processCraftCompletions(10_000);
    expect(t.sessions.ann.getInventoryCount(keyOf('b0'))).toBe(1);
    expect(t.sessions.ann.getInventoryCount('rune')).toBe(0);
  });

  it('ends a job queued before the recipe made runes with the materials back, no XP and a plain word', async () => {
    const t = await runeWorld(['ann']);
    t.reveal('ann', 'e1');
    carve(t, 'ann', ROOM.e1);
    const save = structuredClone(t.sessions.ann.toSaveData());
    delete save.craftQueue!.jobs[0].destinationTileId;
    const back = PlayerSession.fromSaveData(save, t.grids, t.content);
    const xp = back.toSaveData().character!.craftXp;
    back.processCraftCompletions(10_000);
    expect(back.getInventoryCount('dust')).toBe(5);
    expect(back.getInventoryCount('rune')).toBe(0);
    expect(back.toSaveData().character!.craftXp).toBe(xp);
    expect(JSON.stringify(back.getState([]))).toContain('Carve a Rune now needs a room to lead to. You have your materials back.');
  });

  it('gives the materials back when the room picked is gone by the time the job ends', async () => {
    const t = await runeWorld(['ann']);
    t.reveal('ann', 'e1');
    carve(t, 'ann', ROOM.e1);
    const getTileById = t.content.getTileById.bind(t.content);
    Object.assign(t.content, { getTileById: (id: string) => (id === ROOM.e1 ? undefined : getTileById(id)) });
    t.sessions.ann.processCraftCompletions(10_000);
    expect(t.sessions.ann.getInventoryCount('dust')).toBe(5);
    expect(t.sessions.ann.getInventoryCount(keyOf('e1'))).toBe(0);
    expect(JSON.stringify(t.sessions.ann.getState([]))).toContain('The room Carve a Rune was to lead to is gone. You have your materials back.');
  });

  it('finishes offline for the room picked before a restart', async () => {
    const t = await runeWorld(['ann']);
    t.reveal('ann', 'e1');
    carve(t, 'ann', ROOM.e1);
    const back = PlayerSession.fromSaveData(structuredClone(t.sessions.ann.toSaveData()), t.grids, t.content);
    back.processCraftCompletions(10_000);
    expect(back.getInventoryCount(keyOf('e1'))).toBe(1);
  });

  it('gives the materials back when cancelled', async () => {
    const t = await runeWorld(['ann']);
    carve(t, 'ann', ROOM.w0);
    expect(t.sessions.ann.handleCraftCancel(0, 1)).toBe(true);
    expect(t.sessions.ann.getInventoryCount('dust')).toBe(5);
  });
});

describe('using a teleport rune', () => {
  it('takes the whole party to its room, across maps, and uses up one', async () => {
    const t = await runeWorld(['ann', 'bo']);
    together(t);
    for (const username of ['ann', 'bo']) t.reveal(username, 'b2');
    t.sessions.ann.addToInventory(keyOf('b2'), 2);
    expect(t.pm.handleUsePortal('ann', keyOf('b2'))).toEqual({ success: true });
    expect([t.roomOf('ann'), t.roomOf('bo')]).toEqual([ROOM.b2, ROOM.b2]);
    expect(t.sessions.ann.getInventoryCount(keyOf('b2'))).toBe(1);
    expect(t.logOf('bo')).toContain('A teleport rune took your party to Room b2.');
  });

  it('keeps the rune when the trip is refused', async () => {
    const t = await runeWorld(['ann', 'bo'], { gates: { e2: { minLevel: 5 } } });
    together(t);
    for (const username of ['ann', 'bo']) t.sessions[username].addToInventory(keyOf('e1'), 1);
    refused(t, 'bo', /leader can use a teleport rune/);
    refused(t, 'ann', /hasn't found that room/);
    t.reveal('ann', 'e1');
    refused(t, 'ann', /hasn't found that room/);

    for (const username of ['ann', 'bo']) t.reveal(username, 'e1', 'e2');
    t.sessions.ann.addToInventory(keyOf('e2'), 1);
    refused(t, 'ann', /level 5/i, 'e2');
    t.sessions.ann.addToInventory(keyOf('w0'), 1);
    refused(t, 'ann', /already there/, 'w0');
    expect(t.pm.partyBattles.enterDungeon(t.partyOf('ann'), DUNGEON.id)).toMatchObject({ success: true });
    refused(t, 'ann', /dungeon/i);
  });

  it('is refused once the room is gone, and for a blank or a missing one', async () => {
    const t = await runeWorld(['ann']);
    t.sessions.ann.addToInventory('rune~tlong-gone', 1);
    expect(t.pm.handleUsePortal('ann', 'rune~tlong-gone')).toEqual({ success: false, error: 'That room is gone.' });
    expect(t.sessions.ann.getInventoryCount('rune~tlong-gone')).toBe(1);
    t.sessions.ann.addToInventory('rune', 1);
    expect(t.pm.handleUsePortal('ann', 'rune')).toEqual({ success: false, error: expect.stringMatching(/leads nowhere/) });
    expect(t.sessions.ann.getInventoryCount('rune')).toBe(1);
    t.reveal('ann', 'e1');
    expect(t.pm.handleUsePortal('ann', keyOf('e1'))).toEqual({ success: false, error: expect.stringMatching(/don't have/) });
    expect(t.roomOf('ann')).toBe(ROOM.w0);
  });
});

describe('passing a teleport rune on', () => {
  it('goes through gifts and trades without telling the other player the room\'s name', async () => {
    const t = await runeWorld(['ann', 'bo']);
    t.befriend('ann', 'bo');
    const { ann, bo } = t.sessions;
    ann.addToInventory(keyOf('p1'), 2);
    expect(t.pm.sendGift('ann', 'bo', keyOf('p1'), 1)).toBeNull();
    expect(t.pm.proposeTrade('ann', 'bo', [{ itemId: keyOf('p1'), quantity: 1 }])).toBeNull();
    const state = bo.getState([]);
    expect(state.itemDefinitions[keyOf('p1')]).toMatchObject({ name: 'Teleport Rune', rune: true });
    expect(JSON.stringify(state)).not.toContain('Room p1');
    const [gift] = t.pm.mailboxes.getMailbox('bo');
    expect(t.pm.acceptGift('bo', gift.id)).toBeNull();
    expect(bo.getInventoryCount(keyOf('p1'))).toBe(1);
    expect(bo.handleSellItems(keyOf('p1'), 1)).toBeNull();
  });
});
