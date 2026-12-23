import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DEFAULT_MAP_ID, SEED_SKILL_SLOT_SCHEDULES, createSimBatch, newCharacter, prepareSim } from '@idle-party-rpg/shared';
import type { SimContent } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import type { SimulateArgs } from '../src/mcp/tools/simulateTools.js';

// The stores read process.cwd() at import, so they are imported after the chdir below.
let router: typeof import('../src/mcp/McpEndpoint.js').createMcpRouter;
let tools: typeof import('../src/mcp/tools/simulateTools.js');
let runnerModule: typeof import('../src/mcp/SimulationRunner.js');
let store: InstanceType<typeof import('../src/game/ContentStore.js').ContentStore>;
let versions: InstanceType<typeof import('../src/game/VersionStore.js').VersionStore>;
let http: Server;
let url: URL;
let tmpDir: string;
let draftId: string;
const originalCwd = process.cwd();

const DUEL = [{ encounterId: 'duel', weight: 1 }];
const ITEM = { rarity: 'common' as const };

function testContent(seed: ContentSnapshot): ContentSnapshot {
  const guard = { className: 'Knight', maxHp: 80, baseDamage: 6, skillIds: [], emoji: '' };
  return {
    ...seed,
    items: [
      ...seed.items,
      { ...ITEM, id: 'blade', name: 'Blade', equipSlot: 'mainhand', bonusAttackMin: 3, bonusAttackMax: 5, classRestriction: ['Knight'] },
      { ...ITEM, id: 'maul', name: 'Maul', equipSlot: 'twohanded', bonusAttackMin: 3, bonusAttackMax: 5 },
      { ...ITEM, id: 'charm', name: 'Charm', equipSlot: 'necklace', grantedSkillIds: ['mage_magic_missile'] },
      { ...ITEM, id: 'rock', name: 'Rock' },
      { ...ITEM, id: 'brew', name: 'Brew', potion: { kind: 'heal', amount: 5 } },
      { ...ITEM, id: 'tonic', name: 'Tonic', elixir: { durationMinutes: 10, bonuses: { flatHp: 500 } } },
    ],
    zones: [...seed.zones, { id: 'quiet', displayName: 'Quiet', levelRange: [1, 1], encounterTable: [] }],
    encounters: [...(seed.encounters ?? []), { id: 'duel', name: 'A Duel', type: 'random', monsterPool: [{ monsterId: 'goblin', min: 1, max: 1 }] }],
    henchmen: [{ ...guard, id: 'guard', name: 'Guard', level: 3 }, { ...guard, id: 'titan', name: 'Titan', level: 900 }],
    dungeons: [{ id: 'hall', name: 'Hall', floors: [{ floorNumber: 1, encounterTable: DUEL, gridShape: { cols: 4, rows: 2 } }] }],
    world: {
      ...seed.world,
      tiles: [...seed.world.tiles, {
        id: 'den', mapId: DEFAULT_MAP_ID, col: 90, row: 90, type: 'forest', zone: 'hatchetmill', name: 'Den', encounterTable: DUEL,
        effects: [{ target: { kind: 'party' }, damagePercent: 500, window: { fromHour: 18, toHour: 22 } }],
      }],
    },
  } as unknown as ContentSnapshot;
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'simulate-battle-'));
  process.chdir(tmpDir);
  const { ContentStore } = await import('../src/game/ContentStore.js');
  const { VersionStore } = await import('../src/game/VersionStore.js');
  const { AssetStore } = await import('../src/game/AssetStore.js');
  ({ createMcpRouter: router } = await import('../src/mcp/McpEndpoint.js'));
  tools = await import('../src/mcp/tools/simulateTools.js');
  runnerModule = await import('../src/mcp/SimulationRunner.js');
  store = new ContentStore();
  await store.load();
  await store.replaceAll(testContent(store.toSnapshot()));
  versions = new VersionStore();
  await versions.load();
  const draft = store.toSnapshot();
  const goblin = draft.monsters.find(m => m.id === 'goblin')!;
  const ogre = { ...goblin, id: 'ogre', name: 'Draft Ogre', hp: 5 };
  draftId = (await versions.createDraft('test', null, {
    ...draft, henchmen: undefined, monsters: [...draft.monsters, ogre],
    encounters: [...draft.encounters, { id: 'ogres', name: 'Ogres', type: 'random', monsterPool: [{ monsterId: 'ogre', min: 1, max: 1 }] }],
  } as ContentSnapshot)).id;

  const app = express();
  app.use(express.json());
  app.use('/mcp', router({
    contentStore: () => store,
    versionStore: () => versions,
    assetStore: new AssetStore(),
    adminAuth: { resolvePrincipal: (req: express.Request) => ({ ok: true, principal: { label: req.headers.authorization } }) } as never,
  }));
  http = app.listen(0, '127.0.0.1');
  await new Promise(resolve => http.once('listening', resolve));
  url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
});

