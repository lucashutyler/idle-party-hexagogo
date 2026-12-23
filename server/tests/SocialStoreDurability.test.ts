import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { TradeState } from '@idle-party-rpg/shared';
import type { GuildData } from '../src/game/social/GuildStore.js';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';

// The guild and trade stores resolve data/ from process.cwd() at module load, so the chdir comes before the dynamic import.
type GuildStoreCtor = typeof import('../src/game/social/GuildStore.js').GuildStore;
type TradeStoreCtor = typeof import('../src/game/social/TradeStore.js').TradeStore;
type JsonFileStoreCtor = typeof import('../src/game/JsonFileStore.js').JsonFileStore;

let GuildStore: GuildStoreCtor;
let TradeStore: TradeStoreCtor;
let JsonFileStore: JsonFileStoreCtor;
let tmpDir: string;
let dataDir: string;
let originalCwd: string;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'social-durability-'));
  dataDir = path.join(tmpDir, 'data');
  process.chdir(tmpDir);
  ({ GuildStore } = await import('../src/game/social/GuildStore.js'));
  ({ TradeStore } = await import('../src/game/social/TradeStore.js'));
  ({ JsonFileStore } = await import('../src/game/JsonFileStore.js'));
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.mkdir(dataDir, { recursive: true });
});

const GUILD: GuildData = {
  info: { id: 'g1', name: 'Guild', leaderUsername: 'alice', createdAt: 1 } as unknown as GuildData['info'],
  members: [{ username: 'alice', role: 'leader' } as unknown as GuildData['members'][number]],
};
const TRADE = { id: 't1', status: 'pending', nonce: 'n', initiator: { username: 'alice', items: [], gold: 0 } } as unknown as TradeState;

async function asideFiles(name: string): Promise<string[]> {
  return (await fs.readdir(dataDir)).filter(file => file.startsWith(`${name}.unreadable-`));
}

