import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import {
  DEFAULT_GUILD_BANK_LIMITS, GUILD_BANK_LOG_CAP, GUILD_BANK_LOG_KEEP_MS, GUILD_BANK_MAX_STACK, GUILD_BANK_SLOTS, HexGrid, HexTile, MAX_GOLD, MAX_STACK, MIN_GUILD_LEVEL, offsetToCube,
} from '@idle-party-rpg/shared';
import type { ItemDefinition, MailboxEntry, QuestDefinition } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { GameOutcomeSink } from '../src/game/GameOutcomes.js';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { JsonSaveJournalStore, replaySaveJournal } from '../src/game/SaveJournal.js';
import type { SaveJournalEntry, SaveJournalStore } from '../src/game/SaveJournal.js';
import { GUILD_BANK_LIMIT, GUILD_BANK_LIMIT_REFUSAL } from '../src/game/social/ChatRateLimiter.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import type { GuildData } from '../src/game/social/GuildStore.js';
import { GUILD_BANK_NOT_EMPTY, GUILD_LEADER_ONLY } from '../src/game/social/GuildSystem.js';
import type { Mailboxes } from '../src/game/social/MailboxStore.js';
import { fakeWs, itemRulesContent } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

const item = (id: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name: `Test ${id}`, rarity: 'common', value: 3, ...extra });
const ITEMS: Record<string, ItemDefinition> = Object.fromEntries([
  item('gem'), item('rope'), item('hat', { equipSlot: 'head' }), item('moon_key'),
  ...Array.from({ length: GUILD_BANK_SLOTS }, (_, i) => item(`junk_${i}`)),
].map(def => [def.id, def]));
const QUESTS: Record<string, QuestDefinition> = {
  gate: { id: 'gate', name: 'Gate', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'moon_key', count: 1 }], rewards: [{ kind: 'xp', amount: 1 }] },
};

class PowerCut extends Error {}

class DiskGuildStore extends GuildStore {
  constructor(private readonly write: (guilds: readonly GuildData[]) => Promise<void>) { super(); }
  override save(guilds: readonly GuildData[] = this.getAll()): Promise<void> { return this.write(guilds); }
}

/** Files that outlive the process. `failAt` is asked before every write, by name. */
class Disk {
  guilds: GuildData[] = [];
  players = new Map<string, PlayerSaveData>();
  mailboxes: Mailboxes = new Map();
  journal: SaveJournalEntry | undefined;
  writes: string[] = [];
  failAt: (write: string, count: number) => boolean = () => false;

  private async step(name: string, apply: () => void): Promise<void> {
    this.writes.push(name);
    await Promise.resolve();
    if (this.failAt(name, this.writes.length)) throw new PowerCut(name);
    apply();
  }

  readonly journalStore: SaveJournalStore = {
    load: async () => structuredClone(this.journal),
    save: entry => this.step('journal', () => { this.journal = structuredClone(entry); }),
    clear: () => this.step('clear', () => { this.journal = undefined; }),
  };
  readonly playerStore = {
    // One file at a time, so a cut can land between two players.
    saveAll: async (all: PlayerSaveData[]) => { for (const data of all) await this.step(`player ${data.username}`, () => this.players.set(data.username, structuredClone(data))); },
    save: async (data: PlayerSaveData) => { this.players.set(data.username, structuredClone(data)); },
    load: async (name: string) => structuredClone(this.players.get(name) ?? null),
    loadAll: async () => structuredClone([...this.players.values()]),
    delete: async (name: string) => { this.players.delete(name); },
  } as GameStateStore;
  readonly mailboxStore = {
    load: async () => structuredClone(this.mailboxes),
    save: (boxes: Mailboxes) => this.step('mailboxes', () => { this.mailboxes = structuredClone(boxes); }),
  };

  guildStore(): GuildStore {
    return new DiskGuildStore(guilds => this.step('guilds', () => { this.guilds = structuredClone([...guilds]); }));
  }
}

const NAMES = ['Ada', 'Bo', 'Cy', 'Dee'];

