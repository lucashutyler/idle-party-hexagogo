import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { DEFAULT_PRIVACY } from '@idle-party-rpg/shared';
import type { PrivacySettings } from '@idle-party-rpg/shared';
import { GO_TO_REFUSED, LOCATIONS_REQUEST_BURST, REACTION_REFUSED } from '../src/game/PlayerManager.js';
import { NEW_CONTACT_LIMIT, NEW_CONTACT_LIMIT_REFUSAL, REACTION_LIMIT_REFUSAL } from '../src/game/social/ChatRateLimiter.js';
import { ISLE_MAP, fakeWs, setupRouteWorld } from './partyRouteFixture.js';

type Sent = Record<string, unknown> & { type: string };

async function setup(...names: string[]) {
  const w = await setupRouteWorld(names);
  const { pm } = w;
  const sockets = new Map<string, WebSocket>();
  for (const name of names) {
    const ws = fakeWs();
    sockets.set(name, ws);
    await pm.login(ws, name);
  }
  const notify = vi.spyOn(pm.notify, 'notify').mockImplementation(() => {});
  const sentTo = (name: string, type: string): Sent[] =>
    vi.mocked(sockets.get(name)!.send).mock.calls.map(c => JSON.parse(String(c[0])) as Sent).filter(m => m.type === type);
  let text = 0;
  const dm = (from: string, to: string) => pm.sendPlayerChat(from, 'dm', to, `line number ${text++}`);
  const dmsOf = (name: string) => w.sessions[name].getChatHistory().filter(m => m.channelType === 'dm').map(m => m.senderUsername);
  const requestsOf = (name: string) => pm.messageRequestsFor(name).requests.map(r => r.username);
  const privacy = (name: string, over: Partial<PrivacySettings>) => pm.setPrivacy(name, { ...DEFAULT_PRIVACY, ...over });
  return { ...w, sentTo, notify, dm, dmsOf, requestsOf, privacy };
}

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  t = await setup('ann', 'bob', 'cara', 'dan');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe('direct messages from strangers', () => {
  it('waits as a request, quietly, and looks sent to the sender', () => {
    expect(t.dm('ann', 'bob')).toBeNull();
    expect(t.dmsOf('ann')).toEqual(['ann']);
    expect(t.dmsOf('bob')).toEqual([]);
    expect(t.requestsOf('bob')).toEqual(['ann']);
    expect(t.sentTo('bob', 'message_requests')).toHaveLength(1);
    expect(t.notify).not.toHaveBeenCalled();
  });

  it('moves into the conversation once accepted, and later lines arrive as usual', () => {
    t.dm('ann', 'bob');
    t.pm.answerMessageRequest('bob', 'ann', true);
    expect(t.dmsOf('bob')).toEqual(['ann']);
    expect(t.requestsOf('bob')).toEqual([]);
    later(10_000);
    t.dm('ann', 'bob');
    expect(t.dmsOf('bob')).toEqual(['ann', 'ann']);
    expect(t.notify).toHaveBeenCalledTimes(1);
  });

  it('is accepted by writing back', () => {
    t.dm('ann', 'bob');
    t.dm('bob', 'ann');
    expect(t.dmsOf('bob')).toEqual(['ann', 'bob']);
    expect(t.dmsOf('ann')).toEqual(['ann', 'bob']);
    expect(t.requestsOf('bob')).toEqual([]);
  });

  it('tells the sender nothing when declined, and stops later lines', () => {
    t.dm('ann', 'bob');
    const before = t.sentTo('ann', 'message_requests').length;
    t.pm.answerMessageRequest('bob', 'ann', false);
    later(10_000);
    expect(t.dm('ann', 'bob')).toBeNull();
    expect(t.dmsOf('bob')).toEqual([]);
    expect(t.requestsOf('bob')).toEqual([]);
    expect(t.sentTo('ann', 'message_requests')).toHaveLength(before);
    expect(t.dmsOf('ann')).toEqual(['ann', 'ann']);
  });

  it('accepts nobody who has not asked', () => {
    t.pm.answerMessageRequest('bob', 'cara', true);
    t.dm('cara', 'bob');
    expect(t.dmsOf('bob')).toEqual([]);
  });

  it('is closed by a block, which then keeps new ones out', () => {
    t.dm('ann', 'bob');
    t.pm.blockPlayer('bob', 'ann', 'dm');
    expect(t.requestsOf('bob')).toEqual([]);
    const pushes = t.sentTo('bob', 'message_requests').length;
    later(10_000);
    expect(t.dm('ann', 'bob')).toBeNull();
    expect(t.sentTo('bob', 'message_requests')).toHaveLength(pushes);
    expect(t.sessions.bob.contacts.getRequests()).toEqual([]);
    expect(t.dmsOf('bob')).toEqual([]);
  });

  it('limits how many new players one player writes to, with the same answer whatever they chose', async () => {
    const names = Array.from({ length: NEW_CONTACT_LIMIT.limit + 2 }, (_, i) => `p${i}`);
    t = await setup('ann', 'friend', ...names);
    t.befriend('ann', 'friend');
    t.privacy(names[NEW_CONTACT_LIMIT.limit], { directMessages: 'everyone' });
    for (const name of names.slice(0, NEW_CONTACT_LIMIT.limit)) {
      later(5_000);
      expect(t.dm('ann', name)).toBeNull();
    }
    later(5_000);
    expect(t.dm('ann', names[NEW_CONTACT_LIMIT.limit])).toBe(NEW_CONTACT_LIMIT_REFUSAL);
    expect(t.dm('ann', names[NEW_CONTACT_LIMIT.limit + 1])).toBe(NEW_CONTACT_LIMIT_REFUSAL);
    expect(t.dm('ann', 'friend')).toBeNull();
  });

  it('can be reported before it is answered', () => {
    t.dm('ann', 'bob');
    expect(t.pm.reportableHistory('bob').filter(m => m.senderUsername === 'ann')).toHaveLength(1);
  });

  it('keeps requests, settings and answers over a restart', () => {
    t.dm('ann', 'bob');
    t.privacy('bob', { shareLocation: false });
    const pm = t.restart();
    pm.restoreFromSaveData(['ann', 'bob'].map(name => JSON.parse(JSON.stringify(t.sessions[name].toSaveData()))));
    expect(pm.messageRequestsFor('bob').requests.map(r => r.username)).toEqual(['ann']);
    expect(pm.getSessionByUsername('bob')!.contacts.getPrivacy().shareLocation).toBe(false);
  });
});

