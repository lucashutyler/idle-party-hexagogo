import type WebSocket from 'ws';
import { DEFAULT_MAP_ID, HexGrid, HexTile, offsetToCube } from '@idle-party-rpg/shared';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { vi } from 'vitest';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { CONTENT_SECTIONS } from '../src/game/ContentSections.js';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { PlayerManager } from '../src/game/PlayerManager.js';
import { replaySaveJournal } from '../src/game/SaveJournal.js';
import { Visits } from '../src/worlds/Visits.js';
import type { TravellerFile, VisitStore, WorldVisits } from '../src/worlds/VisitStore.js';
import { WorldLinks } from '../src/worlds/WorldLinks.js';
import type { LinkRequest, WorldLink } from '../src/worlds/WorldLinks.js';
import { fakeWs } from './itemRulesFixture.js';
import { MarketWorld, START_GEMS, START_GOLD } from './marketFixture.js';
import { wrapGrids } from './testGrids.js';

export const GATE: WorldTileDefinition = { id: 'tile-start', mapId: DEFAULT_MAP_ID, col: 0, row: 0, type: 'town', zone: 'z', name: 'The Gate', worldGate: true };
const MINUTE = 60_000;

/** One place where a process can stop: at a write or a call, before or after it takes effect. */
interface Stop { at: number; seen: number; log: string[]; who?: VisitWorld }

/** One world with its own files. A stopped process writes, calls and answers nothing until `reboot`. */
export class VisitWorld extends MarketWorld {
  visits!: Visits;
  isDown = false;
  other!: VisitWorld;
  visitFiles: WorldVisits = { away: [], guests: [], refused: [], differsSince: {} };
  readonly travellers = new Map<string, unknown>();
  readonly hashes = Object.fromEntries(CONTENT_SECTIONS.map(section => [section, 'same'])) as Record<string, string>;
  guestLimit = 10;
  readonly calls: string[] = [];

  constructor(readonly id: string, readonly name: string, private readonly clock: { now: number }, private readonly stop: Stop, names: string[]) {
    super();
    this.accountNames = names;
    this.rooms[GATE.id] = { ...GATE };
    const { content, disk } = this;
    const getWorld = content.getWorld.bind(content);
    Object.assign(content, { getWorld: () => ({ ...getWorld(), tiles: Object.values(this.rooms) }) });

    const write = disk.step.bind(disk);
    disk.step = (name, apply) => this.point(`write ${name}`, () => write(name, apply));
    Object.assign(disk.playerStore, {
      save: (data: PlayerSaveData) => disk.step(`player ${data.username}`, () => { disk.players.set(data.username, structuredClone(data)); }),
      delete: (name: string) => disk.step(`delete ${name}`, () => { disk.players.delete(name); }),
      flush: async () => {},
    });
  }

  private readonly visitStore: VisitStore = {
    load: async () => structuredClone(this.visitFiles),
    save: visits => this.disk.step('visits', () => { this.visitFiles = structuredClone(visits); }),
    loadTraveller: async (id, kind) => structuredClone(this.travellers.get(`${id} ${kind}`)),
    saveTraveller: (id: string, kind: TravellerFile, traveller: unknown) => this.disk.step(`traveller ${kind}`, () => { this.travellers.set(`${id} ${kind}`, structuredClone(traveller)); }),
    deleteTraveller: (id, kind) => this.disk.step(`drop ${kind}`, () => { this.travellers.delete(`${id} ${kind}`); }),
    damagedTravellers: async () => [],
  };

  get link(): WorldLink {
    return { id: this.id, name: this.name, url: `https://${this.id}.test`, secret: 's'.repeat(32) };
  }

  /** Runs `step`, unless the process stops right before or right after it. */
  private async point<T>(name: string, step: () => Promise<T>): Promise<T> {
    if (this.isDown) throw new Error(`${this.id} is down`);
    this.cut(`${this.id}: before ${name}`);
    const result = await step();
    this.cut(`${this.id}: after ${name}`);
    return result;
  }

  private cut(name: string): void {
    const { stop } = this;
    stop.log.push(name);
    if (++stop.seen !== stop.at) return;
    this.isDown = true;
    stop.who = this;
    throw new Error(`Power cut: ${name}`);
  }

  /** Lost on the way there or on the way back. */
  losesCall: (call: string) => 'there' | 'back' | undefined = () => undefined;

  private readonly send = (link: WorldLink, { method, path, body }: LinkRequest): Promise<unknown> => this.point(`${method} ${path.replace(/[0-9a-f-]{36}/, 'id')}`, async () => {
    const call = `${method} ${path.replace(/[0-9a-f-]{36}/, 'id')}`;
    this.calls.push(call);
    const lost = this.losesCall(call);
    if (lost === 'there' || this.other.isDown || link.id !== this.other.id) return null;
    const answer = await this.other.visits.answer(this.link, method, path, body === undefined ? undefined : JSON.parse(JSON.stringify(body))).catch(() => null);
    return lost === 'back' || this.other.isDown || this.isDown ? null : structuredClone(answer);
  });

