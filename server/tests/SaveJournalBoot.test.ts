import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('a server start after a cut-short save', () => {
  let dir: string;
  const home = process.cwd();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'journal-boot-'));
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

  it('has the guilds loaded before a shutdown could save over them', async () => {
    const { GameLoop } = await import('../src/game/GameLoop.js');
    const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
    const { AccountStore } = await import('../src/auth/AccountStore.js');
    const { GuildStore } = await import('../src/game/social/GuildStore.js');
    const loop = new GameLoop(new JsonFileStore());
    const load = GuildStore.prototype.load;
    let couldSave: boolean | undefined;
    vi.spyOn(GuildStore.prototype, 'load').mockImplementation(async function (this: InstanceType<typeof GuildStore>) {
      couldSave = loop.playerManager !== undefined;
      await load.call(this);
    });
    await loop.init(new AccountStore());
    await loop.shutdown();
    expect(couldSave).toBe(false);
  }, 30_000);

  it('keeps the saved trades and their gold when it is told to stop half way through', async () => {
    const trade = {
      id: 't1', status: 'pending', timestamp: 1, lastUpdatedBy: 'Ada', nonce: 'n1',
      initiator: { username: 'Ada', items: [], gold: 300 }, target: { username: 'Bo', items: [] },
    };
    await writeFile(join(dir, 'data', 'trades.json'), JSON.stringify([trade]));
    const { GameLoop } = await import('../src/game/GameLoop.js');
    const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
    const { AccountStore } = await import('../src/auth/AccountStore.js');
    const { TradeStore } = await import('../src/game/social/TradeStore.js');
    const loop = new GameLoop(new JsonFileStore());
    const load = TradeStore.prototype.load;
    vi.spyOn(TradeStore.prototype, 'load').mockImplementation(async function (this: InstanceType<typeof TradeStore>) {
      const trades = await load.call(this);
      await loop.shutdown();
      return trades;
    });
    await loop.init(new AccountStore());
    expect(JSON.parse(await readFile(join(dir, 'data', 'trades.json'), 'utf8'))).toEqual([trade]);
    await loop.shutdown();
    expect(JSON.parse(await readFile(join(dir, 'data', 'trades.json'), 'utf8'))).toEqual([trade]);
  }, 30_000);

  it('writes what a lost commission sends back only together with the commissions', async () => {
    const commission = {
      id: 'com_1', owner: 'Ada', crafter: 'Bo', recipeId: 'r', choice: { targetKey: 'vest' },
      escrow: [{ itemId: 'vest', quantity: 1 }], tipGold: 0, createdAt: 1, acceptedAt: 2,
    };
    const onDisk = async (name: string) => JSON.parse(await readFile(join(dir, 'data', name), 'utf8').catch(() => 'null'));
    await writeFile(join(dir, 'data', 'commissions.json'), JSON.stringify([commission]));
    const { GameLoop } = await import('../src/game/GameLoop.js');
    const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
    const { AccountStore } = await import('../src/auth/AccountStore.js');
    const loop = new GameLoop(new JsonFileStore());
    await loop.init(new AccountStore());
    try {
      expect(loop.playerManager.mailboxes.getMailbox('Ada')).toMatchObject([{ itemId: 'vest' }]);
      expect(await onDisk('mailboxes/entries.json')).toEqual([]);
      expect(await onDisk('commissions.json')).toHaveLength(1);
      await loop.saveAll();
      expect(JSON.stringify(await onDisk('mailboxes/entries.json'))).toContain('vest');
      expect(await onDisk('commissions.json')).toEqual([]);
    } finally {
      await loop.shutdown();
    }
  }, 30_000);

  it('finishes it, and later passes save the guilds', async () => {
    const guild = {
      info: { id: 'g1', name: 'Lanterns', leaderUsername: 'Ada', createdAt: 1 },
      members: [{ username: 'Ada', joinedAt: 1, role: 'leader' }],
      bank: { rev: 1, gold: 5, items: [], log: [] },
    };
    await writeFile(join(dir, 'data', 'guilds.json'), '[]');
    await writeFile(join(dir, 'data', 'save-journal', 'journal.json'), JSON.stringify({ guilds: [guild], players: [], mailboxes: [] }));

    const { GameLoop } = await import('../src/game/GameLoop.js');
    const { JsonFileStore } = await import('../src/game/JsonFileStore.js');
    const { AccountStore } = await import('../src/auth/AccountStore.js');
    const loop = new GameLoop(new JsonFileStore());
    await loop.init(new AccountStore());
    try {
      await expect(stat(join(dir, 'data', 'save-journal', 'journal.json'))).rejects.toThrow();
      const loaded = loop.playerManager.guilds.getGuild('g1')!;
      expect(loaded).toEqual(guild);
      loaded.bank!.gold = 7;
      await loop.saveAll();
      expect(JSON.parse(await readFile(join(dir, 'data', 'guilds.json'), 'utf8'))).toMatchObject([{ bank: { gold: 7 } }]);
    } finally {
      await loop.shutdown();
    }
  }, 30_000);
});
