import { vi } from 'vitest';
import type WebSocket from 'ws';
import { HexGrid, HexTile, offsetToCube, resolveItemVariant } from '@idle-party-rpg/shared';
import type { EconomyRules, ItemDefinition, ServerMarketResultMessage, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { replaySaveJournal } from '../src/game/SaveJournal.js';
import type { MarketStore, SavedMarket } from '../src/game/social/MarketStore.js';
import { WarDisk } from './guildWarFixture.js';
import { fakeWs, itemRulesContent } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

export const HOUR = 60 * 60_000;
export const NAMES = ['Ada', 'Bo', 'Cy'];
export const START_GOLD = 1_000;
export const START_GEMS = 10;

const item = (id: string, name: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name, rarity: 'common', value: 3, ...extra });

class MarketDisk extends WarDisk {
  market: SavedMarket = { listings: [], sales: [] };
  readonly marketStore: MarketStore = {
    load: async () => structuredClone(this.market),
    save: state => this.step('market', () => { this.market = structuredClone(state); }),
  };
}

/** Three knights with gold and gems, and files that outlive the process. */
export class MarketWorld {
  readonly disk = new MarketDisk();
  readonly items: Record<string, ItemDefinition> = {
    gem: item('gem', 'Test Gem'),
    vest: item('vest', 'Oak Vest', { equipSlot: 'chest', classRestriction: ['Knight'], value: 40, rarity: 'rare' }),
    wand: item('wand', 'Ash Wand', { equipSlot: 'mainhand', classRestriction: ['Mage'], value: 0 }),
    seal: item('seal', 'Quest Seal'),
  };
  readonly rooms: Record<string, WorldTileDefinition> = {};
  economy: EconomyRules | null = null;
  readonly suspended = new Set<string>();
  accountNames = [...NAMES];
  pm!: PlayerManager;
  readonly content = Object.assign(itemRulesContent({
    items: this.items,
    quests: { q: { id: 'q', name: 'Q', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'seal', count: 1 }], rewards: [], once: true } as never },
  }), {
    getGameRules: () => ({ economy: this.economy }),
    getItem: (key: string) => resolveItemVariant(key, id => this.items[id]),
    getTileById: (id: string) => this.rooms[id],
  });

  get market() { return this.pm.market; }
  session(name: string) { return this.pm.getSessionByUsername(name)!; }
  gold(name: string): number { return this.session(name).getGold(); }
  gems(name: string): number { return this.session(name).getInventoryCount('gem'); }
  mail(name: string) { return this.pm.mailboxes.getMailbox(name); }
  save() { return this.pm.saveAll(this.disk.playerStore); }

  /** Everything the game knows of, plus the fees that left it. */
  total(): { gold: number; gems: number } {
    const { listings, sales } = this.market.system.snapshot().state;
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    return {
      gold: sum(this.accountNames.map(name => (this.pm.getSessionByUsername(name)?.getGold() ?? 0) + sum(this.mail(name).map(entry => entry.gold ?? 0)))) + sum(sales.map(sale => sale.fee)),
      gems: sum(this.accountNames.map(name => (this.pm.getSessionByUsername(name)?.getInventoryCount('gem') ?? 0) + sum(this.mail(name).map(entry => (entry.itemId === 'gem' ? entry.quantity ?? 0 : 0)))))
        + sum(listings.map(listing => (listing.itemId === 'gem' ? listing.quantity : 0))),
    };
  }

  /** Lists it and returns the lot's id. */
  put(seller: string, quantity: number, price: number, itemId = 'gem'): string {
    const { ok, message, listingId } = this.market.list(seller, itemId, quantity, price);
    if (!ok) throw new Error(message);
    return listingId!;
  }

  buy(buyer: string, listingId: string): ServerMarketResultMessage {
    return this.market.buy(buyer, listingId, this.market.system.get(listingId)?.price ?? 0);
  }

  async boot(): Promise<void> {
    const { disk } = this;
    const guilds = disk.guildStore();
    await replaySaveJournal(disk.journalStore, { guilds, players: disk.playerStore, mailboxes: disk.mailboxStore, market: disk.marketStore });
    const grid = new HexGrid();
    grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
    const accounts = {
      findByUsername: (name: string) => (this.accountNames.includes(name) ? { username: name, deactivated: this.suspended.has(name) } : null),
      getAllUsernames: () => this.accountNames,
      updateLastActive: vi.fn().mockResolvedValue(undefined),
    } as unknown as AccountStore;
    this.pm = new PlayerManager(wrapGrids(grid), this.content, guilds, accounts, disk.playerStore, disk.mailboxStore, disk.journalStore, undefined, undefined, undefined, disk.marketStore);
    this.market.system.restore(await disk.marketStore.load());
    this.pm.mailboxes.restore(await disk.mailboxStore.load());
    this.pm.restoreFromSaveData((await disk.playerStore.loadAll()).filter(({ username }) => !this.suspended.has(username)));
  }

  async start(): Promise<void> {
    await this.boot();
    for (const name of this.accountNames) {
      const session = await this.pm.login(fakeWs() as WebSocket, name);
      session.setClass('Knight');
      session.addToInventory('gem', START_GEMS);
      session.grantGold(START_GOLD - session.getGold());
    }
    await this.save();
    this.disk.writes = [];
  }
}
