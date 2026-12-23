import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonDefinition, DungeonEntryRequirements } from '@idle-party-rpg/shared';
import { GATHER_MS, QUEUE_OFFLINE_MS } from '../src/game/social/DungeonFinder.js';
import { encodeStatePush, prepareStatePush } from '../src/game/StatePush.js';
import type { SentStateFields } from '../src/game/StatePush.js';
import { ROOM, setupRouteWorld } from './partyRouteFixture.js';
import type { RouteWorld, RouteWorldOptions } from './partyRouteFixture.js';

const CRYPT = 'crypt';
const crypt = (entryRequirements: DungeonEntryRequirements = { maxPartySize: 2 }): DungeonDefinition =>
  ({ id: CRYPT, name: 'The Crypt', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [] }], entryRequirements });

async function finderWorld(names: string[], opts: RouteWorldOptions & { rules?: DungeonEntryRequirements } = {}): Promise<RouteWorld> {
  const w = await setupRouteWorld(names, { ...opts, dungeon: { definition: crypt(opts.rules), entrance: 'camp' } });
  for (const name of names) {
    findEntrance(w, name);
    for (const ws of w.pm['playerConnections'].get(name)!) w.pm.setPresence(ws, true);
  }
  return w;
}

function findEntrance(w: RouteWorld, name: string): void {
  w.sessions[name]['unlockSystem']['unlockedKeys'].add(ROOM.camp);
}

const stateOf = (w: RouteWorld, name: string) => w.pm.dungeonFinder.viewFor(name);
const groupIdOf = (w: RouteWorld, name: string): string => (stateOf(w, name) as { groupId: string }).groupId;

function look(w: RouteWorld, ...names: string[]): void {
  for (const name of names) expect(w.pm.joinDungeonFinder(name, [CRYPT])).toBeNull();
  w.pm.tickPartyTrips();
}
function sayYes(w: RouteWorld, ...names: string[]): void {
  for (const name of names) expect(w.pm.answerDungeonOffer(name, groupIdOf(w, name), true)).toBeNull();
}
async function walkUntil(w: RouteWorld, done: () => boolean, ms = 10 * 60_000): Promise<void> {
  for (let t = 0; t < ms && !done(); t += 1000) {
    await vi.advanceTimersByTimeAsync(1000);
    w.pm.tickPartyTrips();
  }
}
const isReadyStep = (w: RouteWorld, name = 'alice') => () => stateOf(w, name)?.step === 'ready';
const inRun = (w: RouteWorld, name = 'alice') => w.pm.partyBattles.isInDungeonRun(w.partyOf(name));

