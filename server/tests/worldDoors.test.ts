import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyNotificationPreferences } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import { PlayerBarredError } from '../src/game/PlayerManager.js';
import { StaffAudiences } from '../src/staff/StaffAudience.js';
import { PlayerWatch } from '../src/staff/PlayerWatch.js';
import { START, TwoWorlds } from './visitFixture.js';

let two: TwoWorlds;
const GUEST = 'Ada.east';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  two = await new TwoWorlds().start();
  await two.east.connect('Bo');
  await two.west.connect('Cy');
  expect(await two.east.visits.trips.leave('Ada', 'west')).toBeNull();
  await two.settle();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const home = async () => {
  await two.west.visits.guests.sendHome(GUEST, { reason: 'player' });
  await two.settle();
};

describe('the doors', () => {
  it('open only for the visit a browser signed in for', async () => {
    const { visits } = two.west;
    const { id } = visits.records.guests[0];
    expect(visits.isGuestOf(GUEST, id, { playing: true })).toBe(true);
    expect(visits.isGuestOf(GUEST, '11111111-2222-3333-4444-555555555555', { playing: true })).toBe(false);
    expect(visits.isGuestOf(GUEST, undefined, { playing: false })).toBe(false);
    await home();
    expect(visits.isGuestOf(GUEST, id, { playing: false })).toBe(false);
    await expect(two.west.connect(GUEST)).rejects.toThrow(PlayerBarredError);
  });

  it('let a guest on the way home as far as being told that they are away', async () => {
    const { visits } = two.west;
    const { id } = visits.records.guests[0];
    two.west.losesCall = call => (call.startsWith('POST') ? 'there' : undefined);
    await home();
    expect(visits.records.guests[0].state).toBe('returning');
    expect(visits.isGuestOf(GUEST, id, { playing: false })).toBe(true);
    expect(visits.isGuestOf(GUEST, id, { playing: true })).toBe(false);
    await expect(two.west.connect(GUEST)).rejects.toThrow(PlayerBarredError);
  });

  it('stay shut for a guest whose save was left behind', async () => {
    const file = structuredClone(two.west.disk.players.get(GUEST)!);
    await home();
    two.west.disk.players.set(GUEST, file);
    await two.west.reboot();
    expect(two.west.pm.getSessionByUsername(GUEST)).toBeUndefined();
    await expect(two.west.connect(GUEST)).rejects.toThrow(PlayerBarredError);
  });

  it('lead to one world when two are asked for at once', async () => {
    const { trips } = two.east.visits;
    const answers = await Promise.all([trips.leave('Bo', 'west'), trips.leave('Bo', 'west')]);
    await two.settle();
    expect(answers.filter(refusal => refusal === null)).toHaveLength(1);
    expect(two.copies('Bo')).toEqual(['west']);
    expect(two.west.visits.records.guests).toHaveLength(2);
  });

  it('refuse a pass that was used or is ten minutes old', async () => {
    const { passes } = two.west.visits.guests;
    const [first, second] = [0, 1].map(() => passes.issue({ visitId: 'v', username: GUEST }));
    expect(passes.peek(first)).toMatchObject({ username: GUEST });
    expect(passes.take(first)).not.toBeNull();
    expect(passes.take(first)).toBeNull();
    two.pass(10 * 60_000);
    expect(passes.take(second)).toBeNull();
  });
});