describe('who can send direct messages', () => {
  it.each([
    ['everyone', { stranger: 'in', friend: 'in' }],
    ['requests', { stranger: 'request', friend: 'in' }],
    ['known', { stranger: 'none', friend: 'in' }],
    ['nobody', { stranger: 'none', friend: 'none' }],
  ] as const)('%s', (directMessages, expected) => {
    t.befriend('cara', 'bob');
    t.privacy('bob', { directMessages });
    const outcome = (from: string) => {
      expect(t.dm(from, 'bob')).toBeNull();
      return t.dmsOf('bob').includes(from) ? 'in' : t.requestsOf('bob').includes(from) ? 'request' : 'none';
    };
    expect({ stranger: outcome('ann'), friend: outcome('cara') }).toEqual(expected);
  });

  it('always lets staff through, except past a block', () => {
    vi.stubEnv('ADMIN_EMAILS', 'ann@example.test');
    t.privacy('bob', { directMessages: 'nobody' });
    t.dm('ann', 'bob');
    expect(t.dmsOf('bob')).toEqual(['ann']);
    t.pm.blockPlayer('bob', 'ann', 'all');
    later(10_000);
    t.dm('ann', 'bob');
    expect(t.dmsOf('bob')).toEqual(['ann']);
  });

  it('refuses friend requests like any other refusal, but not an answer to their own', () => {
    t.privacy('bob', { friendRequests: 'nobody' });
    expect(t.pm.friendRequestTarget('ann', 'bob')).toEqual({ refusal: 'That player can\'t be added.' });
    t.pm.friends.sendRequest('bob', 'cara');
    expect(t.pm.friendRequestTarget('cara', 'bob')).toEqual({ target: 'bob' });
  });
});

