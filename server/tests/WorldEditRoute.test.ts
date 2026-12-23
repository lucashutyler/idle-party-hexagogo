import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BossSchedule, WorldData, WorldEdit, WorldTileDefinition } from '@idle-party-rpg/shared';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import type { AdminAuth } from '../src/admin/adminMiddleware.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { ContentSnapshot, VersionStore } from '../src/game/VersionStore.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { ApiTokenStore } from '../src/auth/ApiTokenStore.js';
import type { McpOAuthStore } from '../src/auth/McpOAuthStore.js';
import type { InviteListStore } from '../src/auth/InviteListStore.js';
import type { AssetStore } from '../src/game/AssetStore.js';

const room = (id: string, col: number, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id, mapId: 'main', col, row: 0, type: 'plains', zone: 'meadow', name: `Room ${id}`, ...extra });

describe('POST /world/edits', () => {
  let world: WorldData;
  let saves: number;
  let server: Server;
  let base: string;

  beforeEach(async () => {
    saves = 0;
    world = {
      startTile: { col: 0, row: 0 },
      defaultMapId: 'main',
      maps: [{ id: 'main', name: 'Main', startTile: { col: 0, row: 0 } }],
      tiles: [room('a', 0), room('b', 1, { shopId: 'smith' }), room('c', 2)],
    };
    const versions = {
      get: (id: string) => (id === 'draft' || id === 'done' ? { id, status: id === 'draft' ? 'draft' : 'published' } : undefined),
      loadSnapshot: async () => ({ world: structuredClone(world), bossSchedules: [] as BossSchedule[] }) as ContentSnapshot,
      saveSnapshot: async (_id: string, snapshot: ContentSnapshot) => { saves++; world = structuredClone(snapshot.world); },
    } as unknown as VersionStore;
    const allow: RequestHandler = (_req, _res, next) => next();
    const app = express();
    app.use(express.json());
    app.use(createAdminRoutes({
      playerManager: () => ({}) as PlayerManager,
      accountStore: {} as AccountStore,
      inviteListStore: {} as InviteListStore,
      apiTokenStore: {} as ApiTokenStore,
      mcpOAuthStore: {} as McpOAuthStore,
      adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow } as unknown as AdminAuth,
      contentStore: () => ({}) as ContentStore,
      versionStore: () => versions,
      assetStore: {} as AssetStore,
      rebuildGrid: () => 0,
      deployVersion: async () => ({ success: true }),
    }));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  async function post(edit: unknown, { version = 'draft', force = false } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
    const query = version ? `?versionId=${version}` : '';
    const res = await fetch(`${base}/world/edits${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ edit, force }),
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }

  const paint = (ids: string[]): WorldEdit => ({ updates: [{ ids, before: { type: 'plains' }, after: { type: 'forest' } }] });

  it('paints several rooms in one save and keeps their other fields', async () => {
    const { status, body } = await post(paint(['a', 'b']));
    expect(status).toBe(200);
    expect(saves).toBe(1);
    expect(world.tiles[1]).toEqual(room('b', 1, { shopId: 'smith', type: 'forest' }));
    expect(body.applied).toEqual(paint(['a', 'b']));
  });

  it('puts a deleted room back under the same id', async () => {
    const { body } = await post({ deletes: [world.tiles[1]] });
    expect(world.tiles.map(t => t.id)).toEqual(['a', 'c']);
    const { status } = await post({ creates: (body.applied as WorldEdit).deletes });
    expect(status).toBe(200);
    expect(world.tiles.find(t => t.id === 'b')).toEqual(room('b', 1, { shopId: 'smith' }));
  });

  it('answers 409 with the latest world when a room changed, saves nothing, and overwrites with force', async () => {
    world.tiles[0].type = 'swamp';
    const refused = await post(paint(['a', 'c']));
    expect(refused.status).toBe(409);
    expect(refused.body.conflicts).toMatchObject([{ name: 'Room a', reason: 'changed' }]);
    expect((refused.body.world as WorldData).tiles[0].type).toBe('swamp');
    expect(saves).toBe(0);

    expect((await post(paint(['a', 'c']), { force: true })).status).toBe(200);
    expect(world.tiles.map(t => t.type)).toEqual(['forest', 'plains', 'forest']);
  });

  it('sets, clears and checks a harvest node, and leaves it alone in other edits', async () => {
    const update = (before: unknown, after: unknown) => post({ updates: [{ ids: ['a'], before: { harvest: before }, after: { harvest: after } }] });
    const node = { name: 'Iron vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1 }] };
    expect((await update(null, node)).status).toBe(200);
    expect((await post(paint(['a']))).status).toBe(200);
    expect(world.tiles[0]).toMatchObject({ type: 'forest', harvest: node });
    for (const bad of [5, 'all', { ...node, waitMinutes: 1 }, { ...node, loot: [] }, { ...node, note: 'x' }]) expect((await update(node, bad)).status).toBe(400);
    expect((await update(node, 'none')).status).toBe(200);
    expect(world.tiles[0].harvest).toBe('none');
    expect((await update('none', null)).status).toBe(200);
    expect(world.tiles[0]).not.toHaveProperty('harvest');
  });

  it('sets, clears and checks a waypoint', async () => {
    const update = (before: unknown, after: unknown) => post({ updates: [{ ids: ['a'], before: { waypoint: before }, after: { waypoint: after } }] });
    expect((await update(null, { cost: 0, extra: 1 })).status).toBe(200);
    expect(world.tiles[0].waypoint).toEqual({ cost: 0 });
    for (const bad of [{ cost: -1 }, { cost: 1.5 }, {}, 5]) expect((await update({ cost: 0 }, bad)).status).toBe(400);
    expect((await update({ cost: 0 }, null)).status).toBe(200);
    expect(world.tiles[0].waypoint).toBeUndefined();
  });

  it('only edits drafts', async () => {
    expect((await post(paint(['a']), { version: '' })).status).toBe(400);
    expect((await post(paint(['a']), { version: 'done' })).status).toBe(400);
    expect((await post(paint(['a']), { version: 'nope' })).status).toBe(404);
    expect(saves).toBe(0);
  });

  it('refuses malformed edits', async () => {
    const bad: unknown[] = [
      undefined,
      [],
      { updates: {} },
      { updates: [{ ids: [], before: { type: 'plains' }, after: { type: 'forest' } }] },
      { updates: [{ ids: ['a'], before: {}, after: { type: 'forest' } }] },
      { updates: [{ ids: ['a'], before: { col: 0 }, after: { col: 5 } }] },
      { updates: [{ ids: ['a'], before: { type: 'plains' }, after: { type: 5 } }] },
      { updates: [{ ids: ['a'], before: { encounterTable: null }, after: { encounterTable: [{ weight: 1 }] } }] },
      { creates: [{ ...room('', 5), col: 1.5 }] },
      { deletes: [{ col: 1, row: 0 }] },
      { startRooms: [{ mapId: 'main', before: { col: 0, row: 0 } }] },
    ];
    for (const edit of bad) expect([edit, (await post(edit)).status]).toEqual([edit, 400]);
    expect(saves).toBe(0);
  });

  it('cleans the values it writes', async () => {
    await post({
      updates: [{
        ids: ['a'],
        before: { entryRequirements: null, transitions: null },
        after: { entryRequirements: { minLevel: 3.7, junk: 1 }, transitions: [{ mapId: 'main' }, { mapId: 'main', tileId: 'b', junk: 1 }] },
      }],
    });
    expect(world.tiles[0]).toEqual(room('a', 0, { entryRequirements: { minLevel: 3 }, transitions: [{ mapId: 'main', tileId: 'b' }] }));
  });
});
