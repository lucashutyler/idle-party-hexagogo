import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECALL_COOLDOWN_MS } from '@idle-party-rpg/shared';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { DUNGEON, ROOM, STURDY, setupTravel } from './routeTravelFixture.js';
import type { RoomKey, TravelOptions, TravelWorld } from './routeTravelFixture.js';

const SCROLL: ItemDefinition = { id: 'scroll', name: 'Portal Scroll', rarity: 'common', portal: true };
const ROPE: ItemDefinition = { id: 'rope', name: 'Rope', rarity: 'common' };
const ITEMS: Record<string, ItemDefinition> = { scroll: SCROLL, rope: ROPE };

async function portalWorld(usernames: string[], towns: RoomKey[] = ['e1'], opts: TravelOptions = {}): Promise<TravelWorld> {
  const t = await setupTravel(usernames, { monster: STURDY, ...opts });
  Object.assign(t.content, { getItem: (id: string) => ITEMS[id], getAllItems: () => ITEMS, itemTable: () => ITEMS });
  for (const key of towns) t.world.tiles.find(room => room.id === ROOM[key])!.type = 'town';
  t.bump();
  return t;
}

const scrolls = (t: TravelWorld, username: string) => t.sessions[username].getInventoryCount('scroll');

function bindAt(t: TravelWorld, username: string, room: RoomKey): void {
  t.placeParty(username, room);
  expect(t.sessions[username].handleBindTown()).toBeNull();
}

describe('binding to a town', () => {
  it('works only in a town room', async () => {
    const t = await portalWorld(['ann']);
    expect(t.sessions.ann.handleBindTown()).toMatchObject({ code: 'item_use_refused', message: expect.stringMatching(/town/) });
    expect(t.sessions.ann.getPortalRoomId()).toBe(ROOM.w0);
    bindAt(t, 'ann', 'e1');
    expect(t.sessions.ann.getPortalRoomId()).toBe(ROOM.e1);
    expect(t.sessions.ann.toSaveData().boundRoomId).toBe(ROOM.e1);
    expect(t.sessions.ann.getState([]).character?.boundRoomId).toBe(ROOM.e1);
  });

  it('works at an inn in any kind of room, and forgets it once the inn is gone', async () => {
    const t = await portalWorld(['ann'], []);
    const inn = t.world.tiles.find(room => room.id === ROOM.e1)!;
    inn.inn = { open: true, name: 'The Lantern' };
    t.bump();
    bindAt(t, 'ann', 'e1');
    expect(t.logOf('ann')).toContain('The Lantern is now your town. Returning to town and town portals bring you here.');
    t.placeParty('ann', 'w0');
    expect(t.pm.handleRecall('ann')).toEqual({ success: true });
    expect(t.roomOf('ann')).toBe(ROOM.e1);
    expect(PlayerSession.fromSaveData(JSON.parse(JSON.stringify(t.sessions.ann.toSaveData())) as PlayerSaveData, t.sessions.ann['grids'], t.content).getPortalRoomId()).toBe(ROOM.e1);
    delete inn.inn;
    t.bump();
    expect(t.sessions.ann.getPortalRoomId()).toBe(ROOM.w0);
    expect(t.sessions.ann.handleBindTown()).toMatchObject({ message: 'Only a town or an inn can be your town.' });
  });

  it('falls back to the start room when the town is gone', async () => {
    const t = await portalWorld(['ann']);
    bindAt(t, 'ann', 'e1');
    t.world.tiles.find(room => room.id === ROOM.e1)!.type = 'plains';
    expect(t.sessions.ann.getPortalRoomId()).toBe(ROOM.w0);
  });

  it('tells the client the town in a world without portals too, for returning to it', async () => {
    const t = await setupTravel(['ann']);
    expect(t.sessions.ann.getState([]).character?.boundRoomId).toBe(ROOM.w0);
  });
});

