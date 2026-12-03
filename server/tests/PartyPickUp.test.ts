import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ROOM, setupRouteWorld } from './partyRouteFixture.js';
import type { RouteWorld } from './partyRouteFixture.js';
import { GO_TO_REFUSED, PICK_UP_NOT_YET } from '../src/game/PlayerManager.js';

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

describe('going to a player', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('walks to their room and stops there, without joining anyone', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('bob', 'camp');

    expect(w.pm.goToPlayer('alice', 'bob')).toEqual({ ok: true });

    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBe(ROOM.camp);
    expect(w.pm.getSocialState('alice').partyHeadingTo).toEqual({ username: 'bob' });
    expect(w.logOf('alice')).toContain('The party sets off for bob\'s room.');

    await walkUntil(() => w.roomOf('alice') === ROOM.camp);
    w.pm.tickPartyTrips();

    expect(w.partyOf('alice')).not.toBe(w.partyOf('bob'));
    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();
    expect(w.logOf('alice')).toContain('The party reached bob\'s room.');
  });

  it('follows a player who moves, and stops for good once it reaches them', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('bob', 'camp');
    expect(w.pm.goToPlayer('alice', 'bob')).toEqual({ ok: true });

    w.placeParty('bob', 'ridge');
    w.pm.tickPartyTrips();
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBe(ROOM.ridge);

    w.placeParty('alice', 'ridge');
    w.pm.tickPartyTrips();
    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();

    w.placeParty('bob', 'summit');
    w.pm.tickPartyTrips();
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBeNull();
  });

  it('stops following when the player gives the party another order', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('bob', 'camp');
    expect(w.pm.goToPlayer('alice', 'bob')).toEqual({ ok: true });

    w.pm.noteOwnTravelOrder('alice');

    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();
    expect(w.logOf('alice')).toContain('The party stopped heading to bob.');
  });

  it('refuses what makes no sense, a block and a member who can\'t move the party, with the same words a profile shows', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol', 'dave']);
    join(w, 'alice', 'carol');
    w.placeParty('dave', 'camp');

    expect(w.pm.goToPlayer('alice', 'alice')).toEqual({ ok: false, refusal: GO_TO_REFUSED });
    expect(w.pm.goToPlayer('alice', 'carol')).toEqual({ ok: false, refusal: 'They\'re already in your party.' });
    expect(w.pm.goToPlayer('carol', 'dave')).toEqual({ ok: false, refusal: 'Only the party owner or a leader can move' });
    expect(w.pm.goToView('carol', 'dave')).toEqual({ blocked: 'Only the party owner or a leader can move' });

    expect(w.pm.goToPlayer('bob', 'alice')).toEqual({ ok: false, refusal: 'You\'re already in their room.' });
    expect(w.pm.goToView('bob', 'alice')).toEqual({ blocked: 'You\'re in their room.' });

    w.sessions.dave.blockUser('alice', 'all');
    expect(w.pm.goToPlayer('alice', 'dave')).toEqual({ ok: false, refusal: GO_TO_REFUSED });
    expect(w.pm.goToView('alice', 'carol')).toBeUndefined();
  });

  it('says before the tap when a gate or no way at all stands between the party and them', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { bend: { minLevel: 5 } } });
    w.placeParty('bob', 'camp');

    expect(w.pm.goToView('alice', 'bob')?.blocked).toContain('You can\'t travel there yet.');
    const refused = w.pm.goToPlayer('alice', 'bob');
    expect(refused.ok).toBe(false);
    expect('refusal' in refused && refused.refusal).toContain('You can\'t reach bob yet:');
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBeNull();

    w.levelTo('alice', 5);
    expect(w.pm.goToView('alice', 'bob')).toEqual({});

    const apart = await setupRouteWorld(['alice', 'bob']);
    apart.placeParty('bob', 'isle');
    expect(apart.pm.goToView('alice', 'bob')).toEqual({ blocked: 'There is no way from here to their room.' });
  });

  it('goes through fog and a door nobody in the party has found, asking first about a way with no way back', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { doors: [{ from: 'summit', to: 'isle' }] });
    w.placeParty('bob', 'isle');
    expect(w.sessions.alice.isTileIdUnlocked(ROOM.summit)).toBe(false);
    expect(w.pm.goToView('alice', 'bob')).toEqual({});

    expect(w.pm.goToPlayer('alice', 'bob')).toEqual({ ok: false, confirm: [{ kind: 'no_way_back' }], tileId: ROOM.isle });
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(w.pm.goToPlayer('alice', 'bob', { accept: ['no_way_back'] })).toEqual({ ok: true });
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBe(ROOM.isle);
  });

  it('shows the party where it is heading, and the profile offers to stop', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(w, 'alice', 'carol');
    w.placeParty('bob', 'camp');
    expect(w.pm.goToPlayer('alice', 'bob')).toEqual({ ok: true });

    expect(w.pm.getSocialState('carol').partyHeadingTo).toEqual({ username: 'bob' });
    expect(w.logOf('carol')).toContain('The party sets off for bob\'s room.');
    expect(w.pm.goToView('alice', 'bob')).toEqual({ heading: true });
  });
});

