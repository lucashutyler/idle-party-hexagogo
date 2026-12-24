import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { diffSnapshots } from '../src/game/ContentDiff.js';
import { findContentAdvice } from '../src/game/ContentLint.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const HALL = { id: 'test_hall', name: 'Test hall', icon: '', color: '#888888', traversable: true, guildHall: true };
const SPOT = { col: 90, row: 90 };

let dir: string;
const originalCwd = process.cwd();
let server: Awaited<ReturnType<typeof startServer>>;
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let client: Client;
let versionId: string;
let room: Omit<WorldTileDefinition, 'id'>;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'production');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'halls-'));
  server = await startServer(dir);
  mcp = await import('./mcpToolList.js');
  bundles = await import('../src/game/ContentBundle.js');
}, 60_000);
afterAll(async () => {
  await server.stop();
  vi.unstubAllEnvs();
  process.chdir(originalCwd);
  await fs.rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const { contentStore, versionStore } = server.loop;
  const { DraftEditor } = await import('../src/game/DraftEditor.js');
  client = await mcp.connectMcp({
    contentStore: () => contentStore, versionStore: () => versionStore, draftEditor: new DraftEditor(versionStore, () => contentStore),
    assetStore: server.assetStore, callerLabel: 'tester',
  });
  versionId = (await versionStore.createDraft('Draft', null, contentStore.toSnapshot() as ContentSnapshot)).id;
  const [first] = contentStore.getWorld().tiles;
  room = { mapId: first.mapId, ...SPOT, type: HALL.id, zone: first.zone, name: 'Great Hall' };
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const upsertType = (entry: object = HALL) => use('upsert_content', { type: 'tileTypes', versionId, entry });
const upsertRoom = (extra: object = {}) => use('upsert_tiles', { versionId, tiles: [{ ...room, ...extra }] });
const readRoom = async () => (await use('get_world', { versionId, area: { colMin: 90, colMax: 90, rowMin: 90, rowMax: 90 } })).tiles[0];
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);
const typeIn = (content: ContentSnapshot) => (Object.values(content.tileTypes) as { id: string; guildHall?: true }[]).find(t => t.id === HALL.id)!;
const problems = async (): Promise<string[]> => (await use('validate_draft', { versionId })).problems;

describe('through the MCP server', () => {
  it('writes, reads back and clears a hall type and the guild level', async () => {
    expect(await upsertType({ ...HALL, entryRequirements: { minGuildLevel: 3 } })).toMatchObject({ success: true });
    expect(await use('get_content', { type: 'tileTypes', versionId, id: HALL.id })).toMatchObject({ guildHall: true, entryRequirements: { minGuildLevel: 3 } });
    expect(await upsertRoom({ entryRequirements: { minGuildLevel: 2 } })).toMatchObject({ success: true });
    expect((await readRoom()).entryRequirements).toEqual({ minGuildLevel: 2 });
    await upsertType({ ...HALL, guildHall: undefined });
    expect(typeIn(await snapshot())).not.toHaveProperty('guildHall');
  });

  it.each([{ guildHall: false }, { guildHall: 'yes' }, { traversable: false }])('refuses a hall type with %j', async part => {
    const answer = await upsertType({ ...HALL, ...part });
    expect(answer.rejected ?? answer.error ?? answer.problems).toBeTruthy();
    expect(typeIn(await snapshot())).toBeUndefined();
  });

  it.each([0, 1.5])('validate_draft finds a guild level of %j', async minGuildLevel => {
    await upsertType({ ...HALL, entryRequirements: { minGuildLevel } });
    expect((await problems()).join('\n')).toContain('minGuildLevel must be a whole number of at least 1');
  });

  it('documents halls with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'tileTypes' });
    expect(description).toContain('minGuildLevel');
    const example = new Function(`return ${/e\.g\. (\{id:[^\n]*?guildHall:true[^}]*\}(?:\})?)/.exec(description)![1]}`)();
    expect(await upsertType(example)).toMatchObject({ success: true });
  });

  it('validate_draft finds everything a hall may not hold', async () => {
    await upsertType();
    await upsertRoom();
    const broken = await snapshot();
    const hall = broken.world.tiles.find(t => t.col === SPOT.col && t.row === SPOT.row)!;
    expect((await problems()).filter(p => p.includes('guild hall'))).toEqual([]);
    Object.assign(hall, { shopId: 's', npcId: 'n', dungeonId: 'd', waypoint: { name: 'W' }, inn: { open: true }, worldGate: true, defendable: true, harvest: { loot: [] } });
    const { id: _id, ...second } = hall;
    broken.world.maps.push({ id: 'annex', name: 'Annex', startTile: { col: 0, row: 0 } });
    broken.world.tiles.push({ ...second, id: 'annex-hall', mapId: 'annex', col: 0, row: 0 });
    broken.bossSchedules = [{ id: 'warden', name: 'Warden', description: 'A test.', tileId: hall.id, encounterId: 'none', schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 60 } }] as never;
    await server.loop.versionStore.saveSnapshot(versionId, broken);
    const found = (await problems()).filter(p => p.includes('is a guild hall')).join('\n');
    expect((await problems()).join('\n')).toMatch(/Warden.*which is a guild hall/i);
    for (const what of ['have a harvest node', "be its map's start room", 'have a shop', 'have an NPC', 'be a dungeon entrance', 'be a waypoint', 'be an inn', 'be a world gate', 'guilds fight over']) expect(found).toContain(what);
  });

  it('validate_draft refuses a hall where players start', async () => {
    await upsertType();
    const broken = await snapshot();
    const { startTile, defaultMapId } = broken.world;
    broken.world.tiles.find(t => t.mapId === defaultMapId && t.col === startTile.col && t.row === startTile.row)!.type = HALL.id;
    await server.loop.versionStore.saveSnapshot(versionId, broken);
    expect((await problems()).join('\n')).toContain('be where new players start');
  });
});

