import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DigestCadences, NotificationEntry, NotificationPreferences } from '@idle-party-rpg/shared';
import { InAppNotificationDriver } from '../src/game/social/InAppNotificationDriver.js';
import { SENDS_PER_PLAYER, MAX_WAITING_ENTRIES, NotificationOutbox } from '../src/game/social/NotificationOutbox.js';
import { DIGESTS_PER_PASS, NotificationService } from '../src/game/social/NotificationService.js';
import type { NotificationChannelDriver } from '../src/game/social/NotificationService.js';
import { NotificationSystem } from '../src/game/social/NotificationSystem.js';
import { JsonOutboxStore } from '../src/game/social/OutboxStore.js';
import type { OutboxState, OutboxStore } from '../src/game/social/OutboxStore.js';
import { digestText } from '../src/game/social/OutsideText.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const INVITE = { title: 'Party invite', body: 'bob invited you' };

function memoryStore(): OutboxStore & { saved: OutboxState } {
  const store = {
    saved: { waiting: [], emails: [] } as OutboxState,
    load: async () => structuredClone(store.saved),
    save: async (state: OutboxState) => { store.saved = structuredClone(state); },
  };
  return store;
}

describe('notification summaries', () => {
  let now: number;
  let prefs: Map<string, NotificationPreferences>;
  let store: ReturnType<typeof memoryStore>;
  let inbox: NotificationSystem;
  let outbox: NotificationOutbox;
  let service: NotificationService;
  let sent: { username: string; text: string }[];
  let reachable: boolean;
  let perDay: number;

  /** A new process on the same disk. The inbox is kept, as player saves would. */
  const boot = async () => {
    const outside = (channel: 'email' | 'browser_push'): NotificationChannelDriver => ({
      channel,
      canReach: () => reachable,
      deliver: ({ username, entry }) => { sent.push({ username, text: `${entry.title}: ${entry.body}` }); },
      deliverDigest: async (username, { title, lines }) => { sent.push({ username, text: [title, ...lines].join('\n') }); },
    });
    outbox = new NotificationOutbox(() => now, { email: () => perDay, discord: () => perDay });
    await outbox.open(store);
    inbox.onSettled = (username, ids) => outbox.forget(username, ids);
    service = new NotificationService(
      username => prefs.get(username),
      [new InAppNotificationDriver(inbox, () => {}), outside('email'), outside('browser_push')],
      () => now,
      { outbox, isRead: (username, entry) => inbox.getInbox(username).some(e => e.id === entry.id && e.readAt !== null) },
    );
  };
  const choose = (username: string, cadence: DigestCadences, more: Partial<NotificationPreferences> = {}) =>
    prefs.set(username, { events: Object.fromEntries(['party_invite_received', 'dm_received', 'server_announcement', 'guild_event_reminder'].map(key => [key, ['in_app', 'email']])), channelDisabled: {}, cadence, ...more });
  const later = async (ms: number) => {
    now += ms;
    await service.flushDigests();
  };

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    now = Date.UTC(2026, 11, 21, 12);
    prefs = new Map();
    store = memoryStore();
    inbox = new NotificationSystem();
    sent = [];
    reachable = true;
    perDay = 1000;
    choose('alice', { email: 'hourly' });
    await boot();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('gathers an hour of news into one email, five invites on one line, without anyone\'s message', async () => {
    for (let i = 0; i < 5; i++) service.notify('alice', 'party_invite_received', INVITE);
    service.notify('alice', 'dm_received', { title: 'Message from bob', body: 'my secret' });
    expect(inbox.getInbox('alice')).toHaveLength(6);
    await later(HOUR - 1);
    expect(sent).toEqual([]);
    await later(1);
    expect(sent).toEqual([{ username: 'alice', text: '6 new notifications\n5 new party invites\nMessage from bob' }]);
    expect(JSON.stringify(store.saved)).not.toContain('secret');
    await later(DAY);
    expect(sent).toHaveLength(1);
  });

  it('leaves out what means nothing by the time a summary goes', async () => {
    const fleeting = ['dungeon_group_found', 'dungeon_group_ready'] as const;
    prefs.set('alice', { events: Object.fromEntries(fleeting.map(key => [key, ['in_app', 'email']])), channelDisabled: {}, cadence: { email: 'hourly' } });
    for (const key of fleeting) service.notify('alice', key, { title: 'Ready?', body: 'Press Ready.' });
    expect(inbox.getInbox('alice')).toHaveLength(2);
    await later(HOUR);
    expect(sent).toEqual([]);
    prefs.get('alice')!.cadence = {};
    service.notify('alice', 'dungeon_group_ready', { title: 'Ready?', body: 'Press Ready.' });
    await later(0);
    expect(sent).toHaveLength(1);
  });

  it('keeps the name a member gave a guild event out of what is stored and sent', async () => {
    service.notify('alice', 'guild_event_reminder', { title: 'Guild event soon', body: 'secret starts in 15 minutes.' });
    await later(1000);
    expect(store.saved.waiting).toHaveLength(1);
    expect(JSON.stringify(store.saved)).not.toContain('secret');
    await later(HOUR);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('Guild event soon');
    expect(sent[0].text).not.toContain('secret');
  });

  it('waits a day on a daily summary, and sends a single one as itself', async () => {
    choose('alice', { email: 'daily' });
    service.notify('alice', 'party_invite_received', INVITE);
    await later(DAY - 1);
    expect(sent).toEqual([]);
    await later(1);
    expect(sent).toEqual([{ username: 'alice', text: 'Party invite: bob invited you' }]);
  });

  it('keeps each channel to its own cadence', async () => {
    choose('alice', { browser_push: 'hourly' });
    prefs.get('alice')!.events.party_invite_received = ['email', 'browser_push'];
    service.notify('alice', 'party_invite_received', INVITE);
    expect(sent).toHaveLength(1);
    await later(HOUR);
    expect(sent).toHaveLength(2);
  });

  it('survives a restart and sends once', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    await service.stopDigests();
    await boot();
    await later(HOUR);
    expect(sent).toHaveLength(1);
    await boot();
    await later(DAY);
    expect(sent).toHaveLength(1);
  });

  it('waits at a stop for one sent at once, but not for ever', async () => {
    vi.useFakeTimers();
    try {
      let arrive = () => {};
      const service = new NotificationService(
        () => ({ events: { party_invite_received: ['email'] }, channelDisabled: {} }),
        [{ channel: 'email', deliver: () => new Promise<void>(resolve => { arrive = resolve; }) }],
      );
      const stop = () => {
        const stopping = { done: false };
        void service.stopDigests().then(() => { stopping.done = true; });
        return stopping;
      };
      service.notify('alice', 'party_invite_received', INVITE);
      const first = stop();
      await vi.advanceTimersByTimeAsync(1000);
      expect(first.done).toBe(false);
      arrive();
      await vi.advanceTimersByTimeAsync(0);
      expect(first.done).toBe(true);

      service.notify('bob', 'party_invite_received', INVITE);
      const second = stop();
      await vi.advanceTimersByTimeAsync(4999);
      expect(second.done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(second.done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs one sent at once that fails', async () => {
    const failing = new NotificationService(
      () => ({ events: { party_invite_received: ['email'] }, channelDisabled: {} }),
      [{ channel: 'email', deliver: async () => { throw new Error('refused'); } }],
    );
    failing.notify('alice', 'party_invite_received', INVITE);
    await failing.stopDigests();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('failed for alice'), expect.any(Error));
  });

  it('is off the disk before it is sent, so a crash while sending can\'t repeat it', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    await service.stopDigests();
    let onDiskWhileSending: unknown;
    vi.spyOn(sent, 'push').mockImplementation(() => {
      onDiskWhileSending = structuredClone(store.saved.waiting);
      throw new Error('crash');
    });
    await later(HOUR);
    expect(onDiskWhileSending).toEqual([]);
  });

  it('sends nothing while the disk refuses, and keeps it for later', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    const save = vi.spyOn(store, 'save').mockRejectedValue(new Error('disk full'));
    now += HOUR;
    await expect(service.flushDigests()).rejects.toThrow('disk full');
    service.notify('alice', 'party_invite_received', INVITE);
    expect(sent).toEqual([]);
    save.mockRestore();
    await later(60_000);
    expect(sent).toEqual([{ username: 'alice', text: '2 new party invites\n2 new party invites' }]);
    await service.stopDigests();
    expect(store.saved.emails).toHaveLength(1);
  });

  it.each<[string, () => void]>([
    ['read', () => { inbox.markRead('alice', inbox.getInbox('alice')[0].id); }],
    ['read with the rest', () => inbox.markAllRead('alice')],
    ['dismissed', () => { inbox.removeEntry('alice', inbox.getInbox('alice')[0].id); }],
    ['cleared', () => inbox.clearAll('alice')],
  ])('drops what was %s in the game', async (_how, settle) => {
    service.notify('alice', 'party_invite_received', INVITE);
    settle();
    await later(HOUR);
    expect(sent).toEqual([]);
  });

  it('drops what was read when only the inbox made it to disk before a crash', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    await service.stopDigests();
    inbox.onSettled = undefined;
    inbox.markAllRead('alice');
    await boot();
    await later(HOUR);
    expect(sent).toEqual([]);
  });

  it('keeps news that newer entries pushed out of the inbox', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    for (let i = 0; i < 60; i++) service.notify('alice', 'dm_received', { title: 'Message from bob', body: 'x' });
    await later(HOUR);
    expect(sent[0].text).toContain('Party invite: bob invited you');
  });

  it.each<[string, () => void]>([
    ['email off', () => choose('alice', { email: 'hourly' }, { channelDisabled: { email: true } })],
    ['that event off', () => choose('alice', { email: 'hourly' }, { events: { party_invite_received: ['in_app'] } })],
    ['their address bouncing', () => { reachable = false; }],
  ])('drops what is waiting after %s', async (_why, change) => {
    service.notify('alice', 'party_invite_received', INVITE);
    change();
    await later(HOUR);
    expect(sent).toEqual([]);
    reachable = true;
    choose('alice', { email: 'hourly' });
    await later(DAY);
    expect(sent).toEqual([]);
  });

  it('sends what is waiting at once when the player goes back to single ones', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    choose('alice', {});
    await later(1000);
    expect(sent).toHaveLength(1);
  });

  it('holds a summary through quiet hours, and still gathers for it', async () => {
    const quietHours = { enabled: true, startMinute: 12 * 60 + 30, endMinute: 14 * 60, timeZone: 'UTC' };
    choose('alice', { email: 'hourly' }, { quietHours });
    service.notify('alice', 'party_invite_received', INVITE);
    await later(HOUR);
    service.notify('alice', 'party_invite_received', INVITE);
    expect(sent).toEqual([]);
    expect(inbox.getInbox('alice')).toHaveLength(2);
    await later(HOUR);
    expect(sent).toEqual([{ username: 'alice', text: '2 new party invites\n2 new party invites' }]);
  });

  it('caps the emails one player gets over every event, and holds a summary rather than losing it', async () => {
    choose('alice', {});
    const keys = ['party_invite_received', 'dm_received', 'server_announcement'];
    for (let i = 0; i < 12; i++) service.notify('alice', keys[i % 3], INVITE);
    expect(sent).toHaveLength(SENDS_PER_PLAYER.hour);

    choose('alice', { email: 'hourly' });
    now += 60_000;
    service.notify('alice', 'party_invite_received', INVITE);
    choose('alice', {});
    await later(1000);
    expect(sent).toHaveLength(SENDS_PER_PLAYER.hour);
    await later(HOUR);
    expect(sent).toHaveLength(SENDS_PER_PLAYER.hour + 1);
  });

  it('caps all players together in a day, also across a restart', async () => {
    perDay = 2;
    for (const name of ['alice', 'bert', 'cleo']) choose(name, {});
    for (const name of ['alice', 'bert', 'cleo']) service.notify(name, 'party_invite_received', INVITE);
    expect(sent.map(mail => mail.username)).toEqual(['alice', 'bert']);
    await service.stopDigests();
    await boot();
    service.notify('cleo', 'party_invite_received', INVITE);
    expect(sent).toHaveLength(2);
    now += DAY;
    service.notify('cleo', 'party_invite_received', INVITE);
    expect(sent).toHaveLength(3);
  });

  it('sends a few at a time', async () => {
    for (let i = 0; i <= DIGESTS_PER_PASS; i++) {
      choose(`p${i}`, { email: 'hourly' });
      service.notify(`p${i}`, 'party_invite_received', INVITE);
    }
    await later(HOUR);
    expect(sent).toHaveLength(DIGESTS_PER_PASS);
    await later(1000);
    expect(sent).toHaveLength(DIGESTS_PER_PASS + 1);
  });

  it('keeps the newest and counts the rest when a lot is waiting', async () => {
    for (let i = 0; i < MAX_WAITING_ENTRIES + 7; i++) service.notify('alice', 'party_invite_received', INVITE);
    await later(HOUR);
    expect(sent[0].text).toBe(`${MAX_WAITING_ENTRIES + 7} new notifications\n${MAX_WAITING_ENTRIES} new party invites\nAnd 7 more in the game.`);
  });

  it('follows a renamed player', async () => {
    service.notify('alice', 'party_invite_received', INVITE);
    outbox.rename('alice', 'alicia');
    prefs.set('alicia', prefs.get('alice')!);
    await later(HOUR);
    expect(sent.map(mail => mail.username)).toEqual(['alicia']);
  });
});

