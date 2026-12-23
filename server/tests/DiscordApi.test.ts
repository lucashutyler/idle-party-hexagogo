import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscordApi, DiscordError, discordMessagesPerDay, discordSettings } from '../src/discord/DiscordApi.js';
import { DiscordQueue, MAX_WAITING_CALLS, SPACING_MS } from '../src/discord/DiscordQueue.js';
import { MAX_DISCORD_TEXT, discordMessage } from '../src/discord/discordText.js';
import { FAKE_SETTINGS, FakeDiscord } from './fakeDiscord.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Discord settings', () => {
  const env = { DISCORD_CLIENT_ID: 'c', DISCORD_CLIENT_SECRET: 's', DISCORD_BOT_TOKEN: 'b', APP_URL: 'https://game.test/' };
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });

  it('needs all three', () => {
    expect(discordSettings({})).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(discordSettings({ ...env, DISCORD_BOT_TOKEN: ' ' })).toBeNull();
    expect(warn).toHaveBeenCalledWith('[Discord] Off: DISCORD_BOT_TOKEN not set');
    expect(discordSettings(env)).toEqual({ clientId: 'c', clientSecret: 's', botToken: 'b', appUrl: 'https://game.test' });
  });

  it('is off with a daily limit of 0, and takes 1000 when the limit makes no sense', () => {
    expect(discordSettings({ ...env, DISCORD_MESSAGES_PER_DAY: '0' })).toBeNull();
    expect([undefined, 'many', '-1', '20'].map(limit => discordMessagesPerDay({ DISCORD_MESSAGES_PER_DAY: limit }))).toEqual([1000, 1000, 1000, 20]);
  });

  it.each([
    ['https://discord.gg/abc-1', true], ['https://discord.com/invite/abc', true],
    ['http://discord.gg/abc', false], ['https://discord.gg.evil.test/abc', false], ['javascript:alert(1)', false], ['https://discord.com/login', false],
  ])('takes %s as an invite: %s', (url, isTaken) => {
    expect(discordSettings({ ...env, DISCORD_INVITE_URL: url })?.inviteUrl).toBe(isTaken ? url : undefined);
    expect(warn).toHaveBeenCalledTimes(isTaken ? 0 : 1);
  });
});

describe('calls to Discord', () => {
  let discord: FakeDiscord;
  let api: DiscordApi;
  beforeEach(() => {
    discord = new FakeDiscord();
    api = new DiscordApi(FAKE_SETTINGS, discord.fetch);
  });

  it('asks only for who the player is', () => {
    const url = new URL(api.authorizeUrl('st'));
    expect(url.origin + url.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code', client_id: 'client-1', scope: 'identify', state: 'st', prompt: 'consent',
      redirect_uri: 'https://game.test/api/notifications/discord/callback',
    });
  });

  it('sends the sign-in code as a form, signed as the app', async () => {
    const token = await api.exchangeCode('77:Ada');
    expect(await api.whoIs(token)).toEqual({ id: '77', name: 'Ada' });
    await api.revoke(token);
    const [exchange, who, revoke] = discord.calls;
    const signed = `Basic ${Buffer.from('client-1:secret-of-app').toString('base64')}`;
    expect(exchange.headers).toMatchObject({ Authorization: signed, 'User-Agent': 'DiscordBot (https://game.test, 1.0)' });
    expect(Object.fromEntries(new URLSearchParams(exchange.body))).toEqual({ grant_type: 'authorization_code', code: '77:Ada', redirect_uri: 'https://game.test/api/notifications/discord/callback' });
    expect(who).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer access-77:Ada' } });
    expect(new URLSearchParams(revoke.body).get('token')).toBe('access-77:Ada');
  });

  it('cleans and shortens a name, and falls back to the username', async () => {
    expect((await api.whoIs(`access-5:\u202Ea\n${'x'.repeat(100)}`)).name).toBe(`a${'x'.repeat(63)}`);
    expect((await api.whoIs('access-5: ')).name).toBe('user5');
    await expect(api.whoIs('access-notanid')).rejects.toBeInstanceOf(DiscordError);
  });

  it('sends as the bot, with no mentions, no preview and a nonce', async () => {
    await api.sendMessage(await api.openDm('77'), 'hi', 'n1');
    expect(discord.calls.map(({ headers }) => headers.Authorization)).toEqual(['Bot token-of-bot', 'Bot token-of-bot']);
    expect(JSON.parse(discord.calls[1].body)).toEqual({ content: 'hi', nonce: 'n1', enforce_nonce: true, allowed_mentions: { parse: [] }, flags: 4 });
  });

  it('puts the status and code in an error, and no secret', async () => {
    discord.fail('/messages', 429, { retry_after: 1.5, message: 'token-of-bot' });
    discord.fail('/channels', 0);
    const errors = [await api.sendMessage('dm-1', 'private words', 'n').catch((e: unknown) => e), await api.openDm('1').catch((e: unknown) => e)] as DiscordError[];
    expect(errors.map(({ status, retryAfterMs }) => [status, retryAfterMs])).toEqual([[429, 1500], [0, undefined]]);
    for (const error of errors) expect(`${error.message}${error.stack}${JSON.stringify(error)}`).not.toMatch(/token-of-bot|secret-of-app|private words/);
  });
});