describe('reactions', () => {
  const say = (from: string, channel: string, id: string) => {
    expect(t.pm.sendPlayerChat(from, channel, id, 'hello everyone')).toBeNull();
    return t.sessions[from].getChatHistory().at(-1)!.id;
  };
  const reactionsOf = (name: string, id: string) => t.sessions[name].getChatHistory().find(m => m.id === id)?.reactions;

  it('reaches everyone with the line, and is taken back', () => {
    const id = say('ann', 'global', '');
    expect(t.pm.reactToChat('bob', id, '👍', true)).toBeNull();
    expect(reactionsOf('ann', id)).toEqual([{ emoji: '👍', by: ['bob'] }]);
    expect(t.sentTo('cara', 'chat_reaction')).toEqual([{ type: 'chat_reaction', change: { messageId: id, emoji: '👍', username: 'bob', on: true } }]);
    expect(t.pm.reactToChat('bob', id, '👍', false)).toBeNull();
    expect(reactionsOf('ann', id)).toBeUndefined();
  });

  it('never reaches someone without the line, or who blocked the player', () => {
    t.sessions.cara.contacts.accept('ann');
    const direct = say('ann', 'dm', 'cara');
    t.pm.reactToChat('cara', direct, '❤️', true);
    expect(reactionsOf('ann', direct)).toHaveLength(1);
    expect(t.sentTo('bob', 'chat_reaction')).toEqual([]);

    t.pm.blockPlayer('dan', 'bob', 'all');
    const open = say('ann', 'global', '');
    expect(t.pm.reactToChat('bob', open, '👍', true)).toBeNull();
    expect(reactionsOf('dan', open)).toBeUndefined();
    expect(t.sentTo('dan', 'chat_reaction')).toEqual([]);
  });

  it('stays unseen by a sender whose request is unanswered, and by one the player may not write to', () => {
    t.sessions.bob.contacts.accept('ann');
    const id = say('ann', 'dm', 'bob');
    t.privacy('ann', { directMessages: 'nobody' });
    expect(t.pm.reactToChat('bob', id, '👍', true)).toBeNull();
    expect(reactionsOf('ann', id)).toBeUndefined();
    expect(reactionsOf('bob', id)).toHaveLength(1);
  });

  it('refuses a line the player does not have, an unknown emoji and a removed line', () => {
    t.sessions.cara.contacts.accept('ann');
    const direct = say('ann', 'dm', 'cara');
    expect(t.pm.reactToChat('bob', direct, '👍', true)).toBe(REACTION_REFUSED);
    expect(t.pm.reactToChat('ann', direct, '🔥', true)).toBe(REACTION_REFUSED);
    t.sessions.cara.removeChatLines(new Map([[direct, 'officer']]));
    expect(t.pm.reactToChat('cara', direct, '👍', true)).toBe(REACTION_REFUSED);
  });

  it('is limited in rate', () => {
    const id = say('ann', 'global', '');
    const results = Array.from({ length: 11 }, (_, i) => t.pm.reactToChat('bob', id, '👍', i % 2 === 0));
    expect(results.slice(0, 10)).toEqual(Array(10).fill(null));
    expect(results[10]).toBe(REACTION_LIMIT_REFUSAL);
  });

  it('catches up a device that was away', () => {
    const id = say('ann', 'global', '');
    later(5_000);
    t.pm.reactToChat('bob', id, '👍', true);
    expect(t.pm.syncChatForPlayer('cara', id).reactions).toEqual([{ id, reactions: [{ emoji: '👍', by: ['bob'] }] }]);
  });

  it('keeps reactions over a restart', () => {
    const id = say('ann', 'global', '');
    t.pm.reactToChat('bob', id, '👍', true);
    const pm = t.restart();
    pm.restoreFromSaveData([JSON.parse(JSON.stringify(t.sessions.ann.toSaveData()))]);
    expect(pm.getSessionByUsername('ann')!.getChatHistory().find(m => m.id === id)?.reactions).toEqual([{ emoji: '👍', by: ['bob'] }]);
  });
});

