import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { AccountStore } from '../src/auth/AccountStore.js';
import { TokenStore } from '../src/auth/TokenStore.js';
import type { InviteListStore } from '../src/auth/InviteListStore.js';
import type { FriendInvites } from '../src/game/social/FriendInvites.js';

const sendMagicLinkEmail = vi.hoisted(() => vi.fn());
vi.mock('../src/auth/EmailService.js', () => ({ sendMagicLinkEmail }));

describe('sign-in by server role, in production mode', () => {
  let accounts: AccountStore;
  let server: Server;
  let base: string;

  const start = async (role?: string) => {
    if (role !== undefined) vi.stubEnv('SERVER_ROLE', role);
    const { createAuthRoutes } = await import('../src/auth/authRoutes.js');
    accounts = new AccountStore();
    vi.spyOn(accounts, 'save').mockResolvedValue();
    const session = { regenerate: (cb: () => void) => cb(), save: (cb?: () => void) => cb?.() };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = session as unknown as typeof req.session;
      next();
    });
    app.use('/auth', createAuthRoutes({
      accountStore: accounts,
      tokenStore: new TokenStore(),
      inviteListStore: { has: () => false } as unknown as InviteListStore,
      friendInvites: { admits: () => false } as unknown as FriendInvites,
      worldPlaces: { admits: () => true },
    }));
    server = await new Promise<Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/auth`;
  };

  const login = async (email: string) => {
    const res = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    return await res.json() as Record<string, unknown>;
  };
  const verify = async (token: unknown) => {
    const res = await fetch(`${base}/verify?token=${token}`);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('INVITE_ONLY', '');
    vi.resetModules();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    sendMagicLinkEmail.mockReset();
  });

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('signs in on staging with a new address and mails nothing', async () => {
    await start('staging');
    const { token } = await login('New@Example.test');
    const res = await verify(token);
    expect(res.body).toMatchObject({ success: true, email: 'new@example.test', username: null });
    expect(sendMagicLinkEmail).not.toHaveBeenCalled();
  });

  it('takes a role that .env sets after the module has loaded', async () => {
    await start();
    vi.stubEnv('SERVER_ROLE', 'staging');
    expect((await login('me@example.test')).token).toEqual(expect.any(String));
    expect(sendMagicLinkEmail).not.toHaveBeenCalled();
  });

  it('finds an existing account on staging in any capitals', async () => {
    await start('staging');
    await accounts.createAccount('me@example.test');
    await accounts.setUsername('me@example.test', 'Hero');
    const { token } = await login('ME@Example.TEST');
    expect((await verify(token)).body).toMatchObject({ username: 'Hero' });
    expect(accounts.getAllAccounts()).toHaveLength(1);
  });

  it('keeps suspended accounts out on staging', async () => {
    await start('staging');
    await accounts.createAccount('me@example.test');
    await accounts.setDeactivated('me@example.test', true);
    expect(await login('me@example.test')).toEqual({ deactivated: true, email: 'me@example.test' });
  });

  it('honours INVITE_ONLY on staging when it is set', async () => {
    vi.stubEnv('INVITE_ONLY', 'true');
    await start('staging');
    expect((await login('me@example.test')).error).toContain('invite-only');
  });

  it.each([undefined, '', 'live', 'Staging', 'staging2', 'true'])('mails a code and hands out no token when SERVER_ROLE is %s', async (role) => {
    await start(role);
    const body = await login('me@example.test');
    expect(body).toMatchObject({ mode: 'prod', sent: true });
    expect(body.token).toBeUndefined();
    expect(sendMagicLinkEmail).toHaveBeenCalledOnce();
    const mailedToken = sendMagicLinkEmail.mock.lastCall![1];
    expect((await verify(mailedToken)).status).toBe(404);
  });
});
