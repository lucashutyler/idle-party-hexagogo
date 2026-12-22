import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLoop as GameLoopType } from '../src/game/GameLoop.js';
import type { CutsceneDefinition, LoreDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

let GameLoop: typeof GameLoopType;
let createAdminRoutes: typeof import('../src/admin/adminRoutes.js').createAdminRoutes;
let tmpDir: string;
const originalCwd = process.cwd();
const originalEnv = process.env.NODE_ENV;

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'version-tools-'));
  process.chdir(tmpDir);
  process.env.NODE_ENV = 'production';
  ({ GameLoop } = await import('../src/game/GameLoop.js'));
  ({ createAdminRoutes } = await import('../src/admin/adminRoutes.js'));
});

afterAll(async () => {
  process.env.NODE_ENV = originalEnv;
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('version tools', () => {
  let loop: GameLoopType;
  let server: Server;
  let base: string;
  let via: 'session' | 'token';

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await fs.rm('data', { recursive: true, force: true });
    await fs.mkdir('data', { recursive: true });
    via = 'session';
    const accountStore = { findByUsername: () => null, getAllUsernames: () => [], getAllAccounts: () => [] };
    loop = new GameLoop({ load: async () => null, loadAll: async () => [], save: async () => {}, saveAll: async () => {} } as never);
    await loop.init(accountStore as never);
    const signIn: RequestHandler = (req, _res, next) => { Object.assign(req, { adminPrincipal: { label: 'boss', via } }); next(); };
    const app = express();
    app.use(express.json());
    app.use(createAdminRoutes({
      playerManager: () => loop.playerManager,
      accountStore,
      contentStore: () => loop.contentStore,
      versionStore: () => loop.versionStore,
      assetStore: {},
      deployVersion: (id: string) => loop.deployVersion(id),
      deploySchedule: loop.deploySchedule,
      adminAuth: {
        requireAdmin: signIn,
        requireSuperAdmin: signIn,
        requireSession: ((_req, res, next) => (via === 'session' ? next() : res.status(403).json({ error: 'no' }))) as RequestHandler,
      },
    } as unknown as Parameters<typeof createAdminRoutes>[0]));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    await loop.shutdown();
    vi.restoreAllMocks();
  });

  async function call(method: string, url: string, body?: object) {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() as Record<string, never> };
  }

  async function version(name: string, edit: (snapshot: ContentSnapshot) => void = () => {}, publish = true) {
    const snapshot = structuredClone(loop.contentStore.toSnapshot()) as ContentSnapshot;
    edit(snapshot);
    const { id } = await loop.versionStore.createDraft(name, null, snapshot);
    if (publish) await loop.versionStore.publish(id);
    return id;
  }

  const soon = () => new Date(Date.now() + 60 * 60_000).toISOString();

  it('lists what a version changes, against live and against another version', async () => {
    const renamed = await version('Renamed', s => { s.items[0].name = 'Something else'; });
    const { body } = await call('GET', `/versions/${renamed}/diff`);
    expect(body).toMatchObject({ against: 'live', sections: [{ type: 'items', label: 'Items', changed: 1, entries: [{ change: 'changed', fields: [{ field: 'name', after: 'Something else' }] }] }] });

    const same = await version('Same');
    expect((await call('GET', `/versions/${same}/diff`)).body).toMatchObject({ sections: [] });
    expect((await call('GET', `/versions/${same}/diff?against=${renamed}`)).body).toMatchObject({ sections: [{ type: 'items', changed: 1 }] });
    expect((await call('GET', '/versions/nope/diff')).status).toBe(404);
    expect((await call('GET', `/versions/${same}/diff?against=nope`)).status).toBe(404);
  });

  it('lists problems by entry, and removes broken links only from a draft', async () => {
    const breakDrop = (s: ContentSnapshot) => { (s.monsters[0].drops ??= []).push({ itemId: 'gone', chance: 0.1 }); };
    const draft = await version('Broken', breakDrop, false);
    const before = await call('GET', `/versions/${draft}/problems`);
    expect(before.body.problems).toMatchObject([{ type: 'monsters', fixable: true, message: expect.stringContaining("'gone'") }]);
    expect(before.body.labels).toMatchObject({ monsters: 'Monsters' });
    expect(Array.isArray(before.body.advice)).toBe(true);

    expect((await call('POST', `/versions/${draft}/remove-broken-links`, { type: 'monsters' })).status).toBe(400);
    expect((await call('POST', `/versions/${draft}/remove-broken-links`, { type: 'toString', id: 'x' })).status).toBe(400);
    expect((await call('POST', `/versions/${draft}/remove-broken-links`, {})).body).toMatchObject({ success: true, removed: 1 });
    expect((await call('GET', `/versions/${draft}/problems`)).body.problems).toEqual([]);

    const published = await version('Published', breakDrop);
    expect((await call('POST', `/versions/${published}/remove-broken-links`, {})).status).toBe(400);
    expect((await call('GET', '/versions/nope/problems')).status).toBe(404);
  });

  it('still publishes and deploys a version that only has advice', async () => {
    const draft = await version('Unused shop', s => { (s.shops ??= []).push({ id: 'lonely', name: 'Lonely', inventory: [] }); }, false);
    expect(JSON.stringify((await call('GET', `/versions/${draft}/problems`)).body.advice)).toContain('lonely');
    expect((await call('POST', `/versions/${draft}/publish`)).status).toBe(200);
    expect((await call('POST', `/versions/${draft}/deploy`)).status).toBe(200);
  });

  it('checks the live cutscenes a version without any keeps, and warns when a deploy leaves one pointing at nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const npc = { id: 'keeper', name: 'Keeper', emoji: 'K', greeting: 'Hi.' };
    await loop.contentStore.addOrUpdateNpc(npc);
    const [room] = loop.contentStore.getWorld().tiles;
    const scene: CutsceneDefinition = {
      id: 'meeting', name: 'Meeting', cast: [], steps: [{ id: 's1', kind: 'say', text: 'Hi.' }],
      triggers: [{ kind: 'npc_talk', npcId: 'keeper' }, { kind: 'enter_room', roomId: room.id }],
    };
    await loop.contentStore.addOrUpdateCutscene(scene);
    const old = (edit: (s: ContentSnapshot) => void) => (s: ContentSnapshot) => {
      delete s.cutscenes;
      s.world.tiles.find(t => t.id === room.id)!.id = 'renamed-room';
      edit(s);
    };

    const sound = await version('Old', old(() => {}), false);
    expect((await call('GET', `/versions/${sound}/problems`)).body.problems).toEqual([]);
    expect((await call('GET', `/versions/${sound}/diff`)).body.sections).toEqual([]);

    const removeNpc = old(s => { s.npcs = []; });
    const broken = await version('Old without the NPC', removeNpc, false);
    const message = "Cutscene 'meeting' trigger npc_talk names unknown npc 'keeper'.";
    expect((await call('GET', `/versions/${broken}/problems`)).body.problems).toEqual([{ type: 'cutscenes', id: 'meeting', message, fixable: false }]);
    expect((await call('POST', `/versions/${broken}/publish`)).body).toMatchObject({ problems: [message] });

    const publishedLongAgo = await version('Published long ago', removeNpc);
    expect((await call('POST', `/versions/${publishedLongAgo}/deploy`)).body).toMatchObject({ success: true, warnings: [message] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(message));
    expect(loop.contentStore.getAllCutscenes()).toEqual({ meeting: scene });
  });

  it('points a room trigger at the live room when a deploy swaps the ids', async () => {
    const [room] = loop.contentStore.getWorld().tiles;
    const id = await version('New ids', s => {
      s.world.tiles.find(t => t.id === room.id)!.id = 'draft-room';
      s.cutscenes = [{ id: 'a', name: 'A', cast: [], steps: [{ id: 's1', kind: 'say', text: 'Hi.' }], triggers: [{ kind: 'enter_room', roomId: 'draft-room' }] }];
    });
    const { body } = await call('POST', `/versions/${id}/deploy`);
    expect(body).toMatchObject({ success: true });
    expect(body.warnings).toBeUndefined();
    expect(loop.contentStore.getCutscene('a')?.triggers).toEqual([{ kind: 'enter_room', roomId: room.id }]);
  });

  it('checks the live lore a version without any keeps, and warns when a deploy leaves a page pointing at nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await loop.contentStore.addOrUpdateNpc({ id: 'keeper', name: 'Keeper', emoji: 'K', greeting: 'Hi.' });
    const quest = { id: 'errand', name: 'Errand', description: 'Go.', scope: 'solo' as const, objectives: [], rewards: [] };
    await loop.contentStore.addOrUpdateQuest(quest);
    const [room] = loop.contentStore.getWorld().tiles;
    const page: LoreDefinition = { id: 'tale', title: 'Tale', text: 'Long ago.', triggers: [{ kind: 'quest', questId: 'errand' }, { kind: 'room', roomId: room.id }] };
    await loop.contentStore.addOrUpdateLore(page);
    const id = await version('Old without the quest', s => {
      delete s.lore;
      s.world.tiles.find(t => t.id === room.id)!.id = 'renamed-room';
      s.quests = [];
    });
    const message = "Lore page 'tale' trigger names unknown quest 'errand'.";
    expect((await call('GET', `/versions/${id}/problems`)).body.problems).toContainEqual({ type: 'lore', id: 'tale', message, fixable: false });
    expect((await call('POST', `/versions/${id}/deploy`)).body).toMatchObject({ success: true, warnings: [message] });
    expect(loop.contentStore.getAllLore()).toEqual({ tale: page });
  });

  it('works out lore for every player right after a deploy', async () => {
    const session = { autoUnlockSkills: vi.fn(), syncLore: vi.fn(), getPartyId: () => null, toSaveData: () => ({}) };
    vi.spyOn(loop.playerManager, 'getAllSessions').mockReturnValue([session] as never);
    const { body } = await call('POST', `/versions/${await version('Next')}/deploy`);
    expect(body).toMatchObject({ success: true });
    expect(session.syncLore).toHaveBeenCalledTimes(1);
  });

  it('points a lore page at the live room when a deploy swaps the ids', async () => {
    const [room] = loop.contentStore.getWorld().tiles;
    const id = await version('New ids for lore', s => {
      s.world.tiles.find(t => t.id === room.id)!.id = 'draft-room';
      s.lore = [{ id: 'tale', title: 'Tale', text: 'Long ago.', triggers: [{ kind: 'room', roomId: 'draft-room' }] }];
    });
    const { body } = await call('POST', `/versions/${id}/deploy`);
    expect(body).toMatchObject({ success: true });
    expect(body.warnings).toBeUndefined();
    expect(loop.contentStore.getLore('tale')?.triggers).toEqual([{ kind: 'room', roomId: room.id }]);
  });

  it('schedules and cancels for a signed-in admin only, and keeps a scheduled version from being deleted', async () => {
    const id = await version('Later');
    via = 'token';
    expect((await call('POST', `/versions/${id}/schedule`, { runAt: soon() })).status).toBe(403);
    expect(loop.deploySchedule.pending()).toBeUndefined();

    via = 'session';
    expect((await call('POST', `/versions/${id}/schedule`, { runAt: 'soon' })).status).toBe(400);
    const { body } = await call('POST', `/versions/${id}/schedule`, { runAt: soon() });
    expect(body).toMatchObject({ success: true, deploy: { by: 'boss', status: 'scheduled' } });
    expect((await call('DELETE', `/versions/${id}`)).status).toBe(400);
    expect((await call('GET', '/deploy-schedule')).body.deploys).toHaveLength(1);

    const url = `/deploy-schedule/${(body.deploy as { id: string }).id}`;
    via = 'token';
    expect((await call('DELETE', url)).status).toBe(403);
    via = 'session';
    expect((await call('DELETE', url)).status).toBe(200);
    expect((await call('DELETE', `/versions/${id}`)).status).toBe(200);
  });

  it('answers a failed save instead of ending the process', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(loop.deploySchedule, 'schedule').mockRejectedValueOnce(new Error('disk full'));
    expect((await call('POST', `/versions/${await version('Later')}/schedule`, { runAt: soon() })).status).toBe(500);
  });

  it('deploys on time from the file, and refuses with both names once another version went live', async () => {
    const wanted = await version('Wanted');
    const other = await version('Other');
    const before = loop.versionStore.getActive()!;

    await loop.deploySchedule.schedule(wanted, soon(), 'boss');
    expect(await loop.deployVersion(other)).toMatchObject({ success: true });
    const refused = await loop.deployVersion(wanted, { onlyIfLive: before.id });
    expect(refused).toMatchObject({ success: false, error: expect.stringContaining(`it was "${before.name}" and is now "Other"`) });
    expect(loop.versionStore.getActiveVersionId()).toBe(other);
    expect(await loop.deployVersion(wanted, { onlyIfLive: other })).toMatchObject({ success: true });

    const saved = JSON.parse(await fs.readFile(path.join('data', 'deploy-schedule', 'schedule.json'), 'utf8')) as object[];
    expect(saved).toMatchObject([{ versionId: wanted, by: 'boss', status: 'scheduled' }]);
  });

  it('runs a deploy that came due while the server was down, once, from the saved schedule', async () => {
    const wanted = await version('Wanted', s => { s.items[0].name = 'Something else'; });
    await loop.deploySchedule.schedule(wanted, soon(), 'boss');
    await loop.shutdown();
    const file = path.join('data', 'deploy-schedule', 'schedule.json');
    const saved = JSON.parse(await fs.readFile(file, 'utf8')) as { runAt: string }[];
    saved[0].runAt = new Date(Date.now() - 60_000).toISOString();
    await fs.writeFile(file, JSON.stringify(saved));

    loop = new GameLoop({ load: async () => null, loadAll: async () => [], save: async () => {}, saveAll: async () => {} } as never);
    await loop.init({ findByUsername: () => null, getAllUsernames: () => [], getAllAccounts: () => [] } as never);
    const deploy = vi.spyOn(loop, 'deployVersion');
    await vi.waitFor(() => expect(loop.deploySchedule.list()[0].status).toBe('done'), { timeout: 4000 });
    await loop.deploySchedule.tick();
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(loop.versionStore.getActiveVersionId()).toBe(wanted);
    expect(loop.contentStore.toSnapshot().items[0].name).toBe('Something else');
  });

  it('runs two deploys asked for at once one after the other, judging the second by the first', async () => {
    const [first, second] = [await version('First'), await version('Second')];
    const live = loop.versionStore.getActiveVersionId();
    const results = await Promise.all([loop.deployVersion(first, { onlyIfLive: live }), loop.deployVersion(second, { onlyIfLive: live })]);
    expect(results.map(r => r.success)).toEqual([true, false]);
    expect(loop.versionStore.getActiveVersionId()).toBe(first);
  });
});
