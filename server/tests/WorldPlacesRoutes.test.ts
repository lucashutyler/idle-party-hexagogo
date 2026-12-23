import express from 'express';
import type { RequestHandler } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { WorldPlaces } from '../src/auth/WorldPlaces.js';

let role: 'admin' | 'superadmin';
let server: Server;
let call: (body?: unknown) => Promise<{ status: number; body: unknown }>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  role = 'superadmin';
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const now = new Date().toISOString();
  const accounts = { getAllAccounts: () => [{ email: 'a@x.test', username: 'A', createdAt: now, lastActiveAt: now }] } as unknown as AccountStore;
  const worldPlaces = new WorldPlaces({
    store: { load: async () => ({ playerCap: 1000, activeDays: 30 }), save: async () => {} },
    accounts, inviteList: { has: () => false }, friendInvites: { usedBy: () => undefined }, isOnline: () => false,
  });
  const signIn: RequestHandler = (req, _res, next) => { Object.assign(req, { adminPrincipal: { label: 'boss', role } }); next(); };
  const superOnly: RequestHandler = (_req, res, next) => { if (role === 'superadmin') next(); else res.status(403).json({}); };
  const app = express();
  app.use(express.json());
  app.use(createAdminRoutes({
    playerManager: () => ({}), accountStore: accounts, worldPlaces, contentStore: () => ({}), versionStore: () => ({}), assetStore: {},
    adminAuth: { requireAdmin: signIn, requireSuperAdmin: superOnly, requireSession: superOnly },
  } as unknown as Parameters<typeof createAdminRoutes>[0]));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/world-places`;
  call = async (body) => {
    const res = await fetch(url, body === undefined ? undefined : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
});
afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  vi.restoreAllMocks();
});

it('shows any admin the count, and lets super admins change the limit', async () => {
  role = 'admin';
  const report = { taken: 1, characters: 1, cap: 1000, full: false, settings: { playerCap: 1000, activeDays: 30 }, inviteOnly: false };
  expect(await call()).toEqual({ status: 200, body: report });
  expect((await call({ playerCap: 1 })).status).toBe(403);
  role = 'superadmin';
  expect(await call({ playerCap: 1 })).toEqual({ status: 200, body: { ...report, cap: 1, full: true, settings: { playerCap: 1, activeDays: 30 } } });
  expect(log).toHaveBeenCalledWith(expect.stringContaining('boss set the player cap to 1'));
  expect((await call({ activeDays: 7, playerCap: null })).body).toMatchObject({ cap: null, full: false, settings: { playerCap: null, activeDays: 7 } });
});

it.each([{ playerCap: 0 }, { playerCap: 'many' }, { activeDays: 2.5 }, { activeDays: null }])('refuses %o', async (body) => {
  expect((await call(body)).status).toBe(400);
  expect((await call()).body).toMatchObject({ settings: { playerCap: 1000, activeDays: 30 } });
});
