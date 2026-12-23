import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guildWeekStart } from '@idle-party-rpg/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { createWs } from './forecastFixture.js';

let dir: string;
const home = process.cwd();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'weekly-boot-'));
  process.chdir(dir);
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  process.chdir(home);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

it('has the weekly summary on disk when the server stops while sending it', async () => {
  const { GameLoop } = await import('../src/game/GameLoop.js');
  const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
  const { AccountStore } = await import('../src/auth/AccountStore.js');
  const { WeekStats } = await import('../src/game/WeekStats.js');
  const loop = new GameLoop(new JsonFileStore());
  await loop.init(new AccountStore());
  const pm = loop.playerManager;
  const session = await pm.login(createWs() as unknown as WebSocket, 'Ada');
  session.setClass('Knight');
  session.setNotificationPreferences({ events: { weekly_stats: ['in_app'] }, channelDisabled: {} });
  const lastWeek = guildWeekStart(guildWeekStart(Date.now()) - 1);
  (session as { weekStats: unknown }).weekStats = WeekStats.fromSave({ ready: { weekStart: lastWeek, monsters: 0, xp: 50, items: 0 } });
  pm['weeklyStats']['lastPassAt'] = -Infinity;

  void pm.tickWeeklyStats();
  await loop.shutdown();

  const saved = await new JsonFileStore().load('Ada');
  expect(JSON.stringify(saved)).toContain('you gained 50 XP');
  expect(saved?.weekStats?.ready).toBeUndefined();
}, 30_000);