  override async boot(): Promise<void> {
    const { disk } = this;
    const guilds = disk.guildStore();
    await replaySaveJournal(disk.journalStore, { guilds, players: disk.playerStore, mailboxes: disk.mailboxStore, market: disk.marketStore });
    const grid = new HexGrid();
    grid.addTile(new HexTile(offsetToCube({ col: 0, row: 0 }), 'town', 'start', GATE.id));
    const accounts = {
      findByUsername: (name: string) => (this.accountNames.includes(name) ? { username: name, deactivated: this.suspended.has(name) } : null),
      getAllUsernames: () => this.accountNames,
      updateLastActive: vi.fn().mockResolvedValue(undefined),
    } as unknown as AccountStore;
    this.pm = new PlayerManager(wrapGrids(grid), this.content, guilds, accounts, disk.playerStore, disk.mailboxStore, disk.journalStore, undefined, undefined, undefined, disk.marketStore);
    this.visits = new Visits({
      game: this.pm,
      links: new WorldLinks({ self: { id: this.id, name: this.name }, links: this.other ? [this.other.link] : [], guestLimit: this.guestLimit }, this.send, () => this.clock.now),
      store: this.visitStore,
      content: this.content,
      hashes: { current: this.hashes },
      isSuspended: name => this.suspended.has(name),
      now: () => this.clock.now,
    });
    await this.visits.load();
    this.pm.setVisitors(this.visits);
    this.market.system.restore(await disk.marketStore.load());
    this.pm.mailboxes.restore(await disk.mailboxStore.load());
    this.pm.restoreFromSaveData(await disk.playerStore.loadAll());
    this.visits.guests.discardLeftOverMail(name => name.includes('.'));
  }

  override async start(): Promise<void> {
    await super.start();
    for (const name of this.accountNames) this.pm.ensureParty(name);
    await this.save();
  }

  async connect(name: string): Promise<WebSocket> {
    const ws = fakeWs() as WebSocket;
    await this.pm.login(ws, name);
    return ws;
  }

  async reboot(): Promise<void> {
    this.isDown = false;
    await this.boot();
  }
}

/** East, where Ada and Bo live, and West, where Cy does. */
export class TwoWorlds {
  readonly clock = { now: Date.UTC(2026, 5, 10, 12) };
  readonly stop: Stop = { at: Infinity, seen: 0, log: [] };
  readonly east = new VisitWorld('east', 'Eastwatch', this.clock, this.stop, ['Ada', 'Bo']);
  readonly west = new VisitWorld('west', 'Westmarch', this.clock, this.stop, ['Cy']);

  constructor() {
    this.east.other = this.west;
    this.west.other = this.east;
  }

  async start(): Promise<this> {
    vi.setSystemTime(this.clock.now);
    await this.east.start();
    await this.west.start();
    this.stop.log = [];
    this.stop.seen = 0;
    return this;
  }

  pass(ms: number): void {
    this.clock.now += ms;
    vi.setSystemTime(this.clock.now);
  }

  /** Lets work that nobody waits for finish. */
  async settle(): Promise<void> {
    for (let i = 0; i < 60; i++) await new Promise(resolve => { setImmediate(resolve); });
  }

  /** Both servers tick on for a while, and a stopped one comes back first. */
  async runOn(minutes = 30): Promise<void> {
    for (let i = 0; i < minutes; i++) {
      await this.settle();
      for (const world of [this.east, this.west]) if (world.isDown) await world.reboot().catch(() => {});
      this.pass(MINUTE);
      await Promise.all([this.east, this.west].map(world => (world.isDown ? undefined : world.visits.tick())));
    }
    await this.settle();
  }

  /** Where Ada can be played now. Never more than one of these may count. */
  copies(name = 'Ada'): string[] {
    return [
      ...(this.east.pm.getSessionByUsername(name) ? ['east'] : []),
      ...(this.west.pm.getSessionByUsername(`${name}.east`) ? ['west'] : []),
    ];
  }

  adas(): { gems: number; gold: number } {
    const held = [...this.copies()].map((where) => {
      const world = where === 'east' ? this.east : this.west;
      const name = where === 'east' ? 'Ada' : 'Ada.east';
      const mail = world.mail(name);
      return {
        gems: world.gems(name) + mail.reduce((sum, entry) => sum + (entry.itemId === 'gem' ? entry.quantity ?? 0 : 0), 0),
        gold: world.gold(name) + mail.reduce((sum, entry) => sum + (entry.gold ?? 0), 0),
      };
    });
    return held.reduce((sum, one) => ({ gems: sum.gems + one.gems, gold: sum.gold + one.gold }), { gems: 0, gold: 0 });
  }

  /** Files hold no second Ada that a later restart would bring into the game. */
  async copiesAfterRestart(): Promise<string[]> {
    await this.east.save();
    await this.west.save();
    await this.east.reboot();
    await this.west.reboot();
    return this.copies();
  }
}

export const START = { gems: START_GEMS, gold: START_GOLD };
