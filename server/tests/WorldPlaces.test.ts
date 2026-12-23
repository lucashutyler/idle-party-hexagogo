import { mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORLD_SETTINGS } from '@idle-party-rpg/shared';
import type { WorldSettings } from '@idle-party-rpg/shared';
import { AccountStore } from '../src/auth/AccountStore.js';
import type { Account } from '../src/auth/AccountStore.js';
import { WorldPlaces } from '../src/auth/WorldPlaces.js';
import { JsonWorldSettingsStore } from '../src/auth/WorldSettingsStore.js';

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2026-12-23T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();
const NEW = 'new@example.test';

beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('places in the world', () => {
  let now: number;
  let accounts: AccountStore;
  let online: Set<string>;
  let listed: Set<string>;
  let cameByLink: Set<string>;
  let saved: WorldSettings[];
  let places: WorldPlaces;

  const add = async (name: string | null, fields: Partial<Account> = {}) => {
    const account = await accounts.createAccount(`${(name ?? 'nameless').toLowerCase()}@example.test`);
    if (name) await accounts.setUsername(account.email, name);
    return Object.assign(account, { createdAt: daysAgo(0), lastActiveAt: daysAgo(0) }, fields);
  };

  beforeEach(() => {
    now = NOW;
    accounts = new AccountStore();
    vi.spyOn(accounts, 'save').mockResolvedValue();
    online = new Set();
    listed = new Set();
    cameByLink = new Set();
    saved = [];
    places = new WorldPlaces({
      store: { load: async () => ({ playerCap: 2, activeDays: 30 }), save: async (settings) => { saved.push(settings); } },
      accounts,
      inviteList: { has: email => listed.has(email) },
      friendInvites: { usedBy: email => (cameByLink.has(email) ? {} as never : undefined) },
      isOnline: username => online.has(username),
      now: () => now,
    });
  });

  it('starts with room for 1000', () => {
    expect(places.count()).toEqual({ taken: 0, characters: 0, cap: 1000, full: false });
  });

  it('counts characters played within the days set, and says how many there are in all', async () => {
    await places.load();
    await add('Today');
    await add('LastDay', { lastActiveAt: daysAgo(30) });
    await add('Gone', { lastActiveAt: new Date(NOW - 30 * DAY - 1).toISOString() });
    expect(places.count()).toEqual({ taken: 2, characters: 3, cap: 2, full: true });
    await places.change({ activeDays: 31 });
    expect(places.count().taken).toBe(3);
  });

  it('counts neither an account without a name nor a suspended one', async () => {
    await add(null);
    await add('Banned', { deactivated: true });
    expect(places.count()).toMatchObject({ taken: 0, characters: 0 });
  });

  it('counts someone who has been online since before the days set', async () => {
    await add('Always', { lastActiveAt: daysAgo(31) });
    expect(places.count().taken).toBe(0);
    online.add('Always');
    expect(places.count().taken).toBe(1);
  });

  it('goes by when an account was made while it has never connected', async () => {
    await add('Fresh', { lastActiveAt: null });
    await add('Old', { lastActiveAt: null, createdAt: daysAgo(40) });
    expect(places.count().taken).toBe(1);
  });

  it('gives a place to a name chosen on an old account', async () => {
    const account = await accounts.createAccount(NEW);
    account.createdAt = '2020-01-01T00:00:00.000Z';
    await accounts.setUsername(NEW, 'Late');
    now = Date.now();
    expect(places.count().taken).toBe(1);
  });

  it('is never full without a limit', async () => {
    await places.load();
    await add('A');
    await add('B');
    expect(places.count().full).toBe(true);
    expect(await places.change({ playerCap: null })).toBeNull();
    expect(places.count()).toMatchObject({ taken: 2, cap: null, full: false });
    expect(saved).toEqual([{ playerCap: null, activeDays: 30 }]);
  });

  describe('once full', () => {
    beforeEach(async () => {
      await places.load();
      await add('A');
      await add('B');
    });

    it('lets in nobody new, until somebody leaves', async () => {
      expect(places.admits(NEW)).toBe(false);
      await accounts.createAccount(NEW);
      expect(places.admits(NEW)).toBe(false);
      accounts.findByUsername('A')!.lastActiveAt = daysAgo(31);
      expect(places.admits(NEW)).toBe(true);
    });

    it('lets in everyone who has a character, however long ago', async () => {
      await add('Ancient', { lastActiveAt: '2001-01-01T00:00:00.000Z' });
      expect(places.admits('ancient@example.test')).toBe(true);
    });

    it.each([
      ['on the invite list', () => { listed.add(NEW); }],
      ['who came by a friend\'s link', () => { cameByLink.add(NEW); }],
      ['named in ADMIN_EMAILS', () => { vi.stubEnv('ADMIN_EMAILS', NEW); }],
      ['with a granted admin role', async () => { (await accounts.createAccount(NEW)).role = 'admin'; }],
    ])('lets in somebody %s', async (_, invite) => {
      expect(places.admits(NEW)).toBe(false);
      await invite();
      expect(places.admits(NEW)).toBe(true);
    });
  });

  it('may answer from up to 10 seconds ago when anyone asks, but not after a change', async () => {
    await places.load();
    expect(places.isFullLately()).toBe(false);
    await add('A');
    await add('B');
    now += 9_999;
    expect(places.isFullLately()).toBe(false);
    now += 1;
    expect(places.isFullLately()).toBe(true);
    await places.change({ playerCap: 3 });
    expect(places.isFullLately()).toBe(false);
  });

  it.each([{ playerCap: 0 }, { playerCap: 100_001 }, { playerCap: 1.5 }, { activeDays: 0 }, { activeDays: 366 }])('refuses %o', async (patch) => {
    expect(await places.change(patch)).toMatch(/whole number/);
    expect(places.settings).toEqual(DEFAULT_WORLD_SETTINGS);
    expect(saved).toEqual([]);
  });

  it('keeps the old limit when the new one can\'t be saved', async () => {
    const failing = new WorldPlaces({
      store: { load: async () => ({ ...DEFAULT_WORLD_SETTINGS }), save: vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined) },
      accounts, inviteList: { has: () => false }, friendInvites: { usedBy: () => undefined }, isOnline: () => false,
    });
    await expect(failing.change({ playerCap: 5 })).rejects.toThrow('disk');
    expect(failing.settings.playerCap).toBe(1000);
    expect(await failing.change({ playerCap: 6 })).toBeNull();
    expect(failing.settings.playerCap).toBe(6);
  });
});

describe('the settings file', () => {
  let dir: string;
  let file: string;
  let store: JsonWorldSettingsStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'world-settings-'));
    file = path.join(dir, 'settings.json');
    store = new JsonWorldSettingsStore(file);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('starts from the defaults, for a missing field too, and reads back what it wrote', async () => {
    expect(await store.load()).toEqual({ playerCap: 1000, activeDays: 30 });
    await writeFile(file, '{"activeDays":7}');
    expect(await store.load()).toEqual({ playerCap: 1000, activeDays: 7 });
    await store.save({ playerCap: null, activeDays: 14 });
    expect(await store.load()).toEqual({ playerCap: null, activeDays: 14 });
  });

  it.each(['', '{oops', '[]', '{"playerCap":"many"}', '{"playerCap":-1}', '{"activeDays":null}'])('moves a damaged file aside: %s', async (text) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await writeFile(file, text);
    expect(await store.load()).toEqual(DEFAULT_WORLD_SETTINGS);
    expect(error).toHaveBeenCalledOnce();
    const [aside] = await readdir(dir);
    expect(aside).toMatch(/^settings\.json\.unreadable-/);
    expect(await readFile(path.join(dir, aside), 'utf8')).toBe(text);
  });
});
