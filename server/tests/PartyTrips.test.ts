import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ROOM, SEAL_QUEST, setupRouteWorld, tileAt } from './partyRouteFixture.js';
import type { RouteWorld } from './partyRouteFixture.js';
import { inviteCapRefusal } from '../src/game/social/PartySystem.js';

function invite(w: RouteWorld, inviter: string, target: string): void {
  const refused = w.pm.inviteToParty(inviter, target);
  if (refused) throw new Error(refused);
}

function join(w: RouteWorld, inviter: string, target: string): void {
  invite(w, inviter, target);
  const refused = w.pm.acceptPartyInvite(target, w.partyOf(inviter));
  if (refused) throw new Error(refused);
}

/** Let the battle loop walk parties for up to `ms`, stopping once `done` holds. */
async function walkUntil(done: () => boolean, ms = 30 * 60_000): Promise<void> {
  for (let t = 0; t < ms && !done(); t += 1000) await vi.advanceTimersByTimeAsync(1000);
}

function inbox(w: RouteWorld, username: string, eventKey: string) {
  return w.pm.notifications.getInbox(username).filter(n => n.eventKey === eventKey);
}

describe('travelling to join a party', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('sets off for a party three rooms away and joins when it gets there', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    const bobParty = w.partyOf('bob');

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    expect(w.partyOf('bob')).toBe(bobParty);
    expect(w.pm.parties.getAcceptedInvite('bob')?.inviterUsername).toBe('alice');
    expect(w.pm.partyBattles.getDestinationId(bobParty)).toBe(ROOM.camp);
    expect(w.pm.getSocialState('alice').partyOutgoingInvites).toEqual([expect.objectContaining({ targetUsername: 'bob', accepted: true })]);
    expect(w.logOf('bob')).toContain('You set off to join alice\'s party.');

    await walkUntil(() => w.partyOf('bob') === w.partyOf('alice'));

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect(w.roomOf('bob')).toBe(ROOM.camp);
    expect(w.sessions.bob.isTileUnlocked(tileAt(w.grids, 'camp'))).toBe(true);
    expect(w.pm.parties.getPendingInvites('bob')).toEqual([]);
  });

  it('follows a party that moves on', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    w.placeParty('alice', 'ridge');
    w.pm.tickPartyTrips();

    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBe(ROOM.ridge);
  });

  it('joins on the spot once both parties share a room', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    w.placeParty('bob', 'camp');
    w.pm.tickPartyTrips();

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
  });

  it('refuses when a room on the only way there needs a higher level, and changes nothing', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { bend: { minLevel: 5 } } });
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    const bobParty = w.partyOf('bob');

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toContain('You can\'t reach alice\'s party yet:');

    expect(w.partyOf('bob')).toBe(bobParty);
    expect(w.pm.partyBattles.getDestinationId(bobParty)).toBeNull();
    expect(w.pm.parties.getPendingInvites('bob')).toEqual([expect.not.objectContaining({ accepted: true })]);

    w.levelTo('bob', 5);
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
  });

  it('refuses when a quest-gated room is on the only way there', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { lane: { requiredQuestIds: [SEAL_QUEST.id] } } });
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toContain('"Break the Seal" must be completed');
  });

  it('refuses when nothing leads there: a wall, or another map with no known door', async () => {
    const walled = await setupRouteWorld(['alice', 'bob'], { walls: ['bend'] });
    walled.placeParty('alice', 'camp');
    invite(walled, 'alice', 'bob');
    expect(walled.pm.acceptPartyInvite('bob', walled.partyOf('alice'))).toBe('You can\'t find a way to alice\'s party from here.');

    const apart = await setupRouteWorld(['alice', 'bob']);
    apart.placeParty('alice', 'isle');
    invite(apart, 'alice', 'bob');
    expect(apart.pm.acceptPartyInvite('bob', apart.partyOf('alice'))).toBe('You can\'t find a way to alice\'s party from here.');
  });

  it('sets off through a door the traveller has never found', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { doors: [{ from: 'summit', to: 'isle' }] });
    w.placeParty('alice', 'isle');
    invite(w, 'alice', 'bob');
    expect(w.sessions.bob.isTileIdUnlocked(ROOM.summit)).toBe(false);
    expect(w.pm.getSocialState('bob').pendingInvites[0].tripBlocked).toBeUndefined();

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBe(ROOM.isle);
  });

  it('says on the invite, before any answer, what would stop the trip', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { bend: { minLevel: 5 } } });
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    const blocked = () => w.pm.getSocialState('bob').pendingInvites[0].tripBlocked;

    expect(blocked()).toBe('You can\'t travel there yet. The way there passes a room on the way. Level 5 is required to enter this room.');
    w.levelTo('bob', 5);
    expect(blocked()).toBeUndefined();

    const apart = await setupRouteWorld(['alice', 'bob']);
    apart.placeParty('alice', 'isle');
    invite(apart, 'alice', 'bob');
    expect(apart.pm.getSocialState('bob').pendingInvites[0].tripBlocked).toBe('There is no way from here to their room.');
  });

  it('leaves a party with other players when it sets off, keeping the invite', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'bob', 'carol');
    const oldParty = w.partyOf('bob');
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    expect(w.partyOf('bob')).not.toBe(oldParty);
    expect(w.pm.parties.getParty(oldParty)?.members.map(m => m.username)).toEqual(['carol']);
    expect(w.pm.parties.getAcceptedInvite('bob')?.partyId).toBe(w.partyOf('alice'));
  });

  it('stops when the player gives their own order, and the invite stays open', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    w.pm.noteOwnTravelOrder('bob');

    expect(w.pm.parties.getAcceptedInvite('bob')).toBeUndefined();
    expect(w.pm.parties.getPendingInvites('bob')).toHaveLength(1);
    expect(w.logOf('bob')).toContain('You stopped heading to alice\'s party. Their invite is still open.');
    w.placeParty('bob', 'camp');
    w.pm.tickPartyTrips();
    expect(w.partyOf('bob')).not.toBe(w.partyOf('alice'));
  });

  it('stops where it is on Stop, keeping the invite', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    expect(w.pm.stopPartyTrip('bob')).toBeNull();

    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBeNull();
    expect(w.pm.parties.getPendingInvites('bob')).toEqual([expect.not.objectContaining({ accepted: true })]);
    expect(w.pm.stopPartyTrip('bob')).toBe('You aren\'t on your way to a party.');
  });

  it('waits at a party in a dungeon until its run is over', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    const isInRun = vi.spyOn(w.pm.partyBattles, 'isInDungeonRun').mockImplementation(id => id === w.partyOf('alice'));

    w.placeParty('bob', 'camp');
    w.pm.tickPartyTrips();
    expect(w.partyOf('bob')).not.toBe(w.partyOf('alice'));

    isInRun.mockRestore();
    w.pm.tickPartyTrips();
    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
  });

  it('ends the trip when the inviting party is gone', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'alice', 'carol');
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    expect(w.pm.leaveParty('alice')).toBeNull();
    w.pm.tickPartyTrips();

    expect(w.pm.parties.getPendingInvites('bob')).toEqual([]);
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBeNull();
    expect(w.logOf('bob')).toContain('alice\'s invite ended, so you stopped.');
  });
});