describe('GuildStore', () => {
  const file = () => path.join(dataDir, 'guilds.json');

  it('loads back what it saved', async () => {
    const store = new GuildStore();
    store.set('g1', GUILD);
    await store.save();

    const loaded = new GuildStore();
    await loaded.load();

    expect(loaded.getAll()).toEqual([GUILD]);
    expect((await fs.readdir(dataDir)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it.each([
    ['a half-written file', '[{"info": {"id": "g1"'],
    ['an empty file', ''],
    ['an object instead of a list', '{"g1": {}}'],
    ['an entry that is not a guild', '[{"info": null, "members": []}]'],
  ])('moves %s aside, starts empty, and the next save writes beside it', async (_label, content) => {
    await fs.writeFile(file(), content);
    const store = new GuildStore();

    await store.load();
    expect(store.getAll()).toEqual([]);
    store.set('g1', GUILD);
    await store.save();

    const [aside] = await asideFiles('guilds.json');
    expect(await fs.readFile(path.join(dataDir, aside), 'utf-8')).toBe(content);
    expect(JSON.parse(await fs.readFile(file(), 'utf-8'))).toEqual([GUILD]);
    expect(vi.mocked(console.error)).toHaveBeenCalled();
  });

  it('loads back the invites it saved', async () => {
    const withInvites: GuildData = { ...GUILD, invites: [{ username: 'Mira', inviterUsername: 'alice', createdAt: 5 }] };
    const store = new GuildStore();
    store.set('g1', withInvites);
    await store.save();

    const loaded = new GuildStore();
    await loaded.load();

    expect(loaded.getAll()).toEqual([withInvites]);
  });

  it('keeps an alliance both guilds have, and drops a damaged or one-sided one with its guild unharmed', async () => {
    const named = (id: string, extra: object): object => ({ ...GUILD, info: { ...GUILD.info, id, name: id }, ...extra });
    const offer = (guildId: string): object => ({ guildId, by: 'bob', createdAt: 5 });
    const alliance = { id: 'pact', guildId: 'g2', since: 5 };
    await fs.writeFile(file(), JSON.stringify([
      named('g1', { alliance, allianceOffers: [offer('g3')] }),
      named('g2', { alliance: { ...alliance, guildId: 'g1' } }),
      named('g3', { alliance: { ...alliance, guildId: 'g1' }, allianceOffers: [offer('g4'), offer('g1'), offer('g3'), offer('gone'), { guildId: 'g4' }] }),
      named('g4', { alliance: { id: 'old', guildId: 'g5', since: 5 } }),
      named('g5', { alliance: { id: 'new', guildId: 'g4', since: 6 } }),
      named('g6', { alliance: { id: 7 }, allianceOffers: 'none' }),
      named('g7', { alliance: { id: 'self', guildId: 'g7', since: 5 } }),
    ]));
    const store = new GuildStore();
    await store.load();
    expect(store.getAll().map(g => [g.info.id, g.alliance?.guildId, g.allianceOffers?.map(o => o.guildId)])).toEqual([
      ['g1', 'g2', undefined], ['g2', 'g1', undefined], ['g3', undefined, ['g4']], ['g4', undefined, undefined],
      ['g5', undefined, undefined], ['g6', undefined, undefined], ['g7', undefined, undefined],
    ]);
    expect(store.getAll().every(g => !('alliance' in g) || g.alliance)).toBe(true);
    await store.save();
    const again = new GuildStore();
    await again.load();
    expect(again.getAll()).toEqual(store.getAll());
  });

  it('loads a file written before invites, unchanged, and saves it back without the field', async () => {
    const old = [{ info: { id: 'g1', name: 'Old Hall', leaderUsername: 'alice', createdAt: 1 }, members: [{ username: 'alice', joinedAt: 1, role: 'leader' }] }];
    await fs.writeFile(file(), JSON.stringify(old));
    const store = new GuildStore();

    await store.load();
    expect(store.getAll()).toEqual(old);
    await store.save();

    expect(JSON.parse(await fs.readFile(file(), 'utf-8'))).toEqual(old);
    expect(await asideFiles('guilds.json')).toEqual([]);
  });

  it('loads a file from before ranks, and saves it back, unchanged', async () => {
    const old = [{
      info: { id: 'g_1', name: 'Old Hall', leaderUsername: 'alice', createdAt: 1 },
      members: [{ username: 'alice', joinedAt: 1, role: 'leader' }, { username: 'bob', joinedAt: 2, role: 'member' }],
    }];
    await fs.writeFile(file(), JSON.stringify(old));
    const store = new GuildStore();
    await store.load();
    expect(store.getAll()).toEqual(old);
    await store.save();
    expect(JSON.parse(await fs.readFile(file(), 'utf-8'))).toEqual(old);
  });

  it('keeps every new field across a save', async () => {
    const full: GuildData = {
      info: {
        id: 'g_1', name: 'Hall', leaderUsername: 'alice', createdAt: 1, tag: 'HALL', motd: 'Hi', motdBy: 'alice', motdAt: 5, description: 'Us\nall', descriptionBy: 'bob',
        permissions: { officer: ['kick'], member: [], recruit: ['invite'] }, joinRank: 'recruit', listed: false, focus: 'dungeons',
      },
      members: [{ username: 'alice', joinedAt: 1, role: 'leader' }, { username: 'bob', joinedAt: 2, role: 'officer', warReady: true }],
      log: [{ at: 1, kind: 'created', actor: 'alice' }, { at: 2, kind: 'rank', actor: 'alice', target: 'bob', rank: 'officer' }],
      applications: [{ username: 'Mira', createdAt: 5 }],
      mutes: [{ username: 'bob', until: null }],
      removedMessages: [{ id: 'm1', sender: 'bob', text: 'Rude', removedAt: 6 }],
      warTeams: { keep: [{ username: 'bob', position: 4 }] },
      warRewards: [{ itemId: null, amount: 9 }, { itemId: 'gem', amount: 2 }],
      knowsWarPermission: true,
      hall: { planId: 'oak', placed: [{ itemId: 'stool', col: 1, row: 2 }], stored: [{ itemId: 'table', quantity: 2 }] },
      knowsHallPermission: true,
    };
    const store = new GuildStore();
    store.set('g_1', full);
    await store.save();
    const loaded = new GuildStore();
    await loaded.load();
    expect(loaded.getAll()).toEqual([full]);
  });

  it('gives officers the rights to pick teams and to furnish the hall once, and leaves it off after the leader takes it away', async () => {
    const permissions = { officer: ['kick'], member: [], recruit: [] };
    await fs.writeFile(file(), JSON.stringify([{ ...GUILD, info: { ...GUILD.info, permissions } }]));
    const store = new GuildStore();
    await store.load();
    const guild = store.getAll()[0];
    expect(guild.info.permissions!.officer).toEqual(['kick', 'war', 'hall']);
    guild.info.permissions!.officer = ['kick'];
    await store.save();
    const again = new GuildStore();
    await again.load();
    expect(again.getAll()[0].info.permissions!.officer).toEqual(['kick']);
  });

  it('keeps the furniture of a damaged guild hall', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hall = { planId: 7, placed: [{ itemId: 'stool', col: 'x', row: 0 }, { col: 1, row: 1 }, { itemId: 'bed', col: 0, row: 0 }], stored: [{ itemId: 'table', quantity: 2 }, { itemId: 'rug', quantity: -1 }] };
    await fs.writeFile(file(), JSON.stringify([{ ...GUILD, hall }, { ...GUILD, info: { ...GUILD.info, id: 'g_9' }, hall: 'gone' }]));
    const store = new GuildStore();
    await store.load();
    expect(store.getAll()[0].hall).toEqual({ planId: '', placed: [{ itemId: 'bed', col: 0, row: 0 }], stored: [{ itemId: 'table', quantity: 2 }, { itemId: 'stool', quantity: 1 }] });
    expect(store.getAll()[1]).not.toHaveProperty('hall');
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('drops only the unreadable parts of guild room teams', async () => {
    const members = [{ username: 'alice', joinedAt: 1, role: 'leader', warReady: true }, { username: 'bob', joinedAt: 2 }];
    const warTeams = { keep: [{ username: 'alice', position: 4 }, { username: 'alice', position: 12 }, { username: 'bob', position: 1 }], mill: 'x' };
    await fs.writeFile(file(), JSON.stringify([{ ...GUILD, members, warTeams, warRewards: [{ itemId: 'gem', amount: -1 }, { itemId: 'gem', amount: 1 }] }]));
    const store = new GuildStore();
    await store.load();
    expect(store.getAll()[0]).toMatchObject({ warTeams: { keep: [{ username: 'alice', position: 4 }] }, warRewards: [{ itemId: 'gem', amount: 1 }] });
    expect(store.getAll()[0].warTeams).not.toHaveProperty('mill');
  });

  it('drops only the unreadable new fields and keeps the guild', async () => {
    const broken = { ...GUILD, info: { ...GUILD.info, tag: '<b>', motd: 7, motdAt: 1, description: null, permissions: { officer: 'all' }, joinRank: 'leader', listed: 'no', focus: 'war' }, log: [{ kind: 'left' }, 'x'], applications: [{ username: 7 }], mutes: 'all', removedMessages: [{ id: 'm1' }] };
    await fs.writeFile(file(), JSON.stringify([broken]));
    const store = new GuildStore();
    await store.load();
    expect(store.getAll()).toEqual([GUILD]);
  });

  it('drops only the unreadable invites and keeps the guild', async () => {
    const good = { username: 'Mira', inviterUsername: 'alice', createdAt: 5 };
    await fs.writeFile(file(), JSON.stringify([
      { ...GUILD, invites: [good, null, { username: 7 }] },
      { ...GUILD, info: { ...GUILD.info, id: 'g2' }, invites: 'not a list' },
    ]));
    const store = new GuildStore();

    await store.load();

    expect(store.get('g1')).toEqual({ ...GUILD, invites: [good] });
    expect(store.get('g2')).toEqual({ ...GUILD, info: { ...GUILD.info, id: 'g2' } });
    expect(await asideFiles('guilds.json')).toEqual([]);
  });

  it('writes guilds with invites in the shape an older build reads: a list with info.id and members on each', async () => {
    const store = new GuildStore();
    store.set('g1', { ...GUILD, invites: [{ username: 'Mira', inviterUsername: 'alice', createdAt: 5 }] });
    await store.save();

    const written = JSON.parse(await fs.readFile(file(), 'utf-8')) as unknown[];
    expect(Array.isArray(written)).toBe(true);
    for (const guild of written as GuildData[]) {
      expect(typeof guild.info.id).toBe('string');
      expect(Array.isArray(guild.members)).toBe(true);
    }
  });

  it('starts empty with no file and moves nothing', async () => {
    const store = new GuildStore();

    await store.load();

    expect(store.getAll()).toEqual([]);
    expect(await fs.readdir(dataDir)).toEqual([]);
  });

  it('throws on a read that fails and moves nothing, since the file may be fine', async () => {
    await fs.mkdir(file());

    await expect(new GuildStore().load()).rejects.toThrow('guilds.json');

    expect(await asideFiles('guilds.json')).toEqual([]);
  });
});

describe('TradeStore', () => {
  const file = () => path.join(dataDir, 'trades.json');

  it('loads back what it saved', async () => {
    await new TradeStore().save([TRADE]);

    expect(await new TradeStore().load()).toEqual([TRADE]);
  });

  it.each([
    ['a half-written file', '[{"id": "t1", "sta'],
    ['an empty file', ''],
    ['an object instead of a list', '{"t1": {}}'],
    ['an entry that is not a trade', '[null]'],
  ])('moves %s aside, starts empty, and the next save writes beside it', async (_label, content) => {
    await fs.writeFile(file(), content);
    const store = new TradeStore();

    expect(await store.load()).toEqual([]);
    await store.save([TRADE]);

    const [aside] = await asideFiles('trades.json');
    expect(await fs.readFile(path.join(dataDir, aside), 'utf-8')).toBe(content);
    expect(JSON.parse(await fs.readFile(file(), 'utf-8'))).toEqual([TRADE]);
  });

  it('throws on a read that fails and moves nothing', async () => {
    await fs.mkdir(file());

    await expect(new TradeStore().load()).rejects.toThrow('trades.json');

    expect(await asideFiles('trades.json')).toEqual([]);
  });
});

describe('JsonFileStore unreadable saves', () => {
  const save = (username: string) => ({ username, battleCount: 3, position: { col: 1, row: 2 } }) as unknown as PlayerSaveData;

  it.each([
    ['a half-written save', '{"username": "alice", "battleCou'],
    ['an empty save', ''],
  ])('moves %s aside and reads it as no save', async (_label, content) => {
    await fs.writeFile(path.join(dataDir, 'alice.json'), content);
    const store = new JsonFileStore(dataDir);

    expect(await store.load('alice')).toBeNull();
    await store.save(save('alice'));

    const [aside] = await asideFiles('alice.json');
    expect(await fs.readFile(path.join(dataDir, aside), 'utf-8')).toBe(content);
    expect(await store.load('alice')).toEqual(save('alice'));
  });

  it('throws on a read that fails rather than start the player fresh', async () => {
    await fs.mkdir(path.join(dataDir, 'alice.json'));

    await expect(new JsonFileStore(dataDir).load('alice')).rejects.toThrow('alice.json');

    expect(await asideFiles('alice.json')).toEqual([]);
  });

  it('skips an unreadable save at boot and never reads the copy set aside', async () => {
    const store = new JsonFileStore(dataDir);
    await store.save(save('bob'));
    await fs.writeFile(path.join(dataDir, 'alice.json'), '{"username": "al');

    expect((await store.loadAll()).map(s => s.username)).toEqual(['bob']);
    expect((await store.loadAll()).map(s => s.username)).toEqual(['bob']);
    expect(await asideFiles('alice.json')).toHaveLength(1);
  });
});
