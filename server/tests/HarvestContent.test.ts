import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HarvestNode, TileTypeDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import { removeBrokenLinks } from '../src/game/BrokenLinks.js';
import { findContentAdvice } from '../src/game/ContentLint.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const NODE: HarvestNode = { name: 'Copper seam', icon: '⛏️', verb: 'Mine', waitMinutes: 120, minLevel: 2, loot: [{ itemId: 'test_ore', chance: 1, minQty: 1, maxQty: 3 }] };
const ORE = { id: 'test_ore', name: 'Test Ore', rarity: 'common' };
const SPOT = { col: 90, row: 90 };

let dir: string;
const originalCwd = process.cwd();
let server: Awaited<ReturnType<typeof startServer>>;
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let client: Client;
let versionId: string;
let type: TileTypeDefinition;
let room: Omit<WorldTileDefinition, 'id'>;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'production');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'harvest-'));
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
  type = { id: 'test_quarry', name: 'Quarry', icon: '', color: '#888888', traversable: true };
  room = { mapId: first.mapId, ...SPOT, type: first.type, zone: first.zone, name: 'Old Pit' };
  await use('upsert_content', { type: 'items', versionId, entry: ORE });
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const upsertType = (extra: object = {}) => use('upsert_content', { type: 'tileTypes', versionId, entry: { ...type, ...extra } });
const upsertRoom = (extra: object = {}) => use('upsert_tiles', { versionId, tiles: [{ ...room, ...extra }] });
const readRoom = async () => (await use('get_world', { versionId, area: { colMin: 90, colMax: 90, rowMin: 90, rowMax: 90 } })).tiles[0];
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);

describe('through the MCP server', () => {
  it('writes, reads back, replaces and clears nodes on tile types and rooms', async () => {
    expect(await upsertType({ harvest: NODE })).toMatchObject({ success: true });
    expect(await use('get_content', { type: 'tileTypes', id: type.id, versionId })).toMatchObject({ harvest: NODE });

    expect(await upsertRoom({ harvest: NODE })).toMatchObject({ success: true });
    expect((await readRoom()).harvest).toEqual(NODE);
    expect((await use('get_world', { versionId, fields: ['name', 'harvest'], format: 'table' })).columns).toEqual(['name', 'harvest']);
    expect(await upsertRoom({ harvest: 'none' })).toMatchObject({ success: true });
    expect((await readRoom()).harvest).toBe('none');
    expect(await upsertRoom()).toMatchObject({ clearedFields: [{ cleared: { harvest: 'none' } }] });
    expect(await readRoom()).not.toHaveProperty('harvest');
  });

  it('keeps a node beside a guild reward in the same room', async () => {
    const both = { harvest: NODE, defendable: { gold: 50, items: [{ itemId: ORE.id, quantity: 2 }], to: 'bank' } };
    expect(await upsertRoom(both)).toMatchObject({ success: true });
    expect(await readRoom()).toMatchObject(both);
    const put = await server.request('PUT', `/api/admin/world/tile?versionId=${versionId}`, { ...room, ...both, name: 'Deep Pit' });
    expect(put.status).toBe(200);
    expect(await readRoom()).toMatchObject({ ...both, name: 'Deep Pit' });

    const content = await snapshot();
    const pit = content.world.tiles.find(t => t.name === 'Deep Pit')!;
    (pit.harvest as HarvestNode).loot.push({ itemId: 'nowhere', chance: 1 });
    pit.defendable!.items!.push({ itemId: 'nowhere', quantity: 1 });
    expect(removeBrokenLinks(content, { type: 'rooms', id: pit.id })).toBe(2);
    expect(pit).toMatchObject(both);
  });

  it('refuses bad nodes and saves nothing', async () => {
    expect(await upsertType({ harvest: { ...NODE, waitMinutes: 1 } })).toMatchObject({ error: expect.stringContaining('waitMinutes') });
    expect(await upsertType({ harvest: { ...NODE, waits: 60 } })).toMatchObject({ error: expect.stringContaining("'waits'") });
    expect(await upsertType({ harvest: 'none' })).toMatchObject({ error: expect.stringContaining('object') });
    expect(await use('get_content', { type: 'tileTypes', id: type.id, versionId })).toHaveProperty('error');
    expect(await upsertRoom({ harvest: { ...NODE, loot: [] } })).toHaveProperty('rejected');
    expect(await upsertRoom({ harvest: { ...NODE, loot: [{ itemId: 'test_ore', chance: 1, minQty: 5, maxQty: 2 }] } })).toMatchObject({ error: expect.stringContaining('above maxQty') });
    expect(await readRoom()).toBeUndefined();
  });

  it('documents the node with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'tileTypes' });
    const example = /e\.g\. harvest:(\{.*?\}\]\})/.exec(description)![1];
    const harvest = new Function(`return ${example}`)() as HarvestNode;
    expect(await upsertType({ harvest })).toMatchObject({ success: true });
  });

  it('validate_draft finds unknown items, and notes unreachable nodes and ones that can come up empty', async () => {
    await upsertType({ traversable: false, harvest: { ...NODE, loot: [{ itemId: 'test_ore', chance: 0.5 }] } });
    await upsertRoom({ harvest: { ...NODE, loot: [{ itemId: 'test_ore', chance: 1 }, { itemId: 'nowhere', chance: 1 }] } });
    const { problems, info } = await use('validate_draft', { versionId });
    expect(problems.filter((p: string) => p.includes('harvest'))).toEqual([expect.stringMatching(/Old Pit.*unknown item 'nowhere'/)]);
    expect(info.filter((p: string) => p.includes('harvest'))).toEqual([
      expect.stringMatching(/test_quarry.*can't be walked into/), expect.stringMatching(/test_quarry.*come up empty/),
    ]);
  });

  it('keeps an item a node gives from being deleted', async () => {
    const remove = () => use('delete_content', { type: 'items', versionId, id: ORE.id });
    await upsertType({ harvest: NODE });
    expect(await remove()).toMatchObject({ error: expect.stringContaining('tile type "Quarry"') });
    await upsertType();
    await upsertRoom({ harvest: NODE });
    expect(await remove()).toMatchObject({ error: expect.stringContaining('room "Old Pit"') });
    await upsertRoom({ harvest: 'none' });
    expect(await remove()).toMatchObject({ success: true });
  });

  it('replace_text reaches node names', async () => {
    await upsertType({ harvest: NODE });
    await upsertRoom({ harvest: NODE });
    const result = await use('replace_text', { versionId, find: 'Copper', replace: 'Silver', types: ['rooms', 'tileTypes'], dryRun: false });
    expect(result.changes.map((c: { type: string; field: string }) => [c.type, c.field])).toEqual([['rooms', 'harvest.name'], ['tileTypes', 'harvest.name']]);
    expect((await readRoom()).harvest.name).toBe('Silver seam');
  });

  it.each([['rooms', 'Old Pit'], ['tileTypes', 'test_quarry']])('replace_text saves nothing when a node in %s would break its limits', async (kind, label) => {
    await upsertType({ harvest: { ...NODE, verb: 'Chip' } });
    await upsertRoom({ harvest: { ...NODE, verb: 'Chip' } });
    const replace = (text: string) => use('replace_text', { versionId, find: 'Chip', replace: text, types: [kind], dryRun: false });
    expect(await replace('Carefully dig out')).toMatchObject({ error: expect.stringMatching(new RegExp(`${label}.*verb`)) });
    expect((await readRoom()).harvest.verb).toBe('Chip');
    expect(await use('get_content', { type: 'tileTypes', id: type.id, versionId })).toMatchObject({ harvest: { verb: 'Chip' } });
    expect(await replace('Dig up')).toMatchObject({ applied: true });
  });
});