describe('remote invites', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('lets anyone be invited from anywhere', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'isle');

    expect(w.pm.inviteToParty('alice', 'bob')).toBeNull();
    expect(w.pm.getSocialState('bob').pendingInvites[0]).toMatchObject({ inviterUsername: 'alice', sameMap: false });
  });

  it('allows one invite out per player in the party', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol', 'dave', 'erin']);
    invite(w, 'alice', 'bob');
    expect(w.pm.inviteToParty('alice', 'carol')).toBe(inviteCapRefusal(1));

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    invite(w, 'alice', 'carol');
    invite(w, 'alice', 'dave');
    expect(w.pm.inviteToParty('alice', 'erin')).toBe(inviteCapRefusal(2));
  });

  it('counts invites from every leader against the party, and a revoke frees a place', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol', 'dave', 'erin']);
    join(w, 'alice', 'bob');
    w.pm.parties.promoteLeader('alice', 'bob', u => w.pm.getSessionByUsername(u)?.getPartyId() ?? null);
    invite(w, 'alice', 'carol');
    invite(w, 'bob', 'dave');
    expect(w.pm.inviteToParty('alice', 'erin')).toBe(inviteCapRefusal(2));

    expect(w.pm.revokePartyInvite('alice', 'dave')).toBeNull();

    expect(w.pm.parties.getPendingInvites('dave')).toEqual([]);
    expect(w.pm.inviteToParty('alice', 'erin')).toBeNull();
  });

  it('takes a revoked invite out of the target\'s notifications and stops their trip', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(inbox(w, 'bob', 'party_invite_received')).toHaveLength(1);
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();

    expect(w.pm.revokePartyInvite('alice', 'bob')).toBeNull();

    expect(inbox(w, 'bob', 'party_invite_received')).toEqual([]);
    expect(w.pm.parties.getPendingInvites('bob')).toEqual([]);
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBeNull();
  });

  it('lets only owners and leaders revoke', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'alice', 'bob');
    invite(w, 'alice', 'carol');

    expect(w.pm.revokePartyInvite('bob', 'carol')).toBe('Only owners and leaders can take back an invite');
    expect(w.pm.parties.getPendingInvites('carol')).toHaveLength(1);
  });

  it('keeps invites to a player who leaves their party', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'bob', 'carol');
    invite(w, 'alice', 'carol');

    expect(w.pm.leaveParty('carol')).toBeNull();

    expect(w.pm.parties.getPendingInvites('carol').map(i => i.inviterUsername)).toEqual(['alice']);
  });
});

