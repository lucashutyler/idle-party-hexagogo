import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guildWeekStart } from '@idle-party-rpg/shared';
import type { NotificationChannel, NotificationPreferences } from '@idle-party-rpg/shared';
import { AccountStore } from '../src/auth/AccountStore.js';
import * as mail from '../src/auth/EmailService.js';
import { DiscordService } from '../src/discord/DiscordService.js';
import { BroadcastService } from '../src/staff/BroadcastService.js';
import type { StaffAudiences } from '../src/staff/StaffAudience.js';
import { WeekStats } from '../src/game/WeekStats.js';
import { DiscordNotificationDriver } from '../src/game/social/DiscordNotificationDriver.js';
import { NotificationOutbox, SENDS_PER_PLAYER } from '../src/game/social/NotificationOutbox.js';
import { NotificationService, OUTBOUND_LIMITS } from '../src/game/social/NotificationService.js';
import type { OutboxState } from '../src/game/social/OutboxStore.js';
import { FAKE_SETTINGS, FakeDiscord } from './fakeDiscord.js';
import { forecastWorld } from './forecastFixture.js';
import { memoryLog } from './staffFixture.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const ADA = 'ada@x.test';
const INVITE = { title: 'Party invite', body: 'Bob invited you to their party.' };
const INVITE_TEXT = '**Party invite**\nBob invited you to their party.\nhttps://game.test';

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 21, 12) });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('notifications on Discord', () => {
  let accounts: AccountStore;
  let discord: FakeDiscord;
  let service: DiscordService;
  let notify: NotificationService;
  let outbox: NotificationOutbox;
  let prefs: NotificationPreferences;
  let email: { channel: 'email'; deliver: ReturnType<typeof vi.fn>; deliverDigest: ReturnType<typeof vi.fn> };
  let limits: { email: number; discord: number };
  let saved: OutboxState;
  const settle = () => vi.advanceTimersByTimeAsync(10_000);
  const texts = () => discord.textsTo('77');

  beforeEach(async () => {
    accounts = new AccountStore();
    vi.spyOn(accounts, 'save').mockResolvedValue(undefined);
    await accounts.createAccount(ADA);
    await accounts.setUsername(ADA, 'Ada');
    await accounts.linkDiscord(ADA, { id: '77', name: 'Ada' });
    await accounts.updateDiscord(ADA, '77', link => ({ ...link, channelId: 'dm-77' }));
    discord = new FakeDiscord();
    limits = { email: 1000, discord: 1000 };
    saved = { waiting: [], emails: [] };
    prefs = { events: { party_invite_received: ['discord'], dm_received: ['discord'], quest_ready: ['discord'], boss_rising: ['discord'] }, channelDisabled: {} };
    await boot();
  });

  async function boot(): Promise<void> {
    outbox = new NotificationOutbox(Date.now, { email: () => limits.email, discord: () => limits.discord });
    await outbox.open({ load: async () => structuredClone(saved), save: async (state) => { saved = structuredClone(state); } });
    service = new DiscordService({ accounts, takeSend: name => outbox.takeSend('discord', name), settings: FAKE_SETTINGS, fetch: discord.fetch });
    email = { channel: 'email', deliver: vi.fn(), deliverDigest: vi.fn() };
    notify = new NotificationService(name => (name === accounts.findByEmail(ADA)!.username ? prefs : undefined), [email, new DiscordNotificationDriver(accounts, service)], Date.now, { outbox });
  }

  it('sends what the player ticked, and never another player\'s words', async () => {
    notify.notify('Ada', 'party_invite_received', INVITE);
    notify.notify('Ada', 'dm_received', { title: 'Message from Bob', body: 'my secret' });
    notify.notify('Ada', 'trade_proposed', { title: 'Trade', body: 'x' });
    await settle();
    expect(texts()).toEqual([INVITE_TEXT, '**Message from Bob**\nYou have a new direct message. Open the game to read it.\nhttps://game.test']);
  });

  it('sends nothing to a suspended player, one without a link, or one Discord refuses', async () => {
    await accounts.setDeactivated(ADA, true);
    notify.notify('Ada', 'party_invite_received', INVITE);
    await accounts.setDeactivated(ADA, false);
    await accounts.updateDiscord(ADA, '77', link => ({ ...link, problem: { kind: 'refused', at: '' } }));
    notify.notify('Ada', 'party_invite_received', INVITE);
    await accounts.clearDiscord(ADA);
    notify.notify('Ada', 'party_invite_received', INVITE);
    await settle();
    expect(discord.calls).toEqual([]);
    await outbox.save();
    expect(saved.discord ?? []).toEqual([]);
  });

  it.each([
    ['unlinked', () => accounts.clearDiscord(ADA)],
    ['suspended', () => accounts.setDeactivated(ADA, true)],
    ['linked to someone else', () => accounts.linkDiscord(ADA, { id: '78', name: 'x' })],
  ])('drops what still waits for a player who was %s', async (_what, change) => {
    notify.notify('Ada', 'party_invite_received', INVITE);
    notify.notify('Ada', 'quest_ready', { title: 'Quest', body: 'x' });
    await vi.advanceTimersByTimeAsync(0);
    await change();
    await settle();
    expect(texts()).toEqual([INVITE_TEXT]);
    expect(discord.messages).toHaveLength(1);
  });

  it.each([
    ['unlinked', '/messages', () => accounts.clearDiscord(ADA)],
    ['suspended', '/messages', () => accounts.setDeactivated(ADA, true)],
    ['unlinked', '/users/@me/channels', () => accounts.clearDiscord(ADA)],
    ['suspended', '/users/@me/channels', () => accounts.setDeactivated(ADA, true)],
  ])('drops a hello for a player who was %s while %s had to wait', async (_what, path, change) => {
    discord.fail(path, 429, { retry_after: 60 });
    const result = service.greet(accounts.findByEmail(ADA)!);
    await vi.advanceTimersByTimeAsync(1000);
    await change();
    const calls = discord.calls.length;
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await result).toBe('failed');
    expect(discord.calls).toHaveLength(calls);
    expect(texts()).toEqual([]);
  });

  it('drops news that is over by the time its turn comes', async () => {
    notify.notify('Ada', 'party_invite_received', INVITE);
    notify.notify('Ada', 'boss_rising', { title: 'Boss', body: 'x', expiresAt: Date.now() + 100 });
    await settle();
    expect(texts()).toEqual([INVITE_TEXT]);
  });

  it('still reaches a player who is renamed while it waits', async () => {
    prefs.cadence = { discord: 'hourly' };
    notify.notify('Ada', 'party_invite_received', INVITE);
    await accounts.setUsername(ADA, 'Zelda');
    outbox.rename('Ada', 'Zelda');
    notify.rename('Ada', 'Zelda');
    vi.advanceTimersByTime(HOUR);
    await notify.flushDigests();
    await settle();
    expect(texts()).toEqual([INVITE_TEXT]);
  });

  it('opens the channel again when it is gone, and gives up when that doesn\'t help', async () => {
    discord.fail('/messages', 404, { code: 10003 });
    notify.notify('Ada', 'party_invite_received', INVITE);
    await settle();
    expect(texts()).toEqual([INVITE_TEXT]);
    discord.fail('/messages', 404, { code: 10003 }, 2);
    notify.notify('Ada', 'party_invite_received', INVITE);
    await settle();
    expect(accounts.findByEmail(ADA)!.discord!.problem!.kind).toBe('refused');
    expect(service.canReach(accounts.findByEmail(ADA))).toBe(false);
  });

  it.each([[403, 50007, 'refused'], [403, 50278, 'no_shared_server'], [403, 20026, undefined], [429, 40003, undefined], [500, undefined, undefined]])(
    'after %i with code %s the link has the problem %s', async (status, code, problem) => {
      discord.fail('/messages', status, { code, retry_after: 1 }, 2);
      notify.notify('Ada', 'party_invite_received', INVITE);
      await settle();
      expect(accounts.findByEmail(ADA)!.discord!.problem?.kind).toBe(problem);
      expect(texts()).toEqual([]);
    });

  it('has its own limits, kept over a restart, apart from email\'s', async () => {
    prefs.events.party_invite_received = ['email', 'discord'];
    for (let i = 0; i < OUTBOUND_LIMITS.discord.limit + 2; i++) notify.notify('Ada', 'party_invite_received', INVITE);
    await settle();
    expect(texts()).toHaveLength(OUTBOUND_LIMITS.discord.limit);
    vi.advanceTimersByTime(HOUR + 1);
    notify.notify('Ada', 'party_invite_received', INVITE);
    await settle();
    expect(texts().at(-1)).toContain('**Party invite \\(and 2 more\\)**');

    vi.advanceTimersByTime(DAY);
    for (let i = 0; i < SENDS_PER_PLAYER.hour; i++) expect(outbox.takeSend('discord', 'Ada')).toBe(true);
    await outbox.save();
    await boot();
    expect(outbox.takeSend('discord', 'Ada')).toBe(false);
    expect(outbox.takeSend('email', 'Ada')).toBe(true);
    expect(saved.discord).toHaveLength(SENDS_PER_PLAYER.hour);
  });

  it('names the right setting when the server\'s limit is reached', () => {
    limits.discord = 0;
    expect(outbox.takeSend('discord', 'Ada')).toBe(false);
    expect(vi.mocked(console.warn).mock.calls.flat().join()).toContain('DISCORD_MESSAGES_PER_DAY');
  });

  it('gathers a summary, and a slow Discord doesn\'t hold up email\'s', async () => {
    prefs.cadence = { discord: 'hourly', email: 'hourly' };
    prefs.events.party_invite_received = ['email', 'discord'];
    for (let i = 0; i < 2; i++) notify.notify('Ada', 'party_invite_received', INVITE);
    discord.fail('/messages', 429, { retry_after: 60 });
    vi.advanceTimersByTime(HOUR);
    await notify.flushDigests();
    expect(email.deliverDigest).toHaveBeenCalledTimes(1);
    prefs.events.quest_ready = ['email', 'discord'];
    notify.notify('Ada', 'quest_ready', { title: 'Quest', body: 'x' });
    prefs.cadence = {};
    await notify.flushDigests();
    expect(email.deliver).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(texts()).toEqual(['**2 new party invites**\nhttps://game.test']);
  });

  it('waits for messages on their way when the server stops', async () => {
    notify.notify('Ada', 'party_invite_received', INVITE);
    const stopped = notify.stopDigests();
    await vi.advanceTimersByTimeAsync(300);
    await stopped;
    expect(texts()).toEqual([INVITE_TEXT]);
  });

  it('is offered to staff only when it is set up', () => {
    expect(notify.channelsSetUp()).toEqual(['email', 'discord']);
    const audiences = { resolve: () => ({ usernames: ['Ada'], label: 'Everyone', unknownNames: [], unreachableNames: [] }) } as unknown as StaffAudiences;
    const broadcasts = new BroadcastService({ playerManager: () => ({ notify }) as never, audiences, store: memoryLog() });
    const preview = () => broadcasts.preview({ email: 'b', label: 'b' }, { audience: { kind: 'everyone' }, text: 'x', channels: ['discord'] });
    prefs.events.server_announcement = ['discord'];
    expect(preview().optedIn).toEqual({ discord: 1 });
    vi.spyOn(service, 'isOn', 'get').mockReturnValue(false);
    expect(preview).toThrow('Discord isn\'t set up');
  });
});

