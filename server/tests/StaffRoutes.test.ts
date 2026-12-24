import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVERYONE_CONFIRMATION } from '@idle-party-rpg/shared';
import { createAdminAuth } from '../src/admin/adminMiddleware.js';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import type { ApiTokenStore } from '../src/auth/ApiTokenStore.js';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { BroadcastService } from '../src/staff/BroadcastService.js';
import { GiftCodeService } from '../src/staff/GiftCodeService.js';
import { GiftService } from '../src/staff/GiftService.js';
import { PlayerWatch } from '../src/staff/PlayerWatch.js';
import { JsonStaffLogStore } from '../src/staff/StaffLogStore.js';
import { buildPlayerInspection } from '../src/staff/playerInspection.js';
import { StaffWorld, memoryLog, memoryUses, staffContent } from './staffFixture.js';

type Caller = 'super' | 'admin' | 'token' | 'nobody';

describe('staff routes', () => {
  let world: StaffWorld;
  let server: Server;
  let base: string;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    world = new StaffWorld();
    await world.boot();
    await world.join('Super');
    await world.join('Admin');
    world.accounts.Super.role = 'superadmin';
    world.accounts.Admin.role = 'admin';
    const deps = { playerManager: () => world.pm, contentStore: () => world.content, audiences: world.audiences };
    const staff = {
      audiences: world.audiences,
      gifts: new GiftService({ ...deps, store: memoryLog() }),
      giftCodes: new GiftCodeService({ ...deps, accountStore: world.accountStore, store: memoryLog(), useStore: memoryUses() }),
      broadcasts: new BroadcastService({ ...deps, store: memoryLog() }),
      watch: new PlayerWatch({ playerManager: deps.playerManager, accountStore: world.accountStore, store: memoryLog() }),
    };
    const apiTokenStore = {
      findByToken: (token: string) => (token === 'ipr_super' ? { id: 't', email: 'super@x.test', expiresAt: null } : undefined),
      markUsed: () => {},
    } as unknown as ApiTokenStore;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, { session: { email: req.header('x-session') } });
      next();
    });
    app.use(createAdminRoutes({
      ...deps, friendInvites: { inviterEmails: () => new Map([['admin@x.test', 'super@x.test']]) }, accountStore: world.accountStore, versionStore: () => ({}), assetStore: {}, staff,
      adminAuth: createAdminAuth({ accountStore: world.accountStore, apiTokenStore }),
    } as unknown as Parameters<typeof createAdminRoutes>[0]));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    vi.restoreAllMocks();
  });

  const HEADERS: Record<Caller, Record<string, string>> = {
    super: { 'x-session': 'super@x.test' },
    admin: { 'x-session': 'admin@x.test' },
    token: { authorization: 'Bearer ipr_super', 'x-session': 'super@x.test' },
    nobody: {},
  };
  const call = async (who: Caller, method: string, path: string, body?: object) => {
    const res = await fetch(`${base}${path}`, {
      method, headers: { ...HEADERS[who], 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };

  it('names who invited each account, and nothing else about the link', async () => {
    const { body } = await call('admin', 'GET', '/accounts');
    const by = Object.fromEntries(body.accounts.map((a: { username: string; invitedBy: string | null }) => [a.username, a.invitedBy]));
    expect(by).toEqual({ Admin: 'Super', Super: null });
  });

  it('knows a player in another world from the save they left with', async () => {
    await world.join('Anna');
    const { data } = (await world.pm.readSaveData('Anna'))!;
    await world.pm.banPlayer('Anna');
    world.pm.away.set({ ...data, character: { ...data.character!, level: 6 } });
    const { body } = await call('admin', 'GET', '/accounts');
    const of = (name: string) => body.accounts.find((a: { username: string }) => a.username === name);
    expect(of('Anna')).toMatchObject({ className: data.character!.className, level: 6, away: true });
    expect(of('Admin').away).toBe(false);
    expect((await call('admin', 'GET', '/players/Anna/state')).body).toMatchObject({ source: 'saved', awayIn: 'another world' });
    expect((await call('admin', 'GET', '/players/Admin/state')).body).not.toHaveProperty('awayIn');
  });

  const GIFT_ROUTES = [['GET', '/gifts'], ['POST', '/gifts/preview'], ['POST', '/gifts'], ['POST', '/gifts/x/continue'], ['GET', '/gift-codes'], ['POST', '/gift-codes'], ['POST', '/gift-codes/x/off']] as const;
  const VIEW_ROUTES = [['GET', '/views'], ['POST', '/views'], ['POST', '/season-status/end']] as const;
  const SESSION_ROUTES = [['GET', '/staff-options'], ['GET', '/broadcasts'], ['POST', '/broadcasts/preview'], ['POST', '/broadcasts'], ['GET', '/players/Admin/state'], ['GET', '/market'], ['POST', '/market/x/return']] as const;

  it.each([...GIFT_ROUTES, ...VIEW_ROUTES, ...SESSION_ROUTES])('%s %s refuses an API token, even a super admin\'s', async (method, path) => {
    expect((await call('token', method, path, method === 'POST' ? {} : undefined)).status).toBe(403);
    expect((await call('nobody', method, path, method === 'POST' ? {} : undefined)).status).toBe(401);
  });

  it.each([...GIFT_ROUTES, ...VIEW_ROUTES])('%s %s refuses a plain admin', async (method, path) => {
    expect((await call('admin', method, path, method === 'POST' ? {} : undefined)).status).toBe(403);
  });

  it('previews and sends a gift for a super admin', async () => {
    const preview = await call('super', 'POST', '/gifts/preview', { audience: { kind: 'everyone' }, contents: { gold: 5 } });
    expect(preview).toMatchObject({ status: 200, body: { count: 2 } });
    const { previewId } = preview.body;
    expect((await call('super', 'POST', '/gifts', { previewId })).status).toBe(400);
    expect(await call('super', 'POST', '/gifts', { previewId, confirmation: EVERYONE_CONFIRMATION })).toMatchObject({ status: 200, body: { gift: { sentCount: 2, by: 'Super' } } });
    expect((await call('super', 'GET', '/gifts')).body.gifts).toHaveLength(1);
    expect((await call('super', 'POST', '/gifts/nope/continue', {})).status).toBe(404);
    expect((await call('super', 'POST', '/gifts/preview')).status).toBe(400);
    expect((await call('super', 'POST', '/gifts', {})).status).toBe(400);
  });

  it('makes, lists and turns off gift codes for a super admin', async () => {
    const made = await call('super', 'POST', '/gift-codes', { label: 'Prizes', kind: 'batch', count: 2, contents: { gold: 5 }, expiresAt: Date.now() + 60_000 });
    expect(made).toMatchObject({ status: 200, body: { set: { by: 'Super', status: 'on', codes: [expect.any(String), expect.any(String)] } } });
    expect(await call('super', 'POST', `/gift-codes/${made.body.set.id}/off`)).toMatchObject({ status: 200, body: { set: { status: 'off' } } });
    expect((await call('super', 'GET', '/gift-codes')).body.sets).toMatchObject([{ label: 'Prizes', status: 'off' }]);
    expect((await call('super', 'POST', '/gift-codes', {})).status).toBe(400);
    expect((await call('super', 'POST', '/gift-codes', { label: 'x', count: '2' })).status).toBe(400);
  });

  it('ends the running season once for a super admin, and not another one', async () => {
    const season = { id: 'q', name: 'Frost', description: 'Climb.', schedule: { kind: 'quarterly' }, ladders: [{ id: 'a', name: 'All', board: { kind: 'guild_xp' }, rewards: [] }] };
    Object.assign(world.content, { seasonList: () => [season] });
    await world.pm.tickSeasons();
    const { body: { current: { occurrence } } } = await call('admin', 'GET', '/season-status');
    expect((await call('super', 'POST', '/season-status/end', { occurrence })).status).toBe(400);
    expect((await call('super', 'POST', '/season-status/end', { occurrence: 'q@1', award: true })).status).toBe(409);
    const ended = await call('super', 'POST', '/season-status/end', { occurrence, award: false });
    expect(ended).toMatchObject({ status: 200, body: { status: { next: { name: 'Frost' }, past: [{ name: 'Frost' }] } } });
    expect((await call('super', 'POST', '/season-status/end', { occurrence, award: false })).status).toBe(409);
  });

  it('opens and lists views for a super admin without telling an email', async () => {
    const opened = await call('super', 'POST', '/views', { username: 'admin' });
    expect(opened).toMatchObject({ status: 200, body: { view: { by: 'Super', username: 'Admin' } } });
    const listed = await call('super', 'GET', '/views');
    expect(listed.body.views).toEqual([opened.body.view]);
    expect(JSON.stringify(listed.body)).not.toContain('@');
    expect((await call('super', 'POST', '/views', { username: 'Nobody' })).status).toBe(404);
    expect((await call('super', 'POST', '/views', {})).status).toBe(400);
  });

  it('lets a plain admin broadcast and inspect', async () => {
    const { body: { previewId } } = await call('admin', 'POST', '/broadcasts/preview', { audience: { kind: 'players', usernames: ['Super'] }, text: 'Hi' });
    expect(await call('admin', 'POST', '/broadcasts', { previewId })).toMatchObject({ status: 200, body: { broadcast: { recipientCount: 1 } } });
    expect(await call('admin', 'GET', '/players/super/state')).toMatchObject({
      status: 200, body: { username: 'Super', source: 'live', character: { className: 'Knight' }, position: { roomName: 'Market Square', zoneName: 'Start Vale' }, party: { members: ['Super'] } },
    });
    expect((await call('admin', 'GET', '/players/Nobody/state')).status).toBe(404);
  });

  it('shows staff the Market with names, finds lots by item or player and gives one back', async () => {
    const seller = world.pm.getSessionByUsername('Super')!;
    seller.addToInventory('gem', 5);
    const { listingId } = world.pm.market.list('Super', 'gem', 2, 600);
    world.pm.market.list('Super', 'gem', 1, 900);
    const find = async (query: string) => (await call('admin', 'GET', `/market${query}`)).body;
    expect(await find('')).toMatchObject({ listingsFound: 2, salesFound: 0, listings: [{ seller: 'Super' }, {}], items: { gem: { name: 'Gem' } } });
    expect((await find('?sort=price&search=SUP')).listings.map((l: { price: number }) => l.price)).toEqual([900, 600]);
    expect((await find('?search=gem')).listingsFound).toBe(2);
    expect(await find('?search=nobody')).toMatchObject({ listingsFound: 0, listings: [], items: {} });
    expect((await call('admin', 'POST', `/market/${listingId}/return`, {}))).toMatchObject({ status: 200, body: { listing: { id: listingId } } });
    expect((await call('admin', 'POST', `/market/${listingId}/return`, {})).status).toBe(404);
    expect(seller.getInventoryCount('gem')).toBe(4);
    expect(world.pm.notifications.getInbox('Super').map(({ body }) => body)).toContain('The game staff took Gem x2 off the Market. It is back in your bags.');
  });

  it('shows a suspended player from their saved file', async () => {
    await world.pm.banPlayer('Super');
    expect(await call('admin', 'GET', '/players/Super/state')).toMatchObject({ status: 200, body: { source: 'saved', isOnline: false } });
  });
});

describe('player inspection', () => {
  it('leaves out chat, contacts, notifications, push keys and anything not on the list', () => {
    const save = {
      username: 'Anna', battleCount: 3, unlockedKeys: ['tile-start'], position: { col: 0, row: 0 }, target: null, movementQueue: [],
      character: { className: 'Knight', level: 4, xp: 1, gold: 9, inventory: { gem: 2 }, equipment: { ring: 'gem', head: null }, password: 'SECRET' },
      combatLog: [{ id: 1, text: 'SECRET' }],
      chatHistory: [{ text: 'SECRET' }], chatDmTarget: 'SECRET', chatSendChannel: 'SECRET',
      friends: ['SECRET'], outgoingFriendRequests: [{ toUsername: 'SECRET' }], blockedUsers: { SECRET: 'all' },
      notifications: [{ body: 'SECRET' }], notificationPreferences: { events: { SECRET: [] }, channelDisabled: {} },
      pushSubscriptions: [{ endpoint: 'SECRET', keys: { p256dh: 'SECRET', auth: 'SECRET' } }],
      partyInvites: [{ inviterUsername: 'SECRET' }], partyJoinRequest: { targetUsername: 'SECRET' }, partyHeading: { target: 'SECRET' },
      partyAutoAccept: 'SECRET', claimedGiftIds: ['SECRET'], guildMotdSeen: 'SECRET', email: 'SECRET', somethingNew: 'SECRET',
      craftQueue: { activeStartedAtMs: null, jobs: [{ recipeId: 'r1', commission: { id: 'SECRET', owner: 'SECRET' } }] },
      codex: { monsters: ['goblin'] },
    } as unknown as PlayerSaveData;
    const inspection = buildPlayerInspection(save, {
      content: staffContent(), live: true, isOnline: false, partyMembers: [], guild: null, now: 1,
      mailbox: [{ id: 'SECRET', fromUsername: 'Bert', gold: 5, message: 'SECRET', sentAt: 1 }],
    });
    expect(JSON.stringify(inspection)).not.toContain('SECRET');
    expect(inspection).toMatchObject({
      character: { level: 4, gold: 9 }, inventory: [{ id: 'gem', name: 'Gem', quantity: 2 }], equipment: [{ slot: 'ring', name: 'Gem' }],
      mailbox: [{ from: 'Bert', item: null, gold: 5, staff: false }], codex: { monsters: 1, items: 0 }, crafting: [{ id: 'r1' }],
    });
  });
});

describe('JsonStaffLogStore', () => {
  it('reads back what it wrote, and moves a damaged file aside', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'staff-log-'));
    try {
      const store = new JsonStaffLogStore<{ id: string }>(join(dir, 'staff', 'log.json'));
      expect(await store.load()).toEqual([]);
      await store.save([{ id: 'a' }]);
      expect(await store.load()).toEqual([{ id: 'a' }]);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await writeFile(join(dir, 'staff', 'log.json'), '{"not":"a list"}');
      expect(await store.load()).toEqual([]);
      expect(await readdir(join(dir, 'staff'))).toEqual([expect.stringContaining('.unreadable-')]);
    } finally {
      vi.restoreAllMocks();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
