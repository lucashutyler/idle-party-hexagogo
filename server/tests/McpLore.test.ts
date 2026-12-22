import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { LORE_TRIGGER_INFO, loreProblems } from '@idle-party-rpg/shared';
import type { LoreDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

let modules: {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  AssetStore: typeof import('../src/game/AssetStore.js').AssetStore;
};
let mcp: typeof import('./mcpToolList.js');
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<typeof modules.ContentStore>;
let versions: InstanceType<typeof modules.VersionStore>;
let client: Client;
let versionId: string;

const page = (changes: Json = {}): Json => ({
  id: 'bay', title: 'The Bay', text: 'Welcome to Probe Harbor.', triggers: [{ kind: 'monster', monsterId: content.toSnapshot().monsters[0].id }], ...changes,
});
const call = (name: string, args: Json = {}) => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const read = (id = 'bay') => inDraft('get_content', { type: 'lore', id });
const create = async (changes: Json = {}) => {
  expect(await inDraft('upsert_content', { type: 'lore', entry: page(changes) })).toMatchObject({ success: true });
};

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-lore-'));
  process.chdir(tmpDir);
  modules = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('../src/game/AssetStore.js'),
  };
  mcp = await import('./mcpToolList.js');
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new modules.ContentStore();
  await content.load();
  versions = new modules.VersionStore();
  await versions.load();
  client = await mcp.connectMcp({
    contentStore: () => content, versionStore: () => versions, assetStore: new modules.AssetStore(),
    draftEditor: new modules.DraftEditor(versions, () => content), callerLabel: 'tester',
  });
  versionId = (await versions.createDraft('Draft', null, content.toSnapshot())).id;
});
afterEach(() => client.close());

describe('lore over MCP', () => {
  it('creates, lists, reads, replaces and deletes a page in a draft, leaving live content alone', async () => {
    await create();
    expect(await inDraft('list_content', { type: 'lore' })).toMatchObject({ count: 1, entries: [{ id: 'bay', label: 'The Bay' }] });
    await create({ title: 'Renamed' });
    expect(await read()).toMatchObject(page({ title: 'Renamed' }));
    expect(await call('list_content', { type: 'lore' })).toMatchObject({ count: 0 });
    expect(await inDraft('delete_content', { type: 'lore', id: 'bay' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await read()).error).toContain('Not found');
    expect((await inDraft('delete_content', { type: 'lore', id: 'bay' })).error).toContain('not found');
  });

  it('reads live pages and counts them', async () => {
    await content.addOrUpdateLore(page() as LoreDefinition);
    expect(await call('get_content', { type: 'lore', id: 'bay' })).toMatchObject({ title: 'The Bay' });
    expect((await call('get_overview')).counts.lore).toBe(1);
  });

  it('saves a batch whole or not at all, naming a misspelt field', async () => {
    const bulk = (...entries: Json[]) => inDraft('upsert_content_bulk', { type: 'lore', entries });
    expect((await bulk(page(), page({ id: 'two', trigers: [] }))).error).toMatch(/'two'.*trigers/);
    expect(await inDraft('list_content', { type: 'lore' })).toMatchObject({ count: 0 });
    expect(await bulk(page(), page({ id: 'two' }))).toMatchObject({ upserted: ['bay', 'two'], totalOfType: 2 });
  });

  it('replaces text in titles, texts and series, and refuses one that gets too long', async () => {
    await create({ series: 'Probe Harbor' });
    const replace = (by: string, dryRun: boolean) => inDraft('replace_text', { find: 'Probe Harbor', replace: by, types: ['lore'], dryRun });
    expect((await replace('Calm Bay', true)).changes.map((c: Json) => c.field).sort()).toEqual(['series', 'text']);
    expect((await replace('x'.repeat(100), false)).error).toContain('would fail validation');
    expect(await read()).toMatchObject({ series: 'Probe Harbor' });
    expect(await replace('Calm Bay', false)).toMatchObject({ applied: true, totalMatches: 2 });
    expect(await read()).toMatchObject({ series: 'Calm Bay', text: 'Welcome to Calm Bay.' });
  });

  it('reports broken targets and advice in validate_draft', async () => {
    await create({ triggers: [{ kind: 'quest', questId: 'gone' }] });
    await create({ id: 'one', series: 'Bays', order: 1 });
    await create({ id: 'two', series: 'Bays', order: 1 });
    const { problems, advice } = await inDraft('validate_draft');
    expect(problems).toEqual(["Lore page 'bay' trigger names unknown quest 'gone'."]);
    expect(advice.join()).toContain('Lore pages with the same place in the same series (2): one, two.');
    expect(advice.join()).toContain('(1): bay.');
  });

  it('describes every trigger, with an example that passes its own checks', async () => {
    const sheet = await call('get_content_schema', { type: 'lore' });
    expect(Object.keys(sheet.loreTriggers)).toEqual(Object.keys(LORE_TRIGGER_INFO));
    expect(loreProblems(sheet.example)).toEqual([]);
    expect(await inDraft('upsert_content', { type: 'lore', entry: sheet.example })).toMatchObject({ success: true });
  });

  it('lists, checks and first edits the live pages an older draft would keep', async () => {
    await content.addOrUpdateLore(page({ triggers: [{ kind: 'item', itemId: 'gone' }] }) as LoreDefinition);
    const { lore: _none, ...old } = content.toSnapshot();
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
    expect(await inDraft('list_content', { type: 'lore' })).toMatchObject({ count: 1 });
    expect((await inDraft('validate_draft')).problems).toEqual([expect.stringContaining("unknown item 'gone'")]);
    expect((await versions.loadSnapshot(versionId)).lore).toBeUndefined();
    await create({ id: 'two' });
    expect((await versions.loadSnapshot(versionId)).lore?.map(p => p.id)).toEqual(['bay', 'two']);
  });

  it('uploads, covers and deletes a picture', async () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(960, 16);
    png.writeUInt32BE(540, 20);
    await create();
    await create({ id: 'two' });
    expect((await call('list_asset_kinds')).kinds.lore).toMatchObject({ shape: 'any', urlTemplate: '/lore-artwork/{id}.png' });
    expect(await call('upsert_asset', { kind: 'lore', id: 'bay', pngBase64: png.toString('base64') })).toMatchObject({ success: true });
    expect((await call('get_asset_coverage', { kind: 'lore', versionId })).kinds[0]).toMatchObject({ required: 2, present: 1, missing: 1 });
    expect(await call('delete_asset', { kind: 'lore', id: 'bay' })).toMatchObject({ removed: true });
  });
});