describe('digestText', () => {
  const entry = (id: string, eventKey: string, title: string, body: string) => ({ id, eventKey, title, body, category: 'system', createdAt: 0, readAt: null }) as NotificationEntry;

  it('lists every announcement, and names an event without a plural by its label', () => {
    expect(digestText([
      entry('1', 'server_announcement', 'Announcement', 'Down at 10'),
      entry('2', 'server_announcement', 'Announcement', 'Back up'),
      entry('3', 'guild_muted', 'Muted in guild chat', 'x'),
      entry('4', 'guild_muted', 'Muted in guild chat', 'y'),
    ])).toEqual({ title: '4 new notifications', lines: ['Announcement: Down at 10', 'Announcement: Back up', 'Muted in guild chat (2 times)'] });
  });
});

describe('JsonOutboxStore', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'outbox-')); });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('starts empty, keeps what it saved, and skips entries it can\'t read', async () => {
    const file = path.join(dir, 'notifications', 'outbox.json');
    const store = new JsonOutboxStore(file);
    expect(await store.load()).toEqual({ waiting: [], emails: [] });
    const digest = { username: 'alice', channel: 'email' as const, since: 1, missed: 0, entries: [{ id: 'a', category: 'party' as const, eventKey: 'party_kicked', title: 't', body: 'b', createdAt: 1, readAt: null }] };
    await store.save({ waiting: [digest], emails: [{ username: 'alice', at: 5 }] });
    expect((await store.load()).waiting).toEqual([digest]);
    const raw = JSON.parse(await readFile(file, 'utf-8'));
    await writeFile(file, JSON.stringify({ waiting: [...raw.waiting, { username: 'x', channel: 'sms' }, null], emails: [7, ...raw.emails] }));
    expect(await store.load()).toEqual({ waiting: [digest], emails: [{ username: 'alice', at: 5 }] });
  });

  it('moves a damaged file aside', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = path.join(dir, 'outbox.json');
    await writeFile(file, '{"waiting": [');
    expect(await new JsonOutboxStore(file).load()).toEqual({ waiting: [], emails: [] });
  });
});
