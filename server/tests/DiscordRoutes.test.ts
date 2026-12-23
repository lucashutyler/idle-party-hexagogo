import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountStore } from '../src/auth/AccountStore.js';
import { DiscordService } from '../src/discord/DiscordService.js';
import { FAILED_CALLBACKS_PER_IP, LINKS_PER_HOUR, LINK_TTL_MS, TESTS_PER_HOUR, createDiscordRoutes } from '../src/discord/discordRoutes.js';
import type { DiscordStatus } from '../src/discord/discordRoutes.js';
import { FAKE_SETTINGS, FakeDiscord } from './fakeDiscord.js';

const ADA = 'ada@x.test';
const BOB = 'bob@x.test';
const INVITE = 'https://discord.gg/game';

describe('linking a Discord account', () => {
  let accounts: AccountStore;
  let discord: FakeDiscord;
  let service: DiscordService;
  let server: Server;
  let base: string;
  let room: boolean;
  const logged: string[] = [];

  const makeService = (settings: ConstructorParameters<typeof DiscordService>[0]['settings']) =>
    new DiscordService({ accounts, takeSend: () => room, settings, fetch: discord.fetch });

  beforeEach(async () => {
    logged.length = 0;
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...parts) => { logged.push(parts.join(' ')); });
    room = true;
    accounts = new AccountStore();
    vi.spyOn(accounts, 'save').mockResolvedValue(undefined);
    for (const [email, name] of [[ADA, 'Ada'], [BOB, 'Bob_x']]) {
      await accounts.createAccount(email);
      await accounts.setUsername(email, name);
    }
    discord = new FakeDiscord();
    service = makeService({ ...FAKE_SETTINGS, inviteUrl: INVITE });
    const app = express();
    app.set('trust proxy', 1);
    app.use((req, _res, next) => {
      const email = req.get('x-as');
      Object.assign(req, { session: email ? { email, username: accounts.findByEmail(email)?.username } : {} });
      next();
    });
    app.use('/d', createDiscordRoutes({
      discord: () => service,
      accountStore: accounts,
      requireAuth: (req, res, next) => { if (req.session.username) next(); else res.status(401).json({ error: 'Not authenticated' }); },
    }));
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/d`;
  });
  afterEach(async () => {
    vi.useRealTimers();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    vi.restoreAllMocks();
  });

  const ask = (path: string, as: string | null = ADA, method = 'GET', ip = '203.0.113.1') =>
    fetch(base + path, { method, headers: { 'X-Forwarded-For': ip, ...(as ? { 'x-as': as } : {}) } });
  const post = (path: string, as: string | null = ADA) => ask(path, as, 'POST');
  const start = async (as = ADA) => {
    const { url } = await (await post('/start', as)).json() as { url: string };
    return new URL(url).searchParams.get('state')!;
  };
  const back = (query: Record<string, string>, as: string | null = ADA, ip?: string) => ask(`/callback?${new URLSearchParams(query)}`, as, 'GET', ip);
  const link = async (code: string, as = ADA) => back({ state: await start(as), code, iss: 'https://discord.com' }, as);
  const status = async (as = ADA) => await (await ask('/', as)).json() as DiscordStatus;
  const heading = async (res: Response) => /<h1>(.*)<\/h1>/.exec(await res.text())![1];

  it('links after Discord says who it is, and says hello there', async () => {
    expect(await status()).toEqual({ configured: true, inviteUrl: INVITE, link: null });
    const res = await link('77:Ada <b>');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const page = await res.text();
    expect(page).toContain('<h1>Discord is linked</h1>');
    expect(page).toContain('Choose what to send');
    expect(page).not.toContain('Nothing else will come');
    expect(await status()).toEqual({ configured: true, inviteUrl: INVITE, link: { name: 'Ada <b>' } });
    expect(discord.textsTo('77')).toEqual(['**Notifications will come here**\nThis is for Ada. Choose what to send, or turn this off, in the game under Settings → Notifications.\nhttps://game.test']);
    expect(accounts.findByEmail(ADA)!.discord).toEqual({ id: '77', name: 'Ada <b>', linkedAt: expect.any(String), channelId: 'dm-77' });
    expect(discord.calls.some(({ path }) => path === '/oauth2/token/revoke')).toBe(true);
    expect(JSON.stringify(accounts.getAllAccounts()) + logged.join()).not.toMatch(/access-|token-of-bot|secret-of-app/);
  });

  it('never tells anyone the Discord id', async () => {
    await link('77:Ada');
    expect(await (await ask('/')).text()).not.toContain('77');
  });

  it('gives one Discord account to one player, even when two finish at once', async () => {
    const [a, b] = [await start(ADA), await start(BOB)];
    const answers = await Promise.all([back({ state: a, code: '77' }, ADA), back({ state: b, code: '77' }, BOB)]);
    expect(answers.map(res => res.status).sort()).toEqual([200, 409]);
    expect(accounts.getAllAccounts().filter(account => account.discord?.id === '77')).toHaveLength(1);
    const loser = answers[0].status === 409 ? ADA : BOB;
    expect(await heading(await link('77', loser))).toBe('Already linked');
    await post('/unlink', loser === ADA ? BOB : ADA);
    expect(await heading(await link('77', loser))).toBe('Discord is linked');
  });

  it('keeps the link of a suspended account, and lets it make none', async () => {
    await link('77');
    await accounts.setDeactivated(ADA, true);
    expect((await link('77', BOB)).status).toBe(409);
    expect((await post('/start')).status).toBe(403);
    expect((await post('/test')).status).toBe(409);
    await accounts.setDeactivated(ADA, false);
    const state = await start();
    await accounts.setDeactivated(ADA, true);
    expect((await back({ state, code: '78' })).status).toBe(403);
    expect(accounts.findByEmail(ADA)!.discord!.id).toBe('77');
  });

  it('refuses a player who is suspended while Discord answers', async () => {
    const state = await start();
    const identify = service.identify.bind(service);
    vi.spyOn(service, 'identify').mockImplementation(async (code) => {
      await accounts.setDeactivated(ADA, true);
      return identify(code);
    });
    expect((await back({ state, code: '77' })).status).toBe(403);
    expect(accounts.findByEmail(ADA)!.discord).toBeUndefined();
  });

  it('works only with a fresh state of the same player', async () => {
    expect(await heading(await back({ state: 'made-up', code: '77' }))).toBe('This took too long');
    expect(await heading(await back({ code: '77' }))).toBe('This took too long');
    const state = await start();
    expect(await heading(await back({ state, code: '77' }, BOB))).toBe('You aren\'t signed in here');
    expect(await heading(await back({ state, code: '77' }))).toBe('This took too long');
    expect(await heading(await back({ state: await start(), code: '77' }, null))).toBe('You aren\'t signed in here');
    const old = await start();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + LINK_TTL_MS + 1 });
    expect(await heading(await back({ state: old, code: '77' }))).toBe('This took too long');
    expect(discord.calls).toEqual([]);
  });

  it('takes no answer that isn\'t from Discord, and none without a code', async () => {
    expect(await heading(await back({ state: await start(), code: '77', iss: 'https://evil.test' }))).toBe('That didn\'t work');
    expect(await heading(await back({ state: await start() }))).toBe('That didn\'t work');
    expect(await heading(await back({ state: await start(), error: 'access_denied' }))).toBe('Not linked');
    expect(discord.calls).toEqual([]);
  });

  it('fails one link, and nobody else\'s, when a sign-in is refused', async () => {
    discord.fail('/oauth2/token', 401, { error: 'invalid_client' });
    expect(await heading(await link('77'))).toBe('That didn\'t work');
    expect(await status()).toMatchObject({ configured: true, link: null });
    expect(await heading(await link('78', BOB))).toBe('Discord is linked');
  });

  it('says so when Discord won\'t deliver, and works once it does', async () => {
    discord.closed.add('77');
    expect(await heading(await link('77:Ada'))).toBe('Linked, but not working yet');
    expect((await status()).link).toEqual({ name: 'Ada', problem: 'no_shared_server' });
    expect(await (await post('/test')).json()).toEqual({ error: 'Discord still won\'t deliver messages to you.' });
    discord.closed.clear();
    expect((await post('/test')).status).toBe(200);
    expect((await status()).link).toEqual({ name: 'Ada' });
  });

  it('keeps a link it couldn\'t try yet', async () => {
    room = false;
    const page = await (await link('77:Ada')).text();
    expect(page).toContain('<h1>Linked, but not tried yet</h1>');
    expect(page).toContain('press Try again');
    expect((await status()).link).toEqual({ name: 'Ada', problem: 'untested' });
    const refused = await post('/test');
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'A lot of messages went out lately. Try again later.' }]);
    room = true;
    discord.fail('/messages', 400, { code: 50035 });
    expect(await (await post('/test')).json()).toEqual({ error: 'Discord didn\'t take the message. Try again in a few minutes.' });
    expect((await status()).link).toEqual({ name: 'Ada', problem: 'untested' });
  });

  it('keeps a working link working when it is made again while messages are held back', async () => {
    await link('77:Ada');
    room = false;
    expect(await heading(await link('77:Ada'))).toBe('Discord is linked');
    expect((await status()).link).toEqual({ name: 'Ada' });
    expect(service.canReach(accounts.findByEmail(ADA))).toBe(true);
    await link('78:Other');
    expect((await status()).link).toEqual({ name: 'Other', problem: 'untested' });
  });

  it('doesn\'t take a refused link for a working one when it is made again', async () => {
    await link('77:Ada');
    await accounts.updateDiscord(ADA, '77', old => ({ ...old, problem: { kind: 'refused', at: '' } }));
    room = false;
    await link('77:Ada');
    expect((await status()).link).toEqual({ name: 'Ada', problem: 'untested' });
  });

  it('forgets the link', async () => {
    await link('77');
    expect((await post('/unlink')).status).toBe(200);
    expect((await status()).link).toBeNull();
    expect(accounts.findByEmail(ADA)).not.toHaveProperty('discord');
    expect((await post('/test')).status).toBe(409);
  });

  it('switches off when Discord turns the bot\'s token down', async () => {
    discord.fail('/users/@me/channels', 401);
    await link('77');
    expect(await status()).toEqual({ configured: false, link: { name: 'user77' } });
    expect(logged.filter(line => line.includes('DISCORD_BOT_TOKEN'))).toHaveLength(1);
    expect((await post('/start', BOB)).status).toBe(404);
  });

  it('isn\'t there on a server that hasn\'t set it up', async () => {
    service = makeService(null);
    expect(await status()).toEqual({ configured: false, link: null });
    for (const path of ['/start', '/test']) expect((await post(path)).status).toBe(404);
    expect((await back({ state: 's', code: '77' })).status).toBe(404);
    expect(discord.calls).toEqual([]);
  });

  it('can still be unlinked once the server has switched Discord off', async () => {
    await link('77:Ada');
    service = makeService(null);
    expect(await status()).toEqual({ configured: false, link: { name: 'Ada' } });
    expect((await post('/unlink')).status).toBe(200);
    expect(await status()).toEqual({ configured: false, link: null });
    expect(accounts.findByEmail(ADA)).not.toHaveProperty('discord');
  });

  it('needs a signed-in player', async () => {
    expect((await ask('/', null)).status).toBe(401);
    for (const path of ['/start', '/test', '/unlink']) expect((await post(path, null)).status).toBe(401);
  });

  it('limits links, tests and failed answers', async () => {
    for (let i = 0; i < LINKS_PER_HOUR; i++) expect((await post('/start')).status).toBe(200);
    expect((await post('/start')).status).toBe(429);
    await link('78', BOB);
    vi.spyOn(service, 'greet').mockResolvedValue('sent');
    for (let i = 0; i < TESTS_PER_HOUR; i++) expect((await post('/test', BOB)).status).toBe(200);
    expect((await post('/test', BOB)).status).toBe(429);
    for (let i = 0; i < FAILED_CALLBACKS_PER_IP; i++) await back({ state: 'x' }, ADA, '203.0.113.9');
    expect((await back({ state: 'x' }, ADA, '203.0.113.9')).status).toBe(429);
    expect((await back({ state: 'x' }, ADA, '203.0.113.8')).status).toBe(400);
  });

  it('keeps the newest five links under way for a player', async () => {
    const states: string[] = [];
    for (let i = 0; i < 6; i++) states.push(await start());
    expect((await back({ state: states[0], code: '77' })).status).toBe(400);
    expect((await back({ state: states[1], code: '77' })).status).toBe(200);
  });
});