describe('asking to join a party', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows the request to the owner and leaders, and a yes sends the asker on their way', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'alice', 'carol');
    w.placeParty('alice', 'camp');

    expect(w.pm.requestPartyJoin('bob', 'carol')).toBeNull();

    expect(w.pm.getSocialState('alice').joinRequests).toEqual([expect.objectContaining({ requesterUsername: 'bob', targetUsername: 'carol' })]);
    expect(w.pm.getSocialState('carol').joinRequests).toEqual([]);
    expect(w.pm.getSocialState('bob').outgoingJoinRequest).toMatchObject({ partyId: w.partyOf('alice'), roomName: 'Camp' });
    expect(inbox(w, 'alice', 'party_join_request')).toHaveLength(1);
    expect(w.pm.acceptJoinRequest('carol', 'bob')).toBe('Only owners and leaders can answer requests to join.');

    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBeNull();

    expect(w.pm.getSocialState('alice').joinRequests).toEqual([]);
    expect(w.pm.parties.getAcceptedInvite('bob')).toMatchObject({ requested: true, inviterUsername: 'alice' });
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('bob'))).toBe(ROOM.camp);
    expect(inbox(w, 'bob', 'party_invite_received').at(-1)?.body).toBe('alice said yes, so you set off to join their party.');
  });

  it('leaves a yes as an invite to answer when setting off would leave other players behind', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'bob', 'carol');
    w.placeParty('alice', 'camp');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBeNull();

    expect(w.pm.parties.getAcceptedInvite('bob')).toBeUndefined();
    expect(w.pm.parties.getPendingInvites('bob')).toEqual([expect.objectContaining({ requested: true })]);
  });

  it('keeps one request per player: a new one replaces the old and clears its notification', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'dave']);
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();
    expect(inbox(w, 'alice', 'party_join_request')).toHaveLength(1);

    expect(w.pm.requestPartyJoin('bob', 'dave')).toBeNull();

    expect(w.pm.getSocialState('alice').joinRequests).toEqual([]);
    expect(inbox(w, 'alice', 'party_join_request')).toEqual([]);
    expect(w.pm.getSocialState('dave').joinRequests).toHaveLength(1);
  });

  it('clears the notification when the request is withdrawn', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.withdrawJoinRequest('bob')).toBeNull();

    expect(inbox(w, 'alice', 'party_join_request')).toEqual([]);
    expect(w.pm.withdrawJoinRequest('bob')).toBe('That request is no longer open.');
  });

  it('closes a declined request', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.declineJoinRequest('alice', 'bob')).toBeNull();

    expect(w.pm.getSocialState('bob').outgoingJoinRequest).toBeNull();
    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBe('That request is no longer open.');
  });

  it('refuses across a block, and asking yourself, with one message', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.sessions.alice.blockUser('bob', 'all');

    expect(w.pm.requestPartyJoin('bob', 'alice')).toBe('You can\'t ask that player.');
    expect(w.pm.requestPartyJoin('bob', 'bob')).toBe('You can\'t ask that player.');
  });

  it('keeps a yes within the invite cap', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    invite(w, 'alice', 'carol');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBe(inviteCapRefusal(1));
    expect(w.pm.getSocialState('alice').joinRequests).toHaveLength(1);
  });
});

