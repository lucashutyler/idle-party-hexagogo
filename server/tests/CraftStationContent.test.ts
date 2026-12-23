import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeDefinition, TileTypeDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import { removeBrokenLinks } from '../src/game/BrokenLinks.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const FORGE: TileTypeDefinition = { id: 'test_forge', name: 'Test Forge', icon: '🔥', color: '#883300', traversable: true };
const ORE = { id: 'test_ore', name: 'Test Ore', rarity: 'common' };
const BAR: RecipeDefinition = {
  id: 'test_bar', name: 'Test Bar', durationSeconds: 30, ingredients: [{ itemId: ORE.id, quantity: 2 }], result: { itemId: ORE.id, quantity: 1 }, stationTypeIds: [FORGE.id],
};

let dir: string;
const originalCwd = process.cwd();
let server: Awaited<ReturnType<typeof startServer>>;
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let client: Client;
let versionId: string;
let start: WorldTileDefinition;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'production');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'station-'));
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
  const world = contentStore.getWorld();
  start = world.tiles.find(t => t.mapId === world.defaultMapId && t.col === world.startTile.col && t.row === world.startTile.row)!;
  await use('upsert_content', { type: 'items', versionId, entry: ORE });
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const upsertRecipe = (extra: object = {}) => use('upsert_content', { type: 'recipes', versionId, entry: { ...BAR, ...extra } });
const upsertForge = (extra: object = {}) => use('upsert_content', { type: 'tileTypes', versionId, entry: { ...FORGE, ...extra } });
const readRecipe = () => use('get_content', { type: 'recipes', id: BAR.id, versionId });
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);
const about = (list: string[]) => list.filter(line => line.includes(BAR.id));
const placeForge = () => use('upsert_tiles', { versionId, tiles: [{ mapId: start.mapId, col: start.col, row: start.row, zone: start.zone, name: start.name, type: FORGE.id }] });

describe('through the MCP server', () => {
  it('writes, reads back, replaces and clears the rooms a recipe starts in', async () => {
    await upsertForge();
    expect(await upsertRecipe()).toMatchObject({ success: true });
    expect(await readRecipe()).toMatchObject({ stationTypeIds: [FORGE.id] });
    expect(await upsertRecipe({ stationTypeIds: [FORGE.id, start.type] })).toMatchObject({ success: true });
    expect((await readRecipe()).stationTypeIds).toEqual([FORGE.id, start.type]);
    expect(await upsertRecipe({ stationTypeIds: undefined })).toMatchObject({ success: true });
    expect(await readRecipe()).not.toHaveProperty('stationTypeIds');
  });

  it('refuses a list no recipe could use, alone and in bulk, and saves nothing', async () => {
    for (const stationTypeIds of [[], 'forge', [7], [FORGE.id, FORGE.id], ['a', 'b', 'c', 'd', 'e', 'f']]) {
      expect(await upsertRecipe({ stationTypeIds })).toMatchObject({ error: expect.stringContaining('stationTypeIds') });
      expect(await use('upsert_content_bulk', { type: 'recipes', versionId, entries: [{ ...BAR, stationTypeIds }] })).toMatchObject({ error: expect.stringContaining('stationTypeIds') });
    }
    expect(await readRecipe()).toHaveProperty('error');
  });

  it('documents the field with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'recipes' });
    const example = /made at a forge: (\{.*?stationTypeIds:\['forge'\]\})/.exec(description)![1];
    const entry = new Function(`return ${example}`)() as RecipeDefinition;
    expect(await use('upsert_content', { type: 'recipes', versionId, entry })).toMatchObject({ success: true });
  });

  it('validate_draft reports unknown and blocked types, and notes one in no room players reach', async () => {
    await upsertForge();
    await upsertRecipe({ stationTypeIds: [FORGE.id, 'nowhere'] });
    const check = async () => {
      const { problems, advice } = await use('validate_draft', { versionId });
      return { problems: about(problems), unreachable: advice.filter((line: string) => line.includes("players can't get to")) };
    };
    expect(await check()).toEqual({ problems: ["Recipe 'test_bar' stationTypeIds references unknown tile type 'nowhere'."], unreachable: [expect.stringContaining(BAR.id)] });
    await upsertRecipe();
    await placeForge();
    expect(await check()).toEqual({ problems: [], unreachable: [] });
    await upsertForge({ traversable: false });
    expect((await check()).problems).toEqual([expect.stringContaining("can't be walked into")]);
  });

  it('keeps a recipe a shop offers as a service from being deleted', async () => {
    const service = { id: 'drill', name: 'Drill', durationSeconds: 10, ingredients: [], enhance: { action: 'open_socket' } };
    expect(await use('upsert_content', { type: 'recipes', versionId, entry: service })).toMatchObject({ success: true });
    expect(await use('upsert_content', { type: 'shops', versionId, entry: { id: 'smithy', name: 'Smithy', inventory: [], services: [{ recipeId: 'drill', price: 5 }] } })).toMatchObject({ success: true });
    const remove = () => use('delete_content', { type: 'recipes', versionId, id: 'drill' });
    expect(await remove()).toMatchObject({ error: expect.stringContaining('shop "Smithy"') });
    await use('delete_content', { type: 'shops', versionId, id: 'smithy' });
    expect(await remove()).toMatchObject({ success: true });
  });

  it('keeps a type a recipe starts in from being deleted', async () => {
    const remove = () => use('delete_content', { type: 'tileTypes', versionId, id: FORGE.id });
    await upsertForge();
    await upsertRecipe();
    expect(await remove()).toMatchObject({ error: expect.stringContaining('recipe "Test Bar"') });
    await upsertRecipe({ stationTypeIds: undefined });
    expect(await remove()).toMatchObject({ success: true });
  });
});

