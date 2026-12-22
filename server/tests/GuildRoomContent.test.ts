import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { RequestHandler } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GUILD_WAR_DEFAULTS } from '@idle-party-rpg/shared';
import type { DefendableRoom, WorldData } from '@idle-party-rpg/shared';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

// The stores resolve their folders when first imported, so each import follows the chdir.
let modules: {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  createAdminRoutes: typeof import('../src/admin/adminRoutes.js').createAdminRoutes;
  callTool: typeof import('./mcpToolList.js').callTool;
  connectMcp: typeof import('./mcpToolList.js').connectMcp;
  diffSnapshots: typeof import('../src/game/ContentDiff.js').diffSnapshots;
  findContentIssues: typeof import('../src/game/ContentValidation.js').findContentIssues;
  findContentAdvice: typeof import('../src/game/ContentLint.js').findContentAdvice;
  PlayerSession: typeof import('../src/game/PlayerSession.js').PlayerSession;
};
let originalCwd: string;
let tmpDir: string;
let deps: McpToolDeps;
let versionId: string;
let server: Server;
let base: string;

const REWARD: DefendableRoom = { gold: 500, items: [{ itemId: 'test_gem', quantity: 2, chance: 0.5 }], to: 'defenders' };

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'guild-rooms-'));
  process.chdir(tmpDir);
  modules = {
    ...(await import('../src/game/ContentStore.js')),
    ...(await import('../src/game/VersionStore.js')),
    ...(await import('../src/game/DraftEditor.js')),
    ...(await import('../src/admin/adminRoutes.js')),
    ...(await import('./mcpToolList.js')),
    ...(await import('../src/game/ContentDiff.js')),
    ...(await import('../src/game/ContentValidation.js')),
    ...(await import('../src/game/ContentLint.js')),
    ...(await import('../src/game/PlayerSession.js')),
  };
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  const contentStore = new modules.ContentStore();
  await contentStore.load();
  const versionStore = new modules.VersionStore();
  await versionStore.load();
  const draftEditor = new modules.DraftEditor(versionStore, () => contentStore);
  deps = { contentStore: () => contentStore, versionStore: () => versionStore, draftEditor, callerLabel: 'test' } as unknown as McpToolDeps;
  versionId = (await versionStore.createDraft('Guild rooms', null, contentStore.toSnapshot())).id;
  await call('upsert_content', { type: 'items', versionId, entry: { id: 'test_gem', name: 'Test Gem', rarity: 'common' } });

  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(modules.createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore: {},
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => contentStore, versionStore: () => versionStore, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as unknown as Parameters<typeof modules.createAdminRoutes>[0]));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
});

async function call(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const client = await modules.connectMcp(deps);
  const { rejected, ...answer } = await modules.callTool(client, name, args);
  await client.close();
  return rejected === undefined ? answer : { error: rejected };
}
const draft = () => deps.versionStore().loadSnapshot(versionId);
const live = () => deps.contentStore();

