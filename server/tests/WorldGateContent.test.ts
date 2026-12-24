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
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gates-'));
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
  it('writes, reads back and clears a world gate', async () => {
    expect(await upsertRoom({ worldGate: true })).toMatchObject({ success: true });
    expect((await readRoom()).worldGate).toBe(true);
    expect((await use('get_world', { versionId, fields: ['name', 'worldGate'], format: 'table' })).columns).toEqual(['name', 'worldGate']);
    expect(await upsertRoom()).toMatchObject({ clearedFields: [{ cleared: { worldGate: true } }] });
    expect(await readRoom()).not.toHaveProperty('worldGate');
  });

  it.each([false, 'west', {}, 1])('refuses %j and saves nothing', async (worldGate) => {
    const answer = await upsertRoom({ worldGate });
    expect(answer.rejected ?? answer.error).toBeTruthy();
    expect(await readRoom()).toBeUndefined();
  });

  it('documents the gate with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'tileTypes' });
    const example = new Function(`return ${/e\.g\. (\{col:[^}]*worldGate:true\})/.exec(description)![1]}`)();
    expect(await use('upsert_tiles', { versionId, tiles: [{ ...room, ...example, zone: room.zone, ...SPOT }] })).toMatchObject({ success: true });
    expect((await readRoom()).worldGate).toBe(true);
  });

  it('validate_draft finds a gate nobody can walk into, and a malformed one', async () => {
    await use('upsert_content', { type: 'tileTypes', versionId, entry: { id: 'test_cliff', name: 'Cliff', icon: '', color: '#888888', traversable: false } });
    await upsertRoom({ type: 'test_cliff', worldGate: true });
    const broken = await snapshot();
    Object.assign(broken.world.tiles[0], { worldGate: 'west' });
    await server.loop.versionStore.saveSnapshot(versionId, broken);
    const { problems } = await use('validate_draft', { versionId });
    expect(problems.filter((p: string) => /world ?gate/i.test(p))).toEqual([
      expect.stringContaining('worldGate must be true'), expect.stringMatching(/Harbour Square.*can't be walked into/),
    ]);
  });
});

describe('over REST', () => {
  it.each(['live', 'draft'])('saves, checks and clears a gate in %s content', async (where) => {
    const put = async (worldGate: unknown) => {
      const res = await server.request('PUT', `/api/admin/world/tile${where === 'draft' ? `?versionId=${versionId}` : ''}`, { ...room, worldGate });
      const body = await res.json();
      return { status: res.status, worldGate: body.world && square(body.world.tiles).worldGate };
    };
    expect(await put(true)).toEqual({ status: 200, worldGate: true });
    for (const bad of [false, 'yes', {}]) expect((await put(bad)).status).toBe(400);
    expect(await put(null)).toEqual({ status: 200, worldGate: undefined });
  });

  it('sets, undoes and checks a gate through a Map Editor edit', async () => {
    await upsertRoom();
    const { id } = await readRoom();
    const edit = async (before: unknown, after: unknown) =>
      (await server.call('POST', `/world/edits?versionId=${versionId}`, { edit: { updates: [{ ids: [id], before: { worldGate: before }, after: { worldGate: after } }] } })).status;
    expect(await edit(null, true)).toBe(200);
    expect((await readRoom()).worldGate).toBe(true);
    expect(await edit(true, 'west')).toBe(400);
    expect(await edit(true, null)).toBe(200);
    expect(await readRoom()).not.toHaveProperty('worldGate');
  });
});

describe('in versions', () => {
  it('shows in what a deploy changes, and goes live with it', async () => {
    await upsertRoom();
    const plain = await snapshot();
    await upsertRoom({ worldGate: true });
    expect(diffSnapshots(plain, await snapshot()).find(d => d.type === 'rooms')!.entries[0].fields).toMatchObject([{ field: 'worldGate' }]);
    await server.loop.versionStore.publish(versionId);
    expect(await server.loop.deployVersion(versionId)).toMatchObject({ success: true });
    expect(square(server.loop.contentStore.getWorld().tiles).worldGate).toBe(true);
  });

  it('points out a gate no path leads to, and one with a lock', async () => {
    const ids = async (rule: string) => (await findContentAdvice(await snapshot())).find(a => a.rule === rule)?.ids ?? [];
    await upsertRoom({ worldGate: true });
    const { id } = await readRoom();
    expect(await ids('world-gate-cut-off')).toEqual([id]);
    expect(await ids('world-gate-locked')).toEqual([]);
    await upsertRoom({ worldGate: true, entryRequirements: { minLevel: 5 } });
    expect(await ids('world-gate-locked')).toEqual([id]);
  });

  it('travels between servers, and refuses what the other side made up', async () => {
    await upsertRoom({ worldGate: true });
    const version = server.loop.versionStore.get(versionId)!;
    const travel = async (worldGate: unknown) => {
      const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
      Object.assign(square(made.content.world.tiles), { worldGate });
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    expect(square((await travel(true)).content.world.tiles).worldGate).toBe(true);
    await expect(travel('west')).rejects.toThrow('worldGate');
  });
});