describe('home while a player is away', () => {
  it('refuses what needs them and keeps what can wait', async () => {
    const { pm } = two.east;
    expect(pm.proposeTrade('Bo', 'Ada', [{ itemId: 'gem', quantity: 1 }], 0)).toMatchObject({ message: 'Ada is away. Try again when they\'re back.' });
    expect(pm.sendPlayerChat('Bo', 'dm', 'Ada', 'hello')).toMatch(/can't get messages/);
    expect(pm.renamePlayer('Ada', 'Eda')).not.toBe('moved');
    expect(pm.sendGift('Bo', 'Ada', 'gem', 2, 5)).toBeNull();
    expect(two.east.gems('Bo')).toBe(START.gems - 2);

    await two.east.save();
    await two.east.reboot();
    expect(two.east.mail('Ada')).toHaveLength(1);
    await home();
    const { gems, gold } = two.adas();
    expect({ gems, gold }).toEqual({ gems: START.gems + 2, gold: START.gold + 5 });
  });

  it('tells a blocked player nothing that others don\'t read', () => {
    const { pm } = two.east;
    const asks = (): unknown[] => [
      pm.sendPlayerChat('Bo', 'dm', 'Ada', 'hello'),
      pm.proposeTrade('Bo', 'Ada', [{ itemId: 'gem', quantity: 1 }], 0),
      pm.inviteToGuild('Bo', 'Ada'),
      pm.inviteToParty('Bo', 'Ada'),
      pm.requestPartyJoin('Bo', 'Ada'),
      pm.friendRequestTarget('Bo', 'Ada'),
      pm.requestCommission('Bo', 'Ada', 'any', {} as never, 0),
    ];
    const others = asks();
    pm.away.patch('Ada', { blockedUsers: { Bo: 'all' } });
    expect(pm.isTradeBlocked('Bo', 'Ada')).toBe(true);
    expect(asks()).toEqual(others);
    expect(others[0]).toBe('Ada can\'t get messages right now.');
    for (const other of others.slice(1)) expect(JSON.stringify(other)).toContain('Ada is away. Try again when they\'re back.');
  });

  it('keeps notices for them, by the channels they chose', async () => {
    const { pm } = two.east;
    pm.notify.notify('Ada', 'server_announcement', { title: 't', body: 'b' });
    await two.east.save();
    await two.east.reboot();
    await home();
    expect(two.east.pm.notifications.getInbox('Ada').map(entry => entry.eventKey)).toContain('server_announcement');
    expect(two.east.session('Ada').getNotificationPreferences()).toEqual(emptyNotificationPreferences());
  });

  it('shows them as away, with their class, and where only to those who may know', () => {
    const { pm } = two.east;
    expect(pm.characterOf('Ada')?.getClassName()).toBe('Knight');
    expect(pm.getSessionByUsername('Ada')).toBeUndefined();
    expect(pm.playerPlace('Bo', 'Ada')).toBeFalsy();
    pm.friends.sendRequest('Bo', 'Ada');
    pm.friends.acceptRequest('Ada', 'Bo');
    expect(pm.playerPlace('Bo', 'Ada')).toEqual({ visitingWorld: 'Westmarch' });
    expect(pm.sendPlayerChat('Bo', 'dm', 'Ada', 'hello')).toBe('Ada is visiting Westmarch and can\'t get messages there.');
  });

  it('pings nobody they blocked', () => {
    const { pm } = two.east;
    const pings = () => pm.notifications.getInbox('Ada').filter(entry => entry.eventKey === 'chat_mention').length;
    const mention = { id: 'm', channelType: 'global', channelId: '', senderUsername: 'Bo', text: 'hi @Ada', timestamp: 1 };
    const notify = () => (pm as unknown as { notifyMentions(m: object, readers: string[]): void }).notifyMentions(mention, ['Ada']);
    pm.away.patch('Ada', { blockedUsers: { Bo: 'all' } });
    notify();
    expect(pings()).toBe(0);
    pm.away.patch('Ada', { blockedUsers: {} });
    notify();
    expect(pings()).toBe(1);
  });

  it('takes lines down in their chat too', () => {
    const { pm } = two.east;
    const line = { id: 'x1', channelType: 'guild', channelId: 'g', senderUsername: 'Bo', text: 'Mean words', timestamp: 1 };
    pm.away.patch('Ada', { chatHistory: [line, { ...line, id: 'x2', kind: 'motd' }] as never });
    (pm as unknown as { takeDownChatLines(lines: Map<string, string>): void }).takeDownChatLines(new Map([['x1', 'officer']]));
    expect(pm.away.get('Ada')!.chatHistory).toMatchObject([{ id: 'x1', removed: 'officer' }, { id: 'x2', text: 'Mean words' }]);
    vi.spyOn(pm.guilds, 'clearText').mockReturnValue(true);
    pm.clearGuildText({ info: { id: 'g' }, members: [] } as never, 'motd', 'Mean words');
    expect(JSON.stringify(pm.away.get('Ada')!.chatHistory)).not.toContain('Mean words');
  });

  it('takes the reminders of a removed guild event back', () => {
    const { pm } = two.east;
    pm.notify.notify('Ada', 'guild_event_reminder', { title: 'Soon', body: 'Mean words', payload: { eventId: 'e1' } });
    expect(JSON.stringify(pm.notifications.getInbox('Ada'))).toContain('Mean words');
    vi.spyOn(pm.guildEvents, 'removeForStaff').mockReturnValue(true);
    pm.removeGuildEvent({ info: { id: 'g' }, members: [] } as never, 'e1');
    expect(JSON.stringify(pm.notifications.getInbox('Ada'))).not.toContain('Mean words');
  });

  it('counts them with their level and as active in the guild finder', () => {
    const { pm } = two.east;
    pm.guilds.createGuild('Ada', 'Lanterns', 99);
    pm.setGuildListing('Ada', true, null);
    const { level } = pm.away.get('Ada')!.character!;
    const list = pm.buildGuildList('Bo', {}, two.clock.now);
    expect(list).toMatchObject({ guilds: [{ name: 'Lanterns', averageLevel: level }] });
  });

  it('doesn\'t bring them back with a restart', async () => {
    await two.east.save();
    await two.east.reboot();
    expect(two.copies()).toEqual(['west']);
    expect(two.east.pm.away.has('Ada')).toBe(true);
  });
});

describe('guests among the players here', () => {
  it('can\'t be given things or taken into what stays here', () => {
    const { pm } = two.west;
    const why = (what: string) => `${GUEST} is a guest here, so ${what}`;
    expect(pm.proposeTrade('Cy', GUEST, [{ itemId: 'gem', quantity: 1 }], 0)).toMatchObject({ message: why('they can\'t trade or get gifts.') });
    expect(pm.sendGift('Cy', GUEST, 'gem', 1, 0)).toBe(why('they can\'t trade or get gifts.'));
    expect(two.west.gems('Cy')).toBe(START.gems);
    expect(pm.inviteToGuild('Cy', GUEST)).toBe(why('they can\'t join a guild.'));
    expect(pm.friendRequestTarget('Cy', GUEST)).toEqual({ refusal: why('you can\'t add them as a friend.') });
    expect(pm.requestCommission('Cy', GUEST, 'any', {} as never, 0)).toBe(why('they can\'t take crafting orders.'));
    pm.ensureParty('Cy');
    expect(pm.inviteToParty('Cy', GUEST)).toBeNull();
    expect(pm.acceptPartyInvite(GUEST, pm.getSessionByUsername('Cy')!.getPartyId()!)).toBeNull();
    expect(pm.changeArenaTeam('Cy', { type: 'arena_propose', arenaId: 'any' })).toBe(why('they can\'t enter arenas.'));
    expect(pm.renamePlayer(GUEST, 'Ada')).not.toBe('moved');
  });

  it('hear direct messages and can party up', async () => {
    const { pm } = two.west;
    expect(pm.sendPlayerChat('Cy', 'dm', GUEST, 'welcome')).toBeNull();
    pm.ensureParty('Cy');
    expect(pm.inviteToParty('Cy', GUEST)).toBeNull();
  });

  it('give back half a trade and a party place when they leave', async () => {
    const { pm } = two.west;
    pm.ensureParty('Cy');
    expect(pm.inviteToParty('Cy', GUEST)).toBeNull();
    await home();
    expect(two.adas()).toEqual(START);
    expect(pm.parties.getParty(pm.getSessionByUsername('Cy')!.getPartyId()!)!.members.map(member => member.username)).toEqual(['Cy']);
  });
});

describe('staff tools', () => {
  const audiences = (world: typeof two.east) => new StaffAudiences({
    playerManager: () => world.pm,
    accountStore: {
      findByUsername: (name: string) => (world.accountNames.includes(name) ? { username: name, email: name } : null),
      getAllUsernames: () => world.accountNames,
    } as unknown as AccountStore,
    contentStore: () => world.content as unknown as ContentStore,
  });

  it('reach away players with what is for everyone, and say when a filter passes them over', () => {
    const east = audiences(two.east);
    expect(east.resolve({ kind: 'everyone' } as never).usernames).toEqual(['Ada', 'Bo']);
    const filtered = east.resolve({ kind: 'filter', className: 'Knight' } as never);
    expect(filtered.usernames).toEqual(['Bo']);
    expect(filtered.label).toMatch(/without players who are in another world/);
  });

  it('tell guests things but give them nothing', () => {
    const west = audiences(two.west);
    expect(west.resolve({ kind: 'everyone' } as never).usernames).toEqual(['Cy']);
    expect(west.resolve({ kind: 'everyone' } as never, { withGuests: true }).usernames).toEqual([GUEST, 'Cy']);
    expect([west.canReceive(GUEST), west.canBeTold(GUEST)]).toEqual([false, true]);
  });

  it('can\'t open the game of a player who is in another world', async () => {
    const watch = new PlayerWatch({ playerManager: () => two.east.pm, accountStore: { findByUsername: (name: string) => ({ username: name, email: name }), findByEmail: (email: string) => ({ username: 'Boss', email, role: 'superadmin' }) } as never, store: { load: async () => [], append: async () => {}, save: async () => {} } as never, worldOf: name => two.east.visits.worldOf(name) });
    await expect(watch.start({ email: 'boss@x.test', username: 'Boss' } as never, 'Ada')).rejects.toThrow('Ada is visiting Westmarch.');
  });
});