describe('reading a town portal', () => {
  it('takes the whole party there for one scroll, across maps', async () => {
    const t = await portalWorld(['ann', 'bo']);
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'b0');
    t.hire('ann');
    t.sessions.ann.addToInventory('scroll', 2);

    expect(t.pm.handleUsePortal('ann', 'scroll')).toEqual({ success: true });
    expect(t.roomOf('ann')).toBe(ROOM.e1);
    expect(t.roomOf('bo')).toBe(ROOM.e1);
    expect(scrolls(t, 'ann')).toBe(1);
    expect(t.hires('ann')).toBe(0);
    expect(t.logOf('bo')).toContain('A town portal took your party to Room e1.');
  });

  it('forgets a route the party was on', async () => {
    const t = await portalWorld(['ann']);
    t.reveal('ann', 'w1', 'w2');
    t.placeParty('ann', 'w1');
    t.sessions.ann.addToInventory('scroll', 1);
    t.pm.handleMoveToRoom('ann', ROOM.w2);
    expect(t.pm.handleUsePortal('ann', 'scroll')).toEqual({ success: true });
    expect(t.pm.partyBattles.getRoute?.(t.partyOf('ann')) ?? null).toBeNull();
    expect(t.roomOf('ann')).toBe(ROOM.w0);
  });

  async function refused(t: TravelWorld, username: string, message: RegExp, itemId = 'scroll'): Promise<void> {
    const room = t.roomOf(username);
    const held = scrolls(t, username);
    expect(t.pm.handleUsePortal(username, itemId)).toEqual({ success: false, error: expect.stringMatching(message) });
    expect(t.roomOf(username)).toBe(room);
    expect(scrolls(t, username)).toBe(held);
  }

  it('is refused to a plain member', async () => {
    const t = await portalWorld(['ann', 'bo']);
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    t.placeParty('ann', 'w1');
    t.sessions.bo.addToInventory('scroll', 1);
    await refused(t, 'bo', /owner or a leader/);
  });

  it('is refused without a scroll, with another item, and when already there', async () => {
    const t = await portalWorld(['ann']);
    t.sessions.ann.addToInventory('rope', 1);
    await refused(t, 'ann', /don't have/);
    await refused(t, 'ann', /opens no portal/, 'rope');
    t.sessions.ann.addToInventory('scroll', 1);
    await refused(t, 'ann', /already there/);
  });

  it('never leaves a dungeon run', async () => {
    const t = await portalWorld(['ann']);
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'w0');
    t.sessions.ann.addToInventory('scroll', 1);
    expect(t.pm.partyBattles.enterDungeon(t.partyOf('ann'), DUNGEON.id)).toMatchObject({ success: true });
    await refused(t, 'ann', /dungeon/i);
    expect(t.sessions.ann.handleBindTown()?.message).toMatch(/dungeon/);
  });

  it('keeps the gate of the town for every member', async () => {
    const t = await portalWorld(['ann', 'bo'], ['e1'], { gates: { e1: { minLevel: 5 } } });
    t.levelTo('ann', 5);
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'w0');
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    t.reveal('bo', 'e1');
    t.sessions.ann.addToInventory('scroll', 1);
    await refused(t, 'ann', /level 5/i);
    t.levelTo('bo', 5);
    expect(t.pm.handleUsePortal('ann', 'scroll')).toEqual({ success: true });
  });

  it('waits until every member has found the town', async () => {
    const t = await portalWorld(['ann', 'bo']);
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'w0');
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    t.sessions.ann.addToInventory('scroll', 1);
    await refused(t, 'ann', /hasn't found/);
  });

  it('starts a new fight on arrival', async () => {
    const t = await portalWorld(['ann']);
    t.placeParty('ann', 'w1');
    t.sessions.ann.addToInventory('scroll', 1);
    const restart = vi.spyOn(t.timerOf('ann'), 'restartBattle');
    t.pm.handleUsePortal('ann', 'scroll');
    expect(restart).toHaveBeenCalledOnce();
  });
});

