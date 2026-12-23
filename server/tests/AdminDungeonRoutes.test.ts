import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DungeonDefinition, DungeonFloor } from '@idle-party-rpg/shared';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import type { AdminAuth } from '../src/admin/adminMiddleware.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { VersionStore } from '../src/game/VersionStore.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { ApiTokenStore } from '../src/auth/ApiTokenStore.js';
import type { McpOAuthStore } from '../src/auth/McpOAuthStore.js';
import type { InviteListStore } from '../src/auth/InviteListStore.js';
import type { AssetStore } from '../src/game/AssetStore.js';

const OLD_FLOOR: DungeonFloor & Record<string, unknown> = {
  floorNumber: 1,
  gridShape: { cols: 3, rows: 3 },
  encounterTable: [],
  isBoss: true,
  checkpoints: [0.4, 0.6, 7],
  maxWipes: -1.5,
  checkpointRewardFraction: 99,
};

const ROGUELIKE = {
  floorCount: 2,
  bands: [{ fromFloor: 1, toFloor: 2, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'rats', weight: 1 }] }],
  boons: ['a', 'b'].map(id => ({ id, name: id, icon: '*', weight: 1, target: { kind: 'party' }, bonuses: { damagePercent: 5 } })),
};

describe('live dungeon and guild room routes', () => {
  const floor = (extra: object) => ({ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [], ...extra });
  const dungeons = new Map<string, DungeonDefinition>();
  const endOrphanedRuns = vi.fn();
  const lan = { guildId: 'g1', name: 'Lanterns' };
  const match = { round: null, a: lan, b: lan, winnerId: 'g1' };
  const guildWar = {
    data: {
      nextAt: 5, lastDay: '2026-06-09', seed: 'secret', owners: [{ roomId: 'keep', guild: lan, days: 2 }, { roomId: 'closed', guild: lan, days: 1 }],
      history: [{ id: 1, day: '2026-06-08', roomId: 'mill', matches: [] }, { id: 2, day: '2026-06-09', roomId: 'keep', to: lan, matches: [match] }],
    },
    ownerOf: (roomId: string) => (roomId === 'keep' ? { roomId, guild: lan, days: 2 } : undefined),
  };
  let server: Server;
  let base: string;

  beforeEach(async () => {
    dungeons.clear();
    endOrphanedRuns.mockClear();
    const allow: RequestHandler = (_req, _res, next) => next();
    const content = {
      getAllDungeons: () => Object.fromEntries(dungeons),
      addOrUpdateDungeon: async (dungeon: DungeonDefinition) => { dungeons.set(dungeon.id, dungeon); },
      deleteDungeon: async (id: string) => (dungeons.delete(id) ? { success: true } : { success: false, error: 'Dungeon not found.' }),
      getAllZones: () => ({}),
      addOrUpdateZone: async () => {},
    } as unknown as ContentStore;
    const app = express();
    app.use(express.json());
    app.use(createAdminRoutes({
      playerManager: () => ({ partyBattles: { endOrphanedRuns }, guildWar }) as unknown as PlayerManager,
      accountStore: {} as AccountStore,
      inviteListStore: {} as InviteListStore,
      apiTokenStore: {} as ApiTokenStore,
      mcpOAuthStore: {} as McpOAuthStore,
      adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow } as unknown as AdminAuth,
      contentStore: () => content,
      versionStore: () => ({}) as VersionStore,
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

  it('says who holds the guild rooms and what the last day changed, without the seed', async () => {
    const res = await fetch(`${base}/world/guild-war`);
    expect(await res.json()).toEqual({
      nextAt: 5, lastDay: '2026-06-09', owners: [{ roomId: 'keep', guild: lan, days: 2 }], results: [{ roomId: 'keep', to: lan, fights: 1 }],
    });
  });

  const put = (dungeon: object) => fetch(`${base}/dungeons/hall`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dungeon),
  });

  it('saves a floor still carrying the old flag fields, whatever their values', async () => {
    const res = await put({ id: 'hall', name: 'Hall', floors: [OLD_FLOOR] });

    expect(res.status).toBe(200);
    expect(dungeons.get('hall')!.floors[0]).toMatchObject({ isBoss: true, maxWipes: -1.5 });
  });

  it('saves floor factors from 0 to 1, and leaves them out when absent', async () => {
    const res = await put({ id: 'hall', name: 'Hall', floors: [floor({ xpFactor: 0, coinFactor: 1 }), floor({ xpFactor: 0.03 }), floor({})] });

    expect(res.status).toBe(200);
    expect(dungeons.get('hall')!.floors.map(f => f.xpFactor)).toEqual([0, 0.03, undefined]);
  });

  it.each([1.5, -0.1, 'half', null])('refuses a floor factor of %s', async (bad) => {
    for (const key of ['xpFactor', 'coinFactor']) {
      const res = await put({ id: 'hall', name: 'Hall', floors: [floor({ [key]: bad })] });

      expect(res.status).toBe(400);
      expect((await res.json() as { error: string }).error).toContain(key);
    }
    expect(dungeons.has('hall')).toBe(false);
  });

  it('saves a distinct-class rule and refuses one out of range or inverted', async () => {
    const withRule = (entryRequirements: object) => put({ id: 'hall', name: 'Hall', floors: [floor({})], entryRequirements });

    for (const bad of [{ minDistinctClasses: 0 }, { maxDistinctClasses: 6 }, { maxDistinctClasses: 1.5 }, { minDistinctClasses: 4, maxDistinctClasses: 2 }]) {
      const res = await withRule(bad);
      expect(res.status).toBe(400);
      expect((await res.json() as { error: string }).error).toContain('DistinctClasses');
    }
    expect(dungeons.has('hall')).toBe(false);

    expect((await withRule({ minDistinctClasses: 2, maxDistinctClasses: 3 })).status).toBe(200);
    expect(dungeons.get('hall')!.entryRequirements).toEqual({ minDistinctClasses: 2, maxDistinctClasses: 3 });
  });

  it('saves a roguelike dungeon without floors, and refuses an unsound one', async () => {
    expect((await put({ id: 'hall', name: 'Hall', roguelike: ROGUELIKE })).status).toBe(200);
    expect(dungeons.get('hall')).toMatchObject({ floors: [], roguelike: ROGUELIKE });
    dungeons.clear();
    for (const roguelike of [{ ...ROGUELIKE, floorCount: 3 }, { ...ROGUELIKE, boons: [] }, 'yes']) {
      const res = await put({ id: 'hall', name: 'Hall', floors: [], roguelike });
      expect(res.status).toBe(400);
      expect((await res.json() as { error: string }).error).toContain('roguelike');
    }
    expect((await put({ id: 'hall', name: 'Hall', floors: [floor({})], roguelike: ROGUELIKE })).status).toBe(400);
    expect(dungeons.has('hall')).toBe(false);
  });

  it('refuses a floor grid nobody can fight on, and record names that do not exist', async () => {
    for (const gridShape of [{ cols: 6, rows: 3 }, { cols: 2.5, rows: 3 }]) {
      const res = await put({ id: 'hall', name: 'Hall', floors: [floor({ gridShape })] });
      expect(res.status).toBe(400);
      expect((await res.json() as { error: string }).error).toContain('from 1 to 5');
    }
    for (const records of ['fastest', ['jumps']]) {
      expect((await put({ id: 'hall', name: 'Hall', floors: [], records })).status).toBe(400);
    }
    expect(dungeons.has('hall')).toBe(false);
    expect((await put({ id: 'hall', name: 'Hall', floors: [floor({ gridShape: { cols: 5, rows: 2 } })], records: [] })).status).toBe(200);
  });

  it('refuses a starter zone flag that is not a boolean, and saves one that is', async () => {
    const zone = { id: 'isle', displayName: 'Isle', levelRange: [1, 2], encounterTable: [] };
    const putZone = (body: object) => fetch(`${base}/zones/isle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    expect((await putZone({ ...zone, starterZone: 'yes' })).status).toBe(400);
    expect((await putZone({ ...zone, starterZone: true })).status).toBe(200);
    expect((await putZone(zone)).status).toBe(200);
  });

  it('still refuses a floor with no shape', async () => {
    const res = await put({ id: 'hall', name: 'Hall', floors: [{ floorNumber: 1, encounterTable: [] }] });

    expect(res.status).toBe(400);
    expect(endOrphanedRuns).not.toHaveBeenCalled();
  });

  it('ends runs left without content after a live save or delete, and not after a refused delete', async () => {
    await put({ id: 'hall', name: 'Hall', floors: [] });
    expect(endOrphanedRuns).toHaveBeenCalledTimes(1);

    expect((await fetch(`${base}/dungeons/hall`, { method: 'DELETE' })).status).toBe(200);
    expect(endOrphanedRuns).toHaveBeenCalledTimes(2);

    expect((await fetch(`${base}/dungeons/hall`, { method: 'DELETE' })).status).toBe(400);
    expect(endOrphanedRuns).toHaveBeenCalledTimes(2);
  });
});