describe('over REST', () => {
  it('saves, checks and clears a hall type in live content', async () => {
    const put = async (body: object) => (await server.call('PUT', `/tile-types/${HALL.id}`, body)).status;
    expect(await put(HALL)).toBe(200);
    expect(server.loop.contentStore.getTileType(HALL.id)?.guildHall).toBe(true);
    expect(await put({ ...HALL, guildHall: 'yes' })).toBe(400);
    expect(await put({ ...HALL, traversable: false })).toBe(400);
    const shop = { ...room, shopId: Object.keys(server.loop.contentStore.getAllShops())[0] ?? 'shop' };
    expect((await server.call('PUT', '/world/tile', shop)).status).toBe(400);
    const none = await server.call('PUT', '/world/tile', { ...room, entryRequirements: { minGuildLevel: 0 } });
    expect(none.body.world.tiles.find((t: WorldTileDefinition) => t.col === SPOT.col && t.row === SPOT.row)).not.toHaveProperty('entryRequirements');
    const saved = await server.call('PUT', '/world/tile', { ...room, entryRequirements: { minGuildLevel: 4 } });
    expect(saved.status).toBe(200);
    expect(saved.body.world.tiles.find((t: WorldTileDefinition) => t.col === SPOT.col && t.row === SPOT.row).entryRequirements).toEqual({ minGuildLevel: 4 });
    const { id: _id, guildHall: _hall, ...plain } = HALL;
    expect(await put(plain)).toBe(200);
    expect(server.loop.contentStore.getTileType(HALL.id)?.guildHall).toBeUndefined();
  });
});

describe('live edits that would put a hall where none may be', () => {
  const live = () => server.loop.contentStore;
  const typeOfStart = () => {
    const { startTile, defaultMapId, tiles } = live().getWorld();
    return live().getTileType(tiles.find(t => t.mapId === defaultMapId && t.col === startTile.col && t.row === startTile.row)!.type)!;
  };
  const TYPE = { ...HALL, id: 'live_hall', guildHall: undefined };
  const at = (row: number) => ({ mapId: room.mapId, col: 95, row, type: TYPE.id, zone: room.zone, name: `Annex ${row}` });

  const rows = [90, 91, 92, 93, 94, 95, 96];

  afterAll(async () => {
    for (const row of rows) await live().deleteTile(room.mapId, 95, row);
    await live().deleteTileType(TYPE.id);
    expect(live().getTileType(TYPE.id)).toBeUndefined();
  });

  it('refuses to turn a type into halls while its rooms hold what a hall may not', async () => {
    const put = (body: object) => server.call('PUT', `/tile-types/${TYPE.id}`, body);
    expect((await put(TYPE)).status).toBe(200);
    for (const row of rows) expect((await server.call('PUT', '/world/tile', { ...at(row), waypoint: { cost: 0 } })).status).toBe(200);
    const refused = await put({ ...TYPE, guildHall: true });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain("Room 'Annex 90' is a guild hall, so it can't be a waypoint.");
    expect(refused.body.error).toContain('And 2 more like this.');
    expect(live().getTileType(TYPE.id)?.guildHall).toBeUndefined();
    for (const row of rows) await server.call('PUT', '/world/tile', at(row));
    expect((await put({ ...TYPE, guildHall: true })).status).toBe(200);
  });

  it('refuses a hall where a timed boss rises, from either side', async () => {
    const roomOf = () => live().getWorld().tiles.find(t => t.mapId === room.mapId && t.col === 95 && t.row === 90)!;
    const plain = { ...TYPE, id: 'live_plain', guildHall: undefined };
    expect((await server.call('PUT', `/tile-types/${plain.id}`, plain)).status).toBe(200);
    expect((await server.call('PUT', '/world/tile', { ...at(90), type: plain.id })).status).toBe(200);
    const bosses = vi.spyOn(live(), 'getAllBossSchedules').mockReturnValue({ warden: { id: 'warden', name: 'Warden', tileId: roomOf().id } as never });
    const byType = await server.call('PUT', `/tile-types/${plain.id}`, { ...plain, guildHall: true });
    expect(byType).toMatchObject({ status: 400, body: { error: expect.stringContaining('the timed boss "Warden" rises in it') } });
    const byRoom = await server.call('PUT', '/world/tile', at(90));
    expect(byRoom).toMatchObject({ status: 400, body: { error: expect.stringContaining('the timed boss "Warden" rises in it') } });
    expect(roomOf().type).toBe(plain.id);
    bosses.mockRestore();
    expect((await server.call('PUT', '/world/tile', at(90))).status).toBe(200);
    await live().deleteTileType(plain.id);
  });

  it('refuses a hall as a start room, from either side', async () => {
    const start = typeOfStart();
    const refused = await server.call('PUT', `/tile-types/${start.id}`, { ...start, guildHall: true });
    expect(refused.status).toBe(400);
    expect(live().getTileType(start.id)?.guildHall).toBeUndefined();
    const before = { ...live().getWorld().startTile };
    const moved = await server.call('PUT', '/world/start-tile', { col: 95, row: 90 });
    expect(moved).toMatchObject({ status: 400, body: { error: "Start tile can't be a guild hall." } });
    expect(live().getWorld().startTile).toEqual(before);
  });
});