async function put(route: string, body: unknown, query = `?versionId=${versionId}`): Promise<{ status: number; body: { error?: string; world: WorldData } }> {
  const res = await fetch(`${base}${route}${query}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as { error?: string; world: WorldData } };
}

/** The start room, which is always there and walkable, as a write tool takes it. */
async function roomInput(extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const { world } = await draft();
  const { mapId, col, row, type, zone, name } = world.tiles.find(t => t.col === world.startTile.col && t.row === world.startTile.row)!;
  return { mapId, col, row, type, zone, name, ...extra };
}

async function startRoom() {
  const { world } = await draft();
  return world.tiles.find(t => t.col === world.startTile.col && t.row === world.startTile.row)!;
}

const mark = async (defendable: unknown = REWARD) => call('upsert_tiles', { versionId, tiles: [await roomInput({ defendable })] });

describe('guild rooms over MCP', () => {
  it('marks a room, reads it back from the draft and clears it', async () => {
    expect(await mark()).toMatchObject({ success: true });
    const { id } = await startRoom();
    expect(await call('get_guild_war_settings', { versionId })).toMatchObject({ authored: {}, inForce: GUILD_WAR_DEFAULTS, rooms: [{ id, defendable: REWARD }] });
    expect(await call('get_guild_war_settings', {})).toMatchObject({ versionId: null, rooms: [] });
    const table = await call('get_world', { versionId, format: 'table' });
    expect(table.columns).toContain('defendable');

    const cleared = await call('upsert_tiles', { versionId, tiles: [await roomInput()] });
    expect(cleared.clearedFields).toMatchObject([{ cleared: { defendable: REWARD } }]);
    expect((await startRoom()).defendable).toBeUndefined();
  });

  it.each([
    { to: 'bank' }, { gold: 0, to: 'bank' }, { gold: 5 }, { gold: 5, to: 'leader' }, { gold: 5, to: 'bank', extra: 1 },
    { items: [{ itemId: 'test_gem', quantity: 496 }], to: 'bank' },
  ])('refuses the reward %j and changes nothing', async reward => {
    expect(await mark(reward)).toHaveProperty('error');
    expect((await startRoom()).defendable).toBeUndefined();
  });

  it('changes settings key by key and puts one back with null', async () => {
    expect(await call('set_guild_war_settings', { versionId, settings: { battleTime: '19:30', healingScale: 0.4, maxRoomsPerGuild: 0 } }))
      .toMatchObject({ success: true, authored: { battleTime: '19:30', healingScale: 0.4, maxRoomsPerGuild: 0 }, inForce: { lockMinutes: 30, battleTime: '19:30' } });
    await call('set_guild_war_settings', { versionId, settings: { battleTime: null, levelGap: true } });
    expect((await draft()).world.guildWar).toEqual({ healingScale: 0.4, maxRoomsPerGuild: 0, levelGap: true });
    expect((await call('get_world', { versionId })).guildWar).toEqual({ healingScale: 0.4, maxRoomsPerGuild: 0, levelGap: true });
    expect(live().getWorld().guildWar).toBeUndefined();
  });

  it.each([{ battleTime: '25:00' }, { healthScale: 0 }, { lockMinutes: 1.5 }, { timeLimitSeconds: 45 }, { batleTime: '20:00' }])(
    'refuses the settings %j', async settings => {
      expect(await call('set_guild_war_settings', { versionId, settings })).toHaveProperty('error');
      expect((await draft()).world.guildWar).toBeUndefined();
    });

  it('describes every setting, and its examples work', async () => {
    const schema = await call('get_content_schema', { type: 'guildWar' });
    expect(Object.keys(schema.settings as object).sort()).toEqual(Object.keys(GUILD_WAR_DEFAULTS).sort());
    const { upsert_tiles: tiles, set_guild_war_settings: settings } = schema.examples as Record<string, Record<string, unknown>>;
    const [room] = tiles.tiles as Record<string, unknown>[];
    const reward = room.defendable as DefendableRoom;
    expect(await mark({ ...reward, items: reward.items!.map(entry => ({ ...entry, itemId: 'test_gem' })) })).toMatchObject({ success: true });
    expect(await call('set_guild_war_settings', { ...settings, versionId })).toMatchObject({ success: true });
    expect(modules.findContentIssues(await draft())).toEqual([]);
  });

  it('reports bad rooms and settings in validate_draft', async () => {
    const snapshot = await draft();
    const room = snapshot.world.tiles.find(t => t.col === snapshot.world.startTile.col && t.row === snapshot.world.startTile.row)!;
    room.defendable = { gold: 5, items: [{ itemId: 'gone', quantity: 1 }], to: 'bank' };
    snapshot.world.guildWar = { healthScale: 99 };
    await deps.versionStore().saveSnapshot(versionId, snapshot);
    const { problems } = await call('validate_draft', { versionId }) as { problems: string[] };
    expect(problems).toEqual([
      expect.stringMatching(/guild reward references unknown item 'gone'/),
      expect.stringMatching(/Guild war settings: healthScale must be/),
    ]);
  });

  it('reports more guild rooms than a world can have', async () => {
    const snapshot = await draft();
    const [tile] = snapshot.world.tiles;
    const add = (count: number) => snapshot.world.tiles.push(...Array.from({ length: count }, () => ({ ...tile, id: `g${snapshot.world.tiles.length}`, defendable: REWARD })));
    const reported = () => modules.findContentIssues(snapshot).map(issue => issue.message).filter(problem => problem.includes('guild rooms, and the most is'));
    add(200);
    expect(reported()).toEqual([]);
    add(1);
    expect(reported()).toEqual([expect.stringContaining('201 guild rooms')]);
  });
});

describe('guild rooms over REST', () => {
  it('keeps, checks and clears a reward through PUT /world/tile, in a draft and live', async () => {
    expect((await put('/world/tile', await roomInput({ defendable: { ...REWARD, extra: 1 } }))).status).toBe(200);
    expect((await startRoom()).defendable).toEqual(REWARD);
    expect((await put('/world/tile', await roomInput({ defendable: { to: 'bank' } }))).status).toBe(400);
    expect((await put('/world/tile', await roomInput({ defendable: null }))).status).toBe(200);
    expect((await startRoom()).defendable).toBeUndefined();

    const { world } = (await put('/world/tile', await roomInput({ defendable: { gold: 5, to: 'bank' } }), '')).body;
    expect(world.tiles.filter(t => t.defendable)).toHaveLength(1);
  });

  it('sets and clears a reward through a Map Editor edit', async () => {
    const { id } = await startRoom();
    const post = async (before: unknown, after: unknown) => (await fetch(`${base}/world/edits?versionId=${versionId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ edit: { updates: [{ ids: [id], before: { defendable: before }, after: { defendable: after } }] } }),
    })).status;
    expect(await post(null, REWARD)).toBe(200);
    expect((await startRoom()).defendable).toEqual(REWARD);
    expect(await post(REWARD, { gold: -1, to: 'bank' })).toBe(400);
    expect(await post(REWARD, null)).toBe(200);
    expect((await startRoom()).defendable).toBeUndefined();
  });

  it('changes the settings of a draft and of the live world', async () => {
    expect((await put('/world/guild-war', { lockMinutes: 10 })).body.world.guildWar).toEqual({ lockMinutes: 10 });
    expect((await put('/world/guild-war', { lockMinutes: 9999 })).status).toBe(400);
    expect((await put('/world/guild-war', { lockMinutes: null })).body.world.guildWar).toBeUndefined();
    expect((await put('/world/guild-war', { lockMinutes: 15 }, '')).status).toBe(200);
    expect(live().getWorld().guildWar).toEqual({ lockMinutes: 15 });
  });
});

