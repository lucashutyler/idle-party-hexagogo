import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRIEND_INVITE_SLOTS } from '@idle-party-rpg/shared';
import type WebSocket from 'ws';
import { FRIEND_INVITE_JOIN_WINDOW_MS, invitesAfterTutorial } from '../src/game/PlayerManager.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { FriendInvites } from '../src/game/social/FriendInvites.js';
import type { FriendInvite } from '../src/game/social/FriendInviteStore.js';
import { inviteCapRefusal } from '../src/game/social/PartySystem.js';
import { ROOM, SEAL_QUEST, fakeWs, setupRouteWorld } from './partyRouteFixture.js';
import type { RouteWorld, RouteWorldOptions } from './partyRouteFixture.js';

const emailOf = (username: string) => `${username}@example.test`;
const TUTORIAL = 'q_tutorial_end';
const INVITES_AFTER_TUTORIAL = invitesAfterTutorial('First Steps');
const DAY = 24 * 60 * 60_000;

describe('a friend who came by an invite link', () => {
  let w: RouteWorld;
  let invites: FriendInvites;
  let saved: FriendInvite[];

  const accountsOf = (pm: PlayerManager) => (pm as unknown as { accountStore: { findByEmail(email: string): never } }).accountStore;

  async function setup(others: string[] = [], opts: RouteWorldOptions = {}): Promise<void> {
    w = await setupRouteWorld(['alice', 'fred', ...others], opts);
    saved = [];
    invites = new FriendInvites({
      store: { load: async () => structuredClone(saved), save: async list => { saved = structuredClone([...list]); } },
      accounts: accountsOf(w.pm), appUrl: 'https://game.example.test',
    });
    w.pm.setFriendInvites(invites);
    w.placeParty('alice', 'camp');
  }

  async function comeByLink(friend = 'fred', inviter = 'alice'): Promise<FriendInvite> {
    await invites.create(emailOf(inviter));
    const code = new URL(invites.view(emailOf(inviter)).links[0].url).searchParams.get('invite')!;
    expect(await invites.redeem(code, { email: emailOf(friend), username: null })).toBe(true);
    return invites.usedBy(emailOf(friend))!;
  }

  function inTutorial(...usernames: string[]): (username: string) => void {
    vi.spyOn(w.content, 'getTutorialQuestId').mockReturnValue(TUTORIAL);
    const getQuest = w.content.getQuest.bind(w.content);
    vi.spyOn(w.content, 'getQuest').mockImplementation(id => (id === TUTORIAL ? { ...SEAL_QUEST, id, name: 'Progress: First Steps' } : getQuest(id)));
    const done = new Set(['alice', 'fred', 'bob'].filter(u => !usernames.includes(u)));
    for (const [name, session] of Object.entries(w.sessions)) {
      vi.spyOn(session.quests, 'getCompletedQuestIds').mockImplementation(() => new Set(done.has(name) ? [TUTORIAL] : []));
    }
    return username => { done.add(username); };
  }

  const tick = () => w.pm.tickFriendInvites();
  const inbox = (who: string, key: string) => w.pm.notifications.getInbox(who).filter(n => n.eventKey === key);
  const waitOf = (who = 'fred') => w.pm.getSocialState(who).friendInviteWait?.waitingFor;
  const isFriend = (a: string, b: string) => w.pm.friends.getFriends(a).includes(b);
  const heading = (who = 'fred') => w.pm.parties.getAcceptedInvite(who)?.partyId;
  const together = (a: string, b: string) => { w.pm.inviteToParty(a, b); w.pm.acceptPartyInvite(b, w.partyOf(a)); };
  const disconnect = (who: string) => {
    for (const ws of [...(w.pm as unknown as { playerConnections: Map<string, Set<WebSocket>> }).playerConnections.get(who)!]) w.pm.removeConnection(ws);
  };
  const walkUntil = async (done: () => boolean) => {
    for (let t = 0; t < 1800 && !done(); t++) await vi.advanceTimersByTimeAsync(1000);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is friends with an inviter who is in another world, and waits for them', async () => {
    await setup();
    await comeByLink();
    const save = structuredClone(w.sessions.alice.toSaveData());
    (w.pm as unknown as { sessions: Map<string, unknown> }).sessions.delete('alice');
    w.pm.away.set(save);
    tick();
    expect(isFriend('alice', 'fred')).toBe(true);
    expect(waitOf()).toBe('inviter_online');
    expect(inbox('alice', 'friend_invite_joined').length + w.pm.notifications.getInbox('alice').length).toBeGreaterThan(0);
  });

  it('is friends with the inviter at once and sets off once the tutorial is over', async () => {
    await setup();
    const finish = inTutorial('fred');
    const invite = await comeByLink();
    tick();
    expect(isFriend('alice', 'fred') && isFriend('fred', 'alice')).toBe(true);
    expect(inbox('alice', 'friend_invite_joined')).toHaveLength(1);
    expect(w.pm.getSocialState('fred').friendInviteWait).toEqual({ username: 'alice', waitingFor: 'tutorial', quest: 'First Steps' });
    expect(heading()).toBeUndefined();

    finish('fred');
    tick();
    expect(waitOf()).toBeUndefined();
    expect(heading()).toBe(w.partyOf('alice'));
    expect(inbox('fred', 'party_invite_received')[0].body).toContain('alice invited you, so you set off');
    expect(inbox('fred', 'party_invite_received')[0].body).not.toContain('accepted your request');

    await walkUntil(() => w.partyOf('fred') === w.partyOf('alice'));
    expect(w.partyOf('fred')).toBe(w.partyOf('alice'));
    expect(w.roomOf('fred')).toBe(ROOM.camp);
    expect(invite.settledAt).toBeDefined();
    tick();
    expect(inbox('alice', 'friend_invite_joined')).toHaveLength(1);
    expect(inbox('alice', 'friend_invite_waiting')).toEqual([]);
  });

  it('counts the tutorial as over once a class is chosen when no quest ends it', async () => {
    await setup();
    await comeByLink();
    expect(w.pm.hasFinishedTutorial('fred')).toBe(true);
    tick();
    expect(heading()).toBe(w.partyOf('alice'));
  });

  it('waits for the inviter to be online', async () => {
    await setup();
    await comeByLink();
    disconnect('alice');
    tick();
    expect(waitOf()).toBe('inviter_online');
    expect(isFriend('fred', 'alice')).toBe(true);
    await w.pm.login(fakeWs(), 'alice');
    tick();
    expect(heading()).toBe(w.partyOf('alice'));
  });

  it('waits for a seat, tells the inviter once and comes when one frees', async () => {
    await setup();
    await comeByLink();
    const party = w.pm.parties.getParty(w.partyOf('alice'))!;
    party.henchmen = Array.from({ length: 4 }, (_, i) => ({ instanceId: `h${i}` })) as never;
    tick();
    tick();
    expect(waitOf()).toBe('seat');
    expect(inbox('alice', 'friend_invite_waiting').map(n => n.body)).toEqual(['fred is ready to join your party, but it\'s full. Free a seat and they\'ll come.']);
    party.henchmen = [];
    tick();
    expect(heading()).toBe(w.partyOf('alice'));
    expect(waitOf()).toBeUndefined();
  });

  it('sets off again when the party filled up while the friend was on the way', async () => {
    await setup();
    await comeByLink();
    tick();
    const party = w.pm.parties.getParty(w.partyOf('alice'))!;
    party.henchmen = Array.from({ length: 4 }, (_, i) => ({ instanceId: `h${i}` })) as never;
    await walkUntil(() => heading() === undefined);
    expect(w.partyOf('fred')).not.toBe(w.partyOf('alice'));
    expect(w.pm.parties.getPendingInvites('fred')).toHaveLength(1);
    tick();
    expect(waitOf()).toBe('seat');
    party.henchmen = [];
    tick();
    expect(w.partyOf('fred')).toBe(w.partyOf('alice'));
  });

  it('asks to join when the inviter is a plain member', async () => {
    await setup(['bob']);
    w.placeParty('bob', 'camp');
    together('bob', 'alice');
    const invite = await comeByLink();
    tick();
    expect(waitOf()).toBe('answer');
    expect(w.pm.parties.getJoinRequestBy('fred')?.partyId).toBe(w.partyOf('bob'));
    tick();
    expect(inbox('bob', 'party_join_request').length).toBe(1);
    expect(w.pm.acceptJoinRequest('bob', 'fred')).toBeNull();
    tick();
    expect(invite.settledAt).toBeUndefined();
    expect(heading()).toBe(w.partyOf('alice'));
  });

  it('gives up when the friend already plays with others', async () => {
    await setup(['bob']);
    together('bob', 'fred');
    const invite = await comeByLink();
    tick();
    expect(isFriend('alice', 'fred')).toBe(true);
    expect(invite.settledAt).toBeDefined();
    expect(heading()).toBeUndefined();
  });

  it('waits while the friend is in a dungeon', async () => {
    await setup();
    await comeByLink();
    const run = vi.spyOn(w.pm.partyBattles, 'isInDungeonRun').mockImplementation(id => id === w.partyOf('fred'));
    tick();
    expect(waitOf()).toBe('free');
    run.mockRestore();
    tick();
    expect(waitOf()).toBeUndefined();
  });

  it('waits while the friend has a dungeon group to answer or to meet', async () => {
    await setup();
    await comeByLink();
    const group = vi.spyOn(w.pm.dungeonFinder, 'isCommitted').mockImplementation(name => name === 'fred');
    tick();
    tick();
    expect(waitOf()).toBe('free');
    expect(w.pm.parties.getPendingInvites('fred')).toEqual([]);
    expect(inbox('alice', 'friend_invite_waiting')).toEqual([]);
    group.mockRestore();
    tick();
    expect(waitOf()).toBeUndefined();
    expect(heading()).toBe(w.partyOf('alice'));
  });

  it('does nothing across a block, and stays apart after an unfriending', async () => {
    await setup(['bob']);
    w.sessions.alice.blockUser('fred', 'all');
    const blocked = await comeByLink();
    tick();
    expect(blocked.settledAt).toBeDefined();
    expect(isFriend('alice', 'fred')).toBe(false);

    inTutorial('bob');
    const parted = await comeByLink('bob');
    tick();
    expect(isFriend('alice', 'bob')).toBe(true);
    w.pm.removeFriend('bob', 'alice');
    expect(parted.settledAt).toBeDefined();
    tick();
    expect(isFriend('alice', 'bob')).toBe(false);
  });

  it.each([
    ['turns the invite down', () => w.pm.declinePartyInvite('fred', w.partyOf('alice'))],
    ['has the invite taken back', () => w.pm.revokePartyInvite('alice', 'fred')],
  ])('is not asked again once the friend %s', async (_, end) => {
    await setup();
    const invite = await comeByLink();
    tick();
    expect(end()).toBeNull();
    expect(invite.settledAt).toBeDefined();
    tick();
    expect(w.pm.parties.getPendingInvites('fred')).toEqual([]);
  });

  it('tells the inviter once when the friend has no way there', async () => {
    await setup([], { walls: ['bend'] });
    await comeByLink();
    tick();
    tick();
    tick();
    expect(inbox('alice', 'friend_invite_waiting').map(n => n.body)).toEqual([
      'fred is ready to join your party but isn\'t on the way. Pick them up from the Party tab.',
    ]);
    expect(waitOf()).toBeUndefined();
    expect(w.pm.parties.getPendingInvites('fred')).toHaveLength(1);
  });

  it('sends every friend an invite, though the first is stuck and another invite is out', async () => {
    await setup(['bob', 'carol'], { walls: ['bend'] });
    expect(w.pm.inviteToParty('alice', 'carol')).toBeNull();
    await comeByLink('fred');
    w.placeParty('bob', 'ridge');
    await comeByLink('bob');
    tick();
    tick();
    expect(w.pm.parties.getPendingInvites('fred')).toEqual([expect.objectContaining({ byLink: true })]);
    expect(heading('bob')).toBe(w.partyOf('alice'));
    expect([waitOf('fred'), waitOf('bob')]).toEqual([undefined, undefined]);
    expect(inbox('alice', 'friend_invite_waiting').map(n => n.body)).toEqual([expect.stringContaining('fred is ready')]);
  });

  it('leaves the inviter their own invites, also after a restart', async () => {
    await setup(['bob', 'carol'], { walls: ['bend'] });
    await comeByLink();
    tick();
    const pm = w.restart();
    await pm.restoreFromSaveData(['alice', 'fred', 'bob', 'carol'].map(name => w.pm.saveDataFor(w.sessions[name])));
    expect(pm.parties.getPendingInvites('fred')).toEqual([expect.objectContaining({ byLink: true })]);
    for (const manager of [w.pm, pm]) {
      expect(manager.inviteToParty('alice', 'bob')).toBeNull();
      expect(manager.inviteToParty('alice', 'carol')).toBe(inviteCapRefusal(1));
    }
  });

  it('joins when the inviter picks up a friend who has no way there', async () => {
    await setup([], { gates: { bend: { minLevel: 5 } } });
    w.levelTo('alice', 5);
    const invite = await comeByLink();
    tick();
    tick();
    expect(heading()).toBeUndefined();
    expect(inbox('alice', 'friend_invite_waiting')).toHaveLength(1);
    expect(w.pm.goToPlayer('alice', 'fred', { pickUp: true })).toEqual({ ok: true });
    await walkUntil(() => w.partyOf('fred') === w.partyOf('alice'));
    expect(w.partyOf('fred')).toBe(w.partyOf('alice'));
    expect(invite.settledAt).toBeDefined();
  });

  it('asks the inviter\'s new party when they joined one while the friend was on the way', async () => {
    await setup(['bob']);
    w.placeParty('bob', 'camp');
    const invite = await comeByLink();
    tick();
    expect(heading()).toBeDefined();
    together('bob', 'alice');
    w.pm.tickPartyTrips();
    tick();
    expect(invite.settledAt).toBeUndefined();
    expect(waitOf()).toBe('answer');
    expect(w.pm.parties.getJoinRequestBy('fred')?.partyId).toBe(w.partyOf('bob'));
  });

  it('asks again only when the inviter moves on to another party', async () => {
    await setup(['bob', 'carol']);
    for (const name of ['bob', 'carol']) w.placeParty(name, 'camp');
    together('bob', 'alice');
    const invite = await comeByLink();
    tick();
    together('carol', 'alice');
    tick();
    expect(w.pm.parties.getJoinRequestBy('fred')?.partyId).toBe(w.partyOf('carol'));
    expect(waitOf()).toBe('answer');
    expect(w.pm.declineJoinRequest('carol', 'fred')).toBeNull();
    tick();
    expect(invite.settledAt).toBeDefined();
    expect(w.pm.parties.getJoinRequestBy('fred')).toBeUndefined();
  });

  it('leaves alone a request the friend made to somebody else', async () => {
    await setup(['bob', 'carol']);
    w.placeParty('bob', 'camp');
    together('bob', 'alice');
    await comeByLink();
    expect(w.pm.requestPartyJoin('fred', 'carol')).toBeNull();
    tick();
    expect(waitOf()).toBeUndefined();
    expect(w.pm.parties.getJoinRequestBy('fred')?.partyId).toBe(w.partyOf('carol'));
    w.pm.withdrawJoinRequest('fred');
    tick();
    expect(waitOf()).toBe('answer');
  });

  it('says it asked only when a request is open', async () => {
    await setup(['bob']);
    w.placeParty('bob', 'camp');
    together('bob', 'alice');
    w.pm.setPartyAutoAccept('bob', { invites: {}, requests: { everyone: true } });
    await comeByLink();
    tick();
    expect(heading()).toBe(w.partyOf('bob'));
    expect(waitOf()).toBeUndefined();

    w.pm.stopPartyTrip('fred');
    await setup(['bob']);
    w.placeParty('bob', 'camp');
    together('bob', 'alice');
    await comeByLink();
    vi.spyOn(w.pm, 'requestPartyJoin').mockReturnValue('Not now.');
    tick();
    expect(waitOf()).toBeUndefined();
  });

  it.each([
    ['stops', () => w.pm.stopPartyTrip('fred')],
    ['walks elsewhere', () => w.pm.noteOwnTravelOrder('fred')],
  ])('is only invited, not walked off, after a friend %s', async (_, end) => {
    await setup();
    const invite = await comeByLink();
    tick();
    expect(heading()).toBeDefined();
    end();
    expect(invite.friendStopped).toBe(true);
    w.pm.parties.pruneExpired(Date.now() + 2 * DAY);
    expect(w.pm.parties.getPendingInvites('fred')).toEqual([]);
    tick();
    expect(w.pm.parties.getPendingInvites('fred')).toHaveLength(1);
    expect(heading()).toBeUndefined();
    expect(w.pm.acceptPartyInvite('fred', w.partyOf('alice'))).toBeNull();
    expect(heading()).toBe(w.partyOf('alice'));
  });

  it('stops trying after two weeks and when the inviter is suspended', async () => {
    await setup(['bob']);
    inTutorial('fred', 'bob');
    const first = await comeByLink();
    tick();
    expect(waitOf()).toBe('tutorial');
    vi.advanceTimersByTime(1);
    w.pm.tickFriendInvites(first.usedAt! + FRIEND_INVITE_JOIN_WINDOW_MS);
    expect(first.settledAt).toBeDefined();
    expect(waitOf()).toBeUndefined();

    const second = await comeByLink('bob');
    (accountsOf(w.pm).findByEmail(emailOf('alice')) as { deactivated: boolean }).deactivated = true;
    tick();
    expect(second.settledAt).toBeDefined();
  });

  it('befriends again after a crash that lost the players but kept the invites, without a second notice', async () => {
    await setup();
    inTutorial('fred');
    await comeByLink();
    tick();
    await invites.flush();
    const pm = w.restart();
    for (const name of ['alice', 'fred']) {
      (await pm.login(fakeWs(), name)).setClass('Knight');
      pm.ensureParty(name);
    }
    const reloaded = new FriendInvites({ store: { load: async () => saved, save: async () => {} }, accounts: accountsOf(pm), appUrl: 'https://game.example.test' });
    await reloaded.load();
    pm.setFriendInvites(reloaded);
    pm.tickFriendInvites();
    expect(pm.friends.getFriends('alice')).toContain('fred');
    expect(pm.notifications.getInbox('alice').filter(n => n.eventKey === 'friend_invite_joined')).toEqual([]);
    expect(pm.getSocialState('fred').friendInviteWait?.waitingFor).toBe('tutorial');
  });

  it('keeps the links out of the state everybody around a player can be sent', async () => {
    await setup();
    await invites.create(emailOf('alice'));
    const code = new URL(invites.view(emailOf('alice')).links[0].url).searchParams.get('invite')!;
    expect(JSON.stringify(w.pm.buildWholeState('alice'))).not.toContain(code);
    expect(JSON.stringify(w.pm.buildFriendInvites('alice'))).toContain(code);
    expect(JSON.stringify(w.pm.buildFriendInvites('fred'))).not.toContain(code);
  });

  it('gives links only to players past the tutorial, and stops a make-and-take-back loop', async () => {
    await setup();
    expect(invitesAfterTutorial(undefined)).toBe('Finish the tutorial to invite friends.');
    const finish = inTutorial('alice');
    expect(await w.pm.createFriendInvite('alice')).toBe(INVITES_AFTER_TUTORIAL);
    expect(w.pm.buildFriendInvites('alice')).toMatchObject({ links: [], left: FRIEND_INVITE_SLOTS, blocked: INVITES_AFTER_TUTORIAL });
    finish('alice');
    for (let i = 0; i < 10; i++) {
      expect(await w.pm.createFriendInvite('alice')).toBeNull();
      expect(await w.pm.revokeFriendInvite('alice', w.pm.buildFriendInvites('alice')!.links[0].id)).toBeNull();
    }
    expect(await w.pm.createFriendInvite('alice')).toMatch(/a lot of invite links/);
    expect(w.pm.buildFriendInvites('alice')).not.toHaveProperty('blocked');
  });
});