describe('picking a player up', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('says yes to a request and fetches a requester who can\'t make the way on their own', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { lane: { minLevel: 5 } } });
    w.levelTo('alice', 5);
    w.placeParty('bob', 'camp');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();
    expect(w.pm.getSocialState('alice').joinRequests?.[0]).toMatchObject({ requesterUsername: 'bob', roomName: 'Camp' });

    expect(w.pm.acceptJoinRequestAndPickUp('alice', 'bob')).toEqual({ ok: true });

    expect(w.pm.parties.getAcceptedInvite('bob')).toBeUndefined();
    expect(w.pm.getSocialState('alice').partyHeadingTo).toEqual({ username: 'bob', pickUp: true });
    expect(w.pm.getSocialState('bob').pendingInvites[0]).toMatchObject({ requested: true, comingForYou: true });
    expect(w.logOf('bob')).toContain('alice\'s party set off to pick you up.');

    await walkUntil(() => w.partyOf('bob') === w.partyOf('alice'));

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect(w.roomOf('alice')).toBe(ROOM.camp);
    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBeNull();
  });

  it('fetches a player from an invite already out, as after a plain yes', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { lane: { minLevel: 5 } } });
    w.levelTo('alice', 5);
    w.placeParty('bob', 'camp');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();
    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBeNull();
    expect(w.pm.getSocialState('bob').pendingInvites[0].tripBlocked).toBeDefined();
    expect(w.pm.getSocialState('alice').partyOutgoingInvites?.[0]).toMatchObject({ canPickUp: true });
    expect(w.pm.getSocialState('alice').partyOutgoingInvites?.[0].pickUpBlocked).toBeUndefined();

    expect(w.pm.goToPlayer('alice', 'bob', { pickUp: true })).toEqual({ ok: true });
    w.placeParty('alice', 'camp');
    w.pm.tickPartyTrips();

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
  });

  it('meets a requester who sets off towards the party at the same time', async () => {
    const w = await setupRouteWorld(['alice', 'bob']);
    w.placeParty('bob', 'summit');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.acceptJoinRequestAndPickUp('alice', 'bob')).toEqual({ ok: true });
    expect(w.pm.parties.getAcceptedInvite('bob')?.partyId).toBe(w.partyOf('alice'));

    await walkUntil(() => w.partyOf('bob') === w.partyOf('alice'));

    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();
  });

  it('offers Pick up only for a player who would join when the party gets there', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { lane: { minLevel: 5 } } });
    w.levelTo('alice', 5);
    w.placeParty('bob', 'camp');
    invite(w, 'alice', 'bob');

    expect(w.pm.getSocialState('alice').partyOutgoingInvites?.[0].canPickUp).toBeUndefined();
    expect(w.pm.goToPlayer('alice', 'bob', { pickUp: true })).toEqual({ ok: false, refusal: PICK_UP_NOT_YET });

    w.pm.setPartyAutoAccept('bob', { invites: { users: ['alice'] }, requests: {} });
    expect(w.pm.parties.getAcceptedInvite('bob')).toBeUndefined();
    expect(w.pm.getSocialState('alice').partyOutgoingInvites?.[0]).toMatchObject({ canPickUp: true });
    expect(w.pm.goToPlayer('alice', 'bob', { pickUp: true })).toEqual({ ok: true });

    const grouped = await setupRouteWorld(['alice', 'bob', 'carol']);
    join(grouped, 'bob', 'carol');
    grouped.placeParty('bob', 'camp');
    expect(grouped.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(grouped.pm.getSocialState('alice').joinRequests?.[0]).toMatchObject({ requesterUsername: 'bob', roomName: 'Camp' });
    expect(grouped.pm.getSocialState('alice').joinRequests?.[0].canPickUp).toBeUndefined();
    expect(grouped.pm.acceptJoinRequestAndPickUp('alice', 'bob')).toEqual({ ok: false, refusal: PICK_UP_NOT_YET });
    expect(grouped.pm.getSocialState('alice').joinRequests).toHaveLength(1);
  });

  it('waits in the room of a player who took others in on the way, and they join with one tap', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol'], { gates: { lane: { minLevel: 5 } } });
    w.levelTo('alice', 5);
    w.placeParty('bob', 'camp');
    w.placeParty('carol', 'camp');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();
    expect(w.pm.acceptJoinRequestAndPickUp('alice', 'bob')).toEqual({ ok: true });

    join(w, 'bob', 'carol');
    w.placeParty('alice', 'camp');
    w.pm.tickPartyTrips();

    expect(w.partyOf('bob')).toBe(w.partyOf('carol'));
    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();
    expect(w.logOf('alice')).toContain('The party reached bob. They join once they accept your invite.');
    expect(inbox(w, 'bob', 'party_invite_received').at(-1)?.body).toBe('alice\'s party is in your room to pick you up. Accept their invite to join.');
    expect(w.pm.getSocialState('bob').pendingInvites[0]).toMatchObject({ sameRoom: true });

    expect(w.pm.acceptPartyInvite('bob', w.partyOf('alice'))).toBeNull();
    expect(w.partyOf('bob')).toBe(w.partyOf('alice'));
  });

  it('needs an invite out, and stops when it is taken back', async () => {
    const w = await setupRouteWorld(['alice', 'bob'], { gates: { lane: { minLevel: 5 } } });
    w.levelTo('alice', 5);
    w.placeParty('bob', 'camp');
    expect(w.pm.goToPlayer('alice', 'bob', { pickUp: true })).toEqual({ ok: false, refusal: 'Invite them first.' });

    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();
    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBeNull();
    expect(w.pm.goToPlayer('alice', 'bob', { pickUp: true })).toEqual({ ok: true });

    expect(w.pm.revokePartyInvite('alice', 'bob')).toBeNull();

    expect(w.pm.getSocialState('alice').partyHeadingTo).toBeNull();
    expect(w.pm.partyBattles.getDestinationId(w.partyOf('alice'))).toBeNull();
    expect(w.logOf('alice')).toContain('bob\'s invite ended, so the party stopped.');
    expect(w.pm.getSocialState('bob').pendingInvites).toEqual([]);
  });

  it('shows owners and leaders why the party can\'t go and get someone, and members nothing', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol'], { gates: { lane: { minLevel: 5 } } });
    join(w, 'alice', 'carol');
    w.placeParty('bob', 'camp');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();

    expect(w.pm.getSocialState('alice').joinRequests?.[0]).toMatchObject({ canPickUp: true });
    expect(w.pm.getSocialState('alice').joinRequests?.[0].pickUpBlocked).toContain('You can\'t travel there yet.');
    expect(w.pm.getSocialState('carol').joinRequests).toEqual([]);

    expect(w.pm.acceptJoinRequest('alice', 'bob')).toBeNull();
    expect(w.pm.getSocialState('alice').partyOutgoingInvites?.[0]).toMatchObject({ canPickUp: true });
    expect(w.pm.getSocialState('alice').partyOutgoingInvites?.[0].pickUpBlocked).toContain('You can\'t travel there yet.');
    expect(w.pm.getSocialState('carol').partyOutgoingInvites?.[0].canPickUp).toBeUndefined();
    expect(w.pm.getSocialState('carol').partyOutgoingInvites?.[0].pickUpBlocked).toBeUndefined();
  });
});