afterAll(async () => {
  http.closeAllConnections();
  await new Promise(resolve => http.close(resolve));
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

let callers = 0;

async function connect(caller = `caller-${callers++}`): Promise<Client> {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${caller}` } } }));
  return client;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = any;

async function ask(client: Client, args: Record<string, unknown>): Promise<Reply> {
  const { content, isError } = await client.callTool({ name: 'simulate_battle', arguments: args }) as { content: { text: string }[]; isError?: boolean };
  return isError ? { invalid: content[0].text } : JSON.parse(content[0].text);
}

async function simulate(args: Partial<SimulateArgs> = {}, caller?: string): Promise<Reply> {
  const client = await connect(caller);
  try {
    return await ask(client, { party: [{ className: 'Knight', level: 5 }], fight: { encounterId: 'duel' }, runs: 5, ...args });
  } finally {
    await client.close();
  }
}

const knight = (extra: Record<string, unknown> = {}) => [{ className: 'Knight' as const, level: 5, ...extra }];

describe('simulate_battle over HTTP', () => {
  it('gives the same answer for the same input, and other dice for another seed', async () => {
    const first = await simulate();
    expect(await simulate()).toEqual(first);
    expect(first).toMatchObject({ versionId: null, seed: 1, fight: { encounterId: 'duel', name: 'A Duel' }, notes: [], log: { run: 1, result: 'victory', omitted: 0 } });
    expect(first.log.lines[0]).toMatch(/^\d+:\d\d \S/);
    expect(first).not.toHaveProperty('stoppedEarly');
    expect((await simulate({ seed: 2 })).log.lines).not.toEqual(first.log.lines);
  });

  it('reports what the shared simulator reports', async () => {
    const { monsters, items, zones, encounters, skills } = store.toSnapshot();
    const table = <T extends { id: string }>(list: T[]) => Object.fromEntries(list.map(entry => [entry.id, entry]));
    const content = {
      monsters: table(monsters), items: table(items), zones: table(zones), encounters: table(encounters), sets: {}, henchmen: {},
      skills: { skills: table(skills), slotSchedules: SEED_SKILL_SLOT_SCHEDULES },
    } as SimContent;
    const fight = prepareSim({ characters: [newCharacter('Knight', 5, 5, 'Knight', content)], hires: [], place: { table: DUEL } }, content);
    if ('problem' in fight) throw new Error(fight.problem);
    const batch = createSimBatch(fight, 7, 3);
    while (!batch.done) batch.advance(1000);
    expect((await simulate({ runs: 7, seed: 3 })).report).toEqual(batch.report());
  });

  it('fights a draft without touching live, and fills old gaps from live', async () => {
    const live = JSON.stringify(store.toSnapshot());
    const reply = await simulate({ versionId: draftId, fight: { encounterId: 'ogres' }, hires: [{ henchmanId: 'guard' }] });
    expect(reply).toMatchObject({ versionId: draftId, notes: [] });
    expect(reply.report.monsters.map((m: { name: string }) => m.name)).toEqual(['Draft Ogre']);
    expect(reply.report.party.map((m: { name: string }) => m.name)).toEqual(['Knight', 'Guard']);
    expect((await simulate({ fight: { encounterId: 'ogres' } })).error).toBe('There is no encounter "ogres" in this version.');
    expect(JSON.stringify(store.toSnapshot())).toBe(live);
  });

  it('fights in a zone, a room at an hour, and on a dungeon floor', async () => {
    expect((await simulate({ fight: { zoneId: 'hatchetmill' } })).report.runs).toBe(5);
    const at = (utcHour: number) => simulate({ fight: { roomId: 'den' }, utcHour });
    const [day, evening] = [await at(12), await at(19)];
    expect(evening.fight).toEqual({ roomId: 'den', name: 'Den', utcHour: 19 });
    expect(evening.report.partyDealt).toBeGreaterThan(day.report.partyDealt);
    const floor = await simulate({ fight: { dungeonId: 'hall', floor: 1 }, hires: [{ henchmanId: 'guard' }] });
    expect(floor.fight.name).toBe('Hall');
    expect(floor.report.party).toHaveLength(1);
    expect(floor.notes).toEqual(['Left out of the fight: Guard. Hires can\'t enter a dungeon.']);
  });

  it('spares a lone fighter part of the level gap under the version\'s own rule, but not in a dungeon', async () => {
    const snapshot = store.toSnapshot();
    const goblin = snapshot.monsters.find(m => m.id === 'goblin')!;
    const { id } = await versions.createDraft('helped', null, { ...snapshot, gameRules: { soloHelp: { knightPercent: 75 } } });
    const { id: plain } = await versions.createDraft('plain', null, snapshot);
    const taken = async (versionId: string, extra: Partial<SimulateArgs> = {}) =>
      (await simulate({ versionId, changes: [{ target: 'monster', id: goblin.id, field: 'level', value: 9 }], ...extra })).changed.partyTaken;
    expect(await taken(id)).toBeLessThan(await taken(plain));
    const same = async (extra: Partial<SimulateArgs>) => expect(await taken(id, extra)).toBe(await taken(plain, extra));
    await same({ fight: { dungeonId: 'hall', floor: 1 } });
    await same({ hires: [{ henchmanId: 'guard' }] });
  });

  it('says when the fallback monsters stood in and when a hire is too strong to come', async () => {
    const { notes } = await simulate({ fight: { zoneId: 'quiet' }, hires: [{ henchmanId: 'titan' }] });
    expect(notes).toEqual([expect.stringContaining('fallback monsters'), expect.stringContaining('Titan')]);
  });

  it('says when a change keeps a hire out, or lets one in', async () => {
    const sides = ({ report, changed }: Reply) => [report, changed].map(side => side.party.map((m: Reply) => m.name));
    const hires = [{ henchmanId: 'guard' }, { henchmanId: 'titan' }];
    const level = (id: string, value: number) => ({ target: 'henchman' as const, id, field: 'level', value });

    const out = await simulate({ hires, changes: [level('guard', 900)] });
    expect(sides(out)).toEqual([['Knight', 'Guard'], ['Knight']]);
    expect(out.notes).toEqual([expect.stringMatching(/^Left out of the fight: Titan\./), expect.stringMatching(/^Left out of `changed` but fighting in `report`: Guard\./)]);

    const joined = await simulate({ hires, changes: [level('titan', 3)] });
    expect(sides(joined)).toEqual([['Knight', 'Guard'], ['Knight', 'Guard', 'Titan']]);
    expect(joined.notes).toEqual([expect.stringMatching(/^Left out of `report` but fighting in `changed`: Titan\./)]);
  });

  it('shows where hires stand, by the names in the report', async () => {
    const { hires, report } = await simulate({ hires: [{ henchmanId: 'guard' }, { henchmanId: 'guard', gridPosition: 0 }] });
    expect(hires.map((h: Reply) => [h.henchmanId, h.gridPosition])).toEqual([['guard', 2], ['guard', 0]]);
    expect(hires.map((h: Reply) => h.name)).toEqual(report.party.slice(1).map((m: Reply) => m.name));
    expect((await simulate()).hires).toEqual([]);
  });

  it('names monsters the version lacks, and encounters that have none', async () => {
    const ghost = { monsterId: 'ghost', min: 1, max: 1 };
    const versionId = await draftWith({ encounters: [
      { id: 'half', name: 'Half', type: 'random', monsterPool: [{ monsterId: 'goblin', min: 1, max: 1 }, ghost] },
      { id: 'placed', name: 'Placed', type: 'explicit', placements: [{ monsterId: 'goblin', gridPosition: 4 }, { monsterId: 'ghost', gridPosition: 1 }] },
      { id: 'none', name: 'None', type: 'random', monsterPool: [ghost] },
    ] });
    const notes = async (encounterId: string) => (await simulate({ versionId, fight: { encounterId } })).notes;
    expect(await notes('half')).toEqual(['Monsters missing from this version, so not fought: ghost (in Half).']);
    expect(await notes('placed')).toEqual(['Monsters missing from this version, so not fought: ghost (in Placed).']);
    expect(await notes('none')).toEqual([expect.stringMatching(/fallback monsters were fought in their place: none\.$/)]);
  });

  it.each([
    ['a pool count that never ends', { monsterPool: [{ monsterId: 'goblin', min: 1e17, max: 1e17 }] }, /pool entry 0 \(goblin\) min must be a whole number from 0 to 99/],
    ['a pool count below 0', { monsterPool: [{ monsterId: 'goblin', min: -1, max: 1 }] }, /min must be a whole number/],
    ['a pool entry without a max', { monsterPool: [{ monsterId: 'goblin', min: 1 }] }, /max must be a whole number/],
    ['a huge roomMax', { monsterPool: [{ monsterId: 'goblin', min: 1, max: 1 }], roomMax: 2000 }, /roomMax must be a whole number from 1 to 9/],
    ['more placed monsters than fit', { type: 'explicit', placements: Array(10).fill({ monsterId: 'goblin', gridPosition: 4 }) }, /places 10 monsters, but its grid holds 9/],
  ])('refuses an encounter with %s, and validate_draft points it out', async (_, encounter, message) => {
    const versionId = await draftWith({ encounters: [{ id: 'bad', name: 'Bad', type: 'random', ...encounter }] });
    expect((await simulate({ versionId, fight: { encounterId: 'bad' } })).error).toMatch(message);
    const client = await connect();
    const { content } = await client.callTool({ name: 'validate_draft', arguments: { versionId } }) as { content: { text: string }[] };
    await client.close();
    expect(JSON.parse(content[0].text).advice).toContainEqual(expect.stringMatching(/monster counts no fight can use.*\(1\): bad\.$/));
  });

  it('reads old items as a deploy would', async () => {
    const versionId = await draftWith({ items: [
      { ...ITEM, id: 'old_maul', name: 'Old Maul', equipSlot: 'mainhand', twoHanded: true, classRestriction: 'Knight' },
      { ...ITEM, id: 'shield', name: 'Shield', equipSlot: 'offhand' },
    ] });
    const { party, notes } = await simulate({ versionId, party: knight({ gear: ['shield', 'old_maul'] }) });
    expect(party[0].gear).toEqual({ mainhand: 'old_maul', offhand: 'old_maul' });
    expect(notes).toEqual([expect.stringContaining('shield')]);
  });

  it('shows the gear, skills, names and places that were used', async () => {
    const { party, notes } = await simulate({
      party: [...knight({ gear: ['blade', 'maul'] }), ...knight({ gridPosition: 5, potions: ['brew'], elixirItemId: 'tonic' }), { className: 'Mage', level: 60, name: 'Zed' }],
    });
    expect(party.map((m: Reply) => [m.name, m.gridPosition])).toEqual([['Knight', 2], ['Knight 2', 5], ['Zed', 8]]);
    expect(party[0].gear).toEqual({ mainhand: 'maul', offhand: 'maul' });
    expect(notes).toEqual(['Knight: not worn, because later gear takes the same slot: blade.']);
    expect(party[1]).toMatchObject({ potions: ['brew'], elixirItemId: 'tonic' });
    expect(party[2].skills.filter(Boolean).length).toBeGreaterThan(1);
  });

  it('takes chosen skills and an order for them', async () => {
    const start = (await simulate({ party: knight({ level: 60 }) })).party[0].skills as (string | null)[];
    const skills = start.map((id, slot) => (slot === 0 ? id : null));
    const { party } = await simulate({ party: knight({ level: 60, skills: skills.slice(0, 1), actionOrder: [skills[0]] }) });
    expect(party[0]).toMatchObject({ skills, actionOrder: [skills[0]] });
  });

  it('compares changes on the same seeds', async () => {
    const reply = await simulate({ changes: [{ target: 'monster', id: 'goblin', field: 'hp', value: 5000 }, { target: 'character', id: 'Knight', field: 'level', value: 1 }] });
    expect(reply.changed.runs).toBe(reply.report.runs);
    expect(reply.changed.medianMs).toBeGreaterThan(reply.report.medianMs);
    expect(reply.report).toEqual((await simulate()).report);
  });

  it('leaves the log out for logRun 0 and logs the fight asked for', async () => {
    expect(await simulate({ logRun: 0 })).not.toHaveProperty('log');
    const seventh = await simulate({ logRun: 7 });
    expect(seventh.log.run).toBe(7);
    expect(seventh.log.lines).not.toEqual((await simulate()).log.lines);
  });

  it('cuts the middle out of a long log', async () => {
    const { log } = await simulate({
      runs: 1, party: Array.from({ length: 5 }, () => knight({ level: 30 })[0]),
      changes: [], fight: { encounterId: 'duel' }, versionId: await toughDraft(),
    });
    expect(log.lines).toHaveLength(300);
    expect(log.omitted).toBeGreaterThan(0);
    const seconds = (line: string) => line.split(' ')[0].split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
    expect(seconds(log.lines[299])).toBe(Math.floor(log.durationMs / 1000));
  });

  it.each([
    ['an unknown version', { versionId: 'gone' }, /Version 'gone' no longer exists/],
    ['an unknown item', { party: knight({ gear: ['nope'] }) }, /no item "nope"/],
    ['an id that is a built-in name', { fight: { encounterId: 'constructor' } }, /no encounter "constructor"/],
    ['an item that cannot be worn', { party: knight({ gear: ['rock'] }) }, /can't be worn/],
    ['gear for another class', { party: [{ className: 'Mage' as const, level: 5, gear: ['blade'] }] }, /a Mage can't wear Blade/],
    ['an unknown skill', { party: knight({ skills: ['nope'] }) }, /no skill "nope"/],
    ['another class\'s skill', { party: knight({ level: 60, skills: ['mage_magic_missile'] }) }, /can't put "mage_magic_missile"/],
    ['too many skills', { party: knight({ skills: Array(20).fill(null) }) }, /skill slots, not 20/],
    ['an order with a skill that is not equipped', { party: knight({ actionOrder: ['mage_ignite'] }) }, /neither an equipped skill/],
    ['a potion that is none', { party: knight({ potions: ['rock'] }) }, /not a potion/],
    ['an elixir that is none', { party: knight({ elixirItemId: 'rock' }) }, /not an elixir/],
    ['an unknown henchman', { hires: [{ henchmanId: 'nope' }] }, /no henchman "nope"/],
    ['too many members', { party: Array.from({ length: 5 }, () => knight()[0]), hires: [{ henchmanId: 'guard' }] }, /at most 5 members/],
    ['a shared place', { party: [...knight({ gridPosition: 4 }), ...knight({ gridPosition: 4 })] }, /same place/],
    ['a shared name', { party: [...knight({ name: 'A' }), ...knight({ name: 'A' })] }, /same name/],
    ['no fight', { fight: {} }, /exactly one/],
    ['two fights', { fight: { zoneId: 'quiet', encounterId: 'duel' } }, /exactly one/],
    ['a dungeon without a floor', { fight: { dungeonId: 'hall' } }, /go together/],
    ['a floor that is not there', { fight: { dungeonId: 'hall', floor: 2 } }, /has 1 floors/],
    ['an unknown dungeon', { fight: { dungeonId: 'nope', floor: 1 } }, /no dungeon "nope"/],
    ['an unknown zone', { fight: { zoneId: 'nope' } }, /no zone "nope"/],
    ['an unknown room', { fight: { roomId: 'nope' } }, /no room "nope"/],
    ['a change to nothing', { changes: [{ target: 'monster' as const, id: 'nope', field: 'hp', value: 1 }] }, /no monster "nope"/],
    ['a change to a field it lacks', { changes: [{ target: 'monster' as const, id: 'goblin', field: 'xp', value: 1 }] }, /no xp to change/],
  ])('refuses %s', async (_, args, message) => {
    expect((await simulate(args as Partial<SimulateArgs>)).error).toMatch(message);
  });

  it.each([
    ['no party', { party: [] }],
    ['a class that does not exist', { party: [{ className: 'Baker', level: 1 }] }],
    ['too many fights', { runs: 501 }],
    ['too many changes', { changes: Array(21).fill({ target: 'monster', id: 'goblin', field: 'hp', value: 1 }) }],
    ['a misspelled field', { party: knight({ gera: ['blade'] }) }],
  ])('turns away %s', async (_, args) => {
    expect(await simulate(args as unknown as Partial<SimulateArgs>)).toHaveProperty('invalid');
  });

  it('allows ten calls a minute for each caller', async () => {
    for (let i = 0; i < 10; i++) expect(await simulate({ runs: 1 }, 'busy')).toHaveProperty('report');
    expect((await simulate({ runs: 1 }, 'busy')).error).toMatch(/at most 10 a minute/);
    expect(await simulate({ runs: 1 }, 'other')).toHaveProperty('report');
  });

  it('runs one, lets two wait, turns the next away, and forgets those who hang up', async () => {
    const versionId = await toughDraft();
    const clients = await Promise.all([connect(), connect(), connect()]);
    const queued = vi.spyOn(runnerModule.SimulationRunner.prototype, 'run');
    const long = clients.map(client => ask(client, { party: knight(), fight: { encounterId: 'duel' }, runs: 500, versionId }).catch(() => 'gone'));
    await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(3), 10_000);
    queued.mockRestore();
    expect((await simulate({ runs: 1 })).error).toMatch(/running or waiting/);
    await Promise.all(clients.map(client => client.close()));
    expect(await Promise.all(long)).toEqual(['gone', 'gone', 'gone']);
    await vi.waitFor(async () => expect(await simulate({ runs: 1 })).toHaveProperty('report'), 5000);
  }, 20_000);
});

/** A version with these entries on top of live content. */
async function draftWith(extra: { encounters?: object[]; items?: object[] }): Promise<string> {
  const { encounters = [], items, ...rest } = store.toSnapshot();
  const snapshot = { ...rest, encounters: [...encounters, ...(extra.encounters ?? [])], items: [...items, ...(extra.items ?? [])] };
  return (await versions.createDraft('extra', null, snapshot as ContentSnapshot)).id;
}

let toughId: string | undefined;

/** A version whose goblin takes a very long time to beat. */
async function toughDraft(): Promise<string> {
  if (toughId) return toughId;
  const snapshot = store.toSnapshot();
  toughId = (await versions.createDraft('tough', null, { ...snapshot, monsters: snapshot.monsters.map(m => (m.id === 'goblin' ? { ...m, hp: 200_000, damage: 1 } : m)) })).id;
  return toughId;
}

class TickingClock {
  t = 0;
  private due: { at: number; fn: () => void; id: number }[] = [];
  private ids = 0;

  /** Every look at the clock costs `costMs`, standing in for the fighting between looks. */
  constructor(private readonly costMs: number) {}

  now = (): number => (this.t += this.costMs);
  setTimeout = (fn: () => void, ms: number): unknown => {
    this.due.push({ at: this.t + ms, fn, id: ++this.ids });
    return this.ids;
  };
  clearTimeout = (handle: unknown): void => { this.due = this.due.filter(timer => timer.id !== handle); };

  get pending(): number { return this.due.length; }

  fire(): boolean {
    const next = this.due.shift();
    if (!next) return false;
    this.t = Math.max(this.t, next.at);
    next.fn();
    return true;
  }
}

describe('simulate_battle against the clock', () => {
  async function callWith(clock: TickingClock, args: Record<string, unknown>): Promise<Reply> {
    const server = new McpServer({ name: 'test', version: '1' });
    tools.registerSimulateTools(server, {
      contentStore: () => store, versionStore: () => versions, simulations: new runnerModule.SimulationRunner(clock), callerLabel: 'me',
    } as never);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(b);
    let reply: Reply;
    const asked = ask(client, { party: knight(), fight: { encounterId: 'duel' }, ...args }).then(r => { reply = r; });
    while (!reply) {
      clock.fire();
      await new Promise(resolve => setImmediate(resolve));
    }
    await asked;
    await client.close();
    return reply;
  }

  it('returns what it has when time runs out, with as many fights on both sides', async () => {
    const changes = [{ target: 'monster', id: 'goblin', field: 'hp', value: 400 }];
    const reply = await callWith(new TickingClock(4), { runs: 500, changes });
    expect(reply.stoppedEarly).toBe(true);
    expect(reply.report.runs).toBeGreaterThan(0);
    expect(reply.report.runs).toBeLessThan(500);
    expect(reply.changed.runs).toBe(reply.report.runs);
    expect(reply.notes).toEqual([expect.stringMatching(/Stopped after 15 seconds with \d+ of 500/)]);
    const whole = await callWith(new TickingClock(0), { runs: reply.report.runs, changes });
    expect(whole).not.toHaveProperty('stoppedEarly');
    expect([reply.report, reply.changed]).toEqual([whole.report, whole.changed]);
  });

  it('says so when not even one fight finished', async () => {
    const long = { versionId: await toughDraft(), logRun: 0 };
    expect((await callWith(new TickingClock(4000), long)).error).toMatch(/^No fight finished in 15 seconds/);
    const changes = [{ target: 'monster', id: 'goblin', field: 'damage', value: 2 }];
    expect((await callWith(new TickingClock(4000), { ...long, changes })).error).toMatch(/^No fight finished both with and without the changes/);
  });

  it('still returns the log when no counted fight finished', async () => {
    const versionId = await toughDraft();
    const party = Array.from({ length: 5 }, () => knight({ level: 30 })[0]);
    const cut = await callWith(new TickingClock(4), { versionId, party });
    expect(cut).toMatchObject({ stoppedEarly: true, log: { run: 1, result: 'unfinished' }, notes: [expect.stringMatching(/only the log of fight 1 as far as it got/)] });
    expect(cut.log.lines.length).toBeGreaterThan(0);
    expect(cut).not.toHaveProperty('report');

    const changes = [{ target: 'monster', id: 'goblin', field: 'hp', value: 200_000 }, { target: 'monster', id: 'goblin', field: 'damage', value: 1 }];
    const logged = await callWith(new TickingClock(4), { party, changes });
    expect(logged).toMatchObject({ stoppedEarly: true, log: (await simulate({ party })).log, notes: [expect.stringMatching(/only the log of fight 1\. /)] });
    expect(logged).not.toHaveProperty('report');
    expect(logged).not.toHaveProperty('changed');
  });
});

describe('SimulationRunner', () => {
  const job = (steps: number) => ({ left: steps, get done() { return this.left <= 0; }, advance(n: number) { this.left -= n; } });

  it('works in short slices and rests four times as long', async () => {
    const clock = new TickingClock(1);
    const runner = new runnerModule.SimulationRunner(clock);
    const long = job(32 * 100);
    const end = runner.run(long)!;
    let busy = 0;
    const begun = clock.t;
    while (clock.pending > 0) {
      const at = clock.t;
      const waited = (clock as unknown as { due: { at: number }[] }).due[0].at;
      clock.fire();
      const slice = clock.t - Math.max(at, waited);
      expect(slice).toBeLessThanOrEqual(runnerModule.SIMULATION_SLICE_MS + 5);
      busy += slice;
    }
    expect(await end).toBe('done');
    expect(busy / (clock.t - begun)).toBeLessThan(0.35);
  });

  it('runs jobs in turn, drops a cancelled one, and carries on after a failure', async () => {
    const clock = new TickingClock(1);
    const runner = new runnerModule.SimulationRunner(clock);
    const stop = new AbortController();
    const order: string[] = [];
    const broken = { done: false, advance: () => { throw new Error('broken'); } };
    const first = runner.run(broken)!.catch((err: Error) => order.push(err.message));
    const second = runner.run(job(64), stop.signal)!.then(end => order.push(end));
    const third = runner.run(job(64))!.then(end => order.push(end));
    expect(runner.run(job(1))).toBeNull();
    stop.abort();
    expect(runner.full).toBe(false);
    while (clock.fire());
    await Promise.all([first, second, third]);
    expect(order.sort()).toEqual(['broken', 'cancelled', 'done']);
    expect(await runner.run(job(1), stop.signal)).toBe('cancelled');
    expect(clock.pending).toBe(0);
  });
});
