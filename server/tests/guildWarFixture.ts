import { expect, vi } from 'vitest';
import type WebSocket from 'ws';
import { HexGrid, HexTile, MIN_GUILD_LEVEL, offsetToCube } from '@idle-party-rpg/shared';
import type { CutsceneDefinition, DefendableRoom, QuestDefinition, GuildWarBattleLog, GuildWarSettings, ItemDefinition, WarFighterSlot, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import type { ContentStore } from '../src/game/ContentStore.js';
import type { GameStateStore, PlayerSaveData } from '../src/game/GameStateStore.js';
import type { GuildWarStore, SavedGuildWar } from '../src/game/GuildWarStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { replaySaveJournal } from '../src/game/SaveJournal.js';
import type { SaveJournalEntry, SaveJournalStore } from '../src/game/SaveJournal.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import type { GuildData } from '../src/game/social/GuildStore.js';
import type { Mailboxes } from '../src/game/social/MailboxStore.js';
import { deployScenes } from './cutsceneFixture.js';
import { fakeWs, itemRulesContent } from './itemRulesFixture.js';
import { wrapGrids } from './testGrids.js';

export const HOUR = 60 * 60_000;
export const DAY = 24 * HOUR;
/** Noon; battles are at 20:00. */
export const NOON = Date.UTC(2026, 5, 10, 12);
export const BATTLE = NOON + 8 * HOUR;
export const LANTERNS = ['Ada', 'Bo', 'Cy'];
export const OWLS = ['Dee', 'Eve', 'Fay'];
export const NAMES = [...LANTERNS, ...OWLS, 'Gil'];
const ITEMS: Record<string, ItemDefinition> = Object.fromEntries(['gem', 'ore'].map(id => [id, { id, name: `Test ${id}`, rarity: 'common', value: 1 }]));

class PowerCut extends Error {}

class DiskGuildStore extends GuildStore {
  constructor(private readonly write: (guilds: readonly GuildData[]) => Promise<void>) { super(); }
  override save(guilds: readonly GuildData[] = this.getAll()): Promise<void> { return this.write(guilds); }
}

/** Files that outlive the process. `failAt` is asked before every write, by name. */
export class WarDisk {
  guilds: GuildData[] = [];
  players = new Map<string, PlayerSaveData>();
  mailboxes: Mailboxes = new Map();
  journal: SaveJournalEntry | undefined;
  war: SavedGuildWar | undefined;
  battles = new Map<string, GuildWarBattleLog>();
  writes: string[] = [];
  failAt: (write: string, count: number) => boolean = () => false;

  async step(name: string, apply: () => void): Promise<void> {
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
  readonly warStore: GuildWarStore = {
    load: async () => structuredClone(this.war),
    save: state => this.step('war', () => { this.war = structuredClone(state); }),
    saveBattle: async (battle) => { this.battles.set(battle.id, structuredClone(battle)); },
    loadBattle: async id => structuredClone(this.battles.get(id)),
    keepBattles: async (ids) => { for (const id of [...this.battles.keys()]) if (!ids.has(id)) this.battles.delete(id); },
  };
  guildStore(): GuildStore {
    return new DiskGuildStore(guilds => this.step('guilds', () => { this.guilds = structuredClone([...guilds]); }));
  }
}

const room = (id: string, col: number, defendable?: DefendableRoom): WorldTileDefinition =>
  ({ id, mapId: 'overworld', col, row: 0, type: 'town', zone: 'z', name: `The ${id}`, ...(defendable ? { defendable } : {}) }) as WorldTileDefinition;

/** Two guilds of three, one loner and two guild rooms ("keep" and "mill") that everyone but Gil has found. */
export class WarWorld {
  disk = new WarDisk();
  pm!: PlayerManager;
  lanterns = '';
  owls = '';
  readonly tiles: WorldTileDefinition[] = [room('tile-start', 0), room('keep', 5, { gold: 100, to: 'bank' }), room('mill', 9, { gold: 10, to: 'bank' })];
  readonly settings: Partial<GuildWarSettings> = { minFighterLevel: 1, minGuildMembers: 1, minMemberHours: 0 };
  readonly items = { ...ITEMS };
  readonly quests: Record<string, QuestDefinition> = {};
  accountNames = [...NAMES];
  private readonly content = Object.assign(itemRulesContent({ items: this.items, quests: this.quests }), {
    getWorld: () => ({ tiles: this.tiles, startTile: { col: 0, row: 0 }, defaultMapId: 'overworld', maps: [{ id: 'overworld', name: 'Overworld', startTile: { col: 0, row: 0 } }], guildWar: this.settings }),
    getTileById: (id: string) => this.tiles.find(t => t.id === id),
  }) as ContentStore & { contentEpoch: number };

  get war() { return this.pm.guildWar; }
  session(name: string) { return this.pm.getSessionByUsername(name)!; }
  guild(id: string) { return this.pm.guilds.getGuild(id)!; }
  gold(id: string) { return this.pm.guildBanks.held(this.guild(id), null); }
  mail(name: string) { return this.pm.mailboxes.getMailbox(name); }
  save() { return this.pm.saveAll(this.disk.playerStore); }

  contentChanged(): void { this.content.contentEpoch++; }

  setScenes(...scenes: CutsceneDefinition[]): void { deployScenes(this.content, () => this.contentChanged(), ...scenes); }

  setReward(id: string, defendable: DefendableRoom | undefined): void {
    const tile = this.tiles.find(t => t.id === id)!;
    if (defendable) tile.defendable = defendable;
    else delete tile.defendable;
    this.contentChanged();
  }

  change(settings: Partial<GuildWarSettings>): void {
    Object.assign(this.settings, settings);
    this.contentChanged();
  }

  async boot(): Promise<void> {
    const { disk } = this;
    const guildStore = disk.guildStore();
    await replaySaveJournal(disk.journalStore, { guilds: guildStore, players: disk.playerStore, mailboxes: disk.mailboxStore, guildWar: disk.warStore });
    for (const saved of structuredClone(disk.guilds)) guildStore.set(saved.info.id, saved);
    const grid = new HexGrid();
    for (const tile of this.tiles) grid.addTile(new HexTile(offsetToCube(tile), 'town', 'z', tile.id));
    const accounts = {
      findByUsername: (name: string) => (this.accountNames.includes(name) ? { username: name } : null),
      getAllUsernames: () => this.accountNames,
      updateLastActive: vi.fn().mockResolvedValue(undefined),
    } as unknown as AccountStore;
    this.pm = new PlayerManager(wrapGrids(grid), this.content, guildStore, accounts, disk.playerStore, disk.mailboxStore, disk.journalStore, undefined, undefined, disk.warStore);
    this.pm.guildWar.restore(await disk.warStore.load());
    this.pm.mailboxes.restore(await disk.mailboxStore.load());
    this.pm.restoreFromSaveData(await disk.playerStore.loadAll());
    await this.war.tick();
    await this.war.tick();
  }

  async start(): Promise<void> {
    await this.boot();
    for (const name of NAMES) {
      const session = await this.pm.login(fakeWs() as WebSocket, name);
      session.setClass(name === 'Bo' || name === 'Eve' ? 'Mage' : 'Knight');
      if (name !== 'Gil') for (const id of ['keep', 'mill']) session['unlockSystem']['unlockedKeys'].add(id);
    }
    this.lanterns = this.found('Lanterns', LANTERNS);
    this.owls = this.found('Owls', OWLS);
    await this.save();
    this.disk.writes = [];
  }

  private found(name: string, [leader, ...members]: string[]): string {
    const made = this.pm.guilds.createGuild(leader, name, MIN_GUILD_LEVEL);
    if (typeof made === 'string') throw new Error(made);
    this.session(leader).setGuildId(made.id);
    for (const member of members) {
      this.pm.inviteToGuild(leader, member);
      expect(this.pm.acceptGuildInvite(member, made.id)).toBeNull();
    }
    for (const member of [leader, ...members]) expect(this.pm.setGuildWarReady(member, true)).toBeNull();
    return made.id;
  }

  team(...names: string[]): WarFighterSlot[] {
    return names.map((username, position) => ({ username, position: position as WarFighterSlot['position'] }));
  }

  assign(actor: string, roomId: string, ...names: string[]): string | null {
    return this.pm.setGuildWarTeam(actor, roomId, this.team(...names));
  }

  /** Fights whatever is due at `at` and saves. */
  async battle(at: number = this.war.data.nextAt!): Promise<void> {
    vi.setSystemTime(at);
    for (let i = 0; i < 3 && !await this.war.tick(); i++);
    await this.save();
  }

  owner(roomId: string): string | undefined { return this.war.ownerOf(roomId)?.guild.name; }
}