describe('guild rooms in versions', () => {
  it('reach live on deploy, survive a reload and come back in a new snapshot', async () => {
    await mark();
    await call('set_guild_war_settings', { versionId, settings: { lockMinutes: 10 } });
    await live().replaceAll(await draft());
    const reloaded = new modules.ContentStore();
    await reloaded.load();
    for (const world of [reloaded.getWorld(), reloaded.toSnapshot().world]) {
      expect(world.guildWar).toEqual({ lockMinutes: 10 });
      expect(world.tiles.filter(t => t.defendable).map(t => t.defendable)).toEqual([REWARD]);
    }
  });

  it('show in what a deploy changes, the settings under their own heading', async () => {
    const before = await draft();
    await mark();
    await call('set_guild_war_settings', { versionId, settings: { lockMinutes: 10 } });
    const diffs = modules.diffSnapshots(before, await draft());
    expect(diffs.map(d => d.type).sort()).toEqual(['guildWar', 'rooms']);
    expect(diffs.find(d => d.type === 'guildWar')!.entries[0].fields).toEqual([{ field: 'lockMinutes', after: '10' }]);
    expect(diffs.find(d => d.type === 'rooms')!.entries[0].fields).toMatchObject([{ field: 'defendable' }]);
  });
});

describe('guild room rewards and items', () => {
  it('keep an item from being deleted, and count as a way to get it', async () => {
    const unsourced = async (snapshot: Parameters<typeof modules.findContentAdvice>[0]) =>
      (await modules.findContentAdvice(snapshot)).find(a => a.rule === 'item-no-source')?.ids ?? [];
    expect(await unsourced(await draft())).toContain('test_gem');
    await mark();
    expect(await unsourced(await draft())).not.toContain('test_gem');
    expect((await call('delete_content', { type: 'items', versionId, id: 'test_gem' })).error).toMatch(/guild reward of room/);
    await live().replaceAll(await draft());
    expect((await live().deleteItem('test_gem')).error).toMatch(/guild reward of room/);
  });

  it('lose an unknown item to the broken-link fix, unless nothing would be left', async () => {
    const { removeBrokenLinks } = await import('../src/game/BrokenLinks.js');
    const fixed = async (defendable: DefendableRoom) => {
      const snapshot = await draft();
      const room = snapshot.world.tiles[0];
      room.defendable = defendable;
      const issue = modules.findContentIssues(snapshot).find(i => /unknown item 'gone'/.test(i.message))!;
      removeBrokenLinks(snapshot, { type: 'rooms', id: room.id });
      return { fixable: issue.fixable, left: room.defendable };
    };
    const gone = { itemId: 'gone', quantity: 1 };
    expect(await fixed({ gold: 5, items: [gone], to: 'bank' })).toEqual({ fixable: true, left: { gold: 5, to: 'bank' } });
    expect(await fixed({ items: [gone, { itemId: 'test_gem', quantity: 1 }], to: 'bank' }))
      .toEqual({ fixable: true, left: { items: [{ itemId: 'test_gem', quantity: 1 }], to: 'bank' } });
    expect(await fixed({ items: [gone], to: 'bank' })).toEqual({ fixable: false, left: { items: [gone], to: 'bank' } });
  });

  it('refuse a room nobody can walk into', async () => {
    const snapshot = await draft();
    snapshot.tileTypes!.push({ id: 'test_cliff', name: 'Cliff', icon: '', color: '#555', traversable: false });
    Object.assign(snapshot.world.tiles[0], { type: 'test_cliff', defendable: { gold: 5, to: 'bank' } });
    expect(modules.findContentIssues(snapshot).map(i => i.message)).toContainEqual(expect.stringMatching(/defendable but can't be walked into/));
  });
});

it('never sends guild rooms or settings with the world', async () => {
  await mark();
  await call('set_guild_war_settings', { versionId, settings: { lockMinutes: 10 } });
  await live().replaceAll(await draft());
  const world = modules.PlayerSession.prototype.getWorldData.call({ content: live() } as never);
  expect(world.tiles).toHaveLength(live().getWorld().tiles.length);
  expect(JSON.stringify(world)).not.toMatch(/defendable|guildWar|test_gem/);
});
