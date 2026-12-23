import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { AccountStore } from '../src/auth/AccountStore.js';
import type { InviteListStore } from '../src/auth/InviteListStore.js';
import { TokenStore } from '../src/auth/TokenStore.js';
import { WorldPlaces } from '../src/auth/WorldPlaces.js';
import { FriendInvites } from '../src/game/social/FriendInvites.js';
import { mountServerInfo } from '../src/serverInfo.js';

const sendMagicLinkEmail = vi.hoisted(() => vi.fn<(email: string, token: string, code: string) => Promise<void>>());
vi.mock('../src/auth/EmailService.js', () => ({ sendMagicLinkEmail }));

const ANN = 'ann@example.test';
const NEW = 'new@example.test';
const OTHER = 'other@example.test';

describe('signing in to a full world', () => {
  let accounts: AccountStore;
  let listed: Set<string>;
  let invites: FriendInvites;
  let places: WorldPlaces;
  let sessions: Map<string, { email?: string; username?: string; regenerate: (cb: () => void) => void; save: (cb?: () => void) => void }>;
  let server: Server;
  let base: string;
  let refused: { error: string; worldFull: true };

  /** Ann holds the only place. */
  async function start({ role = '', inviteOnly = false, cap = 1 as number | null } = {}): Promise<void> {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SERVER_ROLE', role);
    vi.stubEnv('INVITE_ONLY', inviteOnly ? 'true' : '');
    vi.resetModules();
    const routes = await import('../src/auth/authRoutes.js');
    refused = { error: routes.WORLD_FULL, worldFull: true };
    accounts = new AccountStore();
    vi.spyOn(accounts, 'save').mockImplementation(() => new Promise(resolve => setTimeout(resolve, 5)));
    await accounts.createAccount(ANN);
    await accounts.setUsername(ANN, 'Ann');
    listed = new Set();
    invites = new FriendInvites({ store: { load: async () => [], save: async () => {} }, accounts, appUrl: 'https://game.example.test' });
    const inviteList = { has: (email: string) => listed.has(email), add: async (email: string) => { listed.add(email); } } as unknown as InviteListStore;
    places = new WorldPlaces({
      store: { load: async () => ({ playerCap: cap, activeDays: 30 }), save: async () => {} },
      accounts, inviteList, friendInvites: invites, isOnline: () => false,
    });
    await places.load();
    sessions = new Map();
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const browser = String(req.headers['x-browser'] ?? 'one');
      if (!sessions.has(browser)) sessions.set(browser, { regenerate(cb) { delete this.email; delete this.username; cb(); }, save: cb => cb?.() });
      res.locals.deviceToken = browser;
      req.session = sessions.get(browser) as unknown as typeof req.session;
      next();
    });
    mountServerInfo(app, { isFull: () => places.isFullLately() });
    app.use('/auth', routes.createAuthRoutes({ accountStore: accounts, tokenStore: new TokenStore(), inviteListStore: inviteList, friendInvites: invites, worldPlaces: places }));
    server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const ask = async (path: string, body?: unknown, browser = 'one') => {
    const res = await fetch(`${base}${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Browser': browser }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };
  const byCode = async (email: string, inviteCode?: string, browser?: string) => {
    const { body } = await ask('/auth/login', { email, inviteCode }, browser);
    return ask('/auth/login-code', { loginId: body.loginId, code: sendMagicLinkEmail.mock.lastCall![2] }, browser);
  };
  /** A browser signed in from before the world filled up. */
  const signedIn = async (email: string, browser = 'one') => {
    await accounts.createAccount(email);
    await ask('/auth/session', undefined, browser);
    sessions.get(browser)!.email = email;
  };
  const name = (username: string, inviteCode?: string, browser?: string) => ask('/auth/username', { username, inviteCode }, browser);
  const makeLink = async () => {
    await invites.create(ANN);
    return new URL(invites.view(ANN).links.at(-1)!.url).searchParams.get('invite')!;
  };

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sendMagicLinkEmail.mockReset().mockResolvedValue(undefined);
  });
  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('turns a new player away by code, only once the address is proved', async () => {
    await start();
    expect((await byCode(NEW)).body).toEqual({ status: 'expired', ...refused });
    expect((await ask('/auth/session')).body).toEqual({ authenticated: false });
    expect(places.count().taken).toBe(1);
  });

  it('turns a new player away by the emailed link', async () => {
    await start();
    const { body } = await ask('/auth/login', { email: NEW });
    expect((await ask('/auth/approve', { token: sendMagicLinkEmail.mock.lastCall![1] })).body).toEqual({ success: true });
    expect((await ask(`/auth/login-status?loginId=${body.loginId}`)).body).toEqual({ status: 'expired', ...refused });
    expect(sessions.get('one')!.email).toBeUndefined();
  });

  it('turns a new player away on a test server, where no email is sent', async () => {
    await start({ role: 'staging' });
    const { body } = await ask('/auth/login', { email: NEW });
    expect(await ask(`/auth/verify?token=${body.token}`)).toEqual({ status: 403, body: refused });
    expect(sessions.get('one')!.email).toBeUndefined();
    const ann = await ask('/auth/login', { email: ANN });
    expect((await ask(`/auth/verify?token=${ann.body.token}`)).body).toMatchObject({ success: true, username: 'Ann' });
    const friend = await ask('/auth/login', { email: OTHER, inviteCode: await makeLink() });
    expect((await ask(`/auth/verify?token=${friend.body.token}`)).body).toMatchObject({ success: true, username: null });
  });

  it('answers a request for a code the same whether or not the address plays here', async () => {
    await start();
    const shape = async (email: string) => {
      const { status, body } = await ask('/auth/login', { email });
      return { status, keys: Object.keys(body), mode: body.mode, sent: body.sent };
    };
    expect(await shape(NEW)).toEqual(await shape(ANN));
  });

  it('lets a returning player in after years away, and one whose suspension was lifted', async () => {
    await start();
    await accounts.createAccount(OTHER);
    await accounts.setUsername(OTHER, 'Oldest');
    accounts.findByEmail(OTHER)!.lastActiveAt = '2020-01-01T00:00:00.000Z';
    expect((await byCode(OTHER)).body).toMatchObject({ status: 'approved', username: 'Oldest' });
    await accounts.setDeactivated(OTHER, true);
    expect((await ask('/auth/login', { email: OTHER })).body.deactivated).toBe(true);
    await accounts.setDeactivated(OTHER, false);
    expect((await byCode(OTHER)).body.status).toBe('approved');
    expect((await name('Oldest')).status).toBe(200);
  });

  it('lets a friend in by a link, also when they come back later without it to choose a name', async () => {
    await start();
    expect((await byCode(NEW, await makeLink())).body).toMatchObject({ status: 'approved', username: null });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 40 * 24 * 60 * 60_000);
    expect((await byCode(NEW)).body.status).toBe('approved');
    vi.mocked(Date.now).mockRestore();
    expect((await name('Friend')).body).toMatchObject({ success: true });
    expect(places.count()).toMatchObject({ taken: 2, cap: 1, full: true });
  });

  it('doesn\'t take a used-up link for an invite', async () => {
    await start();
    const link = await makeLink();
    await byCode(OTHER, link);
    expect((await byCode(NEW, link)).body).toEqual({ status: 'expired', ...refused });
  });

  it.each([
    ['somebody on the invite list', () => { listed.add(NEW); }],
    ['an address in ADMIN_EMAILS', () => { vi.stubEnv('ADMIN_EMAILS', NEW); }],
    ['a granted admin without a name', async () => { (await accounts.createAccount(NEW)).role = 'admin'; }],
  ])('lets in %s', async (_, invite) => {
    await start();
    await invite();
    expect((await byCode(NEW)).body.status).toBe('approved');
    expect((await name('Welcome')).status).toBe(200);
  });

  describe('for somebody already signed in without a name', () => {
    it('refuses the name, and takes it once there is room', async () => {
      await start();
      await signedIn(NEW);
      expect(await name('Late')).toEqual({ status: 403, body: refused });
      expect(accounts.findByEmail(NEW)!.username).toBeNull();
      await places.change({ playerCap: 2 });
      expect((await name('Late')).status).toBe(200);
    });

    it('takes a friend\'s link', async () => {
      await start();
      await signedIn(NEW);
      expect((await name('Late', 'x')).status).toBe(403);
      expect((await name('Late', await makeLink())).status).toBe(200);
      expect(invites.usedBy(NEW)).toBeDefined();
    });

    it('lets only one of two people in by one link', async () => {
      await start();
      await signedIn(NEW, 'one');
      await signedIn(OTHER, 'two');
      const link = await makeLink();
      const answers = await Promise.all([name('First', link, 'one'), name('Second', link, 'two')]);
      expect(answers.map(a => a.status).sort()).toEqual([200, 403]);
      expect(places.count().taken).toBe(2);
    });

    it('gives the last place to one of two people', async () => {
      await start({ cap: 2 });
      await signedIn(NEW, 'one');
      await signedIn(OTHER, 'two');
      const answers = await Promise.all([name('First', undefined, 'one'), name('Second', undefined, 'two')]);
      expect(answers.map(a => a.status).sort()).toEqual([200, 403]);
      expect(places.count()).toMatchObject({ taken: 2, full: true });
    });

    it('doesn\'t give a place to a name that was refused', async () => {
      await start({ cap: 2 });
      await signedIn(NEW);
      expect((await name('Ann')).status).toBe(409);
      expect(places.count().taken).toBe(1);
    });
  });

  it('changes nothing on an invite-only server', async () => {
    await start({ inviteOnly: true });
    expect((await ask('/auth/login', { email: NEW })).body.error).toMatch(/invite-only/);
    listed.add(NEW);
    expect((await byCode(NEW)).body.status).toBe('approved');
    expect((await byCode(OTHER, await makeLink())).body.status).toBe('approved');
  });

  it('tells the sign-in screen only when it is full', async () => {
    await start({ cap: 2 });
    expect((await ask('/api/server-info')).body).not.toHaveProperty('worldFull');
    await places.change({ playerCap: 1 });
    expect((await ask('/api/server-info')).body.worldFull).toBe(true);
    await places.change({ playerCap: null });
    expect((await ask('/api/server-info')).body).not.toHaveProperty('worldFull');
    expect((await byCode(NEW)).body.status).toBe('approved');
  });
});
