import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import type { RoomEffect, WorldEventDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Modules = {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  createAdminRoutes: typeof import('../src/admin/adminRoutes.js').createAdminRoutes;
  findContentProblems: typeof import('../src/game/ContentValidation.js').findContentProblems;
};

let m: Modules;
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<Modules['ContentStore']>;
let versions: InstanceType<Modules['VersionStore']>;
let server: Server;
let base: string;

const event = (changes: Partial<WorldEventDefinition> = {}): WorldEventDefinition => ({
  id: 'moon', name: 'Blood Moon', description: 'Red.', modifiers: { monsterHpPercent: 50, dropPercent: 100 },
  schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 120 }, ...changes,
});
const MIST: RoomEffect[] = [{ name: 'Mist', target: { kind: 'party' }, speedPercent: -5 }];

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'world-events-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'),
    ...await import('../src/admin/adminRoutes.js'), ...await import('../src/game/ContentValidation.js'),
  } as Modules;
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new m.ContentStore();
  await content.load();
  versions = new m.VersionStore();
  await versions.load();
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(m.createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore: {},
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise(resolve => server.close(resolve)));

async function call(method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, never> }> {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

describe('world events as content', () => {
  it('starts without any, and keeps them across a restart', async () => {
    expect(content.getAllWorldEvents()).toEqual({});
    await content.addOrUpdateWorldEvent(event());
    const again = new m.ContentStore();
    await again.load();
    expect(again.getAllWorldEvents()).toEqual({ moon: event() });
  });

  it('ships in a snapshot; an old one without the key keeps them and an empty list clears them', async () => {
    await content.addOrUpdateWorldEvent(event());
    const { worldEvents, ...old } = content.toSnapshot();
    expect(worldEvents).toEqual([event()]);
    await content.replaceAll(old);
    expect(content.getAllWorldEvents()).toEqual({ moon: event() });
    await content.replaceAll({ ...old, worldEvents: [] });
    expect(content.getAllWorldEvents()).toEqual({});
  });

  it('knows whether any room effect has hours, and forgets on a change', async () => {
    expect(content.hasTimedRoomEffects()).toBe(false);
    const [type] = Object.values(content.getAllTileTypes());
    await content.addOrUpdateTileType({ ...type, effects: [{ ...MIST[0], window: { fromHour: 1, toHour: 2 } }] });
    expect(content.hasTimedRoomEffects()).toBe(true);
    await content.addOrUpdateTileType(type);
    expect(content.hasTimedRoomEffects()).toBe(false);
  });
});

describe('over REST', () => {
  it('saves, exports and deletes a live event', async () => {
    expect((await call('PUT', '/world-events/moon', event())).status).toBe(200);
    expect((await call('GET', '/world-events')).body).toEqual({ worldEvents: { moon: event() } });
    expect((await call('GET', '/content')).body.worldEvents).toEqual({ moon: event() });
    expect((await call('DELETE', '/world-events/moon')).status).toBe(200);
    expect((await call('DELETE', '/world-events/moon')).status).toBe(400);
  });

  it('refuses one outside its limits, live and in a draft', async () => {
    const draft = await versions.createDraft('Draft', null, content.toSnapshot() as ContentSnapshot);
    for (const query of ['', `?versionId=${draft.id}`]) {
      expect((await call('PUT', `/world-events/moon${query}`, event({ modifiers: { xpPercent: 51 } }))).status).toBe(400);
    }
    expect(content.getAllWorldEvents()).toEqual({});
  });

  it('edits a draft without touching live content', async () => {
    const draft = await versions.createDraft('Draft', null, content.toSnapshot() as ContentSnapshot);
    expect((await call('PUT', `/world-events/moon?versionId=${draft.id}`, event())).status).toBe(200);
    expect((await call('GET', `/versions/${draft.id}/content`)).body.worldEvents).toEqual({ moon: event() });
    expect(content.getAllWorldEvents()).toEqual({});
    expect((await call('DELETE', `/world-events/moon?versionId=${draft.id}`)).body.worldEvents).toEqual({});
  });

  it('starts an old draft from the live events, so a deploy does not lose them', async () => {
    await content.addOrUpdateWorldEvent(event());
    const { worldEvents: _none, ...old } = content.toSnapshot();
    const draft = await versions.createDraft('Old', null, old as ContentSnapshot);
    expect((await call('GET', `/versions/${draft.id}/content`)).body.worldEvents).toEqual({ moon: event() });
    await call('PUT', `/world-events/two?versionId=${draft.id}`, event({ id: 'two' }));
    expect((await versions.loadSnapshot(draft.id)).worldEvents?.map(e => e.id)).toEqual(['moon', 'two']);
  });

  it('saves effects on a tile type and a room, and refuses bad ones', async () => {
    const [type] = Object.values(content.getAllTileTypes());
    const [room] = content.getWorld().tiles;
    expect((await call('PUT', `/tile-types/${type.id}`, { ...type, effects: MIST })).status).toBe(200);
    expect(content.getTileType(type.id)?.effects).toEqual(MIST);
    expect((await call('PUT', `/tile-types/${type.id}`, { ...type, effects: 'none' })).status).toBe(400);
    expect((await call('PUT', '/world/tile', { ...room, effects: 'none' })).status).toBe(200);
    expect(content.getTileById(room.id)?.effects).toBe('none');
    const tooMuch = [{ target: { kind: 'party' }, damagePercent: 90 }];
    expect((await call('PUT', '/world/tile', { ...room, effects: tooMuch })).status).toBe(400);
    expect((await call('PUT', `/tile-types/${type.id}`, { ...type, effects: tooMuch })).status).toBe(400);
  });
});

describe('content checks', () => {
  const problems = (change: (snapshot: ContentSnapshot) => void): string[] => {
    const snapshot = structuredClone(content.toSnapshot()) as ContentSnapshot;
    const before = new Set(m.findContentProblems(snapshot));
    change(snapshot);
    return m.findContentProblems(snapshot).filter(problem => !before.has(problem));
  };

  it('accept what the limits allow', () => {
    expect(problems(s => {
      s.worldEvents = [event()];
      s.tileTypes![0].effects = MIST;
      s.world.tiles[0].effects = 'none';
      s.items[0].elixir = { durationMinutes: 30, bonuses: { xpPercent: 25, goldPercent: 25, dropPercent: 25 } };
    })).toEqual([]);
  });

  it('name each thing outside them', () => {
    const ghost: RoomEffect[] = [{ target: { kind: 'monster_ids', monsterIds: ['ghost'] }, hpPercent: 5 }];
    expect(problems(s => { s.worldEvents = [event({ modifiers: { dropPercent: 101 } })]; })[0]).toContain('moon');
    expect(problems(s => { s.tileTypes![0].effects = ghost; })[0]).toContain('unknown monster \'ghost\'');
    expect(problems(s => { s.world.tiles[0].effects = [{ target: { kind: 'party' }, damagePercent: 90 }]; })).not.toEqual([]);
    expect(problems(s => { s.items[0].elixir = { durationMinutes: 30, bonuses: { xpPercent: 26 } }; })[0]).toContain('xpPercent');
  });
});
