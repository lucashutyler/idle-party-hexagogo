import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('a server start with a battle for guild rooms due', () => {
  let dir: string;
  const home = process.cwd();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'guild-war-boot-'));
    await mkdir(join(dir, 'data', 'save-journal'), { recursive: true });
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

  it('takes the rooms from the journal, settles the day by itself and saves it', async () => {
    const file = join(dir, 'data', 'guild-war', 'state.json');
    const guild = { guildId: 'g1', name: 'Lanterns' };
    const guildWar = { nextAt: Date.now() - 60_000, lastDay: '2020-01-01', seed: 'ab', owners: [{ roomId: 'gone', guild, days: 3 }], standings: [{ guild, daysHeld: 3, mostRooms: 1 }], history: [], nextId: 1 };
    await writeFile(join(dir, 'data', 'save-journal', 'journal.json'), JSON.stringify({ guilds: [], players: [], mailboxes: [], guildWar }));
    const { GameLoop } = await import('../src/game/GameLoop.js');
    const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
    const { AccountStore } = await import('../src/auth/AccountStore.js');
    const loop = new GameLoop(new JsonFileStore());
    await loop.init(new AccountStore());
    loop.contentStore.getWorld().tiles[0].defendable = { gold: 5, to: 'bank' };
    expect(loop.playerManager.guildWar.data).toMatchObject({ seed: 'ab', owners: [{ roomId: 'gone' }] });

    await vi.waitFor(async () => {
      const saved = JSON.parse(await readFile(file, 'utf8'));
      expect(saved.lastDay > '2020-01-01').toBe(true);
      expect(saved).toMatchObject({ owners: [], standings: [{ daysHeld: 3 }] });
      expect(saved.nextAt).toBeGreaterThan(Date.now());
      expect(saved.seed).not.toBe('ab');
    }, { timeout: 10_000, interval: 100 });
    await loop.shutdown();
  }, 30_000);
});