describe('groups the dungeon finder makes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('walks everyone to the entrance, asks them all, and goes in', async () => {
    const w = await finderWorld(['alice', 'bob']);
    w.placeParty('bob', 'summit');
    look(w, 'alice', 'bob');
    expect(w.pm.notifications.getInbox('bob').map(n => n.eventKey)).toEqual(['dungeon_group_found']);
    sayYes(w, 'alice', 'bob');

    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBe(ROOM.camp);
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBe(ROOM.camp);
    expect(w.pm.parties.getAcceptedInvite('bob')).toMatchObject({ finder: true, inviterUsername: 'alice' });
    expect(stateOf(w, 'bob')).toMatchObject({ step: 'gathering', roomId: ROOM.camp });

    await walkUntil(w, isReadyStep(w));
    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect([w.roomOf('alice'), w.roomOf('bob')]).toEqual([ROOM.camp, ROOM.camp]);

    for (const name of ['alice', 'bob']) {
      expect(inRun(w)).toBe(false);
      expect(w.pm.readyDungeonGroup(name, groupIdOf(w, name), true)).toBeNull();
    }
    expect(inRun(w)).toBe(true);
    expect(stateOf(w, 'alice')).toBeUndefined();
  });

  it('has a guest who gets there first wait for the host', async () => {
    const w = await finderWorld(['alice', 'bob']);
    w.placeParty('bob', 'summit');
    look(w, 'alice', 'bob');
    sayYes(w, 'alice', 'bob');
    w.pm.partyBattles.stopTravel(w.partyOf('alice'));
    w.placeParty('bob', 'camp');
    for (let i = 0; i < 3; i++) w.pm.tickPartyTrips();
    expect(w.pm.parties.getAcceptedInvite('bob')).toBeDefined();
    expect(stateOf(w, 'alice')).toMatchObject({ step: 'gathering', members: [{ username: 'alice', here: false }, { username: 'bob', here: true }] });

    w.placeParty('alice', 'camp');
    w.pm.tickPartyTrips();
    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect(stateOf(w, 'bob')?.step).toBe('ready');
  });

  async function groupAtEntrance(names = ['alice', 'bob'], opts: Parameters<typeof finderWorld>[1] = {}): Promise<RouteWorld> {
    const w = await finderWorld(names, opts);
    for (const name of names) w.placeParty(name, 'camp');
    look(w, ...names);
    sayYes(w, ...names);
    w.pm.tickPartyTrips();
    expect(stateOf(w, 'alice')?.step).toBe('ready');
    return w;
  }

  it('makes Enter ask for Ready too, also after the half hour, until the run starts', async () => {
    const w = await groupAtEntrance();
    vi.setSystemTime(Date.now() + 61_000);
    w.pm.tickPartyTrips();
    vi.setSystemTime(Date.now() + GATHER_MS);
    w.pm.tickPartyTrips();
    expect(stateOf(w, 'alice')).toBeUndefined();

    expect(w.pm.handleEnterDungeon('alice', 3, 2, CRYPT)).toBeNull();
    expect(inRun(w)).toBe(false);
    for (const name of ['alice', 'bob']) expect(w.pm.readyDungeonGroup(name, groupIdOf(w, name), true)).toBeNull();
    expect(inRun(w)).toBe(true);

    w.pm.handleLeaveDungeon('alice');
    expect(w.pm.handleEnterDungeon('alice', 3, 2, CRYPT)).toBeNull();
    expect(inRun(w)).toBe(true);
  });

  it('doesn\'t start while a member\'s page is hidden or their connection is gone', async () => {
    const w = await groupAtEntrance();
    const [ws] = w.pm['playerConnections'].get('bob')!;
    w.pm.readyDungeonGroup('bob', groupIdOf(w, 'bob'), true);
    w.pm.setPresence(ws, false);
    w.pm.readyDungeonGroup('alice', groupIdOf(w, 'alice'), true);
    expect(inRun(w)).toBe(false);
    w.pm.removeConnection(ws);
    w.pm.tickPartyTrips();
    expect(inRun(w)).toBe(false);
  });

  it('leaves a party made by hand to enter as before, with a member offline', async () => {
    const w = await finderWorld(['alice', 'bob']);
    for (const name of ['alice', 'bob']) w.placeParty(name, 'camp');
    expect(w.pm.inviteToParty('alice', 'bob')).toBeNull();
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    w.pm.removeConnection([...w.pm['playerConnections'].get('bob')!][0]);
    expect(w.pm.handleEnterDungeon('alice', 3, 2, CRYPT)).toBeNull();
    expect(inRun(w)).toBe(true);
  });

  it('sends the host\'s hires away only once everyone has said yes', async () => {
    const w = await finderWorld(['alice', 'bob']);
    w.pm.parties.restoreHenchmen(w.partyOf('alice'), [{ instanceId: 'h1', henchmanId: 'squire', gridPosition: 0, mapId: 'overworld' }]);
    look(w, 'alice', 'bob');
    sayYes(w, 'alice');
    expect(w.pm.parties.getHenchmen(w.partyOf('alice'))).toHaveLength(1);
    sayYes(w, 'bob');
    expect(w.pm.parties.getHenchmen(w.partyOf('alice'))).toEqual([]);
  });

  it('brings in more guests than a party may invite by hand, and splits up a smaller party', async () => {
    const w = await groupAtEntrance(['alice', 'bob', 'carol', 'dan'], { rules: { maxPartySize: 4 } });
    expect(w.pm.parties.getParty(w.partyOf('alice'))!.members).toHaveLength(4);

    const pairs = await finderWorld(['alice', 'bob', 'carol', 'dan', 'eve'], { rules: { maxPartySize: 5 } });
    for (const [owner, friend] of [['alice', 'bob'], ['carol', 'dan']]) {
      expect(pairs.pm.inviteToParty(owner, friend)).toBeNull();
      expect(pairs.pm.acceptPartyInvite(friend, pairs.partyOf(owner))).toBeNull();
    }
    look(pairs, 'eve', 'carol', 'alice');
    sayYes(pairs, 'alice', 'bob', 'carol', 'dan', 'eve');
    await walkUntil(pairs, isReadyStep(pairs));
    expect(pairs.pm.parties.getParty(pairs.partyOf('carol'))!.members.map(m => m.username).sort()).toEqual(['alice', 'bob', 'carol', 'dan', 'eve']);
  });

  it('turns away players who haven\'t found the entrance, naming neither it nor whether it is real', async () => {
    const w = await finderWorld(['alice']);
    w.sessions.alice['unlockSystem']['unlockedKeys'].delete(ROOM.camp);
    const refused = w.pm.joinDungeonFinder('alice', [CRYPT]);
    expect(refused).toBe('alice hasn\'t found the entrance to that dungeon yet.');
    expect(w.pm.joinDungeonFinder('alice', ['made-up'])).toBe(refused);
  });

  it('turns away players the dungeon or the way there won\'t take', async () => {
    const strict = await finderWorld(['alice'], { rules: { minLevel: 5 } });
    expect(strict.pm.joinDungeonFinder('alice', [CRYPT])).toBe('alice must be at least level 5 to enter.');
    const gated = await finderWorld(['alice'], { gates: { bend: { minLevel: 5 } } });
    expect(gated.pm.joinDungeonFinder('alice', [CRYPT])).toContain('alice can\'t get to the entrance of The Crypt from here.');
    const walled = await finderWorld(['alice'], { walls: ['bend'] });
    expect(walled.pm.joinDungeonFinder('alice', [CRYPT])).toBe('alice can\'t get to the entrance of The Crypt from here.');
  });

  it('never matches a blocked pair, or lets a player look too often', async () => {
    const w = await finderWorld(['alice', 'bob']);
    w.sessions.alice.blockUser('bob', 'all');
    look(w, 'alice', 'bob');
    expect(stateOf(w, 'alice')?.step).toBe('queued');
    for (let i = 0; i < 9; i++) look(w, 'alice');
    expect(w.pm.joinDungeonFinder('alice', [CRYPT])).toContain('Try again in a few minutes');
  });

  it('takes a guest who leaves the group out of the party, and calls off the walk of one still coming', async () => {
    const w = await groupAtEntrance();
    expect(w.pm.leaveDungeonFinder('bob')).toBeNull();
    expect(w.partyOf('bob')).not.toBe(w.partyOf('alice'));
    expect(w.pm.handleEnterDungeon('alice', 3, 2, CRYPT)).toBeNull();
    expect(inRun(w)).toBe(true);

    const far = await finderWorld(['alice', 'bob']);
    look(far, 'alice', 'bob');
    sayYes(far, 'alice', 'bob');
    far.placeParty('alice', 'ridge');
    expect(far.pm.leaveDungeonFinder('alice')).toBeNull();
    expect(far.pm.parties.getPendingInvites('bob')).toEqual([]);
    expect(far.pm.partyBattles.getDestinationId(far.partyOf('bob'))).toBeNull();
    expect(stateOf(far, 'bob')).toBeUndefined();
  });

  const LEFT = /^You turned down or left a group just now/;

  it('ends the group when the host kicks a guest, without blaming the guest', async () => {
    const w = await groupAtEntrance();
    expect(w.pm.kickPartyMember('alice', 'bob')).toBeNull();
    w.pm.tickPartyTrips();
    expect([stateOf(w, 'alice'), stateOf(w, 'bob')]).toEqual([undefined, undefined]);
    expect(w.pm.joinDungeonFinder('bob', [CRYPT])).toBeNull();
    expect(w.pm.joinDungeonFinder('alice', [CRYPT])).toMatch(LEFT);
  });

  it.each<[string, (w: RouteWorld) => unknown, string, string]>([
    ['the guest declines the invite', w => w.pm.declinePartyInvite('bob', w.partyOf('alice')), 'bob', 'alice'],
    ['the host takes the invite back', w => w.pm.revokePartyInvite('alice', 'bob'), 'alice', 'bob'],
    ['the guest leaves by the finder', w => w.pm.leaveDungeonFinder('bob'), 'bob', 'alice'],
  ])('blames only who ended a group on its way: %s', async (_, act, blamed, free) => {
    const w = await finderWorld(['alice', 'bob']);
    w.placeParty('bob', 'summit');
    look(w, 'alice', 'bob');
    sayYes(w, 'alice', 'bob');
    expect(act(w)).toBeNull();
    w.pm.tickPartyTrips();
    expect(stateOf(w, free)).toBeUndefined();
    expect(w.pm.joinDungeonFinder(free, [CRYPT])).toBeNull();
    expect(w.pm.joinDungeonFinder(blamed, [CRYPT])).toMatch(LEFT);
  });

  it('blames only the host when they leave a party others are on their way to', async () => {
    const w = await finderWorld(['alice', 'bob', 'carol'], { rules: { maxPartySize: 3 } });
    w.placeParty('alice', 'camp');
    w.placeParty('bob', 'camp');
    w.placeParty('carol', 'summit');
    look(w, 'alice', 'bob', 'carol');
    sayYes(w, 'alice', 'bob', 'carol');
    w.pm.tickPartyTrips();
    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect(w.pm.leaveParty('alice')).toBeNull();
    w.pm.tickPartyTrips();
    expect(w.pm.joinDungeonFinder('bob', [CRYPT])).toBeNull();
    expect(w.pm.joinDungeonFinder('carol', [CRYPT])).toBeNull();
    expect(w.pm.joinDungeonFinder('alice', [CRYPT])).toMatch(LEFT);
  });

  it('sends only its own small field again while the time left runs down', async () => {
    const w = await finderWorld(['alice', 'bob']);
    look(w, 'alice', 'bob');
    expect(stateOf(w, 'alice')?.step).toBe('offer');
    const sent: SentStateFields = new Map();
    const push = () => JSON.parse(encodeStatePush(prepareStatePush(w.pm.buildWholeState('alice')!), sent));
    push();
    vi.setSystemTime(Date.now() + 1500);
    const next = push();
    expect(next.dungeonFinder.leftMs).toBeGreaterThan(0);
    expect(next.unchangedFields).toContain('social');
  });

  it('tells a player who was away why they are no longer looking', async () => {
    const w = await finderWorld(['alice']);
    look(w, 'alice');
    const [ws] = w.pm['playerConnections'].get('alice')!;
    w.pm.removeConnection(ws);
    w.pm.tickPartyTrips();
    vi.setSystemTime(Date.now() + QUEUE_OFFLINE_MS);
    w.pm.tickPartyTrips();
    const state = w.pm.buildWholeState('alice')!;
    expect(state.dungeonFinder).toBeUndefined();
    expect(state.dungeonFinderNote).toContain('You left the game for a minute');
  });

  it('says nothing of a dungeon to a leader who hasn\'t found it, whatever the others know', async () => {
    const w = await finderWorld(['alice', 'bob'], { rules: { minLevel: 50 } });
    expect(w.pm.inviteToParty('alice', 'bob')).toBeNull();
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    expect(w.pm.parties.getParty(w.partyOf('alice'))!.members.map(m => m.username)).toEqual(['alice', 'bob']);
    w.pm.parties.getParty(w.partyOf('alice'))!.members[1].role = 'leader';
    w.sessions.bob['unlockSystem']['unlockedKeys'].delete(ROOM.camp);
    const refused = w.pm.joinDungeonFinder('bob', [CRYPT]);
    expect(refused).toBe('bob hasn\'t found the entrance to that dungeon yet.');
    expect(w.pm.joinDungeonFinder('bob', ['made-up'])).toBe(refused);
  });

  it('leaves a player with an offer or a gathering group alone, whatever invites they take', async () => {
    const w = await finderWorld(['alice', 'bob', 'carol']);
    w.placeParty('bob', 'summit');
    w.placeParty('carol', 'ridge');
    w.sessions.alice.setPartyAutoAccept({ invites: { everyone: true }, requests: {} });
    const wantsParty = () => !!w.pm['wantsParty']('alice');
    expect(w.pm.joinDungeonFinder('alice', [CRYPT])).toBeNull();
    expect(wantsParty()).toBe(true);
    look(w, 'bob');
    expect(stateOf(w, 'alice')?.step).toBe('offer');
    expect(wantsParty()).toBe(false);
    sayYes(w, 'alice', 'bob');
    expect(stateOf(w, 'alice')?.step).toBe('gathering');
    expect(wantsParty()).toBe(false);

    expect(w.pm.inviteToParty('carol', 'alice')).toBeNull();
    w.pm.tickPartyTrips();
    expect(w.pm.parties.getPendingInvites('alice')).toHaveLength(1);
    expect(w.pm.parties.getAcceptedInvite('alice')).toBeUndefined();
    expect(stateOf(w, 'bob')?.step).toBe('gathering');
    expect(w.pm.leaveDungeonFinder('bob')).toBeNull();
    expect(wantsParty()).toBe(true);
  });

  it('lets a request to join wait while the player has an offer or a gathering group, whatever requests they take', async () => {
    const w = await finderWorld(['alice', 'bob', 'carol']);
    w.placeParty('bob', 'summit');
    w.sessions.alice.setPartyAutoAccept({ invites: {}, requests: { everyone: true } });
    const letsJoinAtOnce = () => w.pm['innWorld']().letsJoinAtOnce(w.partyOf('alice'), 'carol');
    const ask = () => {
      expect(w.pm.requestPartyJoin('carol', 'alice')).toBeNull();
      expect(w.pm.parties.getJoinRequests(w.partyOf('alice'))).toHaveLength(1);
      expect(w.partyOf('carol')).not.toBe(w.partyOf('alice'));
      expect(letsJoinAtOnce()).toBe(false);
    };
    expect(letsJoinAtOnce()).toBe(true);
    look(w, 'alice', 'bob');
    ask();
    expect(stateOf(w, 'bob')?.step).toBe('offer');
    expect(w.pm.withdrawJoinRequest('carol')).toBeNull();
    sayYes(w, 'alice', 'bob');
    ask();
    expect(stateOf(w, 'bob')?.step).toBe('gathering');
  });

  it('says until when an offer and a Ready question can be answered', async () => {
    const w = await finderWorld(['alice', 'bob']);
    for (const name of ['alice', 'bob']) w.placeParty(name, 'camp');
    const notify = vi.spyOn(w.pm.notify, 'notify');
    look(w, 'alice', 'bob');
    sayYes(w, 'alice', 'bob');
    w.pm.tickPartyTrips();
    const until = (key: string) => notify.mock.calls.find(([name, eventKey]) => name === 'bob' && eventKey === key)![2].expiresAt;
    expect(until('dungeon_group_found')).toBe(Date.now() + 45_000);
    expect(until('dungeon_group_ready')).toBe(Date.now() + 60_000);
  });

  it('keeps the seats of those on their way', async () => {
    const w = await finderWorld(['alice', 'bob', 'carol', 'dan', 'eve', 'fay'], { rules: { maxPartySize: 5 } });
    w.placeParty('alice', 'summit');
    look(w, 'alice', 'bob', 'carol', 'dan', 'eve');
    sayYes(w, 'alice', 'bob', 'carol', 'dan', 'eve');
    w.placeParty('alice', 'ridge');
    w.placeParty('fay', 'ridge');
    expect(w.pm.hireHenchman('alice', 'squire', 'overworld')).toContain('for your dungeon group');
    expect(w.pm.inviteToParty('alice', 'fay')).toBeNull();
    expect(w.pm.acceptPartyInvite('fay', w.partyOf('alice'))).toContain('for its dungeon group');
  });

  it('stops looking for a player who is gone, suspended or renamed as it should', async () => {
    const w = await finderWorld(['alice', 'bob', 'carol'], { rules: { maxPartySize: 5 } });
    look(w, 'alice', 'bob', 'carol');
    await w.pm.banPlayer('bob');
    w.pm.removeConnection([...w.pm['playerConnections'].get('carol')!][0]);
    w.pm.tickPartyTrips();
    vi.setSystemTime(Date.now() + QUEUE_OFFLINE_MS);
    w.pm.tickPartyTrips();
    expect([stateOf(w, 'alice')?.step, stateOf(w, 'bob'), stateOf(w, 'carol')]).toEqual(['queued', undefined, undefined]);
    expect(w.pm.renamePlayer('alice', 'zoe')).toBe('moved');
    w.pm.tickPartyTrips();
    expect(stateOf(w, 'zoe')?.step).toBe('queued');
  });

  it('is an ordinary party after a restart, with the walk going on', async () => {
    const w = await finderWorld(['alice', 'bob']);
    w.placeParty('bob', 'summit');
    look(w, 'alice', 'bob');
    sayYes(w, 'alice', 'bob');
    const saves = structuredClone(w.pm.getAllSaveData());
    const pm = w.restart();
    pm.restoreFromSaveData(saves);
    expect(pm.dungeonFinder.viewFor('bob')).toBeUndefined();
    expect(pm.parties.getAcceptedInvite('bob')).toMatchObject({ finder: true });
    for (let t = 0; t < 600 && pm.getSessionByUsername('bob')!.getPartyId() !== pm.getSessionByUsername('alice')!.getPartyId(); t++) {
      await vi.advanceTimersByTimeAsync(1000);
      pm.tickPartyTrips();
    }
    expect(pm.getSessionByUsername('bob')!.getPartyId()).toBe(pm.getSessionByUsername('alice')!.getPartyId());
  });

  it('forgets everyone on a master reset', async () => {
    const w = await finderWorld(['alice', 'bob']);
    look(w, 'alice');
    w.pm.masterReset();
    expect(stateOf(w, 'alice')).toBeUndefined();
  });
});