describe('the queue for the bot\'s calls', () => {
  let queue: DiscordQueue;
  const onRefused = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    onRefused.mockClear();
    queue = new DiscordQueue(onRefused);
  });

  it('sends one at a time, spaced out, with somebody waiting for an answer first', async () => {
    const order: string[] = [];
    const send = (name: string, first = false) => queue.add(async () => { order.push(name); }, { first });
    void send('a'); void send('b'); void send('test', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(SPACING_MS);
    expect(order).toEqual(['a', 'test']);
    await vi.advanceTimersByTimeAsync(SPACING_MS);
    expect(order).toEqual(['a', 'test', 'b']);
  });

  it('holds everything back when Discord says so, then repeats that one once', async () => {
    const call = vi.fn().mockRejectedValueOnce(new DiscordError(429, undefined, 3000)).mockResolvedValue('ok');
    const next = vi.fn(async () => {});
    const done = queue.add(call);
    void queue.add(next);
    await vi.advanceTimersByTimeAsync(2999);
    expect([call.mock.calls.length, next.mock.calls.length]).toEqual([1, 0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await done).toBe('ok');
    await vi.advanceTimersByTimeAsync(SPACING_MS);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it.each([[0, 2], [503, 2], [403, 1], [400, 1]])('after status %i it has called %i times', async (status, times) => {
    const call = vi.fn().mockRejectedValue(new DiscordError(status));
    const failed = expect(queue.add(call)).rejects.toMatchObject({ status });
    await vi.advanceTimersByTimeAsync(5000);
    await failed;
    expect(call).toHaveBeenCalledTimes(times);
  });

  it('stops for good on a 401', async () => {
    const waiting = vi.fn(async () => {});
    const results = Promise.allSettled([queue.add(() => Promise.reject(new DiscordError(401))), queue.add(waiting)]);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await results).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    await expect(queue.add(waiting)).rejects.toThrow('off');
    expect(waiting).not.toHaveBeenCalled();
    expect(onRefused).toHaveBeenCalledTimes(1);
  });

  it('refuses more than it can hold, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i <= MAX_WAITING_CALLS; i++) void queue.add(async () => {});
    await expect(queue.add(async () => {})).rejects.toThrow('Too many');
    await expect(queue.add(async () => {})).rejects.toThrow('Too many');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('Discord text', () => {
  const say = (title: string, ...lines: string[]) => discordMessage(title, lines, 'https://game.test');

  it('has the title in bold, the lines and the game\'s address', () => {
    expect(say('Party invite', 'Ada invited you.')).toBe('**Party invite**\nAda invited you.\nhttps://game.test');
  });

  it('shows formatting, mentions and masked links as plain characters', () => {
    expect(say('*a*', '@everyone <@12> `x` ||y|| ~z~ _u_', '# big\n> quote - list', '[free gold](https://evil.test/a_b)').split('\n')).toEqual([
      '**\\*a\\***', '\\@everyone \\<\\@12\\> \\`x\\` \\|\\|y\\|\\| \\~z\\~ \\_u\\_', '\\# big \\> quote \\- list', '\\[free gold\\]\\(https://evil.test/a_b\\)', 'https://game.test',
    ]);
  });

  it('cuts a long text without splitting an emoji or leaving half an escape', () => {
    for (let pad = 0; pad < 4; pad++) {
      for (const filler of ['🎲', '*']) {
        const text = say('t', 'x'.repeat(pad) + filler.repeat(2000));
        expect(text.length).toBeLessThanOrEqual(MAX_DISCORD_TEXT + '\nhttps://game.test'.length);
        expect(text.isWellFormed()).toBe(true);
        const kept = text.slice(0, text.indexOf('…'));
        expect(/\\*$/.exec(kept)![0].length % 2).toBe(0);
        expect(text.endsWith('…\nhttps://game.test')).toBe(true);
      }
    }
  });
});