describe('a server with Discord', () => {
  const MONDAY = guildWeekStart(Date.UTC(2026, 11, 21, 12));
  let discord: FakeDiscord;

  /** Alice, linked, with 50 XP last week. */
  async function world(channels: NotificationChannel[], perDay = '1000') {
    discord = new FakeDiscord();
    vi.stubGlobal('fetch', discord.fetch);
    for (const [name, value] of Object.entries({ DISCORD_CLIENT_ID: 'c', DISCORD_CLIENT_SECRET: 's', DISCORD_BOT_TOKEN: 'b', DISCORD_MESSAGES_PER_DAY: perDay, APP_URL: 'https://game.test' })) vi.stubEnv(name, value);
    vi.spyOn(mail, 'sendNotificationEmail').mockResolvedValue(undefined);
    vi.setSystemTime(MONDAY);
    const w = await forecastWorld({ defaultEncounter: 'ogres', users: ['alice'] });
    const account = { email: 'alice@x.com', username: 'alice', createdAt: new Date(MONDAY).toISOString(), lastActiveAt: new Date(MONDAY).toISOString(), discord: { id: '77', name: 'Al', linkedAt: '', channelId: 'dm-77' } };
    Object.assign(w.pm['accountStore'], { findByUsername: () => account, findByEmail: () => account, mailIdFor: async () => 'm' });
    const session = w.pm.getSessionByUsername('alice')!;
    session.setNotificationPreferences({ events: { weekly_stats: channels }, channelDisabled: {} });
    Object.assign(session, { weekStats: WeekStats.fromSave({ ready: { weekStart: guildWeekStart(MONDAY - 1), monsters: 0, xp: 50, items: 0 } }) });
    const tick = async (now: number) => {
      vi.setSystemTime(now);
      const pass = w.pm.tickWeeklyStats();
      await vi.advanceTimersByTimeAsync(1000);
      await pass;
    };
    return { ...w, session, account, tick };
  }
  const WEEKLY = '**Your week**\n14 to 20 December: you gained 50 XP.\nhttps://game.test';

  it('sends the weekly summary there', async () => {
    const w = await world(['discord']);
    await w.tick(MONDAY);
    expect(discord.textsTo('77')).toEqual([WEEKLY]);
    expect(mail.sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('holds the weekly summary while Discord has no room, then sends it everywhere else', async () => {
    const w = await world(['discord', 'email'], '2');
    w.pm.outbox.takeSend('discord', 'someone');
    await w.tick(MONDAY);
    expect(mail.sendNotificationEmail).not.toHaveBeenCalled();
    for (let day = 1; day <= 3; day++) {
      w.pm.outbox.takeSend('discord', 'someone');
      await w.tick(MONDAY + day * DAY - 1);
    }
    w.pm.outbox.takeSend('discord', 'someone');
    await w.tick(MONDAY + 3 * DAY + 60_000);
    expect(mail.sendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(discord.messages).toEqual([]);
  });

  it('keeps the link through a master reset', async () => {
    const w = await world(['discord']);
    w.pm.masterReset();
    expect(w.account.discord.id).toBe('77');
    expect(w.pm.discord.canReach(w.account as never)).toBe(true);
    await w.tick(MONDAY + HOUR);
    expect(discord.messages).toEqual([]);
  });
});
