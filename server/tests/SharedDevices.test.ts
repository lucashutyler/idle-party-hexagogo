import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_DEVICE_NOTE } from '@idle-party-rpg/shared';
import type { DeviceReview } from '@idle-party-rpg/shared';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import type { Account, AccountStore } from '../src/auth/AccountStore.js';
import { emailsByDevice, sharedDeviceGroups } from '../src/auth/sharedDevices.js';
import { DeviceReviewService } from '../src/moderation/DeviceReviewService.js';
import { JsonDeviceReviewStore } from '../src/moderation/DeviceReviewStore.js';

const account = (email: string, ...devices: string[]): Account =>
  ({ email, username: email, sessionHistory: devices.map(deviceToken => ({ deviceToken })) }) as unknown as Account;

let accounts: Account[];
let saved: DeviceReview[];
let service: DeviceReviewService;

beforeEach(() => {
  accounts = [account('ann', 'd1'), account('bob', 'd1', 'd1', 'd2'), account('cat', 'd2'), account('dan', 'd9'), account('eve', 'unknown'), account('fay', 'unknown')];
  saved = [];
  service = start();
});

function start(): DeviceReviewService {
  const store = { load: async () => structuredClone(saved), save: async (reviews: readonly DeviceReview[]) => { saved = structuredClone([...reviews]); } };
  const accountStore = { getAllAccounts: () => accounts, findByEmail: (email: string) => accounts.find(a => a.email === email) ?? null } as unknown as AccountStore;
  return new DeviceReviewService(store, accountStore, () => 5);
}

describe('shared devices', () => {
  it('links accounts through each other, ignoring unknown devices and one person\'s own', () => {
    expect([...emailsByDevice(accounts)]).toEqual([['d1', ['ann', 'bob']], ['d2', ['bob', 'cat']]]);
    expect(sharedDeviceGroups(accounts)).toEqual([['ann', 'bob', 'cat']]);
    expect(sharedDeviceGroups([account('solo', 'd1', 'd1')])).toEqual([]);
  });

  it('keeps separate groups apart', () => {
    accounts.push(account('gil', 'd9'));
    expect(sharedDeviceGroups(accounts)).toEqual([['ann', 'bob', 'cat'], ['dan', 'gil']]);
  });
});

describe('DeviceReviewService', () => {
  it('files a group with a clean note, and touches no account', async () => {
    const before = structuredClone(accounts);
    expect(service.unreviewedCount).toBe(1);
    expect(await service.review(['cat', 'ann', 'bob'], 'allowed', '  Family\u202e ', 'boss')).toBe(true);
    expect(saved).toEqual([{ emails: ['ann', 'bob', 'cat'], status: 'allowed', note: 'Family', by: 'boss', at: 5 }]);
    expect(service.unreviewedCount).toBe(0);
    expect(accounts).toEqual(before);
  });

  it('refuses a group that is not what the staff member saw', async () => {
    expect(await service.review(['ann', 'bob'], 'allowed', '', 'boss')).toBe(false);
    expect(await service.review(['ann', 'ann', 'bob'], 'allowed', '', 'boss')).toBe(false);
    expect(await service.review([], 'allowed', '', 'boss')).toBe(false);
    expect(saved).toEqual([]);
  });

  it('asks again when another account joins, and still shows the old decision', async () => {
    await service.review(['ann', 'bob', 'cat'], 'allowed', 'Family', 'boss');
    accounts.push(account('zed', 'd1'));
    expect(service.groups()).toEqual([{ emails: ['ann', 'bob', 'cat', 'zed'], review: null, outdated: expect.objectContaining({ note: 'Family' }) }]);
    await service.review(['ann', 'bob', 'cat', 'zed'], 'watching', '', 'boss');
    expect(saved).toHaveLength(1);
  });

  it('keeps the decision when an account leaves the group', async () => {
    await service.review(['ann', 'bob', 'cat'], 'watching', '', 'boss');
    accounts = accounts.filter(a => a.email !== 'cat');
    expect(service.groups()[0]).toMatchObject({ emails: ['ann', 'bob'], review: { status: 'watching' } });
  });

  it('keeps a reviewed group after the shared sign-ins drop out of the history, until staff clear it', async () => {
    await service.review(['ann', 'bob', 'cat'], 'watching', 'Look', 'boss');
    accounts = accounts.map(a => account(a.email, `new-${a.email}`));
    expect(service.groups()).toEqual([{ emails: ['ann', 'bob', 'cat'], review: expect.objectContaining({ note: 'Look' }) }]);
    expect(await service.review(['ann', 'bob', 'cat'], null, '', 'boss')).toBe(true);
    expect(saved).toEqual([]);
    expect(service.groups()).toEqual([]);
  });

  it('forgets a decision, and drops accounts that are gone at the next start', async () => {
    await service.review(['ann', 'bob', 'cat'], 'watching', 'x', 'boss');
    accounts = accounts.filter(a => a.email !== 'cat');
    await (service = start()).load();
    expect(saved[0].emails).toEqual(['ann', 'bob']);
    accounts = accounts.filter(a => a.email !== 'bob');
    await (service = start()).load();
    expect(saved).toEqual([]);

    accounts = [account('ann', 'd1'), account('bob', 'd1')];
    await service.review(['ann', 'bob'], 'watching', '', 'boss');
    expect(await service.review(['ann', 'bob'], null, '', 'boss')).toBe(true);
    expect(saved).toEqual([]);
  });

  it('changes nothing when it can\'t be saved', async () => {
    const failing = new DeviceReviewService({ load: async () => [], save: async () => { throw new Error('disk full'); } },
      { getAllAccounts: () => accounts, findByEmail: () => null } as unknown as AccountStore);
    await expect(failing.review(['ann', 'bob', 'cat'], 'allowed', '', 'boss')).rejects.toThrow('disk full');
    expect(failing.unreviewedCount).toBe(1);
  });
});