describe('guild bank', () => {
  let disk: Disk;
  let pm: PlayerManager;
  let guildId: string;
  const session = (name: string) => pm.getSessionByUsername(name)!;
  const guild = () => pm.guilds.getGuild(guildId)!;
  const banked = (itemId: string | null) => pm.guildBanks.held(guild(), itemId);
  const deposit = (name: string, itemId: string | null, amount: unknown) => pm.moveGuildBank(name, 'deposit', guildId, itemId, amount);
  const withdraw = (name: string, itemId: string | null, amount: unknown) => pm.moveGuildBank(name, 'withdraw', guildId, itemId, amount);
  /** Every gem and coin in the game. */
  const total = () => ({
    gems: NAMES.reduce((sum, name) => sum + (pm.getSessionByUsername(name)?.getInventoryCount('gem') ?? 0), 0) + pm.guilds.getAll().reduce((sum, g) => sum + pm.guildBanks.held(g, 'gem'), 0),
    gold: NAMES.reduce((sum, name) => sum + (pm.getSessionByUsername(name)?.getGold() ?? 0), 0) + pm.guilds.getAll().reduce((sum, g) => sum + pm.guildBanks.held(g, null), 0),
  });
  const joinGuild = (name: string) => {
    pm.inviteToGuild('Ada', name);
    expect(pm.acceptGuildInvite(name, guildId)).toBeNull();
  };

  async function boot(): Promise<void> {
    const guildStore = disk.guildStore();
    await replaySaveJournal(disk.journalStore, { guilds: guildStore, players: disk.playerStore, mailboxes: disk.mailboxStore });
    for (const saved of structuredClone(disk.guilds)) guildStore.set(saved.info.id, saved);
    const grid = new HexGrid();
    grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
    const accounts = {
      findByUsername: (name: string) => (NAMES.includes(name) ? { username: name } : null),
      getAllUsernames: () => NAMES,
      updateLastActive: vi.fn().mockResolvedValue(undefined),
      setDeactivated: vi.fn().mockResolvedValue(undefined),
    } as unknown as AccountStore;
    pm = new PlayerManager(wrapGrids(grid), itemRulesContent({ items: ITEMS, quests: QUESTS }), guildStore, accounts, disk.playerStore, disk.mailboxStore, disk.journalStore);
    pm.mailboxes.restore(await disk.mailboxStore.load());
    pm.restoreFromSaveData(await disk.playerStore.loadAll());
  }

  beforeEach(async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 5, 10, 12), toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    disk = new Disk();
    await boot();
    for (const name of NAMES) {
      const player = await pm.login(fakeWs() as WebSocket, name);
      player.setClass('Knight');
      player.addToInventory('gem', 50);
      player.grantGold(1_000 - player.getGold());
    }
    const made = pm.guilds.createGuild('Ada', 'Lanterns', MIN_GUILD_LEVEL);
    if (typeof made === 'string') throw new Error(made);
    guildId = made.id;
    session('Ada').setGuildId(guildId);
    joinGuild('Bo');
    joinGuild('Cy');
    await pm.saveAll(disk.playerStore);
    disk.writes = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('moving things', () => {
    it('takes items and gold from the bags and gives them back', () => {
      const event = vi.fn();
      pm.setOutcomeSink({ event, item: vi.fn(), rewardXp: vi.fn(), skill: vi.fn() } as unknown as GameOutcomeSink);
      expect(deposit('Bo', 'gem', 20)).toBeNull();
      expect(deposit('Bo', null, 300)).toBeNull();
      expect(session('Bo').getInventoryCount('gem')).toBe(30);
      expect(session('Bo').getGold()).toBe(700);
      expect(withdraw('Ada', 'gem', 20)).toBeNull();
      expect(withdraw('Ada', null, 300)).toBeNull();
      expect(session('Ada').getInventoryCount('gem')).toBe(70);
      expect(session('Ada').getGold()).toBe(1_300);
      expect(guild().bank).toMatchObject({ gold: 0, items: [], rev: 4 });
      expect(event.mock.calls).toEqual([[['Bo'], 'gold_banked', 300], [['Ada'], 'gold_unbanked', 300]]);
    });

    it.each([
      ['more than is held', () => deposit('Bo', 'gem', 51)],
      ['an item not held', () => deposit('Bo', 'rope', 1)],
      ['an unknown item', () => deposit('Bo', 'nothing', 1)],
      ['a name from the prototype', () => deposit('Bo', 'constructor', 1)],
      ['more gold than is held', () => deposit('Bo', null, 1_001)],
      ['zero', () => deposit('Bo', 'gem', 0)],
      ['a negative amount', () => withdraw('Ada', 'gem', -5)],
      ['part of one', () => withdraw('Ada', null, 1.5)],
      ['text', () => withdraw('Ada', null, '5')],
      ['more than the bank has', () => withdraw('Ada', 'gem', 11)],
      ['gold the bank lacks', () => withdraw('Ada', null, 101)],
      ['a player outside the guild', () => withdraw('Dee', 'gem', 1)],
      ['another guild\'s id', () => pm.moveGuildBank('Ada', 'withdraw', 'g_other', 'gem', 1)],
      ['more than a rank may take', () => withdraw('Bo', 'gem', 6)],
    ])('refuses %s and moves nothing', (_what, act) => {
      deposit('Ada', 'gem', 10);
      deposit('Ada', null, 100);
      const before = { total: total(), bank: structuredClone(guild().bank), bags: NAMES.map(n => [session(n).getInventoryCount('gem'), session(n).getGold()]) };
      expect(act()).not.toBeNull();
      expect({ total: total(), bank: guild().bank, bags: NAMES.map(n => [session(n).getInventoryCount('gem'), session(n).getGold()]) }).toEqual(before);
    });

    it('keeps the items in the bank when the bags are full', () => {
      deposit('Ada', 'gem', 50);
      session('Bo').addToInventory('gem', MAX_STACK - 50);
      expect(withdraw('Bo', 'gem', 1)).toContain('no room');
      expect(banked('gem')).toBe(50);
      expect(session('Bo').getInventoryCount('gem')).toBe(MAX_STACK);
      expect(guild().bank!.taken).toBeUndefined();
    });

    it('keeps the gold in the bank when the player can carry no more', () => {
      deposit('Ada', null, 100);
      session('Bo').grantGold(MAX_GOLD);
      expect(withdraw('Bo', null, 1)).toBe('You can\'t carry that much gold.');
      expect(banked(null)).toBe(100);
    });

    it('refuses what a quest needs, and leaves worn gear on', () => {
      session('Bo').addToInventory('moon_key', 1);
      expect(deposit('Bo', 'moon_key', 1)).toMatchObject({ code: 'item_protected' });
      expect(session('Bo').getInventoryCount('moon_key')).toBe(1);
      session('Bo').addToInventory('hat', 1);
      session('Bo').handleEquipItem('hat');
      expect(session('Bo').toSaveData().character?.equipment.head).toBe('hat');
      expect(deposit('Bo', 'hat', 1)).not.toBeNull();
      expect(session('Bo').toSaveData().character?.equipment.head).toBe('hat');
    });

    it('has a fixed number of places and room for only so many of one item', () => {
      const bank = { rev: 1, gold: 0, items: Array.from({ length: GUILD_BANK_SLOTS }, (_, i) => ({ itemId: `junk_${i}`, quantity: 1 })), log: [] };
      guild().bank = bank;
      expect(deposit('Bo', 'gem', 1)).toContain('full');
      expect(session('Bo').getInventoryCount('gem')).toBe(50);
      session('Bo').addToInventory('junk_0', 5);
      expect(deposit('Bo', 'junk_0', 1)).toBeNull();
      guild().bank!.items[0].quantity = GUILD_BANK_MAX_STACK;
      expect(deposit('Bo', 'junk_0', 1)).toContain('can only hold');
      expect(session('Bo').getInventoryCount('junk_0')).toBe(4);
    });

    it('words a refusal of something no longer held for the guild window', () => {
      expect(deposit('Bo', 'gem', 51)).toBe('You no longer have 51 Test gem.');
      expect(deposit('Bo', 'rope', 1)).toBe('You no longer have 1 of that item.');
    });

    it('gives the last one to only one of two members', () => {
      deposit('Ada', 'gem', 1);
      expect([withdraw('Bo', 'gem', 1), withdraw('Cy', 'gem', 1)]).toEqual([null, 'That is no longer in the guild bank.']);
      expect(total().gems).toBe(200);
    });

    it('allows only so many moves a minute, counting the ones that went through', () => {
      for (let i = 0; i < GUILD_BANK_LIMIT.limit; i++) {
        expect(deposit('Bo', 'rope', 1)).not.toBeNull();
        expect(deposit('Bo', null, 1)).toBeNull();
      }
      expect(deposit('Bo', null, 1)).toBe(GUILD_BANK_LIMIT_REFUSAL);
    });
  });

  describe('daily limits', () => {
    beforeEach(() => {
      for (const name of ['Ada', 'Bo', 'Cy']) deposit(name, 'gem', 50);
      deposit('Ada', null, 1_000);
    });

    it('count over the day and start again the next', () => {
      expect(withdraw('Bo', 'gem', 3)).toBeNull();
      expect(withdraw('Bo', 'gem', 3)).toBe('You can take 2 more items today.');
      expect(withdraw('Bo', 'gem', 2)).toBeNull();
      expect(withdraw('Bo', 'gem', 1)).toBe('Your guild rank can\'t take more from the bank today.');
      expect(withdraw('Bo', null, 500)).toBeNull();
      expect(withdraw('Cy', 'gem', 5)).toBeNull();
      vi.setSystemTime(Date.UTC(2026, 5, 11, 0, 1));
      expect(withdraw('Bo', 'gem', 5)).toBeNull();
    });

    it('are not reset by leaving and coming back', () => {
      withdraw('Bo', 'gem', 5);
      pm.leaveGuild('Bo');
      joinGuild('Bo');
      expect(withdraw('Bo', 'gem', 1)).not.toBeNull();
    });

    it('give a recruit nothing and the leader everything', () => {
      pm.setGuildRank('Ada', 'Bo', 'recruit');
      expect(withdraw('Bo', 'gem', 1)).toBe('Your guild rank can\'t take that from the bank.');
      expect(deposit('Bo', null, 1)).toBeNull();
      expect(withdraw('Ada', 'gem', 90)).toBeNull();
    });

    it('are the leader\'s to change', () => {
      const limits = { ...DEFAULT_GUILD_BANK_LIMITS, member: { items: null, gold: 0 } };
      expect(pm.setGuildBankLimits('Bo', limits)).toBe(GUILD_LEADER_ONLY);
      expect(pm.setGuildBankLimits('Ada', { member: { items: 1, gold: 1 } })).toBe('Those bank limits can\'t be read.');
      expect(pm.setGuildBankLimits('Ada', { ...limits, member: { items: -1, gold: 0 } })).toBe('Those bank limits can\'t be read.');
      expect(pm.setGuildBankLimits('Ada', limits)).toBeNull();
      expect(withdraw('Bo', 'gem', 40)).toBeNull();
      expect(withdraw('Bo', null, 1)).not.toBeNull();
      expect(guild().log!.at(-1)).toMatchObject({ kind: 'bank_limits', actor: 'Ada' });
    });
  });

  describe('leaving', () => {
    it('keeps the last member in until the bank is empty', () => {
      deposit('Bo', 'gem', 5);
      deposit('Cy', null, 5);
      pm.leaveGuild('Bo');
      pm.kickGuildMember('Ada', 'Cy');
      expect(banked('gem')).toBe(5);
      expect(pm.leaveGuild('Ada')).toBe(GUILD_BANK_NOT_EMPTY);
      withdraw('Ada', 'gem', 5);
      expect(pm.leaveGuild('Ada')).toBe(GUILD_BANK_NOT_EMPTY);
      withdraw('Ada', null, 5);
      expect(pm.leaveGuild('Ada')).toBeNull();
      expect(pm.guilds.getAll()).toEqual([]);
      expect(total()).toEqual({ gems: 200, gold: 4_000 });
    });

    it('ends a former member\'s access at once', () => {
      deposit('Bo', 'gem', 5);
      pm.leaveGuild('Bo');
      expect(withdraw('Bo', 'gem', 1)).not.toBeNull();
      expect(typeof pm.buildGuildBank('Bo', guildId)).toBe('string');
    });

    it('refuses moves while a member is being suspended', async () => {
      deposit('Ada', 'gem', 5);
      const ban = pm.banPlayer('Bo', disk.playerStore);
      expect(deposit('Bo', 'gem', 10)).not.toBeNull();
      expect(withdraw('Bo', 'gem', 1)).not.toBeNull();
      await ban;
      expect(withdraw('Bo', 'gem', 1)).not.toBeNull();
      expect(banked('gem')).toBe(5);
      expect(disk.players.get('Bo')!.character!.inventory.gem).toBe(50);
    });
  });

  describe('a crash', () => {
    async function busyMinute(): Promise<void> {
      expect(deposit('Bo', 'gem', 40)).toBeNull();
      expect(deposit('Cy', null, 900)).toBeNull();
      expect(withdraw('Ada', 'gem', 30)).toBeNull();
      expect(withdraw('Ada', null, 450)).toBeNull();
    }

    it('at any write of a save pass neither loses nor copies anything', async () => {
      await busyMinute();
      await pm.saveAll(disk.playerStore);
      const steps = disk.writes.length;
      expect(disk.writes.slice(0, 3)).toEqual(['journal', 'mailboxes', 'guilds']);
      expect(disk.writes).toContain('clear');
      expect(disk.journal).toBeUndefined();

      for (let cut = 1; cut <= steps; cut++) {
        disk.failAt = () => false;
        await boot();
        const start = total();
        expect(start, `before cut ${cut}`).toEqual({ gems: 200, gold: 4_000 });
        if (withdraw('Ada', 'gem', 1) !== null) deposit('Bo', 'gem', session('Bo').getInventoryCount('gem'));
        deposit('Cy', null, 1);
        disk.writes = [];
        disk.failAt = (_name, count) => count >= cut;
        await pm.saveAll(disk.playerStore).catch(() => {});
        disk.failAt = () => false;
        await boot();
        expect(total(), `cut at write ${cut}`).toEqual({ gems: 200, gold: 4_000 });
      }
    });

    it('while the journal is being replayed is made good by the next start', async () => {
      await busyMinute();
      disk.failAt = name => name === 'guilds';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow('guilds');
      for (const name of ['mailboxes', 'guilds', 'player Bo', 'clear']) {
        disk.failAt = write => write === name;
        await expect(boot()).rejects.toThrow(name);
      }
      disk.failAt = () => false;
      await boot();
      expect(total()).toEqual({ gems: 200, gold: 4_000 });
      expect(banked('gem')).toBe(10);
    });

    it('after a failed pass and more moves still leaves the files agreeing', async () => {
      await busyMinute();
      disk.failAt = name => name === 'player Bo';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow();
      expect(disk.journal).toBeDefined();
      expect(deposit('Bo', 'gem', 5)).toBeNull();
      disk.failAt = name => name === 'journal';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow();
      disk.failAt = () => false;
      const memory = pm;
      await boot();
      expect(total()).toEqual({ gems: 200, gold: 4_000 });
      pm = memory;
      await pm.saveAll(disk.playerStore);
      expect(disk.journal).toBeUndefined();
      await boot();
      expect(total()).toEqual({ gems: 200, gold: 4_000 });
      expect(session('Bo').getInventoryCount('gem')).toBe(5);
    });

    it('on the pass after a failed one still has everyone who moved something in the journal', async () => {
      await busyMinute();
      disk.failAt = name => name === 'player Bo';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow();
      expect(withdraw('Ada', 'gem', 1)).toBeNull();
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow();
      disk.failAt = () => false;
      await boot();
      expect(total()).toEqual({ gems: 200, gold: 4_000 });
    });

    it('holds back the players involved when neither the journal nor the guilds can be written', async () => {
      deposit('Bo', 'gem', 40);
      disk.failAt = name => name === 'journal' || name === 'guilds';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow('guilds');
      expect(disk.players.get('Bo')!.character!.inventory.gem).toBe(50);
      expect(disk.writes).toContain('player Dee');
      disk.failAt = () => false;
      await boot();
      expect(total().gems).toBe(200);
    });

    it('that empties and closes the guild keeps what was in it', async () => {
      deposit('Ada', 'gem', 50);
      await pm.saveAll(disk.playerStore);
      pm.leaveGuild('Bo');
      pm.leaveGuild('Cy');
      withdraw('Ada', 'gem', 50);
      expect(pm.leaveGuild('Ada')).toBeNull();
      disk.failAt = name => name === 'player Ada';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow();
      disk.failAt = () => false;
      await boot();
      expect(total().gems).toBe(200);
      expect(pm.guilds.getAll()).toEqual([]);
    });

    it('after a failed pass keeps a staff gift delivered since then', async () => {
      await busyMinute();
      disk.failAt = name => name === 'guilds';
      await expect(pm.saveAll(disk.playerStore)).rejects.toThrow('guilds');
      disk.failAt = () => false;
      const gift: MailboxEntry = { id: 'gift_staff', fromUsername: 'Staff', itemId: 'gem', quantity: 2, sentAt: 1, staffGiftId: 's1' };
      await pm.deliverStaffGifts(new Map([['Dee', [gift]]]), async () => {});
      await boot();
      expect(pm.mailboxes.getMailbox('Dee')).toEqual([gift]);
      expect(total()).toEqual({ gems: 200, gold: 4_000 });
    });

    it('writes no journal when nothing has to land together', async () => {
      await pm.saveAll(disk.playerStore);
      expect(disk.writes).not.toContain('journal');
      expect(disk.writes).toContain('guilds');
    });
  });

  describe('the log', () => {
    it('adds up one day\'s moves and names who made them', () => {
      deposit('Bo', 'gem', 2);
      deposit('Bo', 'gem', 3);
      deposit('Bo', null, 10);
      withdraw('Cy', 'gem', 1);
      const reply = pm.buildGuildBank('Cy', guildId, { log: true });
      if (typeof reply === 'string') throw new Error(reply);
      expect(reply.log).toMatchObject([
        { kind: 'withdraw', actor: 'Cy', itemId: 'gem', itemName: 'Test gem', amount: 1 },
        { kind: 'deposit', actor: 'Bo', amount: 10 },
        { kind: 'deposit', actor: 'Bo', itemId: 'gem', amount: 5 },
      ]);
      expect(reply).toMatchObject({ rev: 4, gold: 10, items: [{ itemId: 'gem', quantity: 4 }], left: { items: 4, gold: 500 } });
      expect(Object.keys(reply.itemDefinitions)).toEqual(['gem']);
    });

    it('keeps withdrawals however many deposits follow, and drops old entries', () => {
      const move = (i: number) => ({ itemId: `junk_${i}`, amount: 1 });
      pm.guildBanks.deposit(guild(), 'Bo', move(0));
      pm.guildBanks.withdraw(guild(), 'Bo', move(0));
      for (let i = 0; i < GUILD_BANK_LOG_CAP + 20; i++) pm.guildBanks.deposit(guild(), `Member ${i}`, move(1));
      const kinds = guild().bank!.log.map(e => e.kind);
      expect(kinds.filter(k => k === 'deposit')).toHaveLength(GUILD_BANK_LOG_CAP);
      expect(kinds.filter(k => k === 'withdraw')).toHaveLength(1);
      vi.setSystemTime(Date.now() + GUILD_BANK_LOG_KEEP_MS + 1);
      pm.guildBanks.prune();
      expect(guild().bank!.log).toEqual([]);
    });
  });
});

