import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import express from 'express';
import type { RequestHandler } from 'express';
import type { AddressInfo } from 'node:net';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { EMOTE_MOTIONS, emoteProblems } from '@idle-party-rpg/shared';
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

const wave = (changes: Json = {}): Json => ({ id: 'wave', name: 'Probe Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves hello.', ...changes });
const FLEX: Json = { id: 'flex', name: 'Flex', icon: '💪', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'], classArt: ['Knight', 'Mage'] };
const call = (name: string, args: Json = {}) => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const upsert = (entry: Json) => inDraft('upsert_content', { type: 'emotes', entry });
const read = (id = 'wave') => inDraft('get_content', { type: 'emotes', id });
const create = async (entry: Json = wave()) => { expect(await upsert(entry)).toMatchObject({ success: true }); };

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-emotes-'));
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

describe('emotes over MCP', () => {
  it('starts with none, since the code ships none', () => {
    expect(content.toSnapshot().emotes).toEqual([]);
  });

  it('creates, lists, reads, replaces and deletes one in a draft, leaving live content alone', async () => {
    await create(wave({ order: 3 }));
    expect(await inDraft('list_content', { type: 'emotes' })).toMatchObject({ count: 1, entries: [{ id: 'wave' }] });
    await create(wave({ name: 'Renamed' }));
    expect(await read()).toEqual(expect.objectContaining(wave({ name: 'Renamed' })));
    expect(await read()).not.toHaveProperty('order');
    expect(await call('list_content', { type: 'emotes' })).toMatchObject({ count: 0 });
    expect(await inDraft('delete_content', { type: 'emotes', id: 'wave' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await read()).error).toContain('Not found');
    expect((await inDraft('delete_content', { type: 'emotes', id: 'wave' })).error).toContain('not found');
  });

  it.each([
    ['a motion it does not know', { motion: 'explode' }, 'motion'], ['a class for a room emote', { defaultFor: ['Knight'] }, 'defaultFor'],
    ['a line with a word that is not allowed', { line: 'salutes a nazi.' }, 'line'],
  ])('refuses %s', async (_what, changes, field) => {
    expect((await upsert(wave(changes))).error).toContain(field);
    expect(await inDraft('list_content', { type: 'emotes' })).toMatchObject({ count: 0 });
  });

  it('gives a class one pose, which moves in a batch once the old entry lets go', async () => {
    await create(FLEX);
    const bow = { ...FLEX, id: 'bow', name: 'Bow' };
    expect((await upsert(bow)).error).toMatch(/Knight.*flex/);
    await create({ ...FLEX, name: 'Strong' });
    const bulk = await inDraft('upsert_content_bulk', { type: 'emotes', entries: [{ ...FLEX, defaultFor: ['Bard'] }, bow] });
    expect(bulk).toMatchObject({ upserted: ['flex', 'bow'], totalOfType: 2 });
  });

  it('reports a draft that got two poses for a class, and entries out of bounds', async () => {
    const snapshot = structuredClone(await versions.loadSnapshot(versionId)) as ContentSnapshot;
    snapshot.emotes = [FLEX, { ...FLEX, id: 'bow' }, wave({ line: undefined }), { id: 'broken' }, null] as never;
    versionId = (await versions.createDraft('Broken', null, snapshot)).id;
    const problems = (await inDraft('validate_draft')).problems.join('\n');
    expect(problems).toMatch(/'bow'.*Knight/);
    expect(problems).toMatch(/'wave'.*line/);
    expect(problems).toMatch(/'broken'.*motion/);
  });

  it('describes every motion, with examples that pass their own checks and can be saved', async () => {
    const sheet = await call('get_content_schema', { type: 'emotes' });
    expect(Object.keys(sheet.emoteMotions)).toEqual([...EMOTE_MOTIONS]);
    for (const example of sheet.examples) {
      expect(emoteProblems(example)).toEqual([]);
      await create(example);
    }
    expect((await inDraft('validate_draft')).problems).toEqual([]);
  });

  it('replaces text in names and lines, and refuses a name that gets too long', async () => {
    await create(wave({ line: 'does a Probe Wave.' }));
    const replace = (by: string, dryRun: boolean) => inDraft('replace_text', { find: 'Probe Wave', replace: by, types: ['emotes'], dryRun });
    expect((await replace('Salute', true)).changes.map((c: Json) => c.field).sort()).toEqual(['line', 'name']);
    expect((await replace('x'.repeat(30), false)).error).toContain('would fail validation');
    expect(await replace('Salute', false)).toMatchObject({ applied: true, totalMatches: 2 });
    expect(await read()).toMatchObject({ name: 'Salute', line: 'does a Salute.' });
  });

  it('lists and first edits the live ones an older draft would keep', async () => {
    await content.addOrUpdateEmote(wave() as never);
    expect((await call('get_overview')).counts.emotes).toBe(1);
    const { emotes: _none, ...old } = content.toSnapshot();
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
    expect(await inDraft('list_content', { type: 'emotes' })).toMatchObject({ count: 1 });
    expect((await versions.loadSnapshot(versionId)).emotes).toBeUndefined();
    await create(FLEX);
    expect((await versions.loadSnapshot(versionId)).emotes?.map(e => e.id)).toEqual(['wave', 'flex']);
  });

  it('uploads, covers and deletes a pose picture, asking only for the classes it lists', async () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(256, 16);
    png.writeUInt32BE(256, 20);
    await create();
    await create(FLEX);
    expect((await call('list_asset_kinds')).kinds['class-pose']).toMatchObject({ shape: 'square', urlTemplate: '/class-pose-artwork/{id}.png' });
    expect(await call('upsert_asset', { kind: 'class-pose', id: 'knight-flex', pngBase64: png.toString('base64') })).toMatchObject({ success: true });
    expect((await call('get_asset_coverage', { kind: 'class-pose', versionId })).kinds[0]).toMatchObject({ required: 2, present: 1, missing: 1 });
    expect(await call('delete_asset', { kind: 'class-pose', id: 'knight-flex' })).toMatchObject({ removed: true });
  });

  it('goes live with a deploy, stays when an older version is deployed, and is cleared by an empty list', async () => {
    await create();
    await content.replaceAll(await versions.loadSnapshot(versionId));
    const { emotes: _none, ...old } = content.toSnapshot();
    await content.replaceAll(old as ContentSnapshot);
    const reloaded = new modules.ContentStore();
    await reloaded.load();
    expect([...reloaded.emoteList()].map(e => e.id)).toEqual(['wave']);
    await content.replaceAll({ ...content.toSnapshot(), emotes: [] });
    expect(content.getEmote('wave')).toBeUndefined();
  });
});

describe('emotes over REST', () => {
  it('saves, lists, refuses and deletes, live and in a draft', async () => {
    const { createAdminRoutes } = await import('../src/admin/adminRoutes.js');
    const allow: RequestHandler = (_req, _res, next) => next();
    const app = express().use(express.json()).use(createAdminRoutes({
      contentStore: () => content, versionStore: () => versions, adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    } as never));
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise(resolve => server.once('listening', resolve));
      const at = (id: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/emotes${id}`;
      const send = async (method: string, id: string, body?: Json) => {
        const res = await fetch(at(id), { method, headers: { 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
        return { status: res.status, ...await res.json() as Json };
      };
      expect(await send('PUT', '/flex', FLEX)).toMatchObject({ status: 200, emotes: { flex: FLEX } });
      expect(await send('PUT', '/bow', FLEX)).toMatchObject({ status: 400, error: expect.stringContaining('flex') });
      expect(await send('PUT', '/bow', { ...FLEX, uses: 5 })).toMatchObject({ status: 400 });
      expect((await send('PUT', `/wave?versionId=${versionId}`, wave())).emotes).toEqual({ wave: wave() });
      expect(await send('PUT', `/wave?versionId=${versionId}`, wave({ motion: 'explode' }))).toMatchObject({ status: 400, error: expect.stringContaining('motion') });
      expect(await send('GET', '')).toMatchObject({ emotes: { flex: FLEX } });
      expect(await send('DELETE', `/wave?versionId=${versionId}`)).toMatchObject({ status: 200, emotes: {} });
      expect(await send('DELETE', '/flex')).toMatchObject({ status: 200, emotes: {} });
      expect(await send('DELETE', '/flex')).toMatchObject({ status: 400 });
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });
});