describe('looks for the hall', () => {
  const LOOK = { id: 'moon', name: 'Moonlit', description: 'Silver.', level: 1, cost: 0, effect: { kind: 'hall_style' } };
  const rules = (perks: object[] = [LOOK]) => ({ killXp: { trash: 1 }, clearXp: 1, memberDailyCap: 100, levels: [{ xp: 100 }], perks });
  const advice = async (): Promise<string[]> => (await use('validate_draft', { versionId })).advice;
  const png = (): Buffer => {
    const bytes = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    bytes.writeUInt32BE(13, 8);
    bytes.write('IHDR', 12, 'ascii');
    bytes.writeUInt32BE(640, 16);
    bytes.writeUInt32BE(360, 20);
    return bytes;
  };

  it('are written as perks without an amount, and pointed out while they change nothing', async () => {
    expect(await use('set_game_rules', { versionId, patch: { guildLevels: rules() } })).toMatchObject({ success: true });
    expect((await snapshot()).gameRules?.guildLevels?.perks[0].effect).toEqual({ kind: 'hall_style' });
    expect((await advice()).join('\n')).toContain('no picture uploaded');
    expect((await advice()).join('\n')).toContain('in a world without one');
    const refused = await use('set_game_rules', { versionId, patch: { guildLevels: rules([{ ...LOOK, effect: { kind: 'hall_style', amount: 3 } }]) } });
    expect(refused.success).not.toBe(true);
  });

  it('take their picture under the perk id, over MCP and REST', async () => {
    await use('set_game_rules', { versionId, patch: { guildLevels: rules() } });
    await upsertType();
    await upsertRoom();
    expect((await use('list_asset_kinds')).kinds['guild-hall']).toMatchObject({ shape: 'any', urlTemplate: '/guild-hall-artwork/{id}.png' });
    const coverage = async () => (await use('get_asset_coverage', { kind: 'guild-hall', versionId })).kinds[0];
    expect(await coverage()).toMatchObject({ required: 1, present: 0, missing: 1 });
    expect(await use('upsert_asset', { kind: 'guild-hall', id: LOOK.id, pngBase64: png().toString('base64') })).toMatchObject({ success: true });
    expect(await coverage()).toMatchObject({ required: 1, present: 1, missing: 0 });
    expect((await advice()).filter(line => line.startsWith('Looks for the guild hall'))).toEqual([]);
    expect(JSON.stringify((await server.call('GET', '/assets/guild-hall')).body)).toContain(LOOK.id);
    expect((await server.call('DELETE', `/assets/guild-hall/${LOOK.id}`)).status).toBe(200);
    expect(await coverage()).toMatchObject({ present: 0 });
  });
});

