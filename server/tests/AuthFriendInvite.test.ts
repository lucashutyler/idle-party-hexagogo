import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { AccountStore } from '../src/auth/AccountStore.js';
import type { InviteListStore } from '../src/auth/InviteListStore.js';
import { TokenStore } from '../src/auth/TokenStore.js';
import { FriendInvites } from '../src/game/social/FriendInvites.js';

const sendMagicLinkEmail = vi.hoisted(() => vi.fn<(email: string, token: string, code: string) => Promise<void>>());
vi.mock('../src/auth/EmailService.js', () => ({ sendMagicLinkEmail }));

const ANN = 'ann@example.test';
const FRIEND = 'friend@example.test';

describe('signing in with an invite link', () => {
  let accounts: AccountStore;
  let listed: Set<string>;
  let invites: FriendInvites;
  let session: { email?: string; username?: string; regenerate: (cb: () => void) => void; save: (cb?: () => void) => void };
  let server: Server;
  let base: string;
  let gone: string;

  async function start({ prod = true, inviteOnly = true } = {}): Promise<void> {
    vi.stubEnv('NODE_ENV', prod ? 'production' : 'development');
    vi.stubEnv('INVITE_ONLY', inviteOnly ? 'true' : 'false');
    vi.resetModules();
    const routes = await import('../src/auth/authRoutes.js');
    gone = routes.INVITE_LINK_GONE;
    accounts = new AccountStore();
    vi.spyOn(accounts, 'save').mockResolvedValue();
    await accounts.createAccount(ANN);
    await accounts.setUsername(ANN, 'Ann');
    listed = new Set();
    invites = new FriendInvites({ store: { load: async () => [], save: async () => {} }, accounts, appUrl: 'https://game.example.test' });
    session = { regenerate: cb => { delete session.email; cb(); }, save: cb => cb?.() };
    const app = express();
    app.set('trust proxy', true);
    app.use(express.json());
    app.use((req, res, next) => {
      res.locals.deviceToken = 'device';
      req.session = session as unknown as typeof req.session;
      next();
    });
    app.use('/auth', routes.createAuthRoutes({
      accountStore: accounts,
      tokenStore: new TokenStore(),
      inviteListStore: { has: (email: string) => listed.has(email), add: async (email: string) => { listed.add(email); } } as unknown as InviteListStore,
      friendInvites: invites,
      worldPlaces: { admits: () => true },
    }));
    server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const post = async (path: string, body: unknown, ip = '203.0.113.7') => {
    const res = await fetch(`${base}/auth${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };
  const makeCode = async () => {
    await invites.create(ANN);
    return new URL(invites.view(ANN).links.at(-1)!.url).searchParams.get('invite')!;
  };
  const mailedCode = () => sendMagicLinkEmail.mock.lastCall![2];
  const enterCode = (loginId: unknown) => post('/login-code', { loginId, code: mailedCode() });

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    sendMagicLinkEmail.mockReset().mockResolvedValue(undefined);
  });
  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('says who a link is from, and the same for every link that doesn\'t work', async () => {
    await start();
    const code = await makeCode();
    expect((await post('/invite', { code })).body).toEqual({ valid: true, inviter: 'Ann', inviteOnly: true });
    expect((await post('/invite', { code: 'x' })).body).toEqual({ valid: false, inviteOnly: true });
    expect((await post('/invite', {})).status).toBe(400);
    expect(invites.lookup(code)).not.toBeNull();
  });

  it('limits lookups from one address', async () => {
    await start();
    for (let i = 0; i < 30; i++) expect((await post('/invite', { code: 'x' })).status).toBe(200);
    expect((await post('/invite', { code: 'x' })).status).toBe(429);
    expect((await post('/invite', { code: 'x' }, '198.51.100.1')).status).toBe(200);
  });

  it('keeps a stranger out of an invite-only server and lets a friend in, using the link up only at the end', async () => {
    await start();
    expect((await post('/login', { email: FRIEND })).body.error).toMatch(/invite-only/);
    expect((await post('/login', { email: FRIEND, inviteCode: 'x' })).body.error).toBe(gone);
    expect(sendMagicLinkEmail).not.toHaveBeenCalled();

    const code = await makeCode();
    const { body } = await post('/login', { email: FRIEND, inviteCode: code });
    expect(body).toMatchObject({ mode: 'prod', sent: true });
    expect(invites.lookup(code)).not.toBeNull();
    expect(listed.size).toBe(0);

    expect((await enterCode(body.loginId)).body).toEqual({ status: 'approved', email: FRIEND, username: null });
    expect(session.email).toBe(FRIEND);
    expect(listed).toEqual(new Set([FRIEND]));
    expect(invites.lookup(code)).toBeNull();
    expect(invites.usedBy(FRIEND)?.inviterEmail).toBe(ANN);
    expect((await post('/login', { email: FRIEND })).body.mode).toBe('prod');
  });

  it('keeps the code when a new email is asked for without it', async () => {
    await start();
    const code = await makeCode();
    listed.add(FRIEND);
    await post('/login', { email: FRIEND, inviteCode: code });
    const { body } = await post('/login', { email: FRIEND });
    await enterCode(body.loginId);
    expect(invites.usedBy(FRIEND)).toBeDefined();
  });

  it('starts no session when somebody else used the link first', async () => {
    await start();
    const code = await makeCode();
    const { body } = await post('/login', { email: FRIEND, inviteCode: code });
    await invites.redeem(code, { email: 'quick@example.test', username: null });
    expect((await enterCode(body.loginId)).body).toEqual({ status: 'expired', error: gone });
    expect(session.email).toBeUndefined();
    expect(listed.size).toBe(0);
  });

  it('stops one link from sending mail to address after address', async () => {
    await start();
    const code = await makeCode();
    for (let i = 0; i < 10; i++) expect((await post('/login', { email: `p${i}@example.test`, inviteCode: code })).body.sent).toBe(true);
    expect((await post('/login', { email: 'p10@example.test', inviteCode: code })).body.error).toMatch(/Too many/);
  });

  it('ignores a dead link on an open server, and still links the friends for a live one', async () => {
    await start({ inviteOnly: false });
    const dead = await post('/login', { email: FRIEND, inviteCode: 'x' });
    expect((await enterCode(dead.body.loginId)).body.status).toBe('approved');
    const live = await post('/login', { email: FRIEND, inviteCode: await makeCode() });
    expect((await enterCode(live.body.loginId)).body.status).toBe('approved');
    expect(invites.usedBy(FRIEND)).toBeDefined();
    expect(listed.size).toBe(0);
  });

  it('doesn\'t spend a link on a player who already has a name', async () => {
    await start({ inviteOnly: false });
    await accounts.createAccount(FRIEND);
    await accounts.setUsername(FRIEND, 'Friend');
    const code = await makeCode();
    const { body } = await post('/login', { email: FRIEND, inviteCode: code });
    expect((await enterCode(body.loginId)).body).toMatchObject({ status: 'approved', username: 'Friend' });
    expect(invites.lookup(code)).not.toBeNull();
  });

  it('works the same without email in development', async () => {
    await start({ prod: false });
    const code = await makeCode();
    const { body } = await post('/login', { email: FRIEND, inviteCode: code });
    const verify = async (token: unknown) => {
      const res = await fetch(`${base}/auth/verify?token=${token}`);
      return { status: res.status, body: await res.json() };
    };
    expect(await verify(body.token)).toEqual({ status: 200, body: { success: true, email: FRIEND, username: null } });
    expect(listed.has(FRIEND)).toBe(true);

    const next = await makeCode();
    const late = await post('/login', { email: 'late@example.test', inviteCode: next });
    await invites.redeem(next, { email: 'quick@example.test', username: null });
    expect(await verify(late.body.token)).toEqual({ status: 403, body: { error: gone } });
  });

  it('takes a link while choosing a name, and only on the first choice', async () => {
    await start({ inviteOnly: false });
    await accounts.createAccount(FRIEND);
    session.email = FRIEND;
    const code = await makeCode();
    expect((await post('/username', { username: 'Friend', inviteCode: code })).status).toBe(200);
    expect(invites.usedBy(FRIEND)).toBeDefined();
    const other = await makeCode();
    await post('/username', { username: 'Friend', inviteCode: other });
    expect(invites.lookup(other)).not.toBeNull();
  });
});
