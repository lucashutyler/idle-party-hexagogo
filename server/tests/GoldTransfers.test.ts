import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { GIFT_EXPIRY_MS, HexGrid, HexTile, MAX_GOLD, MAX_GOLD_GIFTS_WAITING, MAX_STACK, offsetToCube } from '@idle-party-rpg/shared';
import type { ItemDefinition, TradeState } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { GameOutcomeSink } from '../src/game/GameOutcomes.js';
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
  gem: { id: 'gem', name: 'Test Gem', rarity: 'common', value: 3 },
  rope: { id: 'rope', name: 'Test Rope', rarity: 'common', value: 3 },
};
const NAMES = ['Ada', 'Bo', 'Cy'];
const START_GOLD = 1_000;
const MINUTE = 60_000;

class PowerCut extends Error {}

/** Files that outlive the process. Every write may be the last one. */
class Disk {
  guilds: GuildData[] = [];
  players = new Map<string, PlayerSaveData>();
  mailboxes: Mailboxes = new Map();
  trades: TradeState[] = [];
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

  guildStore(): GuildStore {
    const store = new GuildStore();
    store.save = (guilds = store.getAll()) => this.step('guilds', () => { this.guilds = structuredClone([...guilds]); });
    return store;
  }
}

describe('gold and items between players', () => {
  let disk: Disk;
  let pm: PlayerManager;
  let accounts: Map<string, { username: string; deactivated?: boolean }>;
  const session = (name: string) => pm.getSessionByUsername(name)!;
  const gold = (name: string) => session(name).getGold();
  const gems = (name: string) => session(name).getInventoryCount('gem');
  const box = (name: string) => pm.mailboxes.getMailbox(name);
  const sides = (trade: TradeState) => (trade.target ? [trade.initiator, trade.target] : [trade.initiator]);
  /** Every coin and gem the game knows of. Items stay in the bags until a trade is done. */
  const total = () => ({
    gold: NAMES.reduce((sum, n) => sum + (pm.getSessionByUsername(n)?.getGold() ?? 0) + box(n).reduce((s, e) => s + (e.gold ?? 0), 0), 0)
      + pm.trades.getAllTrades().flatMap(sides).reduce((sum, side) => sum + (side.gold ?? 0), 0),
    gems: NAMES.reduce((sum, n) => sum + (pm.getSessionByUsername(n)?.getInventoryCount('gem') ?? 0)
      + box(n).reduce((s, e) => s + (e.itemId === 'gem' ? e.quantity ?? 0 : 0), 0), 0),
  });
  const ALL = { gold: START_GOLD * NAMES.length, gems: 30 };
  const gem = (quantity = 1) => [{ itemId: 'gem', quantity }];
  const tradeOf = (name: string) => pm.trades.getPlayerTrades(name)[0];
  const confirm = (name: string, trade = tradeOf(name), over: { nonce?: string; seen?: unknown } = {}) => {
    const [mine, theirs] = trade.initiator.username === name ? [trade.initiator, trade.target!] : [trade.target!, trade.initiator];
    const seen = 'seen' in over ? over.seen : { give: mine.gold ?? 0, get: theirs.gold ?? 0 };
    return pm.confirmTrade(name, trade.id, over.nonce ?? trade.nonce, seen);
  };
  /** Ada gives 300 gold, Bo gives 2 gems and 50 gold. Ada confirms next. */
  const bothOffer = (): TradeState => {
    expect(pm.proposeTrade('Ada', 'Bo', [], 300)).toBeNull();
    expect(pm.counterTrade('Bo', tradeOf('Bo').id, gem(2), 50)).toBeNull();
    return tradeOf('Ada');
  };

  async function boot(): Promise<void> {
    const guildStore = disk.guildStore();
    await replaySaveJournal(disk.journalStore, { guilds: guildStore, players: disk.playerStore, mailboxes: disk.mailboxStore, trades: disk.tradeStore });
    const grid = new HexGrid();
    grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
    const accountStore = {
      findByUsername: (name: string) => [...accounts.values()].find(a => a.username.toLowerCase() === name.toLowerCase()) ?? null,
      getAllUsernames: () => [...accounts.keys()],
      updateLastActive: vi.fn().mockResolvedValue(undefined),
      setDeactivated: vi.fn().mockResolvedValue(undefined),
    } as unknown as AccountStore;
    pm = new PlayerManager(
      wrapGrids(grid), itemRulesContent({ items: ITEMS, quests: {} }), guildStore, accountStore,
      disk.playerStore, disk.mailboxStore, disk.journalStore, disk.tradeStore,
    );
    pm.mailboxes.restore(await disk.mailboxStore.load());
    const dropped = pm.trades.restoreFromSaveData(structuredClone(disk.trades));
    pm.restoreFromSaveData(await disk.playerStore.loadAll());
    pm.returnDroppedTradeGold(dropped);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 5, 10, 12), toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    accounts = new Map(NAMES.map(username => [username, { username }]));
    disk = new Disk();
    await boot();
    for (const name of NAMES) {
      const player = await pm.login(fakeWs() as WebSocket, name);
      player.setClass('Knight');
      player.addToInventory('gem', 10);
      player.grantGold(START_GOLD - player.getGold());
    }
    await pm.saveAll(disk.playerStore);
    disk.writes = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('trades', () => {
    it('holds the gold from the offer on and swaps both sides once', () => {
      const event = vi.fn();
      pm.setOutcomeSink({ event, item: vi.fn(), rewardXp: vi.fn(), skill: vi.fn() } as unknown as GameOutcomeSink);
      const trade = bothOffer();
      expect([gold('Ada'), gold('Bo')]).toEqual([700, 950]);
      expect(total()).toEqual(ALL);
      expect(confirm('Ada')).toBeNull();
      expect([gold('Ada'), gold('Bo'), gems('Ada'), gems('Bo')]).toEqual([750, 1_250, 12, 8]);
      expect(confirm('Ada', trade)).toEqual({ type: 'error', message: 'Trade not found' });
      expect(total()).toEqual(ALL);
      expect(event.mock.calls.map(([, name, amount]) => [name, amount])).toEqual([
        ['gold_trades_offered', 300], ['gold_trades_offered', 50], ['gold_trades_earned', 50], ['gold_trades_earned', 300],
      ]);
    });

    it('moves only the difference when an offer changes, either way', () => {
      bothOffer();
      expect(pm.counterTrade('Ada', tradeOf('Ada').id, gem(), 1_000)).toBeNull();
      expect(gold('Ada')).toBe(0);
      expect(pm.counterTrade('Ada', tradeOf('Ada').id, [], 100)).toBeNull();
      expect(gold('Ada')).toBe(900);
      expect(pm.counterTrade('Ada', tradeOf('Ada').id, gem(), 0)).toBeNull();
      expect(gold('Ada')).toBe(1_000);
      expect(total()).toEqual(ALL);
    });

    it.each([
      ['more gold than is held', () => pm.proposeTrade('Ada', 'Bo', gem(), 1_001)],
      ['half a coin', () => pm.proposeTrade('Ada', 'Bo', gem(), 1.5)],
      ['a negative amount', () => pm.proposeTrade('Ada', 'Bo', gem(), -5)],
      ['text', () => pm.proposeTrade('Ada', 'Bo', gem(), '5')],
      ['nothing at all', () => pm.proposeTrade('Ada', 'Bo', [], 0)],
      ['items not held', () => pm.proposeTrade('Ada', 'Bo', gem(11), 5)],
      ['themselves', () => pm.proposeTrade('Ada', 'Ada', gem(), 5)],
      ['an unknown player', () => pm.proposeTrade('Ada', 'Zed', gem(), 5)],
      ['a suspended player', () => { accounts.get('Bo')!.deactivated = true; return pm.proposeTrade('Ada', 'Bo', gem(), 5); }],
      ['a player who blocked them', () => { session('Bo').blockUser('Ada', 'all'); return pm.proposeTrade('Ada', 'Bo', gem(), 5); }],
    ])('refuses an offer of %s and takes nothing', (_what, act) => {
      expect(act()).toMatchObject({ type: 'error' });
      expect(pm.trades.getAllTrades()).toEqual([]);
      expect(total()).toEqual(ALL);
      expect(gold('Ada')).toBe(START_GOLD);
    });

    it.each([
      ['more than is held and already set aside', () => pm.counterTrade('Ada', tradeOf('Ada').id, gem(), 1_001)],
      ['items not held', () => pm.counterTrade('Bo', tradeOf('Bo').id, gem(11), 5)],
      ['a trade between others', () => pm.counterTrade('Cy', tradeOf('Bo').id, gem(), 5)],
      ['an empty offer', () => pm.counterTrade('Bo', tradeOf('Bo').id, [], 0)],
      ['a page that does not know of gold', () => pm.counterTrade('Bo', tradeOf('Bo').id, gem())],
    ])('refuses a counter offer with %s and changes nothing', (_what, act) => {
      bothOffer();
      const before = structuredClone(tradeOf('Ada'));
      expect(act()).toMatchObject({ type: 'error' });
      expect(tradeOf('Ada')).toEqual(before);
      expect([gold('Ada'), gold('Bo')]).toEqual([700, 950]);
    });

    it.each([
      ['says nothing about gold', undefined],
      ['shows none', { give: 0, get: 0 }],
      ['shows another amount', { give: 300, get: 51 }],
      ['has the sides the wrong way round', { give: 50, get: 300 }],
    ])('keeps a trade with gold when the page %s', (_what, seen) => {
      bothOffer();
      expect(confirm('Ada', undefined, { seen })).toMatchObject({ type: 'error' });
      expect(pm.trades.getAllTrades()).toHaveLength(1);
      expect([gold('Ada'), gold('Bo'), gems('Ada')]).toEqual([700, 950, 10]);
      expect(confirm('Ada')).toBeNull();
    });

    it('tells a stranger nothing about the gold in a trade', () => {
      const { id, nonce } = bothOffer();
      expect(pm.confirmTrade('Cy', id, nonce)).toMatchObject({ message: 'Trade not found' });
      expect(pm.counterTrade('Cy', id, gem())).toMatchObject({ message: 'Trade not found' });
    });

    it('still takes a confirm from an older page when no gold is involved', () => {
      pm.proposeTrade('Ada', 'Bo', gem(1));
      expect(pm.counterTrade('Bo', tradeOf('Bo').id, gem(3))).toBeNull();
      expect(confirm('Ada', undefined, { seen: undefined })).toBeNull();
      expect([gems('Ada'), gems('Bo')]).toEqual([12, 8]);
    });

    it('refuses a stale confirm and one from the player who offered last', () => {
      const trade = bothOffer();
      expect(confirm('Ada', undefined, { nonce: 'old' })).toMatchObject({ code: 'trade_nonce_mismatch' });
      expect(confirm('Bo')).toMatchObject({ type: 'error' });
      expect(tradeOf('Ada')).toBe(trade);
      expect(total()).toEqual(ALL);
    });

    it('gives both sides back on a cancel, once', () => {
      const { id } = bothOffer();
      pm.cancelTrade('Cy', id);
      expect(pm.trades.getAllTrades()).toHaveLength(1);
      pm.cancelTrade('Bo', id);
      pm.cancelTrade('Bo', id);
      pm.cancelTrade('Ada', id);
      expect([gold('Ada'), gold('Bo')]).toEqual([START_GOLD, START_GOLD]);
      expect(total()).toEqual(ALL);
    });

    it('keeps the trade while the other purse is too full, and tells whose it is', () => {
      bothOffer();
      session('Bo').grantGold(MAX_GOLD);
      expect(confirm('Ada')).toMatchObject({ message: expect.stringMatching(/They can't carry/) });
      expect(pm.trades.getAllTrades()).toHaveLength(1);
      expect(gold('Bo')).toBe(MAX_GOLD);
      expect(gold('Ada')).toBe(700);
      session('Bo').deductGold(300);
      expect(confirm('Ada')).toBeNull();
      expect(gold('Bo')).toBe(MAX_GOLD);
    });

    it('sends what no longer fits in the purse to the mailbox on a cancel', () => {
      const { id } = bothOffer();
      session('Ada').grantGold(MAX_GOLD - 700 - 100);
      pm.cancelTrade('Ada', id);
      expect(gold('Ada')).toBe(MAX_GOLD);
      expect(box('Ada')).toMatchObject([{ gold: 200, returned: true }]);
      expect(box('Ada')[0].expiresAt).toBeUndefined();
    });

    it.each(['taken', 'thrown away'])('counts mailed gold as what it was when %s', what => {
      const events: [string, number | undefined][] = [];
      pm.setOutcomeSink({ event: (_who: string[], id: string, n?: number) => events.push([id, n]) } as unknown as GameOutcomeSink);
      const { id } = bothOffer();
      session('Ada').grantGold(MAX_GOLD - 700 - 100);
      pm.cancelTrade('Ada', id);
      session('Ada').deductGold(500);
      events.length = 0;
      if (what === 'taken') expect(pm.acceptGift('Ada', box('Ada')[0].id)).toBeNull();
      else expect(pm.denyGift('Ada', box('Ada')[0].id, true)).toBeNull();
      expect(box('Ada')).toEqual([]);
      expect(events).toEqual([[what === 'taken' ? 'gold_trades_returned' : 'gold_discarded', 200]]);
    });

    it('keeps the trade while a bag is full', () => {
      bothOffer();
      session('Ada').addToInventory('gem', MAX_STACK - gems('Ada'));
      expect(confirm('Ada')).toMatchObject({ message: expect.stringMatching(/Your inventory is full/) });
      expect(pm.trades.getAllTrades()).toHaveLength(1);
      expect([gold('Ada'), gold('Bo')]).toEqual([700, 950]);
    });

    it('moves nothing when the items were gone by the confirm, and a cancel still gives the gold back', () => {
      const { id } = bothOffer();
      session('Bo').removeFromInventory('gem', 10);
      expect(confirm('Ada')).toMatchObject({ type: 'error' });
      expect([gold('Ada'), gold('Bo'), gems('Ada')]).toEqual([700, 950, 10]);
      pm.cancelTrade('Ada', id);
      expect(pm.trades.getAllTrades()).toEqual([]);
      expect([gold('Ada'), gold('Bo')]).toEqual([START_GOLD, START_GOLD]);
    });

    it('gives both sides back when one is suspended, and takes nothing more from them', async () => {
      bothOffer();
      const banned = pm.banPlayer('Bo', disk.playerStore);
      expect(gold('Ada')).toBe(START_GOLD);
      expect(pm.proposeTrade('Ada', 'Bo', gem(), 5)).toMatchObject({ type: 'error' });
      expect(pm.sendGift('Bo', 'Ada', null, 0, 5)).not.toBeNull();
      await banned;
      expect(disk.players.get('Bo')!.character!.gold).toBe(START_GOLD);
      expect(pm.trades.getAllTrades()).toEqual([]);
    });

    it('follows a player to a new name', () => {
      bothOffer();
      accounts.set('Bea', { username: 'Bea' });
      pm.trades.rename('Bo', 'Bea');
      expect(tradeOf('Bea').target!.username).toBe('Bea');
      expect(tradeOf('Bea').lastUpdatedBy).toBe('Bea');
      expect(pm.trades.getPlayerTrades('Bo')).toEqual([]);
    });
  });

  it('writes gold on its way through the journal first when somebody is renamed', async () => {
    pm.proposeTrade('Ada', 'Bo', [], 300);
    disk.writes = [];
    pm.renamePlayer('Cy', 'Cyd');
    await vi.waitFor(() => expect(disk.writes).toContain('clear'));
    expect(disk.writes[0]).toBe('journal');
    expect(disk.players.get('Ada')!.character!.gold).toBe(START_GOLD - 300);
    expect([...disk.players.keys()].sort()).toEqual(NAMES.map(name => (name === 'Cy' ? 'Cyd' : name)).sort());
  });

  describe('gifts', () => {
    it('carries gold alone, and pays it out once', () => {
      const event = vi.fn();
      pm.setOutcomeSink({ event, item: vi.fn(), rewardXp: vi.fn(), skill: vi.fn() } as unknown as GameOutcomeSink);
      expect(pm.sendGift('Ada', 'Bo', null, 0, 250)).toBeNull();
      const [entry] = box('Bo');
      expect(entry).toMatchObject({ gold: 250, fromUsername: 'Ada', expiresAt: Date.now() + GIFT_EXPIRY_MS });
      expect(entry.itemId).toBeUndefined();
      expect(pm.acceptGift('Bo', entry.id)).toBeNull();
      expect(pm.acceptGift('Bo', entry.id)).toBe('Gift not found');
      expect([gold('Ada'), gold('Bo')]).toEqual([750, 1_250]);
      expect(event.mock.calls.map(([, name, amount]) => [name, amount])).toEqual([['gold_gifts_sent', 250], ['gold_gifts_received', 250]]);
    });

    it.each([
      ['more than is held', 1_001], ['half a coin', 0.5], ['a negative amount', -1], ['nothing', 0], ['too much for any purse', MAX_GOLD + 1],
    ])('refuses to send %s', (_what, amount) => {
      expect(pm.sendGift('Ada', 'Bo', null, 0, amount)).not.toBeNull();
      expect(box('Bo')).toEqual([]);
      expect(gold('Ada')).toBe(START_GOLD);
    });

    it('sends neither part when the items or the gold are missing', () => {
      expect(pm.sendGift('Ada', 'Bo', 'gem', 11, 5)).not.toBeNull();
      expect(pm.sendGift('Ada', 'Bo', 'gem', 1, 1_001)).not.toBeNull();
      expect(total()).toEqual(ALL);
      expect(gems('Ada')).toBe(10);
    });

    it('stops one player from filling another\'s mailbox with coins', () => {
      for (let i = 0; i < MAX_GOLD_GIFTS_WAITING; i++) expect(pm.sendGift('Ada', 'Bo', null, 0, 1)).toBeNull();
      expect(pm.sendGift('Ada', 'Bo', null, 0, 1)).toMatch(/still has/);
      expect(pm.sendGift('Cy', 'Bo', null, 0, 1)).toBeNull();
      expect(total()).toEqual(ALL);
    });

    it('stays in the mailbox, whole, while the purse or the bag is too full', () => {
      pm.sendGift('Ada', 'Bo', 'gem', 2, 100);
      const [entry] = box('Bo');
      session('Bo').grantGold(MAX_GOLD - START_GOLD - 99);
      expect(pm.acceptGift('Bo', entry.id)).toMatch(/carry that much gold/);
      expect(gems('Bo')).toBe(10);
      session('Bo').deductGold(99);
      session('Bo').addToInventory('gem', MAX_STACK - gems('Bo'));
      expect(pm.acceptGift('Bo', entry.id)).not.toBeNull();
      expect(box('Bo')).toHaveLength(1);
      session('Bo').removeFromInventory('gem', 2);
      expect(pm.acceptGift('Bo', entry.id)).toBeNull();
      expect(gems('Bo')).toBe(MAX_STACK);
    });

    it('goes back to the sender when declined, and is thrown away only when they say so', () => {
      pm.sendGift('Ada', 'Bo', 'gem', 2, 100);
      expect(pm.denyGift('Bo', box('Bo')[0].id)).toBeNull();
      expect(box('Bo')).toEqual([]);
      const [back] = box('Ada');
      expect(back).toMatchObject({ gold: 100, itemId: 'gem', quantity: 2, returned: true });
      expect(pm.denyGift('Ada', back.id)).toMatch(/already came back/);
      expect(total()).toEqual(ALL);
      expect(pm.denyGift('Ada', back.id, true)).toBeNull();
      expect(box('Ada')).toEqual([]);
    });
  });

  describe('gifts nobody opens', () => {
    const wait = (ms: number) => { vi.setSystemTime(Date.now() + ms); pm.tickAllCrafting(Date.now()); };

    it('go back once, and then stay', () => {
      pm.sendGift('Ada', 'Bo', 'gem', 2, 100);
      wait(GIFT_EXPIRY_MS - MINUTE);
      expect(box('Bo')).toHaveLength(1);
      wait(2 * MINUTE);
      expect(box('Bo')).toEqual([]);
      expect(box('Ada')).toMatchObject([{ gold: 100, itemId: 'gem', quantity: 2, returned: true, fromUsername: 'Bo' }]);
      wait(3 * GIFT_EXPIRY_MS);
      expect(box('Ada')).toHaveLength(1);
      expect(box('Bo')).toEqual([]);
      expect(total()).toEqual(ALL);
    });

    it('from before gifts expired get the whole time from now, and staff and commission gifts none', () => {
      pm.mailboxes.addEntry('Bo', 'Ada', 'gem', 1);
      pm.mailboxes.addContents('Bo', 'Cy', { gold: 5 }, { commission: true });
      pm.mailboxes.restore(new Map([['Bo', [...box('Bo'), { id: 'staff-1', fromUsername: 'Staff', gold: 9, sentAt: 1, staffGiftId: 's' }]]]));
      wait(MINUTE);
      expect(box('Bo').map(e => e.expiresAt)).toEqual([Date.now() + GIFT_EXPIRY_MS, undefined, undefined]);
      wait(GIFT_EXPIRY_MS + MINUTE);
      expect(box('Bo')).toHaveLength(2);
      expect(box('Ada')).toHaveLength(1);
    });

    it('stay where they are when the sender has no account any more', () => {
      pm.sendGift('Ada', 'Bo', null, 0, 100);
      accounts.delete('Ada');
      wait(GIFT_EXPIRY_MS + MINUTE);
      expect(box('Bo')).toMatchObject([{ gold: 100 }]);
    });

    it('follow a sender to a new name', () => {
      pm.sendGift('Ada', 'Bo', null, 0, 100);
      accounts.set('Ava', { username: 'Ava' });
      accounts.delete('Ada');
      pm.mailboxes.rename('Ada', 'Ava');
      wait(GIFT_EXPIRY_MS + MINUTE);
      expect(box('Bo')).toEqual([]);
      expect(box('Ava')).toMatchObject([{ gold: 100 }]);
    });
  });

  describe('a crash at any write', () => {
    const giftToBo = async () => { pm.sendGift('Ada', 'Bo', 'gem', 2, 100); await pm.saveAll(disk.playerStore); };
    const CASES: [string, () => Promise<void> | void, () => void][] = [
      ['an offer', () => {}, () => { pm.proposeTrade('Ada', 'Bo', gem(), 300); }],
      ['a counter offer', () => { pm.proposeTrade('Ada', 'Bo', gem(), 300); }, () => { pm.counterTrade('Bo', tradeOf('Bo').id, gem(2), 50); }],
      ['a lowered offer', () => { bothOffer(); }, () => { pm.counterTrade('Ada', tradeOf('Ada').id, [], 1); }],
      ['a done trade', () => { bothOffer(); }, () => { confirm('Ada'); }],
      ['a cancelled trade', () => { bothOffer(); }, () => { pm.cancelTrade('Bo', tradeOf('Bo').id); }],
      ['a sent gift', () => {}, () => { pm.sendGift('Ada', 'Bo', 'gem', 2, 100); }],
      ['a taken gift', giftToBo, () => { pm.acceptGift('Bo', box('Bo')[0].id); }],
      ['a declined gift', giftToBo, () => { pm.denyGift('Bo', box('Bo')[0].id); }],
      ['a gift declined and taken back', giftToBo, () => { pm.denyGift('Bo', box('Bo')[0].id); pm.acceptGift('Ada', box('Ada')[0].id); }],
      ['a gift sent and taken between two saves', () => {}, () => { pm.sendGift('Ada', 'Bo', 'gem', 2, 100); pm.acceptGift('Bo', box('Bo')[0].id); }],
      ['a gift sent and declined between two saves', () => {}, () => { pm.sendGift('Ada', 'Bo', 'gem', 2, 100); pm.denyGift('Bo', box('Bo')[0].id); }],
      ['a gift taken and traded on', giftToBo, () => { pm.acceptGift('Bo', box('Bo')[0].id); pm.proposeTrade('Bo', 'Cy', [], 1_100); }],
      ['a gift sent and a trade cancelled', () => { bothOffer(); }, () => { pm.sendGift('Cy', 'Ada', null, 0, 5); pm.cancelTrade('Ada', tradeOf('Ada').id); }],
      ['a gift that ran out of time', giftToBo, () => { pm.tickAllCrafting(Date.now() + GIFT_EXPIRY_MS + MINUTE); }],
    ];

    it.each(CASES)('after %s neither loses nor copies anything', async (_what, prepare, act) => {
      let cutAt = 1;
      for (; ; cutAt++) {
        disk = new Disk();
        await boot();
        for (const name of NAMES) {
          const player = await pm.login(fakeWs() as WebSocket, name);
          player.setClass('Knight');
          player.addToInventory('gem', 10);
          player.grantGold(START_GOLD - player.getGold());
        }
        await prepare();
        await pm.saveAll(disk.playerStore);
        act();
        expect(total()).toEqual(ALL);
        disk.writes = [];
        disk.failAt = (_name, count) => count >= cutAt;
        await pm.saveAll(disk.playerStore).catch(() => {});
        const finished = disk.writes.length < cutAt;
        disk.failAt = () => false;
        await boot();
        expect(total(), `cut at write ${cutAt}: ${disk.writes.join(', ')}`).toEqual(ALL);
        await pm.saveAll(disk.playerStore);
        await boot();
        expect(total(), `second start after a cut at write ${cutAt}`).toEqual(ALL);
        if (finished) break;
      }
      expect(cutAt).toBeGreaterThan(5);
    });

    it.each(['journal', 'mailboxes', 'trades', 'guilds'])('when only the %s file cannot be written, a later save still has it all', async (file) => {
      bothOffer();
      pm.sendGift('Cy', 'Bo', 'gem', 1, 10);
      disk.failAt = name => name === file;
      await pm.saveAll(disk.playerStore).catch(() => {});
      disk.failAt = () => false;
      const later = pm;
      await boot();
      expect(total()).toEqual(ALL);
      pm = later;
      await pm.saveAll(disk.playerStore);
      await boot();
      expect(total()).toEqual(ALL);
      expect(pm.trades.getAllTrades()).toHaveLength(1);
      expect(box('Bo')).toHaveLength(1);
    });
  });

  describe('saved trades', () => {
    it('without gold load as they were', async () => {
      pm.proposeTrade('Ada', 'Bo', gem(1));
      pm.counterTrade('Bo', tradeOf('Bo').id, gem(2));
      const saved = structuredClone(tradeOf('Ada'));
      await pm.saveAll(disk.playerStore);
      await boot();
      expect(tradeOf('Ada')).toEqual(saved);
      expect(saved.initiator).not.toHaveProperty('gold');
    });

    it('that cannot be read give their gold back', async () => {
      bothOffer();
      await pm.saveAll(disk.playerStore);
      disk.trades[0].target!.items = [{ itemId: 'gem', quantity: -4 }];
      await boot();
      expect(pm.trades.getAllTrades()).toEqual([]);
      expect([gold('Ada'), gold('Bo')]).toEqual([START_GOLD, START_GOLD]);
    });
  });
});