describe('in versions', () => {
  it('shows in what a deploy changes, and travels between servers', async () => {
    await upsertType({ ...HALL, guildHall: undefined });
    const plain = await snapshot();
    await upsertType();
    await upsertRoom({ entryRequirements: { minGuildLevel: 2 } });
    const now = await snapshot();
    expect(diffSnapshots(plain, now).find(d => d.type === 'tileTypes')!.entries[0].fields).toMatchObject([{ field: 'guildHall' }]);
    const made = bundles.createBundle(server.loop.versionStore.get(versionId)!, now, [], 'Test');
    const { content } = await bundles.unpackBundle(await bundles.packBundle(made));
    expect(typeIn(content).guildHall).toBe(true);
    expect(content.world.tiles.find(t => t.col === SPOT.col && t.row === SPOT.row)!.entryRequirements).toEqual({ minGuildLevel: 2 });
  });

  it('points out a hall no path leads to, and a guild level nobody can reach', async () => {
    await upsertType();
    await upsertRoom({ entryRequirements: { minGuildLevel: 2 } });
    const advice = await findContentAdvice(await snapshot());
    const { id } = await readRoom();
    expect(advice.find(a => a.rule === 'hall-cut-off')?.ids).toEqual([id]);
    expect(advice.find(a => a.rule === 'guild-gate-too-high')?.ids).toEqual([id]);
  });

  it('points out a guild level above the last one, and not one a guild can reach', async () => {
    await upsertType();
    const levels = { killXp: { trash: 1 }, clearXp: 1, memberDailyCap: 100, levels: [{ xp: 100 }], perks: [] };
    await use('set_game_rules', { versionId, patch: { guildLevels: levels } });
    const tooHigh = async (minGuildLevel: number) => {
      await upsertRoom({ entryRequirements: { minGuildLevel } });
      return (await findContentAdvice(await snapshot())).find(a => a.rule === 'guild-gate-too-high');
    };
    expect(await tooHigh(2)).toBeUndefined();
    expect(await tooHigh(3)).toMatchObject({ ids: [(await readRoom()).id], title: expect.stringContaining('above 2') });
  });

  it('advises on dummies: no drops is right in a hall, passive ones alone are not', async () => {
    await upsertType();
    await upsertRoom({ encounterTable: [{ encounterId: 'e_dummy', weight: 1 }, { encounterId: 'e_posts', weight: 1 }] });
    const content = await snapshot();
    const [some] = content.monsters;
    const dummy = { ...some, damage: 0, xp: 0, goldMin: 0, goldMax: 0, drops: [], passive: undefined };
    content.monsters.push({ ...dummy, id: 'dummy' }, { ...dummy, id: 'post', passive: true });
    const encounter = (id: string, ...ids: string[]) => ({ id, name: id, type: 'random', monsterPool: ids.map(monsterId => ({ monsterId, min: 1, max: 1 })), roomMax: 1 });
    content.encounters!.push(encounter('e_dummy', 'dummy', 'post') as never, encounter('e_posts', 'post') as never);
    const idsOf = async (rule: string) => (await findContentAdvice(content)).find(a => a.rule === rule)?.ids ?? [];
    expect(await idsOf('hall-encounter-passive')).toEqual(['e_posts']);
    for (const rule of ['monster-no-drops', 'hall-monster-pays', 'hall-monster-fights']) expect(await idsOf(rule)).not.toContain('dummy');
    content.zones.find(z => z.id !== room.zone && content.world.tiles.some(t => t.zone === z.id && !t.encounterTable?.length))!.encounterTable.push({ encounterId: 'e_dummy', weight: 1 });
    expect(await idsOf('monster-no-drops')).toContain('dummy');
  });

  it('doesn\'t count drops of monsters met only in a hall, which pay nothing', async () => {
    await upsertType();
    await upsertRoom({ encounterTable: [{ encounterId: 'e_carrier', weight: 1 }] });
    const content = await snapshot();
    content.items.push({ id: 'chair', name: 'Chair', rarity: 'common', furnishing: { width: 1, height: 1 } } as never);
    content.monsters.push({ ...content.monsters[0], id: 'carrier', drops: [{ itemId: 'chair', chance: 1 }] } as never);
    content.encounters!.push({ id: 'e_carrier', name: 'Carrier', type: 'random', monsterPool: [{ monsterId: 'carrier', min: 1, max: 1 }], roomMax: 1 } as never);
    const unsupplied = async () => (await findContentAdvice(content)).find(a => a.rule === 'furniture-unsupplied')?.ids ?? [];
    expect(await unsupplied()).toContain('chair');
    content.zones.find(z => z.id !== room.zone && content.world.tiles.some(t => t.zone === z.id && !t.encounterTable?.length))!.encounterTable.push({ encounterId: 'e_carrier', weight: 1 });
    expect(await unsupplied()).not.toContain('chair');
  });
});