describe('where friends are', () => {
  const place = (viewer: string, target: string) => t.pm.playerPlace(viewer, target);

  it('names only what the viewer has found', () => {
    t.befriend('ann', 'bob');
    expect(place('ann', 'bob')).toEqual({ zoneName: 'Test Vale', roomName: 'Home' });
    t.placeParty('bob', 'summit');
    expect(place('ann', 'bob')).toEqual({ zoneName: 'Test Vale' });
    t.placeParty('bob', 'isle');
    expect(t.pm.partyBattles.getMapId(t.partyOf('bob'))).toBe(ISLE_MAP);
    expect(JSON.stringify(place('ann', 'bob'))).not.toContain('Isle');
  });

  it('names a dungeon only to someone who knows it', () => {
    t.befriend('ann', 'bob');
    vi.spyOn(t.pm.partyBattles, 'getDungeonRunInfo').mockReturnValue({ dungeonId: 'crypt', name: 'Old Crypt' } as ReturnType<typeof t.pm.partyBattles.getDungeonRunInfo>);
    expect(place('ann', 'bob')).toMatchObject({ inDungeon: true, dungeonName: 'Old Crypt' });
    t.placeParty('bob', 'summit');
    expect(place('ann', 'bob')).toEqual({ zoneName: 'Test Vale', inDungeon: true });
  });

  it('shows nothing to strangers, across a block either way, or once switched off', () => {
    expect(place('ann', 'bob')).toBeUndefined();
    t.befriend('ann', 'bob');
    t.befriend('ann', 'cara');
    t.befriend('ann', 'dan');
    t.sessions.bob.blockUser('ann', 'all');
    t.sessions.ann.blockUser('cara', 'all');
    t.privacy('dan', { shareLocation: false });
    expect(t.pm.playerLocations('ann')!.places).toEqual([]);
    expect(place('ann', 'dan')).toBeUndefined();
  });

  it('answers only so often', () => {
    const answers = Array.from({ length: LOCATIONS_REQUEST_BURST + 1 }, () => t.pm.playerLocations('ann'));
    expect(answers.map(a => a !== null)).toEqual([...Array(LOCATIONS_REQUEST_BURST).fill(true), false]);
  });

  it('refuses Go to like a block does, and ends one under way', () => {
    t.placeParty('bob', 'camp');
    t.placeParty('ann', 'camp');
    t.placeParty('ann', 'home');
    expect(t.pm.goToPlayer('ann', 'bob')).toMatchObject({ ok: true });
    t.privacy('bob', { shareLocation: false });
    expect(JSON.stringify(t.sessions.ann.getState([]).combatLog)).toContain('lost track of bob');
    expect(t.pm.goToPlayer('ann', 'bob')).toEqual({ ok: false, refusal: GO_TO_REFUSED });
  });

  it('keeps a hidden or blocking player\'s place out of a request to join them', () => {
    const asked = () => t.pm.getSocialState('ann').outgoingJoinRequest;
    expect(t.pm.requestPartyJoin('ann', 'bob')).toBeNull();
    expect(asked()).toMatchObject({ targetUsername: 'bob', roomName: 'Home' });
    t.privacy('bob', { shareLocation: false });
    const hidden = asked();
    expect(hidden).toMatchObject({ targetUsername: 'bob' });
    expect(JSON.stringify(hidden)).not.toMatch(/roomName|zoneName|sameMap/);
    t.privacy('bob', { shareLocation: true });
    t.pm.blockPlayer('bob', 'ann', 'all');
    expect(asked()).toEqual(hidden);
  });

  it('stays hidden when another setting changes right after', () => {
    t.pm.setPrivacy('bob', { shareLocation: false });
    t.pm.setPrivacy('bob', { directMessages: 'nobody' });
    expect(t.sessions.bob.contacts.getPrivacy()).toEqual({ ...DEFAULT_PRIVACY, shareLocation: false, directMessages: 'nobody' });
  });
});

describe('players to party with', () => {
  const social = (name: string) => t.pm.getSocialState(name);
  const join = (member: string, owner: string) => {
    expect(t.pm.inviteToParty(owner, member)).toBeNull();
    t.pm.acceptPartyInvite(member, t.partyOf(owner));
  };

  it('remembers party members after they part, latest first, without anyone the player blocked', () => {
    join('bob', 'ann');
    join('cara', 'ann');
    expect(social('ann').recentPartyMembers).toEqual(['cara', 'bob']);
    t.pm.blockPlayer('ann', 'cara', 'all');
    t.pm.blockPlayer('bob', 'ann', 'all');
    expect(social('ann').recentPartyMembers).toEqual(['bob']);
  });

  it('lists a player as wanting a party only while any invite would bring them', () => {
    const wants = () => social('ann').allPlayers.find(p => p.username === 'bob')!.wantsParty;
    expect(wants()).toBeUndefined();
    t.sessions.bob.setPartyAutoAccept({ invites: { everyone: true } });
    expect(wants()).toBe(true);
    join('cara', 'bob');
    expect(wants()).toBeUndefined();
  });
});