describe('returning to town', () => {
  const START = Date.UTC(2026, 5, 10, 12);
  const recall = (t: TravelWorld, username: string, now = START) => t.pm.handleRecall(username, now);

  beforeEach(() => { vi.useFakeTimers({ now: START, toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('takes the whole party to the player\'s town for free, then makes that player wait', async () => {
    const t = await portalWorld(['ann', 'bo']);
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'b0');
    expect(recall(t, 'ann')).toEqual({ success: true });
    expect([t.roomOf('ann'), t.roomOf('bo')]).toEqual([ROOM.e1, ROOM.e1]);
    expect(t.logOf('bo')).toContain('Your party returned to Room e1.');
    expect(t.sessions.ann.getState([]).character?.recallReadyAt).toBe(START + RECALL_COOLDOWN_MS);
    expect(t.sessions.bo.getState([]).character).not.toHaveProperty('recallReadyAt');

    t.placeParty('ann', 'b0');
    expect(recall(t, 'ann', START + RECALL_COOLDOWN_MS - 1)).toEqual({ success: false, error: expect.stringMatching(/in 1 minute\./) });
    expect(t.roomOf('ann')).toBe(ROOM.b0);
    expect(recall(t, 'ann', START + RECALL_COOLDOWN_MS)).toEqual({ success: true });
  });

  it('goes to the start room for a player with no town', async () => {
    const t = await portalWorld(['ann']);
    t.placeParty('ann', 'b0');
    expect(recall(t, 'ann')).toEqual({ success: true });
    expect(t.roomOf('ann')).toBe(ROOM.w0);
  });

  it('starts no wait when it is refused', async () => {
    const t = await portalWorld(['ann', 'bo']);
    expect(recall(t, 'ann')).toEqual({ success: false, error: expect.stringMatching(/already there/) });
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'w0');
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    expect(recall(t, 'ann')).toEqual({ success: false, error: expect.stringMatching(/hasn't found/) });
    expect(recall(t, 'bo')).toEqual({ success: false, error: expect.stringMatching(/owner or a leader/) });
    expect(t.pm.partyBattles.enterDungeon(t.partyOf('ann'), DUNGEON.id)).toMatchObject({ success: true });
    expect(recall(t, 'ann')).toEqual({ success: false, error: expect.stringMatching(/dungeon/i) });
    for (const session of Object.values(t.sessions)) expect(session.getRecallReadyAt(START)).toBeLessThanOrEqual(START);
  });

  it('is refused into a gated town', async () => {
    const t = await portalWorld(['ann', 'bo'], ['e1'], { gates: { e1: { minLevel: 5 } } });
    t.levelTo('ann', 5);
    bindAt(t, 'ann', 'e1');
    t.placeParty('ann', 'w0');
    t.befriend('ann', 'bo');
    t.join('ann', 'bo');
    t.reveal('bo', 'e1');
    expect(recall(t, 'ann')).toEqual({ success: false, error: expect.stringMatching(/level 5/i) });
  });

  it('keeps the wait over a restart, never longer than a whole one', async () => {
    const t = await portalWorld(['ann']);
    t.placeParty('ann', 'w1');
    recall(t, 'ann');
    const save = t.sessions.ann.toSaveData();
    expect(save.recallReadyAt).toBe(START + RECALL_COOLDOWN_MS);
    const load = (recallReadyAt: unknown) => PlayerSession.fromSaveData({ ...save, recallReadyAt } as PlayerSaveData, t.grids, t.content).getRecallReadyAt(START);
    expect(load(save.recallReadyAt)).toBe(START + RECALL_COOLDOWN_MS);
    expect(load(START + 99 * RECALL_COOLDOWN_MS)).toBe(START + RECALL_COOLDOWN_MS);
    expect(load(undefined)).toBe(0);
    expect(load('soon')).toBe(0);
    vi.setSystemTime(START + RECALL_COOLDOWN_MS);
    expect(t.sessions.ann.toSaveData().recallReadyAt).toBeUndefined();
  });
});