describe('auto-accept', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('accepts invites from a listed player and sets off', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    w.pm.setPartyAutoAccept('bob', { invites: { users: ['alice'] }, requests: {} });

    invite(w, 'alice', 'bob');

    expect(w.pm.parties.getAcceptedInvite('bob')?.inviterUsername).toBe('alice');
    expect(inbox(w, 'bob', 'party_invite_received').at(-1)?.body).toBe('alice invited you, so you set off to join their party.');
  });

  it('joins at once when the inviter is in the same room', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.pm.setPartyAutoAccept('bob', { invites: { everyone: true }, requests: {} });

    invite(w, 'alice', 'bob');

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect(inbox(w, 'bob', 'party_invite_received').at(-1)?.body).toBe('You joined alice\'s party.');
  });

  it('accepts friends\' invites only from mutual friends', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    w.befriend('alice', 'bob');
    w.pm.setPartyAutoAccept('bob', { invites: { friends: true }, requests: {} });

    invite(w, 'carol', 'bob');
    expect(w.pm.parties.getAcceptedInvite('bob')).toBeUndefined();
    expect(w.partyOf('bob')).not.toBe(w.partyOf('carol'));

    w.pm.revokePartyInvite('carol', 'bob');
    invite(w, 'alice', 'bob');
    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
  });

  it('never leaves other players behind on its own', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'bob', 'carol');
    w.pm.setPartyAutoAccept('carol', { invites: { everyone: true }, requests: {} });

    invite(w, 'alice', 'carol');

    expect(w.partyOf('carol')).toBe(w.partyOf('bob'));
    expect(w.pm.parties.getPendingInvites('carol')).toHaveLength(1);
  });

  it('applies new rules to invites already waiting', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    invite(w, 'alice', 'bob');

    w.pm.setPartyAutoAccept('bob', { invites: { users: ['alice'] }, requests: {} });

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
  });

  it('answers requests to join for the party when an owner or leader\'s rules take the asker', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('alice', 'camp');
    w.pm.setPartyAutoAccept('alice', { invites: {}, requests: { everyone: true } });

    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.getSocialState('alice').joinRequests).toEqual([]);
    expect(inbox(w, 'alice', 'party_join_request')).toEqual([]);
    expect(w.pm.parties.getAcceptedInvite('bob')?.partyId).toBe(w.partyOf('alice'));
  });

  it('keeps the rules across a save, dropping anything unreadable', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.pm.setPartyAutoAccept('bob', { invites: { guild: true, users: ['alice', 7] }, requests: { everyone: 'yes' } });

    const save = w.pm.getAllSaveData().find(s => s.username === 'bob')!;

    expect(save.partyAutoAccept).toEqual({ invites: { guild: true, users: ['alice'] }, requests: {} });
    expect(w.pm.getAllSaveData().find(s => s.username === 'alice')!.partyAutoAccept).toBeUndefined();
  });
});

describe('trips and requests across a restart', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('picks a trip up again and puts a request back on its party', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    w.placeParty('alice', 'camp');
    invite(w, 'alice', 'bob');
    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    expect(w.pm.requestPartyJoin('carol', 'alice')).toBeNull();
    const saves = w.pm.getAllSaveData();
    expect(saves.find(s => s.username === 'bob')?.partyInvites).toEqual([expect.objectContaining({ inviterUsername: 'alice', accepted: true })]);
    expect(saves.find(s => s.username === 'carol')?.partyJoinRequest).toMatchObject({ targetUsername: 'alice' });

    const pm = w.restart();
    pm.restoreFromSaveData(saves);
    const aliceParty = pm.getSessionByUsername('alice')!.getPartyId()!;
    const bobParty = pm.getSessionByUsername('bob')!.getPartyId()!;
    pm.tickPartyTrips();

    expect(pm.parties.getAcceptedInvite('bob')?.partyId).toBe(aliceParty);
    expect(pm.partyBattles.getDestinationId(bobParty)).toBe(ROOM.camp);
    expect(pm.parties.getJoinRequests(aliceParty).map(r => r.requesterUsername)).toEqual(['carol']);
  });
});
