import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { HexGrid, HexTile, MIN_GUILD_LEVEL, offsetToCube, resolveItemVariant } from '@idle-party-rpg/shared';
import type { ClassName, Commission, ItemDefinition, RecipeDefinition, TradeState } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { replaySaveJournal } from '../src/game/SaveJournal.js';
import type { SaveJournalEntry, SaveJournalStore } from '../src/game/SaveJournal.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import type { GuildData } from '../src/game/social/GuildStore.js';
import type { Mailboxes } from '../src/game/social/MailboxStore.js';
import { fakeWs, itemRulesContent } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

const ITEMS: Record<string, ItemDefinition> = {
  vest: { id: 'vest', name: 'Vest', rarity: 'common', equipSlot: 'chest', material: 'leather', damageReductionMin: 1, damageReductionMax: 5 },
  pelt: { id: 'pelt', name: 'Pelt', rarity: 'common' },
  brew: { id: 'brew', name: 'Brew', rarity: 'common', consumable: true, elixir: { durationMinutes: 30, bonuses: { flatHp: 10 } } },
};
const RECIPES: Record<string, RecipeDefinition> = {
  rivet: {
    id: 'rivet', name: 'Rivet +1', durationSeconds: 10, ingredients: [{ itemId: 'pelt', quantity: 2 }],
    enhance: { action: 'upgrade', materials: ['leather'], toLevel: 1 },
  },
};
const CLASSES: Record<string, ClassName> = { ann: 'Bard', kit: 'Knight', cy: 'Mage' };
const NAMES = Object.keys(CLASSES);
const START_GOLD = 100;

class PowerCut extends Error {}

/** Files that outlive the process. Every write may be the last one. */
class Disk {
  guilds: GuildData[] = [];
  players = new Map<string, PlayerSaveData>();
  mailboxes: Mailboxes = new Map();
  trades: TradeState[] = [];
  commissions: Commission[] = [];
  journal: SaveJournalEntry | undefined;
  writes: string[] = [];
  failAt: (write: string, count: number) => boolean = () => false;
  /** Awaited before each write. */
  hold: Promise<void> = Promise.resolve();

  private async step(name: string, apply: () => void): Promise<void> {
    this.writes.push(name);
    await this.hold;
    if (this.failAt(name, this.writes.length)) throw new PowerCut(name);
    apply();
  }

  readonly journalStore: SaveJournalStore = {
    load: async () => structuredClone(this.journal),
    save: entry => this.step('journal', () => { this.journal = structuredClone(entry); }),
    clear: () => this.step('clear', () => { this.journal = undefined; }),
  };
  readonly playerStore = {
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
  readonly tradeStore = { save: (trades: TradeState[]) => this.step('trades', () => { this.trades = structuredClone(trades); }) };
  readonly commissionStore = { save: (all: Commission[]) => this.step('commissions', () => { this.commissions = structuredClone(all); }) };

  guildStore(): GuildStore {
    const store = new GuildStore();
    store.save = (guilds = store.getAll()) => this.step('guilds', () => { this.guilds = structuredClone([...guilds]); });
    return store;
  }
}

let disk: Disk;
let pm: PlayerManager;
let suspended: Set<string>;

const session = (name: string) => pm.getSessionByUsername(name)!;
const bags = (name: string) => session(name).getInventory();
const box = (name: string) => pm.mailboxes.getMailbox(name);
const jobs = (name: string) => session(name).toSaveData().craftQueue?.jobs ?? [];

async function boot(): Promise<void> {
  const guildStore = disk.guildStore();
  await replaySaveJournal(disk.journalStore, {
    guilds: guildStore, players: disk.playerStore, mailboxes: disk.mailboxStore, trades: disk.tradeStore, commissions: disk.commissionStore,
  });
  for (const saved of structuredClone(disk.guilds)) guildStore.set(saved.info.id, saved);
  const grid = new HexGrid();
  grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
  const accounts = {
    findByUsername: (name: string) => (NAMES.includes(name) ? { username: name, deactivated: suspended.has(name) } : null),
    getAllUsernames: () => NAMES,
    updateLastActive: vi.fn().mockResolvedValue(undefined),
  } as unknown as AccountStore;
  const getItem = (id: string) => ITEMS[id] ?? resolveItemVariant(id, x => ITEMS[x]);
  const content = Object.assign(itemRulesContent({ items: ITEMS, recipes: RECIPES }), {
    getItem,
    itemTable: () => new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? getItem(key) : undefined) }),
  });
  pm = new PlayerManager(
    wrapGrids(grid), content, guildStore, accounts, disk.playerStore, disk.mailboxStore, disk.journalStore, disk.tradeStore, disk.commissionStore,
  );
  pm.mailboxes.restore(await disk.mailboxStore.load());
  const dropped = pm.trades.restoreFromSaveData(structuredClone(disk.trades));
  pm.commissions.restore(disk.commissions);
  pm.restoreFromSaveData(await disk.playerStore.loadAll());
  pm.returnDroppedTradeGold(dropped);
  pm.reconcileCommissions();
}