describe('an old draft without tile types', () => {
  const oldDraft = async (harvest: HarvestNode) => {
    await server.loop.contentStore.addOrUpdateTileType({ ...type, harvest });
    const old = await snapshot();
    delete old.tileTypes;
    await server.loop.versionStore.saveSnapshot(versionId, old);
  };
  afterEach(() => server.loop.contentStore.deleteTileType(type.id));

  it('is checked with the live ones it keeps, and can drop their broken links', async () => {
    await oldDraft({ ...NODE, loot: [...NODE.loot, { itemId: 'nowhere', chance: 1 }] });
    const wrong = async () => (await use('validate_draft', { versionId })).problems.filter((p: string) => p.includes('nowhere'));
    expect(await wrong()).toEqual(["Tile type 'test_quarry' harvest gives unknown item 'nowhere'."]);
    const fix = async () => (await server.request('POST', `/api/admin/versions/${versionId}/remove-broken-links`, { type: 'tileTypes', id: type.id })).json();
    expect(await fix()).toMatchObject({ removed: 1 });
    expect(await wrong()).toEqual([]);
    expect(server.loop.contentStore.getTileType(type.id)!.harvest!.loot).toHaveLength(2);
  });

  it('stays without them when other links are dropped', async () => {
    await oldDraft(NODE);
    const old = await snapshot();
    old.world.tiles[0].npcId = 'nobody';
    await server.loop.versionStore.saveSnapshot(versionId, old);
    expect(await (await server.request('POST', `/api/admin/versions/${versionId}/remove-broken-links`, {})).json()).toMatchObject({ removed: 1 });
    expect(await snapshot()).not.toHaveProperty('tileTypes');
  });

  it('still guards what the live ones give', async () => {
    await oldDraft(NODE);
    expect(await use('delete_content', { type: 'items', versionId, id: ORE.id })).toMatchObject({ error: expect.stringContaining('Quarry') });
  });
});

