import { vi } from 'vitest';
import WebSocket from 'ws';
import { HexGrid, HexTile, offsetToCube } from '@idle-party-rpg/shared';
import type { ClassName } from '@idle-party-rpg/shared';
import type { Account, AccountStore } from '../src/auth/AccountStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import type { Mailboxes, MailboxStore } from '../src/game/social/MailboxStore.js';
import type { GiftCodeUse, GiftCodeUseStore } from '../src/staff/GiftCodeUseStore.js';
import type { StaffLogStore } from '../src/staff/StaffLogStore.js';
import { StaffAudiences } from '../src/staff/StaffAudience.js';
import { fakeSkillContent, fakeWorldMeta, wrapGrids } from './testGrids.js';

const ITEMS: Record<string, unknown> = {
  gem: { id: 'gem', name: 'Gem', rarity: 'common' },
  rune: { id: 'rune', name: 'Teleport Rune', rarity: 'common', rune: true },
};
const ZONES: Record<string, unknown> = { start: { id: 'start', displayName: 'Start Vale', encounterTable: [{ encounterId: 'auto', weight: 1 }] } };

export function staffContent(): ContentStore {
  return {
    getStartTile: () => ({ col: 0, row: 0 }),
    getMonster: () => ({ id: 'goblin', name: 'Goblin', hp: 10, damage: 2, drops: [], damageType: 'physical' }),
    getItem: (id: string) => ITEMS[id],
    getAllMonsters: () => ({}),
    getAllItems: () => ITEMS,
    itemTable: () => ITEMS,
    getZone: (id: string) => ZONES[id],
    getAllZones: () => ZONES,
    getAllEncounters: () => ({
      auto: { id: 'auto', name: 'Goblins', type: 'random', monsterPool: [{ monsterId: 'goblin', min: 1, max: 1 }], roomMax: 9 },
    }),
    getTileById: () => undefined,
    getAllShops: () => ({}),
    getShop: () => undefined,
    getWorld: () => ({
      startTile: { col: 0, row: 0 }, ...fakeWorldMeta(),
      tiles: [{ id: 'tile-start', mapId: fakeWorldMeta().defaultMapId, col: 0, row: 0, type: 'town', zone: 'start', name: 'Market Square' }],
    }),
    getAllSets: () => ({}),
    getAllRecipes: () => ({}),
    getRecipe: () => undefined,
    getAllNpcs: () => ({}),
    getNpcQuestIds: () => [],
    getQuestRevision: () => 0,
    getQuestCatalog: () => ({}),
    getNpc: () => undefined,
    getAllQuests: () => ({}),
    getQuest: () => undefined,
    getDungeon: () => undefined,
    getHenchman: () => undefined,
    ...fakeSkillContent(),
    getTileType: () => undefined,
  } as unknown as ContentStore;
}

/** Copies on the way in and out, as a file would. */
export function memoryLog<T>(): StaffLogStore<T> & { saved: T[] } {
  const store = {
    saved: [] as T[],
    load: async () => structuredClone(store.saved),
    save: async (entries: readonly T[]) => { store.saved = structuredClone([...entries]); },
  };
  return store;
}

/** Lines as the file would hold them; loading keeps the last one for each id. */
export function memoryUses(): GiftCodeUseStore & { lines: GiftCodeUse[] } {
  const store = {
    lines: [] as GiftCodeUse[],
    load: async () => [...new Map(structuredClone(store.lines).map(use => [use.id, use])).values()],
    append: async (uses: readonly GiftCodeUse[]) => { store.lines.push(...structuredClone([...uses])); },
    save: async (uses: readonly GiftCodeUse[]) => { store.lines = structuredClone([...uses]); },
  };
  return store;
}

/** A small server whose stores outlive it, so `boot` again is a restart after a crash. */
export class StaffWorld {
  readonly accounts: Record<string, Partial<Account>> = {};
  readonly saves = new Map<string, PlayerSaveData>();
  mailboxFile: Mailboxes = new Map();
  pm!: PlayerManager;
  readonly content = staffContent();
  readonly guildStore = new GuildStore();
  readonly playerStore: GameStateStore = {
    save: async data => { this.saves.set(data.username, structuredClone(data)); },
    saveAll: async all => { for (const data of all) this.saves.set(data.username, structuredClone(data)); },
    load: async username => structuredClone(this.saves.get(username) ?? null),
    loadAll: async () => structuredClone([...this.saves.values()]),
    delete: async username => { this.saves.delete(username); },
  };
  readonly mailboxStore: MailboxStore = {
    load: async () => structuredClone(this.mailboxFile),
    save: async boxes => { this.mailboxFile = structuredClone(boxes); },
  };
  readonly accountStore = {
    findByUsername: (name: string) => this.accounts[Object.keys(this.accounts).find(key => key.toLowerCase() === name.toLowerCase()) ?? ''] ?? null,
    findByEmail: (email: string) => Object.values(this.accounts).find(account => account.email === email) ?? null,
    getAllUsernames: () => Object.keys(this.accounts),
    getAllAccounts: () => Object.values(this.accounts),
    updateLastActive: vi.fn().mockResolvedValue(undefined),
    setDeactivated: vi.fn().mockResolvedValue(undefined),
  } as unknown as AccountStore;
  readonly audiences = new StaffAudiences({ playerManager: () => this.pm, accountStore: this.accountStore, contentStore: () => this.content });

  async boot(): Promise<PlayerManager> {
    const grid = new HexGrid();
    grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', 'tile-start'));
    this.pm = new PlayerManager(wrapGrids(grid), this.content, this.guildStore, this.accountStore, this.playerStore, this.mailboxStore);
    this.pm.mailboxes.restore(await this.mailboxStore.load());
    this.pm.restoreFromSaveData(await this.playerStore.loadAll());
    await this.pm.saveMailboxes();
    return this.pm;
  }

  async join(username: string, opts: { className?: ClassName; level?: number; lastActiveAt?: string; stayOnline?: boolean } = {}): Promise<{ send: ReturnType<typeof vi.fn> }> {
    this.accounts[username] = { username, email: `${username.toLowerCase()}@x.test`, lastActiveAt: opts.lastActiveAt ?? new Date().toISOString() };
    const ws = { readyState: WebSocket.OPEN, send: vi.fn(), on: vi.fn(), close: vi.fn(), bufferedAmount: 0 };
    const session = await this.pm.login(ws as unknown as WebSocket, username);
    session.setClass(opts.className ?? 'Knight');
    this.pm.ensureParty(username);
    if (opts.level) (session as unknown as { character: { level: number } }).character.level = opts.level;
    if (!opts.stayOnline) this.pm.removeConnection(ws as unknown as WebSocket);
    return ws;
  }

  held(username: string): { gems: number; gold: number } {
    const session = this.pm.getSessionByUsername(username)!;
    return { gems: session.getInventoryCount('gem'), gold: session.getGold() };
  }
}