describe('guild files', () => {
  let dir: string;
  let cwd: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'guild-bank-')); });
  afterEach(async () => {
    cwd?.mockRestore();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  async function storeOver(guilds: unknown): Promise<{ store: GuildStore; read: () => Promise<unknown> }> {
    cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.resetModules();
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'data'), { recursive: true });
    const file = join(dir, 'data', 'guilds.json');
    await writeFile(file, JSON.stringify(guilds));
    const { GuildStore: Fresh } = await import('../src/game/social/GuildStore.js');
    const store = new Fresh();
    await store.load();
    return { store, read: async () => JSON.parse(await readFile(file, 'utf8')) };
  }

  const OLD = {
    info: { id: 'g_old', name: 'Old Hall', leaderUsername: 'Ada', createdAt: 1, permissions: { officer: ['invite'], member: [], recruit: [] } },
    knowsWarPermission: true,
    knowsHallPermission: true,
    members: [{ username: 'Ada', joinedAt: 1, role: 'leader' }, { username: 'Bo', joinedAt: 2, role: 'member' }],
    log: [{ at: 5, kind: 'joined', actor: 'Bo' }],
  };

  it('from before the bank load and save unchanged', async () => {
    const { store, read } = await storeOver([OLD]);
    await store.save();
    expect(await read()).toEqual([OLD]);
  });

  it('keep levels and perks, and leave out only what can\'t be read', async () => {
    const good = { ...OLD, level: { xp: 70, today: { day: 9, members: [{ username: 'Bo', xp: 7 }] } }, perks: ['bank', ...Array.from({ length: 250 }, (_, i) => `gone${i}`)] };
    const { store } = await storeOver([good]);
    expect(store.get('g_old')).toEqual(good);
    cwd.mockRestore();
    const { store: damaged, read } = await storeOver([
      { ...OLD, level: { xp: -1, today: { day: 9, members: [{ username: 'Bo', xp: 7 }, { username: 5, xp: 1 }, null] } }, perks: ['bank', 5, 'bank'] },
      { ...OLD, info: { ...OLD.info, id: 'g_two' }, level: 'high', perks: 'all' },
    ]);
    expect(damaged.get('g_old')).toEqual({ ...OLD, level: { xp: 0, today: { day: 9, members: [{ username: 'Bo', xp: 7 }] } }, perks: ['bank'] });
    expect(damaged.get('g_two')).toEqual({ ...OLD, info: { ...OLD.info, id: 'g_two' } });
    await damaged.save();
    expect(await read()).toHaveLength(2);
  });

  it('keep the bank, events and progress, and leave out only what can\'t be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = {
      ...OLD,
      bank: { rev: 3, gold: 5, items: [{ itemId: 'gem', quantity: 2 }], log: [{ at: 1, kind: 'deposit', actor: 'Bo', amount: 5 }], taken: { day: 9, members: [{ username: 'Bo', items: 1, gold: 0 }] } },
      events: [{ id: 'e1', title: 'Raid', startsAt: 10, createdBy: 'Bo', replies: [{ username: 'Bo', answer: 'going' }], reminded: true }],
      progress: { kills: 4, bosses: 1, clears: 1, dungeons: ['cave'] },
      achievements: [{ id: 'clears_1', at: 7 }],
    };
    const { store } = await storeOver([good]);
    expect(store.get('g_old')).toEqual(good);
    expect(error).not.toHaveBeenCalled();

    const bad = structuredClone(good) as { bank: { items: unknown[] }; events: unknown[] };
    bad.bank.items.push({ itemId: 'rope', quantity: -1 });
    bad.events.push({ id: 'e2' });
    const again = await storeOver([bad]);
    expect(again.store.get('g_old')).toEqual(good);
    expect(error).toHaveBeenCalled();
  });

  it('sets a damaged journal aside and goes on without it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = join(dir, 'journal.json');
    await writeFile(file, '{"guilds": [');
    const journal = new JsonSaveJournalStore(file);
    expect(await journal.load()).toBeUndefined();
    expect((await readdir(dir)).some(name => name !== 'journal.json')).toBe(true);
    const entry = { guilds: [], players: [], mailboxes: [] };
    await journal.save(entry);
    expect(await journal.load()).toEqual(entry);
    await journal.clear();
    await journal.clear();
    expect(await journal.load()).toBeUndefined();
  });
});