describe('over REST', () => {
  it.each(['live', 'draft'])('saves, checks and clears nodes in %s content', async where => {
    const query = where === 'draft' ? `?versionId=${versionId}` : '';
    const put = async (url: string, body: object) => {
      const res = await server.request('PUT', `/api/admin${url}${query}`, body);
      return { status: res.status, body: await res.json() };
    };
    const saved = await put(`/tile-types/${type.id}`, { ...type, harvest: NODE });
    expect(saved.body.tileTypes[type.id].harvest).toEqual(NODE);
    for (const harvest of ['none', 'all', 7, { ...NODE, name: '' }]) expect((await put(`/tile-types/${type.id}`, { ...type, harvest })).status).toBe(400);

    const inWorld = (body: { world: { tiles: WorldTileDefinition[] } }) => body.world.tiles.find(t => t.col === SPOT.col && t.row === SPOT.row)!;
    expect(inWorld((await put('/world/tile', { ...room, harvest: NODE })).body).harvest).toEqual(NODE);
    expect((await put('/world/tile', { ...room, harvest: { ...NODE, loot: [] } })).status).toBe(400);
    expect(inWorld((await put('/world/tile', { ...room, harvest: 'none' })).body).harvest).toBe('none');
    expect(inWorld((await put('/world/tile', { ...room, harvest: null })).body).harvest).toBeUndefined();
    expect((await put(`/tile-types/${type.id}`, type)).body.tileTypes[type.id].harvest).toBeUndefined();
  });

  it('keeps a live item a node gives from being deleted', async () => {
    const { contentStore } = server.loop;
    await contentStore.addOrUpdateItem(ORE as never);
    await contentStore.addOrUpdateTileType({ ...type, harvest: NODE });
    expect(await contentStore.deleteItem(ORE.id)).toMatchObject({ success: false, error: expect.stringContaining('Quarry') });
    await contentStore.addOrUpdateTileType(type);
    expect(await contentStore.deleteItem(ORE.id)).toMatchObject({ success: true });
  });
});

describe('in versions', () => {
  it('fixes a broken link only while the node keeps something to give', async () => {
    await upsertType({ harvest: { ...NODE, loot: [...NODE.loot, { itemId: 'nowhere', chance: 1 }] } });
    await upsertRoom({ harvest: { ...NODE, loot: [{ itemId: 'nowhere', chance: 1 }] } });
    const content = await snapshot();
    const before = content.world.tiles.find(t => t.name === room.name)!.harvest;
    expect(removeBrokenLinks(content, { type: 'tileTypes', id: type.id })).toBe(1);
    expect(removeBrokenLinks(content)).toBe(0);
    expect(content.tileTypes!.find(t => t.id === type.id)!.harvest).toEqual(NODE);
    expect(content.world.tiles.find(t => t.name === room.name)!.harvest).toEqual(before);
  });

  it('counts a node as a source of its items', async () => {
    const unsourced = async () => (await findContentAdvice(await snapshot())).find(a => a.rule === 'item-no-source')?.ids ?? [];
    expect(await unsourced()).toContain(ORE.id);
    await upsertType({ harvest: NODE });
    expect(await unsourced()).not.toContain(ORE.id);
  });

  it('travels between servers whole, and drops or refuses what the other side made up', async () => {
    await upsertType({ harvest: NODE });
    await upsertRoom({ harvest: NODE });
    const version = server.loop.versionStore.get(versionId)!;
    const travel = async (edit: (content: ContentSnapshot) => void) => {
      const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
      edit(made.content);
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    const pit = (content: ContentSnapshot) => content.world.tiles.find(t => t.name === room.name)!;
    const { content, warnings } = await travel(c => { Object.assign(pit(c).harvest as HarvestNode, { secret: 1 }); });
    expect(pit(content).harvest).toEqual(NODE);
    expect(content.tileTypes!.find(t => t.id === type.id)!.harvest).toEqual(NODE);
    expect(warnings.join()).toContain('harvest.secret');
    expect(pit((await travel(c => { pit(c).harvest = 'none'; })).content).harvest).toBe('none');
    await expect(travel(c => { (pit(c).harvest as HarvestNode).name = '<img src=x>'; })).rejects.toThrow('HTML');
    await expect(travel(c => { (pit(c).harvest as HarvestNode).loot[0].itemId = '"><b'; })).rejects.toThrow('itemId');
    await expect(travel(c => { pit(c).harvest = 'all' as never; })).rejects.toThrow('harvest');
  });

  it('goes live with a deploy and survives the draft\'s other edits', async () => {
    await upsertType({ harvest: NODE });
    await upsertRoom({ harvest: NODE });
    await use('replace_text', { versionId, find: 'Old Pit', replace: 'Deep Pit', types: ['rooms'], dryRun: false });
    await server.loop.versionStore.publish(versionId);
    expect(await server.loop.deployVersion(versionId)).toMatchObject({ success: true });
    const { contentStore } = server.loop;
    expect(contentStore.getTileType(type.id)?.harvest).toEqual(NODE);
    expect(contentStore.getWorld().tiles.find(t => t.name === 'Deep Pit')?.harvest).toEqual(NODE);
  });
});