describe('a party\'s way to a player across a restart', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is saved with every member and taken up again', async () => {
    const w = await setupRouteWorld(['alice', 'bob', 'carol'], { gates: { lane: { minLevel: 5 } } });
    join(w, 'alice', 'carol');
    w.levelTo('alice', 5);
    w.levelTo('carol', 5);
    w.placeParty('bob', 'camp');
    expect(w.pm.requestPartyJoin('bob', 'alice')).toBeNull();
    expect(w.pm.acceptJoinRequestAndPickUp('alice', 'bob')).toEqual({ ok: true });
    const saves = w.pm.getAllSaveData();
    expect(saves.find(s => s.username === 'carol')?.partyHeading).toEqual({ target: 'bob', orderedBy: 'alice', pickUp: true });
    expect(saves.find(s => s.username === 'bob')?.partyHeading).toBeUndefined();

    const pm = w.restart();
    pm.restoreFromSaveData(saves);
    pm.tickPartyTrips();

    const aliceParty = pm.getSessionByUsername('alice')!.getPartyId()!;
    expect(pm.getSocialState('carol').partyHeadingTo).toEqual({ username: 'bob', pickUp: true });
    expect(pm.partyBattles.getDestinationId(aliceParty)).toBe(ROOM.camp);
  });
});
