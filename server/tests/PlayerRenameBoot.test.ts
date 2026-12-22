import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let dir: string;
const home = process.cwd();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rename-boot-'));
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

it('carries a player\'s forecast requests to their new name on a started server', async () => {
  const { GameLoop } = await import('../src/game/GameLoop.js');
  const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
  const { AccountStore } = await import('../src/auth/AccountStore.js');
  const loop = new GameLoop(new JsonFileStore());
  await loop.init(new AccountStore());
  while (loop.forecaster.allowRequest('Ada'));
  loop.playerManager.renamePlayer('Ada', 'Zelda');
  expect([loop.forecaster.allowRequest('Zelda'), loop.forecaster.allowRequest('Ada')]).toEqual([false, true]);
  await loop.shutdown();
}, 30_000);
