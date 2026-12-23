import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomInn, WorldTileDefinition } from '@idle-party-rpg/shared';
import { diffSnapshots } from '../src/game/ContentDiff.js';
import { findContentAdvice } from '../src/game/ContentLint.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const INN: RoomInn = { open: true, name: 'The Lantern' };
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
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inns-'));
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
  room = { mapId: first.mapId, ...SPOT, type: first.type, zone: first.zone, name: 'Harbour Square' };
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const upsertRoom = (extra: object = {}) => use('upsert_tiles', { versionId, tiles: [{ ...room, ...extra }] });
const readRoom = async () => (await use('get_world', { versionId, area: { colMin: 90, colMax: 90, rowMin: 90, rowMax: 90 } })).tiles[0];
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);
const square = (tiles: WorldTileDefinition[]) => tiles.find(t => t.col === SPOT.col && t.row === SPOT.row)!;

describe('through the MCP server', () => {
  it('writes, reads back, replaces and clears an inn', async () => {
    expect(await upsertRoom({ inn: INN })).toMatchObject({ success: true });
    expect((await readRoom()).inn).toEqual(INN);
    expect((await use('get_world', { versionId, fields: ['name', 'inn'], format: 'table' })).columns).toEqual(['name', 'inn']);
    expect(await upsertRoom({ inn: { open: true } })).toMatchObject({ success: true });
    expect((await readRoom()).inn).toEqual({ open: true });
    expect(await upsertRoom()).toMatchObject({ clearedFields: [{ cleared: { inn: { open: true } } }] });
    expect(await readRoom()).not.toHaveProperty('inn');
  });

  it.each([{}, { open: false }, { ...INN, name: '' }, { ...INN, name: '   ' }, { ...INN, name: 'x'.repeat(41) }, { ...INN, beds: 4 }, true])('refuses %j and saves nothing', async inn => {
    const answer = await upsertRoom({ inn });
    expect(answer.rejected ?? answer.error).toBeTruthy();
    expect(await readRoom()).toBeUndefined();
  });

  it('documents the inn with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'tileTypes' });
    const example = /e\.g\. inn:(\{.*?\})/.exec(description)![1];
    expect(description).toContain('1-40 characters');
    expect(await upsertRoom({ inn: new Function(`return ${example}`)() })).toMatchObject({ success: true });
  });

  it('validate_draft finds an inn nobody can walk into, and a malformed one', async () => {
    await use('upsert_content', { type: 'tileTypes', versionId, entry: { id: 'test_cliff', name: 'Cliff', icon: '', color: '#888888', traversable: false } });
    await upsertRoom({ type: 'test_cliff', inn: INN });
    const broken = await snapshot();
    Object.assign(broken.world.tiles[0], { inn: { open: false } });
    await server.loop.versionStore.saveSnapshot(versionId, broken);
    const { problems } = await use('validate_draft', { versionId });
    expect(problems.filter((p: string) => /\binn\b/.test(p))).toEqual([
      expect.stringMatching(/inn\.open must be true/), expect.stringMatching(/Harbour Square.*is an inn but can't be walked into/),
    ]);
  });

  it('replace_text reaches the name, and saves nothing that would be too long', async () => {
    await upsertRoom({ inn: INN });
    const replace = (text: string) => use('replace_text', { versionId, find: 'Lantern', replace: text, types: ['rooms'], dryRun: false });
    expect(await replace('x'.repeat(50))).toMatchObject({ error: expect.stringMatching(/Harbour Square.*inn\.name/) });
    expect((await readRoom()).inn).toEqual(INN);
    expect((await replace('Anchor')).changes).toMatchObject([{ type: 'rooms', field: 'inn.name' }]);
    expect((await readRoom()).inn.name).toBe('The Anchor');
  });
});

describe('over REST', () => {
  it.each(['live', 'draft'])('saves, checks and clears an inn in %s content', async where => {
    const put = async (inn: unknown) => {
      const res = await server.request('PUT', `/api/admin/world/tile${where === 'draft' ? `?versionId=${versionId}` : ''}`, { ...room, inn });
      const body = await res.json();
      return { status: res.status, inn: body.world && square(body.world.tiles).inn };
    };
    expect(await put({ open: true, name: ' The Lantern ' })).toEqual({ status: 200, inn: INN });
    for (const bad of [{}, { open: false }, 'yes', { ...INN, name: 5 }]) expect((await put(bad)).status).toBe(400);
    expect(await put(null)).toEqual({ status: 200, inn: undefined });
  });

  it('sets, undoes and checks an inn through a Map Editor edit', async () => {
    await upsertRoom();
    const { id } = await readRoom();
    const edit = async (before: unknown, after: unknown) =>
      (await server.call('POST', `/world/edits?versionId=${versionId}`, { edit: { updates: [{ ids: [id], before: { inn: before }, after: { inn: after } }] } })).status;
    expect(await edit(null, { open: true })).toBe(200);
    expect((await readRoom()).inn).toEqual({ open: true });
    expect(await edit({ open: true }, INN)).toBe(200);
    for (const bad of [{}, { open: false }, 5]) expect(await edit(INN, bad)).toBe(400);
    expect(await edit(null, { open: true })).toBe(409);
    expect(await edit(INN, null)).toBe(200);
    expect(await readRoom()).not.toHaveProperty('inn');
  });
});

describe('in versions', () => {
  it('shows in what a deploy changes, goes live with it, and reaches the client with the world', async () => {
    const before = await snapshot();
    await upsertRoom();
    const plain = await snapshot();
    await upsertRoom({ inn: INN });
    expect(diffSnapshots(plain, await snapshot()).find(d => d.type === 'rooms')!.entries[0].fields).toMatchObject([{ field: 'inn' }]);
    expect(JSON.stringify(before.world)).not.toContain('"inn"');
    await server.loop.versionStore.publish(versionId);
    expect(await server.loop.deployVersion(versionId)).toMatchObject({ success: true });
    expect(square(server.loop.contentStore.getWorld().tiles).inn).toEqual(INN);
    expect(square((server.loop.contentStore.toSnapshot() as ContentSnapshot).world.tiles).inn).toEqual(INN);
  });

  it('points out an inn no path leads to', async () => {
    const lost = async () => (await findContentAdvice(await snapshot())).find(a => a.rule === 'inn-cut-off')?.ids ?? [];
    await upsertRoom();
    expect(await lost()).toEqual([]);
    await upsertRoom({ inn: INN });
    expect(await lost()).toEqual([(await readRoom()).id]);
  });

  it('travels between servers whole, and drops or refuses what the other side made up', async () => {
    await upsertRoom({ inn: INN });
    const version = server.loop.versionStore.get(versionId)!;
    const travel = async (inn: unknown) => {
      const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
      Object.assign(square(made.content.world.tiles), { inn });
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    const { content, warnings } = await travel({ ...INN, secret: 1 });
    expect(square(content.world.tiles).inn).toEqual(INN);
    expect(warnings.join()).toContain('inn.secret');
    await expect(travel({ open: true, name: '<img src=x>' })).rejects.toThrow('HTML');
    await expect(travel({ open: false })).rejects.toThrow('inn');
    await expect(travel({ open: true, name: 'x'.repeat(41) })).rejects.toThrow('inn');
  });
});
