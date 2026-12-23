import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { COSMETIC_KINDS, cosmeticProblems } from '@idle-party-rpg/shared';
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

const dye = (changes: Json = {}): Json => ({ id: 'moss', kind: 'dye', name: 'Probe Moss', colors: ['#446633'], ...changes });
const TITLE = { id: 'early', kind: 'title', name: 'the Early' };
const call = (name: string, args: Json = {}) => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const upsert = (type: string, entry: Json) => inDraft('upsert_content', { type, entry });
const read = (id = 'moss') => inDraft('get_content', { type: 'cosmetics', id });
const create = async (changes: Json = {}) => {
  expect(await upsert('cosmetics', dye(changes))).toMatchObject({ success: true });
};
const stall = (...cosmetics: Json[]): Json => ({ id: 'probe_stall', name: 'Stall', inventory: [], cosmetics });

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-cosmetics-'));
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

describe('cosmetics over MCP', () => {
  it('starts with none, since the code ships none', () => {
    expect(content.toSnapshot().cosmetics).toEqual([]);
  });

  it('creates, lists, reads, replaces and deletes one in a draft, leaving live content alone', async () => {
    await create({ description: 'Damp.' });
    expect(await inDraft('list_content', { type: 'cosmetics' })).toMatchObject({ count: 1, entries: [{ id: 'moss' }] });
    await create({ name: 'Renamed' });
    expect(await read()).toEqual(expect.objectContaining(dye({ name: 'Renamed' })));
    expect(await read()).not.toHaveProperty('description');
    expect(await call('list_content', { type: 'cosmetics' })).toMatchObject({ count: 0 });
    expect(await inDraft('delete_content', { type: 'cosmetics', id: 'moss' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await read()).error).toContain('Not found');
    expect((await inDraft('delete_content', { type: 'cosmetics', id: 'moss' })).error).toContain('not found');
  });

  it('counts live ones, and saves a batch whole or not at all', async () => {
    await content.addOrUpdateCosmetic(dye() as never);
    expect((await call('get_overview')).counts.cosmetics).toBe(1);
    const bulk = (...entries: Json[]) => inDraft('upsert_content_bulk', { type: 'cosmetics', entries });
    expect((await bulk(dye(), dye({ id: 'two', sparkle: 1 }))).error).toMatch(/two.*sparkle/);
    expect(await inDraft('list_content', { type: 'cosmetics' })).toMatchObject({ count: 0 });
    expect(await bulk(dye(), TITLE)).toMatchObject({ upserted: ['moss', 'early'], totalOfType: 2 });
  });

  it('sells dyes in a shop, never titles, and keeps what is on sale from being deleted or changed into a title', async () => {
    await create();
    expect(await upsert('cosmetics', TITLE)).toMatchObject({ success: true });
    expect((await upsert('shops', stall({ cosmeticId: 'gone', price: 5 }))).error).toContain('gone');
    expect((await upsert('shops', stall({ cosmeticId: 'early', price: 5 }))).error).toContain('early');
    expect((await upsert('shops', stall({ cosmeticId: 'moss', price: 0 }))).error).toContain('moss');
    expect(await upsert('shops', stall({ cosmeticId: 'moss', price: 5 }))).toMatchObject({ success: true });
    expect((await inDraft('validate_draft')).problems).toEqual([]);
    expect((await inDraft('delete_content', { type: 'cosmetics', id: 'moss' })).error).toContain('Stall');
    expect((await upsert('cosmetics', { ...TITLE, id: 'moss' })).error).toContain('Stall');
    expect(await upsert('shops', stall())).toMatchObject({ success: true });
    expect(await inDraft('delete_content', { type: 'cosmetics', id: 'moss' })).toMatchObject({ success: true });
  });

  it('reports a dye nobody can buy, and a shop line that lost its cosmetic', async () => {
    await create();
    expect((await inDraft('validate_draft')).advice.join()).toMatch(/Dyes and companions.*moss/);
    const snapshot = structuredClone(await versions.loadSnapshot(versionId)) as ContentSnapshot;
    snapshot.shops.push(stall({ cosmeticId: 'gone', price: 5 }, { cosmeticId: 'early', price: 5 }) as never);
    snapshot.cosmetics!.push(TITLE as never, { id: 'broken', kind: 'dye', name: 'Broken' } as never);
    versionId = (await versions.createDraft('Broken', null, snapshot)).id;
    const problems = (await inDraft('validate_draft')).problems.join('\n');
    expect(problems).toContain('gone');
    expect(problems).toContain('early');
    expect(problems).toMatch(/broken.*colors/);
  });

  it('describes every kind, with examples that pass their own checks and can be saved', async () => {
    const sheet = await call('get_content_schema', { type: 'cosmetics' });
    expect(Object.keys(sheet.cosmeticKinds)).toEqual([...COSMETIC_KINDS]);
    expect(sheet.examples.map((example: Json) => example.kind)).toEqual([...COSMETIC_KINDS]);
    for (const example of sheet.examples) {
      expect(cosmeticProblems(example)).toEqual([]);
      expect(await upsert('cosmetics', example)).toMatchObject({ success: true });
    }
  });

  it('replaces text in names and descriptions, and refuses a name that gets too long', async () => {
    await create({ description: 'Probe Moss, dried.' });
    const replace = (by: string, dryRun: boolean) => inDraft('replace_text', { find: 'Probe Moss', replace: by, types: ['cosmetics'], dryRun });
    expect((await replace('Lichen', true)).changes.map((c: Json) => c.field).sort()).toEqual(['description', 'name']);
    expect((await replace('x'.repeat(40), false)).error).toContain('would fail validation');
    expect(await replace('Lichen', false)).toMatchObject({ applied: true, totalMatches: 2 });
    expect(await read()).toMatchObject({ name: 'Lichen', description: 'Lichen, dried.' });
  });

  it('lists and first edits the live ones an older draft would keep', async () => {
    await content.addOrUpdateCosmetic(dye() as never);
    const { cosmetics: _none, ...old } = content.toSnapshot();
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
    expect(await inDraft('list_content', { type: 'cosmetics' })).toMatchObject({ count: 1 });
    expect(await upsert('shops', stall({ cosmeticId: 'moss', price: 5 }))).toMatchObject({ success: true });
    expect((await inDraft('delete_content', { type: 'cosmetics', id: 'moss' })).error).toContain('Stall');
    expect((await versions.loadSnapshot(versionId)).cosmetics).toBeUndefined();
    await create({ id: 'two' });
    expect((await versions.loadSnapshot(versionId)).cosmetics?.map(c => c.id)).toEqual(['moss', 'two']);
  });

  it('uploads, covers and deletes a picture, asking for one only where it is drawn', async () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(256, 16);
    png.writeUInt32BE(256, 20);
    await create();
    await upsert('cosmetics', TITLE);
    await upsert('cosmetics', { id: 'fox', kind: 'companion', name: 'Fox', emoji: '🦊' });
    await upsert('cosmetics', { id: 'medal', kind: 'badge', name: 'Medal', emoji: '🏅' });
    expect((await call('list_asset_kinds')).kinds.cosmetic).toMatchObject({ shape: 'square', urlTemplate: '/cosmetic-artwork/{id}.png' });
    expect(await call('upsert_asset', { kind: 'cosmetic', id: 'fox', pngBase64: png.toString('base64') })).toMatchObject({ success: true });
    expect((await call('get_asset_coverage', { kind: 'cosmetic', versionId })).kinds[0]).toMatchObject({ required: 2, present: 1, missing: 1 });
    expect(await call('delete_asset', { kind: 'cosmetic', id: 'fox' })).toMatchObject({ removed: true });
  });

  it('goes live with a deploy, and stays when an older version is deployed', async () => {
    await create();
    await content.replaceAll(await versions.loadSnapshot(versionId));
    expect(content.getCosmetic('moss')).toMatchObject({ name: 'Probe Moss' });
    const { cosmetics: _none, ...old } = content.toSnapshot();
    await content.replaceAll(old as ContentSnapshot);
    expect(content.getCosmetic('moss')).toBeDefined();
    const reloaded = new modules.ContentStore();
    await reloaded.load();
    expect([...reloaded.cosmeticList()].map(c => c.id)).toEqual(['moss']);
  });
});
