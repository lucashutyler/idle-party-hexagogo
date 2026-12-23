import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveWorldEvent, NotificationPreferences } from '@idle-party-rpg/shared';
import { BROADCASTS_PER_HOUR, BroadcastService, OUTBOUND_PER_SECOND } from '../src/staff/BroadcastService.js';
import { WORLD_EVENTS_PER_DAY } from '../src/game/social/NotificationService.js';
import type { BroadcastRecord } from '../src/staff/BroadcastService.js';
import { parseStaffAudience } from '../src/staff/StaffAudience.js';
import { StaffWorld, memoryLog } from './staffFixture.js';

const BOSS = { email: 'boss@x.test', label: 'Boss' };
const EVERYONE = { kind: 'everyone' };

describe('staff broadcasts', () => {
  let world: StaffWorld;
  let log: ReturnType<typeof memoryLog<BroadcastRecord>>;
  let broadcasts: BroadcastService;
  let now: number;

  const send = (raw: object) => broadcasts.send(BOSS, broadcasts.preview(BOSS, { audience: EVERYONE, ...raw }).previewId);
  const serverLines = (username: string) => world.pm.getSessionByUsername(username)!.getChatHistory().filter(m => m.channelType === 'server').map(m => m.text);
  const inbox = (username: string) => world.pm.notifications.getInbox(username).map(n => [n.eventKey, n.body]);
  const prefer = (username: string, prefs: Partial<NotificationPreferences>) =>
    vi.spyOn(world.pm.getSessionByUsername(username)!, 'getNotificationPreferences').mockReturnValue({ events: {}, channelDisabled: {}, ...prefs });
  const newService = async () => {
    broadcasts = new BroadcastService({ playerManager: () => world.pm, audiences: world.audiences, store: log, now: () => now });
    await broadcasts.load();
  };

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    now = Date.now();
    world = new StaffWorld();
    log = memoryLog<BroadcastRecord>();
    await world.boot();
    await world.join('Anna');
    await world.join('Bert', { className: 'Mage' });
    await newService();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('posts in Server chat, notifies, and records it', async () => {
    const preview = broadcasts.preview(BOSS, { audience: EVERYONE, text: '  Down at\n10\u202e  ' });
    expect(preview).toMatchObject({ text: 'Down at 10', count: 2, critical: false });
    expect(serverLines('Anna')).toEqual([]);

    expect(await broadcasts.send(BOSS, preview.previewId)).toMatchObject({ by: 'Boss', recipientCount: 2 });
    await broadcasts.send(BOSS, preview.previewId);
    expect(serverLines('Anna')).toEqual(['Down at 10']);
    expect(inbox('Bert')).toEqual([['server_announcement', 'Down at 10']]);
    expect(log.saved).toMatchObject([{ by: 'Boss', text: 'Down at 10', audience: EVERYONE }]);
  });

  it('reaches only the audience', async () => {
    await send({ audience: { kind: 'filter', classNames: ['Mage'] }, text: 'Mages!' });
    expect(serverLines('Anna')).toEqual([]);
    expect(inbox('Anna')).toEqual([]);
    expect(serverLines('Bert')).toEqual(['Mages!']);
  });

  it('respects a player who turned announcements off, unless it is critical', async () => {
    prefer('Anna', { events: { server_announcement: [] }, channelDisabled: { in_app: true } });
    await send({ text: 'Party time' });
    expect(inbox('Anna')).toEqual([]);
    await send({ text: 'Down now', critical: true });
    expect(inbox('Anna')).toEqual([['server_notice', 'Down now']]);
  });

  it('uses push and email only when chosen, for players who turned them on, a few at a time', async () => {
    vi.useFakeTimers();
    for (let i = 0; i < OUTBOUND_PER_SECOND; i++) await world.join(`Fan${i}`);
    for (const name of Object.keys(world.accounts)) if (name !== 'Anna') prefer(name, { events: { server_announcement: ['email'] } });
    const outside: string[] = [];
    const notify = world.pm.notify.notify.bind(world.pm.notify);
    vi.spyOn(world.pm.notify, 'notify').mockImplementation((name, key, vars) => {
      if (vars.onlyChannels?.includes('email')) outside.push(name);
      else notify(name, key, vars);
    });

    await send({ text: 'Chat only' });
    expect(outside).toEqual([]);
    expect(broadcasts.preview(BOSS, { audience: EVERYONE, text: 'Mail', channels: ['email'] }).optedIn).toEqual({ email: OUTBOUND_PER_SECOND + 1 });
    await send({ text: 'Mail', channels: ['email'] });
    expect(outside).toHaveLength(OUTBOUND_PER_SECOND);
    vi.advanceTimersByTime(1000);
    expect(outside).toHaveLength(OUTBOUND_PER_SECOND + 1);
    expect(outside).not.toContain('Anna');
  });

  it('puts it in the inbox once during quiet hours, however the player gets it', async () => {
    const quietHours = { enabled: true, startMinute: 0, endMinute: 0, timeZone: 'UTC' };
    prefer('Anna', { events: { server_announcement: ['in_app', 'email'] }, quietHours });
    prefer('Bert', { events: { server_announcement: ['email'] }, quietHours });
    await send({ text: 'News', channels: ['email'] });
    expect(inbox('Anna')).toEqual([['server_announcement', 'News']]);
    expect(inbox('Bert')).toEqual([['server_announcement', 'News']]);
    await send({ text: 'Down now', critical: true, channels: ['email'] });
    expect(inbox('Bert').slice(1)).toEqual([['server_notice', 'Down now']]);
  });

  it('stops after a few an hour, also across a restart', async () => {
    for (let i = 0; i < BROADCASTS_PER_HOUR; i++) await send({ text: `News ${i}` });
    await expect(send({ text: 'More' })).rejects.toMatchObject({ status: 429 });
    await newService();
    await expect(send({ text: 'More' })).rejects.toMatchObject({ status: 429 });
    expect(serverLines('Anna')).toHaveLength(BROADCASTS_PER_HOUR);
    now += 60 * 60_000 + 1;
    await send({ text: 'More' });
  });

  it('counts sends that are still being recorded towards the limit', async () => {
    const ids = Array.from({ length: BROADCASTS_PER_HOUR + 1 }, (_, i) => broadcasts.preview(BOSS, { audience: EVERYONE, text: `News ${i}` }).previewId);
    const results = await Promise.allSettled(ids.map(id => broadcasts.send(BOSS, id)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(BROADCASTS_PER_HOUR);
  });

  it('sends world event news only to players who have it on, chat line included', async () => {
    prefer('Anna', { events: { world_announcement: [] } });
    expect(broadcasts.preview(BOSS, { audience: EVERYONE, text: 'Boss!', topic: 'world_event' })).toMatchObject({ count: 1, sample: ['Bert'] });
    await send({ text: 'Boss!', topic: 'world_event' });
    expect([serverLines('Anna'), inbox('Anna')]).toEqual([[], []]);
    expect([serverLines('Bert'), inbox('Bert')]).toEqual([['Boss!'], [['world_announcement', 'Boss!']]]);
    prefer('Anna', { events: { world_announcement: ['email'] } });
    expect(broadcasts.preview(BOSS, { audience: EVERYONE, text: 'x', topic: 'world_event', channels: ['email'] })).toMatchObject({ count: 2, optedIn: { email: 1 } });
  });

  it('allows a few pieces of world event news a day, across a restart, and never counts general ones', async () => {
    const HOUR = 60 * 60_000;
    for (let i = 0; i < WORLD_EVENTS_PER_DAY; i++) {
      await send({ text: `Event ${i}`, topic: 'world_event' });
      now += 2 * HOUR;
    }
    await newService();
    await expect(send({ text: 'More', topic: 'world_event' })).rejects.toMatchObject({ status: 429 });
    await send({ text: 'Down at ten' });
    now += 24 * HOUR;
    await send({ text: 'More', topic: 'world_event' });
  });

  describe('when a world event starts', () => {
    const run = (id: string, startsAt = now): ActiveWorldEvent =>
      ({ id, name: `Event ${id}`, description: 'Go!', modifiers: { xpPercent: 25 }, startsAt, endsAt: startsAt + 3_600_000 });
    const text = 'Event a has started! Go! (+25% XP)';
    const announce = async (...events: ActiveWorldEvent[]) => {
      broadcasts.announceWorldEvents(events);
      await new Promise(resolve => setImmediate(resolve));
    };

    it('tells everyone who wants world event news, once, across ticks and a restart', async () => {
      prefer('Anna', { events: { world_announcement: [] } });
      const event = run('a');
      await announce(event);
      await announce(event);
      await newService();
      await announce(event);
      expect(serverLines('Bert')).toEqual([text]);
      expect(inbox('Bert')).toEqual([['world_announcement', text]]);
      expect(inbox('Anna')).toEqual([]);
      expect(log.saved).toMatchObject([{ topic: 'world_event', recipientCount: 1, critical: false }]);
    });

    it('tells of the next run of the same event', async () => {
      await announce(run('a'));
      await announce(run('a', now + 7 * 24 * 3_600_000));
      expect(inbox('Bert')).toHaveLength(2);
    });

    it('shares the daily limit with news from staff, both ways', async () => {
      await send({ text: 'By hand', topic: 'world_event' });
      const all = [run('a'), run('b'), run('c'), run('d')];
      await announce(...all);
      expect(inbox('Bert')).toHaveLength(WORLD_EVENTS_PER_DAY);
      await expect(send({ text: 'More', topic: 'world_event' })).rejects.toMatchObject({ status: 429 });
      now += 24 * 3_600_000 + 1;
      await announce(...all);
      expect(inbox('Bert')).toHaveLength(WORLD_EVENTS_PER_DAY);
    });

    it('stays silent about a start the limit held back, after a restart with room again', async () => {
      for (const at of [0, 1, 2]) {
        await send({ text: `By hand ${at}`, topic: 'world_event' });
        now += 3_600_000;
      }
      const late = { ...run('a'), endsAt: now + 7 * 24 * 3_600_000 };
      await announce(late);
      now += 24 * 3_600_000;
      await newService();
      await announce(late);
      expect(inbox('Bert')).toHaveLength(WORLD_EVENTS_PER_DAY);
      await announce(run('b'));
      expect(inbox('Bert')).toHaveLength(WORLD_EVENTS_PER_DAY + 1);
    });

    it('leaves the hourly limit on staff announcements alone', async () => {
      await announce(run('a'), run('b'), run('c'));
      for (let i = 0; i < BROADCASTS_PER_HOUR; i++) await send({ text: `Note ${i}` });
      await expect(send({ text: 'One more' })).rejects.toMatchObject({ status: 429 });
    });

    it('sends nothing it could not record', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(log, 'save').mockRejectedValueOnce(new Error('disk full'));
      await announce(run('a'));
      expect(inbox('Bert')).toEqual([]);
    });
  });

  it('counts only news sent to everyone against timed boss notifications', async () => {
    const toAnna = parseStaffAudience({ kind: 'players', usernames: ['Anna'] });
    for (let i = 0; i < WORLD_EVENTS_PER_DAY - 1; i++) await send({ audience: toAnna, text: `Test ${i}`, topic: 'world_event' });
    await send({ text: 'Down at ten' });
    expect(broadcasts.worldEventsToEveryoneToday()).toBe(0);
    const sending = send({ text: 'For all', topic: 'world_event' });
    expect(broadcasts.worldEventsToEveryoneToday()).toBe(1);
    await sending;
    expect(broadcasts.worldEventsToEveryoneToday()).toBe(1);
    await expect(send({ text: 'More', topic: 'world_event' })).rejects.toMatchObject({ status: 429 });
    now += 24 * 60 * 60_000 - 1000;
    expect(broadcasts.worldEventsToEveryoneToday()).toBe(0);
  });

  it('counts world event news that is still being recorded', async () => {
    const ids = Array.from({ length: WORLD_EVENTS_PER_DAY + 1 }, () => broadcasts.preview(BOSS, { audience: EVERYONE, text: 'x', topic: 'world_event' }).previewId);
    const results = await Promise.allSettled(ids.map(id => broadcasts.send(BOSS, id)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(WORLD_EVENTS_PER_DAY);
  });

  it('gives the email the same id as the bell, so reading one drops the other from a summary', async () => {
    world.accounts.Anna.email = 'anna@x.test';
    prefer('Anna', { events: { server_announcement: ['in_app', 'email'] }, cadence: { email: 'daily' } });
    await send({ text: 'Down now', critical: true, channels: ['email'] });
    expect(world.pm.outbox.ready()).toHaveLength(1);
    world.pm.notifications.markAllRead('Anna');
    expect(world.pm.outbox.ready()).toEqual([]);
  });

  it('sends nothing when it can\'t be recorded', async () => {
    vi.spyOn(log, 'save').mockRejectedValueOnce(new Error('disk full'));
    await expect(send({ text: 'Hi' })).rejects.toThrow('disk full');
    expect(serverLines('Anna')).toEqual([]);
  });

  it.each([
    [{ text: ' \n ' }, 'Write the announcement'],
    [{ text: 'x'.repeat(501) }, '500'],
    [{ text: 'x', channels: ['sms'] }, 'channels'],
    [{ text: 'x', critical: 'yes' }, 'critical'],
    [{ text: 'x', topic: 'toString' }, 'topic'],
    [{ text: 'x', topic: 'world_event', critical: true }, 'critical'],
    [{ text: 'x', audience: undefined }, 'who this goes to'],
  ])('refuses %j', (raw, reason) => {
    expect(() => broadcasts.preview(BOSS, { audience: EVERYONE, ...raw })).toThrow(reason);
  });
});

describe('parseStaffAudience', () => {
  it.each([
    [undefined], [{}], [{ kind: 'all' }],
    [{ kind: 'everyone', minLevel: 5 }],
    [{ kind: 'filter' }],
    [{ kind: 'filter', guild: 'g1' }],
    [{ kind: 'filter', classNames: [] }],
    [{ kind: 'filter', classNames: ['Wizard'] }],
    [{ kind: 'filter', minLevel: 0 }],
    [{ kind: 'filter', minLevel: '5' }],
    [{ kind: 'filter', minLevel: 9, maxLevel: 5 }],
    [{ kind: 'filter', guildId: '' }],
    [{ kind: 'players', usernames: [' '] }],
    [{ kind: 'players', usernames: 'Anna' }],
    [{ kind: 'players', usernames: Array.from({ length: 201 }, (_, i) => `p${i}`) }],
  ])('refuses %j rather than widening it', raw => {
    expect(() => parseStaffAudience(raw)).toThrow();
  });
});