describe('over REST', () => {
  it.each(['live', 'draft'])('saves, checks and clears the field in %s content, and guards the type', async where => {
    const query = where === 'draft' ? `?versionId=${versionId}` : '';
    const put = (body: object) => server.call('PUT', `/recipes/${BAR.id}${query}`, body);
    const removeType = () => server.call('DELETE', `/tile-types/${FORGE.id}${query}`);
    expect((await server.call('PUT', `/tile-types/${FORGE.id}${query}`, FORGE)).status).toBe(200);
    expect((await put(BAR)).body.recipes[BAR.id].stationTypeIds).toEqual([FORGE.id]);
    for (const stationTypeIds of [[], 'forge', [FORGE.id, FORGE.id]]) expect((await put({ ...BAR, stationTypeIds })).status).toBe(400);
    expect(await removeType()).toMatchObject({ status: 400, body: { error: expect.stringContaining('Test Bar') } });
    const { stationTypeIds: _, ...anywhere } = BAR;
    expect((await put(anywhere)).body.recipes[BAR.id]).not.toHaveProperty('stationTypeIds');
    expect((await removeType()).status).toBe(200);
    expect((await server.call('DELETE', `/recipes/${BAR.id}${query}`)).status).toBe(200);
  });
});

describe('in versions', () => {
  it('drops an unknown type only while a known one is left, so the recipe never opens up', async () => {
    await upsertForge();
    await upsertRecipe({ stationTypeIds: ['nowhere', FORGE.id] });
    const content = await snapshot();
    expect(removeBrokenLinks(content, { type: 'recipes', id: BAR.id })).toBe(1);
    const recipe = content.recipes!.find(r => r.id === BAR.id)!;
    expect(recipe.stationTypeIds).toEqual([FORGE.id]);
    recipe.stationTypeIds = ['nowhere'];
    expect(removeBrokenLinks(content)).toBe(0);
    expect(recipe.stationTypeIds).toEqual(['nowhere']);
  });

  it('fills in the usual types and writes notes beside the live ones an old draft keeps', async () => {
    const { contentStore, versionStore } = server.loop;
    const note = { id: 'plan', title: 'Plan', body: 'x', author: 'a', createdAt: '', updatedAt: '' };
    await contentStore.addOrUpdateTileType(FORGE);
    await contentStore.addOrUpdateDesignNote(note);
    const old = await snapshot();
    delete old.tileTypes;
    delete old.designNotes;
    await versionStore.saveSnapshot(versionId, old);
    const { DraftEditor } = await import('../src/game/DraftEditor.js');
    const editor = new DraftEditor(versionStore, () => contentStore);
    await editor.upsertDesignNote(versionId, { ...note, id: 'second' });
    await editor.seedTileTypes(versionId);
    const after = await snapshot();
    expect(after.designNotes!.map(n => n.id)).toEqual(['plan', 'second']);
    expect(after.tileTypes!.map(t => t.id)).toContain(FORGE.id);
    await contentStore.deleteTileType(FORGE.id);
    await contentStore.deleteDesignNote(note.id);
  });

  it('checks an old draft without tile types against the live ones it keeps', async () => {
    await server.loop.contentStore.addOrUpdateTileType(FORGE);
    await upsertRecipe();
    const old = await snapshot();
    delete old.tileTypes;
    await server.loop.versionStore.saveSnapshot(versionId, old);
    expect(about((await use('validate_draft', { versionId })).problems)).toEqual([]);
    expect(await use('delete_content', { type: 'tileTypes', versionId, id: FORGE.id })).toMatchObject({ error: expect.stringContaining('Test Bar') });
    await server.loop.contentStore.deleteTileType(FORGE.id);
    expect(about((await use('validate_draft', { versionId })).problems)).toEqual([expect.stringContaining('unknown tile type')]);
  });

  it('travels between servers, and refuses ids the other side made up', async () => {
    await upsertForge();
    await upsertRecipe();
    const version = server.loop.versionStore.get(versionId)!;
    const travel = async (stationTypeIds: unknown) => {
      const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
      Object.assign(made.content.recipes!.find(r => r.id === BAR.id)!, { stationTypeIds });
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    expect((await travel([FORGE.id])).content.recipes!.find(r => r.id === BAR.id)).toEqual(BAR);
    for (const wrong of ['forge', ['"><b'], ['a', 'b', 'c', 'd', 'e', 'f']]) await expect(travel(wrong)).rejects.toThrow('stationTypeIds');
  });

  it('goes live with a deploy', async () => {
    await upsertForge();
    await upsertRecipe();
    await placeForge();
    await server.loop.versionStore.publish(versionId);
    expect(await server.loop.deployVersion(versionId)).toMatchObject({ success: true });
    expect(server.loop.contentStore.getRecipe(BAR.id)?.stationTypeIds).toEqual([FORGE.id]);
  });
});
