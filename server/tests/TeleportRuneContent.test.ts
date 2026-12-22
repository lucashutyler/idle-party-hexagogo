import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runeKey } from '@idle-party-rpg/shared';
import type { ItemDefinition, RecipeDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const RUNE: ItemDefinition = { id: 'test_rune', name: 'Test Rune', rarity: 'uncommon', value: 5, consumable: true, rune: true };
const DUST: ItemDefinition = { id: 'test_dust', name: 'Test Dust', rarity: 'common' };
const CARVE: RecipeDefinition = { id: 'test_carve', name: 'Test Carve', durationSeconds: 30, ingredients: [{ itemId: DUST.id, quantity: 1 }], result: { itemId: RUNE.id, quantity: 1 } };
const BAD_FIELDS = [{ rune: 'yes' }, { rune: false }, { portal: true }, { equipSlot: 'head' }, { teachesRecipeId: 'x' }];

let dir: string;
const originalCwd = process.cwd();
let server: Awaited<ReturnType<typeof startServer>>;
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let client: Client;
let versionId: string;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'production');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rune-'));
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
  for (const entry of [RUNE, DUST]) await use('upsert_content', { type: 'items', versionId, entry });
  await use('upsert_content', { type: 'recipes', versionId, entry: CARVE });
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const upsertRune = (extra: object = {}) => use('upsert_content', { type: 'items', versionId, entry: { ...RUNE, ...extra } });
const readRune = () => use('get_content', { type: 'items', id: RUNE.id, versionId });
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);

describe('through the MCP server', () => {
  it('writes, reads back, clears and deletes a rune', async () => {
    expect(await readRune()).toMatchObject({ rune: true });
    expect(await upsertRune({ rune: undefined })).toMatchObject({ success: true });
    expect(await readRune()).not.toHaveProperty('rune');
    await use('delete_content', { type: 'recipes', versionId, id: CARVE.id });
    expect(await use('delete_content', { type: 'items', versionId, id: RUNE.id })).toMatchObject({ success: true });
  });

  it('refuses a rune with a second use, alone and in bulk, and keeps the old one', async () => {
    for (const bad of BAD_FIELDS) {
      expect(await upsertRune(bad)).toMatchObject({ error: expect.stringContaining('rune') });
      expect(await use('upsert_content_bulk', { type: 'items', versionId, entries: [{ ...RUNE, ...bad }] })).toMatchObject({ error: expect.stringContaining('rune') });
    }
    expect(await readRune()).toMatchObject(RUNE);
  });

  it('documents the field with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'items' });
    const example = /a teleport rune, e\.g\. (\{.*?rune:true\})/.exec(description)![1];
    expect(await use('upsert_content', { type: 'items', versionId, entry: new Function(`return ${example}`)() })).toMatchObject({ success: true });
  });

  it('validate_draft reports a rune with a second use, and notes one given without a room', async () => {
    const check = async () => {
      const { problems, advice } = await use('validate_draft', { versionId });
      return { problems: problems.filter((line: string) => line.includes(RUNE.id)), blank: advice.filter((line: string) => line.includes('lead nowhere')) };
    };
    expect(await check()).toEqual({ problems: [], blank: [] });
    const content = await snapshot();
    Object.assign(content.items.find(i => i.id === RUNE.id)!, { portal: true });
    content.monsters[0].drops = [{ itemId: RUNE.id, chance: 0.5 }];
    await server.loop.versionStore.saveSnapshot(versionId, content);
    expect(await check()).toEqual({ problems: [expect.stringContaining('portal')], blank: [expect.stringContaining(RUNE.id)] });
  });

  it('validate_draft reports everything that asks for a rune, which no crafted copy can answer', async () => {
    const wanted = async () => (await use('validate_draft', { versionId })).problems.filter((line: string) => line.includes('asks for teleport rune'));
    expect(await wanted()).toEqual([]);
    const content = await snapshot();
    const gate = { requiredItemId: RUNE.id };
    content.recipes!.push({ ...CARVE, id: 'test_melt', ingredients: [{ itemId: RUNE.id, quantity: 1 }], result: { itemId: DUST.id, quantity: 1 } });
    content.quests!.push({ id: 'test_fetch', name: 'Fetch', description: '', objectives: [{ kind: 'collect', itemId: RUNE.id, quantity: 1 }], rewards: [] } as never);
    const [first, second] = content.world.tiles;
    Object.assign(first, gate);
    second.entryRequirements = gate;
    content.dungeons!.push({ id: 'test_den', name: 'Den', floors: [], entryRequirements: gate } as never);
    content.tileTypes!.push({ id: 'test_gate', name: 'Gate', icon: '', color: '#000000', traversable: true, ...gate });
    await server.loop.versionStore.saveSnapshot(versionId, content);
    const found = await wanted();
    for (const where of ["Recipe 'test_melt' ingredient", "Quest 'test_fetch' objective 0", first.id, second.id, "Dungeon 'test_den'", "Tile type 'test_gate'"]) {
      expect(found.filter((line: string) => line.includes(where)), where).toHaveLength(1);
    }
    expect(found).toHaveLength(6);
  });
});

describe('over REST', () => {
  it.each(['live', 'draft'])('saves and checks a rune in %s content', async where => {
    const query = where === 'draft' ? `?versionId=${versionId}` : '';
    const put = (extra: object) => server.call('PUT', `/items/${RUNE.id}${query}`, { ...RUNE, ...extra });
    expect((await put({})).body.items[RUNE.id].rune).toBe(true);
    for (const bad of BAD_FIELDS) {
      expect((await put(bad)).status).toBe(400);
      expect((await server.call('POST', `/items/bulk${query}`, [{ ...RUNE, ...bad }])).status).toBe(400);
    }
    expect((await server.call('DELETE', `/items/${RUNE.id}${query}`)).status).toBe(200);
  });
});

describe('between servers and over a deploy', () => {
  it('travels with the item, and refuses a field the other side made up', async () => {
    const version = server.loop.versionStore.get(versionId)!;
    const travel = async (rune: unknown) => {
      const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
      Object.assign(made.content.items.find(i => i.id === RUNE.id)!, { rune });
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    expect((await travel(true)).content.items.find(i => i.id === RUNE.id)).toEqual(RUNE);
    await expect(travel('yes')).rejects.toThrow('rune');
  });

  it('keeps a crafted rune leading to its room when the deployed version has other room ids', async () => {
    const { contentStore, versionStore } = server.loop;
    const before = structuredClone(contentStore.getWorld().tiles);
    const target = before[before.length - 1];
    const content = await snapshot();
    const renamed = new Map(content.world.tiles.map((tile, i) => [tile.id, `other-server-${i}`]));
    for (const tile of content.world.tiles) {
      tile.id = renamed.get(tile.id)!;
      for (const link of tile.transitions ?? []) link.tileId = renamed.get(link.tileId) ?? link.tileId;
    }
    for (const objective of (content.quests ?? []).flatMap(q => q.objectives)) if (objective.kind === 'visit') objective.tileId = renamed.get(objective.tileId) ?? objective.tileId;
    await versionStore.saveSnapshot(versionId, content);
    await versionStore.publish(versionId);
    expect(await server.loop.deployVersion(versionId)).toMatchObject({ success: true });

    const held = contentStore.getItem(runeKey(RUNE.id, target.id)!);
    const { mapId, col, row, name } = target;
    expect(contentStore.getTileById(held!.variant!.destinationTileId!)).toMatchObject({ mapId, col, row, name });
  });
});