it('moves an unreadable file aside and round-trips a good one', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const dir = await mkdtemp(path.join(tmpdir(), 'devices-'));
  const file = path.join(dir, 'device-reviews.json');
  const store = new JsonDeviceReviewStore(file);
  expect(await store.load()).toEqual([]);
  await writeFile(file, '[{"emails":"ann"}]');
  expect(await store.load()).toEqual([]);
  expect((await readdir(dir)).some(name => name.includes('unreadable'))).toBe(true);
  const review: DeviceReview = { emails: ['ann', 'bob'], status: 'allowed', note: '', by: 'boss', at: 1 };
  await store.save([review]);
  expect(await store.load()).toEqual([review]);
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('/shared-devices', () => {
  let server: Server;
  const open = async (deviceReviews: DeviceReviewService | undefined): Promise<void> => {
    const allow = (req: { adminPrincipal?: { label: string } }, _res: unknown, next: () => void): void => { req.adminPrincipal = { label: 'boss' }; next(); };
    const app = express();
    app.use(express.json());
    app.use(createAdminRoutes({
      playerManager: () => ({}), contentStore: () => ({}), versionStore: () => ({}), staff: {}, deploySchedule: {}, accountStore: { getAllAccounts: () => accounts }, deviceReviews,
      adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    } as unknown as Parameters<typeof createAdminRoutes>[0]));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  };
  const put = async (body: unknown) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/shared-devices`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as { groups?: unknown[] } };
  };
  const emails = ['ann', 'bob', 'cat'];
  afterEach(() => { server.close(); });

  it('files a group under the staff member who did it', async () => {
    await open(service);
    expect(await put({ emails, status: 'watching', note: 'Look' })).toMatchObject({ status: 200, body: { groups: [{ review: { by: 'boss', note: 'Look' } }] } });
    expect((await put({ emails, status: null })).body.groups).toEqual([{ emails, review: null }]);
  });

  it('refuses bad input and a group that changed', async () => {
    await open(service);
    expect((await put({ status: 'allowed' })).status).toBe(400);
    expect((await put({ emails: [7], status: 'allowed' })).status).toBe(400);
    expect((await put({ emails, status: 'banned' })).status).toBe(400);
    expect((await put({ emails })).status).toBe(400);
    expect((await put({ emails, status: 'allowed', note: 'x'.repeat(MAX_DEVICE_NOTE + 1) })).status).toBe(400);
    expect((await put({ emails: ['ann', 'bob'], status: 'allowed' })).status).toBe(409);
    expect(saved).toEqual([]);
  });

  it('says so when nothing keeps reviews', async () => {
    await open(undefined);
    expect((await put({ emails, status: 'allowed' })).status).toBe(503);
  });
});