const login = (name: string) => pm.login(fakeWs() as WebSocket, name);

async function start(): Promise<void> {
  disk = new Disk();
  suspended = new Set();
  await boot();
  for (const name of NAMES) {
    const player = await login(name);
    player.setClass(CLASSES[name]);
    player.grantGold(START_GOLD - player.getGold(), 'gold_gifts');
  }
  session('ann').addToInventory('vest', 1);
  session('ann').addToInventory('pelt', 2);
  befriend('ann', 'kit');
  await pm.saveAll(disk.playerStore);
}

function befriend(a: string, b: string): void {
  pm.friends.sendRequest(a, b);
  pm.friends.acceptRequest(b, a);
  for (const name of [a, b]) session(name).setFriends(pm.friends.getFriends(name));
}

function ask(): string {
  expect(pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 5)).toBeNull();
  return pm.commissions.all()[0].id;
}

function askAndAccept(): string {
  const id = ask();
  expect(pm.respondCommission('kit', id, true)).toBeNull();
  return id;
}

async function suspend(name: string): Promise<void> {
  suspended.add(name);
  await pm.banPlayer(name);
}

async function reinstate(name: string): Promise<void> {
  suspended.delete(name);
  await login(name);
}

/** Starts the suspension and runs `act` while the first save pass is still writing. */
async function whileSuspending(name: string, act: () => void): Promise<void> {
  let release = () => {};
  disk.hold = new Promise(resolve => { release = resolve; });
  disk.writes = [];
  const done = suspend(name);
  await vi.waitFor(() => expect(disk.writes.length).toBeGreaterThan(0));
  act();
  release();
  await done;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 10, 12), toFake: ['Date'] });
  for (const level of ['error', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await start();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('suspending a player with commissions', () => {
  it('gives the owner everything back at once, and only once', async () => {
    askAndAccept();
    await suspend('kit');
    const home = () => {
      expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
      expect(session('ann').getGold()).toBe(START_GOLD);
      expect(pm.commissions.all()).toEqual([]);
    };
    home();
    expect(disk.commissions).toEqual([]);

    await boot();
    home();
    await reinstate('kit');
    expect(jobs('kit')).toEqual([]);
    pm.tickAllCrafting(Date.now() + 60_000);
    home();
  });

  it('keeps the crafter\'s own work', async () => {
    session('kit').addToInventory('vest', 1);
    session('kit').addToInventory('pelt', 2);
    askAndAccept();
    expect(session('kit').handleCraftQueue('rivet', Date.now(), { targetKey: 'vest' })).toEqual({ ok: true });
    await suspend('kit');
    await reinstate('kit');
    expect(jobs('kit')).toEqual([{ recipeId: 'rivet', targetKey: 'vest' }]);
  });

  it('drops a job at login whose commission has already gone back', async () => {
    askAndAccept();
    await pm.saveAll(disk.playerStore);
    const old = structuredClone(disk.players.get('kit')!);
    expect(old.craftQueue?.jobs).toHaveLength(1);
    suspended.add('kit');
    await boot();
    await pm.saveAll(disk.playerStore);
    expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
    disk.players.set('kit', old);

    await reinstate('kit');
    expect(jobs('kit')).toEqual([]);
    pm.tickAllCrafting(Date.now() + 60_000);
    expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
    expect(box('ann')).toEqual([]);
  });

  it.each([['still open', false], ['returned earlier', true]])('takes the job out of an older save at the next start, commission %s', async (_what, returned) => {
    askAndAccept();
    await pm.saveAll(disk.playerStore);
    suspended.add('kit');
    if (returned) {
      const old = structuredClone(disk.players.get('kit')!);
      await boot();
      await pm.saveAll(disk.playerStore);
      disk.players.set('kit', old);
    }
    await boot();
    await pm.saveAll(disk.playerStore);
    expect(disk.players.get('kit')?.craftQueue?.jobs).toEqual([]);

    suspended.delete('kit');
    await boot();
    pm.tickAllCrafting(Date.now() + 60_000);
    expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
    expect(box('ann')).toEqual([]);
  });

  it('gives back what was taken when the recipe asks for less by then', async () => {
    askAndAccept();
    const { rivet } = RECIPES;
    RECIPES.rivet = { ...rivet, ingredients: [] };
    try {
      await suspend('kit');
    } finally {
      RECIPES.rivet = rivet;
    }
    expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
  });

  it('sends what comes back during the owner\'s last save to their mailbox', async () => {
    askAndAccept();
    await whileSuspending('ann', () => { expect(session('kit').handleCraftCancel(0)).toBe(true); });
    expect(box('ann').flatMap(e => (e.itemId ? [[e.itemId, e.quantity]] : []))).toEqual([['pelt', 2], ['vest', 1]]);
    await reinstate('ann');
    expect(bags('ann')).toEqual({});
  });

  it('takes no request from or to a player whose last save is being taken', async () => {
    await whileSuspending('ann', () => {
      expect(pm.requestCommission('ann', 'kit', 'rivet', { targetKey: 'vest' }, 5)).not.toBeNull();
    });
    expect(pm.commissions.all()).toEqual([]);
    await reinstate('ann');
    expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
    expect(session('ann').getGold()).toBe(START_GOLD);
  });

  it('lets nobody take on work while their last save is being taken', async () => {
    const id = ask();
    await whileSuspending('kit', () => { expect(pm.respondCommission('kit', id, true)).toBe('That request is no longer open.'); });
    expect(pm.commissions.get(id)?.acceptedAt).toBeUndefined();
    expect(pm.withdrawCommission('ann', id)).toBeNull();
    expect(bags('ann')).toEqual({ vest: 1, pelt: 2 });
  });
});

describe('a crash at any write after a commission moved', () => {
  /** Every vest, pelt and coin: bags, purses, mailboxes, commissions, and jobs whose commission isn't on record. */
  const total = () => {
    const held = { vest: 0, pelt: 0, gold: 0 };
    const add = (itemId: string | undefined, quantity = 1) => { if (itemId === 'vest' || itemId === 'pelt') held[itemId] += quantity; };
    for (const name of NAMES) {
      for (const entry of box(name)) { add(entry.itemId, entry.quantity); held.gold += entry.gold ?? 0; }
      const player = pm.getSessionByUsername(name);
      if (!player) continue;
      held.gold += player.getGold();
      for (const [itemId, quantity] of Object.entries(player.getInventory())) add(itemId, quantity);
      for (const job of jobs(name)) if (job.commission && !pm.commissions.get(job.commission.id)) { add(job.targetKey); add('pelt', 2); }
    }
    for (const { escrow, tipGold } of pm.commissions.all()) { for (const item of escrow) add(item.itemId, item.quantity); held.gold += tipGold; }
    return held;
  };

  const CASES: [string, () => void, () => void][] = [
    ['a request', () => {}, () => { ask(); }],
    ['an accepted request', () => { ask(); }, () => { pm.respondCommission('kit', pm.commissions.all()[0].id, true); }],
    ['a request sent and accepted between two saves', () => {}, () => { askAndAccept(); }],
    ['a declined request', () => { ask(); }, () => { pm.respondCommission('kit', pm.commissions.all()[0].id, false); }],
    ['a withdrawn request', () => { ask(); }, () => { pm.withdrawCommission('ann', pm.commissions.all()[0].id); }],
    ['a cancelled job', () => { askAndAccept(); }, () => { session('kit').handleCraftCancel(0); }],
  ];

  it.each(CASES)('%s neither loses nor copies anything', async (_what, prepare, act) => {
    const all = { vest: 1, pelt: 2, gold: START_GOLD * NAMES.length };
    for (let cutAt = 1; ; cutAt++) {
      await start();
      prepare();
      await pm.saveAll(disk.playerStore);
      act();
      expect(total()).toEqual(all);
      disk.writes = [];
      disk.failAt = (_name, count) => count >= cutAt;
      await pm.saveAll(disk.playerStore).catch(() => {});
      const finished = disk.writes.length < cutAt;
      disk.failAt = () => false;
      await boot();
      expect(total(), `cut at write ${cutAt}: ${disk.writes.join(', ')}`).toEqual(all);
      if (finished) break;
    }
  });
});

describe('friends and guild of a suspended player', () => {
  it('are friends again when they come back', async () => {
    await suspend('kit');
    expect(pm.friends.getFriends('ann')).toEqual(['kit']);
    await reinstate('kit');
    expect(pm.areMutualFriends('ann', 'kit')).toBe(true);
  });

  it.each([['at once', false], ['after a restart', true]])('stay removed by someone who removed them meanwhile, back %s', async (_when, restart) => {
    await suspend('kit');
    pm.friends.removeFriend('ann', 'kit');
    session('ann').setFriends(pm.friends.getFriends('ann'));
    await pm.saveAll(disk.playerStore);
    if (restart) {
      suspended.delete('kit');
      await boot();
    } else {
      await reinstate('kit');
    }
    expect(pm.friends.getFriends('ann')).toEqual([]);
    expect(pm.friends.getFriends('kit')).toEqual([]);
    expect(session('kit').getFriends()).toEqual([]);
    expect(pm.friends.sendRequest('kit', 'ann')).toBe('created');
  });

  it('stay removed when both were suspended', async () => {
    await suspend('kit');
    pm.friends.removeFriend('ann', 'kit');
    session('ann').setFriends(pm.friends.getFriends('ann'));
    await suspend('ann');
    await reinstate('kit');
    await reinstate('ann');
    expect(pm.friends.getFriends('kit')).toEqual([]);
    expect(session('kit').getFriends()).toEqual([]);
  });

  it('no longer name a guild that removed them', async () => {
    const made = pm.guilds.createGuild('ann', 'Lanterns', MIN_GUILD_LEVEL);
    if (typeof made === 'string') throw new Error(made);
    session('ann').setGuildId(made.id);
    for (const name of ['kit', 'cy']) {
      pm.inviteToGuild('ann', name);
      expect(pm.acceptGuildInvite(name, made.id)).toBeNull();
    }
    await suspend('kit');
    await suspend('cy');
    expect(pm.kickGuildMember('ann', 'kit')).toBeNull();
    await reinstate('kit');
    await reinstate('cy');
    expect(session('kit').getGuildId()).toBeNull();
    expect(session('cy').getGuildId()).toBe(made.id);
  });
});

describe('a master reset', () => {
  let guildId: string;

  async function prepare(): Promise<void> {
    await start();
    const made = pm.guilds.createGuild('ann', 'Lanterns', MIN_GUILD_LEVEL);
    if (typeof made === 'string') throw new Error(made);
    guildId = made.id;
    session('ann').setGuildId(guildId);
    const kit = session('kit');
    kit.addToInventory('brew', 1);
    kit.addToInventory('vest', 1);
    kit.addToInventory('pelt', 7);
    expect(kit.handleDrinkElixir('brew')).toBeNull();
    expect(kit.handleCraftQueue('rivet', Date.now(), { targetKey: 'vest' })).toEqual({ ok: true });
    askAndAccept();
    session('ann').addToInventory('vest', 1);
    session('ann').addToInventory('pelt', 2);
    ask();
    expect(pm.sendGift('kit', 'cy', 'pelt', 1, 10)).toBeNull();
    expect(pm.moveGuildBank('ann', 'deposit', guildId, null, 20)).toBeNull();
    session('ann').addToInventory('pelt', 3);
    expect(pm.moveGuildBank('ann', 'deposit', guildId, 'pelt', 3)).toBeNull();
    expect(pm.proposeTrade('cy', 'kit', [], 30)).toBeNull();
    pm.mailboxes.mergeEntries('cy', [{ id: 'staff_1', fromUsername: 'Staff', gold: 7, sentAt: 1, staffGiftId: 'gift_a' }]);
    await pm.saveAll(disk.playerStore);
  }

  const bank = () => pm.guilds.getGuild(guildId)!.bank!;
  const world = () => ({
    gold: NAMES.map(name => session(name).getGold()),
    bags: NAMES.map(bags),
    jobs: NAMES.map(name => jobs(name).length),
    elixir: session('kit').toSaveData().activeElixir !== undefined,
    mail: NAMES.map(name => box(name).map(entry => entry.id)),
    bank: { gold: bank().gold, items: bank().items },
    trades: pm.trades.getAllTrades().length,
    commissions: pm.commissions.all().length,
  });
  const EMPTY = {
    gold: [0, 0, 0], bags: [{}, {}, {}], jobs: [0, 0, 0], elixir: false, mail: [[], [], ['staff_1']],
    bank: { gold: 0, items: [] }, trades: 0, commissions: 0,
  };

  it('empties everything players hold anywhere, and keeps the bank and staff gifts', async () => {
    await prepare();
    expect(world()).toMatchObject({ jobs: [0, 2, 0], elixir: true, bank: { gold: 20 }, trades: 1, commissions: 2 });
    session('kit').grantXp(5);
    expect(session('kit').toSaveData().weekStats).toBeDefined();
    const { rev } = bank();
    pm.masterReset();
    expect(world()).toEqual(EMPTY);
    expect(session('kit').toSaveData().weekStats).toBeUndefined();
    expect(bank().rev).toBeGreaterThan(rev);
    expect(session('ann').getGuildId()).toBe(guildId);

    pm.tickAllCrafting(Date.now() + 60_000);
    expect(world()).toEqual(EMPTY);
    expect(pm.acceptGift('cy', 'staff_1')).toBeNull();
    expect(session('cy').getGold()).toBe(7);
  });

  it('is there whole or not at all after a crash at any write', async () => {
    let whole = 0;
    for (let cutAt = 1; ; cutAt++) {
      await prepare();
      const before = world();
      pm.masterReset();
      disk.writes = [];
      disk.failAt = (_name, count) => count >= cutAt;
      await pm.saveAll(disk.playerStore).catch(() => {});
      const finished = disk.writes.length < cutAt;
      disk.failAt = () => false;
      await boot();
      const after = world();
      if (after.gold.every(gold => gold === 0)) whole++;
      expect(after, `cut at write ${cutAt}: ${disk.writes.join(', ')}`).toEqual(after.gold.every(gold => gold === 0) ? EMPTY : before);
      if (finished) break;
    }
    expect(whole).toBeGreaterThan(5);
  });
});
