import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SEED_TILE_TYPES } from '@idle-party-rpg/shared';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { TEST_TYPES, withTestMap } from './sceneryFixture.js';

type Modules = typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js') & typeof import('../src/game/AssetStore.js')
  & typeof import('../src/game/DraftEditor.js') & typeof import('../src/admin/adminRoutes.js') & typeof import('../src/game/ContentValidation.js')
  & typeof import('../src/game/BrokenLinks.js') & typeof import('../src/game/ContentLint.js') & typeof import('./mcpToolList.js');

const ROAD_LOOK: TileTypeLook = { as: 'field', ground: 'test_marsh', wash: '#e6d9bc78' };
const [ROAD, MARSH] = TEST_TYPES;

let m: Modules;
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<Modules['ContentStore']>;
let versions: InstanceType<Modules['VersionStore']>;
let editor: InstanceType<Modules['DraftEditor']>;
let server: Server;
let client: Client;
let base: string;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tile-look-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/AssetStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('../src/admin/adminRoutes.js'), ...await import('../src/game/ContentValidation.js'),
    ...await import('../src/game/BrokenLinks.js'), ...await import('../src/game/ContentLint.js'), ...await import('./mcpToolList.js'),
  } as Modules;
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new m.ContentStore();
  await content.load();
  await content.replaceAll(withTestMap(content.toSnapshot() as ContentSnapshot));
  versions = new m.VersionStore();
  await versions.load();
  const assetStore = new m.AssetStore();
  editor = new m.DraftEditor(versions, () => content);
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(m.createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore,
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = await m.connectMcp({ contentStore: () => content, versionStore: () => versions, draftEditor: editor, assetStore, callerLabel: 'tester' });
});
afterEach(async () => {
  await client.close();
  await new Promise(resolve => server.close(resolve));
});

async function put(type: TileTypeDefinition, look?: unknown, versionId?: string) {
  const res = await fetch(`${base}/tile-types/${type.id}${versionId ? `?versionId=${versionId}` : ''}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(look === undefined ? type : { ...type, look }),
  });
  return { status: res.status, body: await res.json() };
}
const live = () => content.toSnapshot() as ContentSnapshot;
const draftOf = async (snapshot: ContentSnapshot = live()) => (await versions.createDraft('Draft', null, snapshot)).id;
const typeIn = (snapshot: ContentSnapshot, id: string) => snapshot.tileTypes!.find(type => type.id === id)!;
/** The content with other looks on its types. */
function withLooks(looks: Record<string, TileTypeLook>): ContentSnapshot {
  const snapshot = structuredClone(live());
  for (const [id, look] of Object.entries(looks)) typeIn(snapshot, id).look = look;
  return snapshot;
}

describe('saving a look', () => {
  it('stores it live, across a restart, and gives it to players with the type', async () => {
    expect((await put(ROAD, ROAD_LOOK)).status).toBe(200);
    const again = new m.ContentStore();
    await again.load();
    expect(again.getTileType('test_road')?.look).toEqual(ROAD_LOOK);
  });

  it.each(['live', 'draft'])('keeps it when the form leaves it out, clears it with null and refuses a wrong one (%s)', async where => {
    const versionId = where === 'draft' ? await draftOf() : undefined;
    const stored = async () => typeIn(versionId ? await versions.loadSnapshot(versionId) : live(), 'test_road');
    await put(ROAD, ROAD_LOOK, versionId);
    await put({ ...ROAD, name: 'Old Road' }, undefined, versionId);
    expect(await stored()).toMatchObject({ name: 'Old Road', look: ROAD_LOOK });
    expect(await put(ROAD, { as: 'field', sparkle: 1 }, versionId)).toMatchObject({ status: 400, body: { error: expect.stringContaining('look.sparkle') } });
    expect((await stored()).look).toEqual(ROAD_LOOK);
    await put(ROAD, {}, versionId);
    expect((await stored()).look).toEqual({});
    await put(ROAD, null, versionId);
    expect((await stored()).look).toBeUndefined();
  });

  it('keeps the live look in a draft from before tile types were stored', async () => {
    await put(ROAD, ROAD_LOOK);
    const { tileTypes: _none, ...old } = live();
    const versionId = await draftOf(old as ContentSnapshot);
    await put({ ...ROAD, name: 'Old Road' }, undefined, versionId);
    expect(typeIn(await versions.loadSnapshot(versionId), 'test_road')).toMatchObject({ name: 'Old Road', look: ROAD_LOOK });
  });

  it('refuses to delete a type that another look names, but not one that only names itself', async () => {
    await put(ROAD, { ...ROAD_LOOK, ground: 'test_shrine' });
    const refusal = expect.stringContaining('used by the map look of tile type "Road" at look.ground');
    expect(await content.deleteTileType('test_shrine')).toEqual({ success: false, error: refusal });
    expect(await editor.deleteTileType(await draftOf(), 'test_shrine')).toMatchObject({ success: false, error: refusal });
    await put(ROAD, null);
    await put(TEST_TYPES[2], { as: 'field', shore: { types: ['test_shrine'] } });
    expect(await content.deleteTileType('test_shrine')).toEqual({ success: true });
  });
});

describe('looks over MCP', () => {
  it('saves and reads one, says what is wrong, and lists the fields', async () => {
    const versionId = await draftOf();
    const save = (look: unknown) => m.callTool(client, 'upsert_content', { type: 'tileTypes', versionId, entry: { ...ROAD, look } });
    expect(await save(ROAD_LOOK)).toMatchObject({ success: true });
    expect(await m.callTool(client, 'get_content', { type: 'tileTypes', id: 'test_road', versionId })).toMatchObject({ look: ROAD_LOOK });
    expect((await save({ as: 'stamp', wash: '#fff' })).error).toContain('wash');
    const schema = await m.callTool(client, 'get_content_schema', { type: 'tileTypes' });
    expect(schema.look.fields).toHaveProperty('ground');
    for (const [id, look] of Object.entries(schema.lookExamples as Record<string, TileTypeLook>)) {
      expect(await m.callTool(client, 'upsert_content', { type: 'tileTypes', versionId, entry: { ...ROAD, id, look } })).toMatchObject({ success: true });
    }
  });
});

describe('checks on looks', () => {
  const issues = (snapshot: ContentSnapshot) => m.findContentIssues(snapshot).filter(issue => issue.type === 'tileTypes');

  it('names unknown types and removes them without touching the stored entry', () => {
    const snapshot = withLooks({ test_road: { ...ROAD_LOOK, ground: 'lost', shore: { types: ['lost', 'water'] } }, test_marsh: { as: 'field', shore: { types: ['lost'] } } });
    const before = typeIn(snapshot, 'test_road');
    const found = issues(snapshot);
    expect(found).toHaveLength(3);
    expect(found.every(issue => issue.fixable && issue.message.includes("unknown tile type 'lost'"))).toBe(true);
    expect(m.removeBrokenLinks(snapshot, { type: 'tileTypes', id: 'test_marsh' })).toBe(1);
    expect(typeIn(snapshot, 'test_marsh').look).toEqual({ as: 'field' });
    expect(m.removeBrokenLinks(snapshot)).toBe(2);
    expect(typeIn(snapshot, 'test_road').look).toEqual({ as: 'field', wash: ROAD_LOOK.wash, shore: { types: ['water'] } });
    expect(before.look?.ground).toBe('lost');
    expect(issues(snapshot)).toEqual([]);
  });

  it('reports a malformed look without failing on it', async () => {
    const snapshot = withLooks({ test_road: 5 as never });
    expect(issues(snapshot)).toEqual([expect.objectContaining({ id: 'test_road', fixable: false })]);
    expect(() => m.removeBrokenLinks(snapshot)).not.toThrow();
    await expect(m.findContentAdvice(snapshot)).resolves.toEqual(expect.any(Array));
  });

  it('advises on grounds that are drawn differently than they read, and not on a stamp on a finished field', async () => {
    const odd = async (looks: Record<string, TileTypeLook>) => (await m.findContentAdvice(withLooks(looks))).find(a => a.rule === 'tile-look-ground')?.ids ?? [];
    const marsh: TileTypeLook = { as: 'field', ground: 'plains' };
    expect(await odd({ test_marsh: { as: 'field' }, test_road: ROAD_LOOK })).toEqual([]);
    expect(await odd({ test_marsh: marsh, test_shrine: { as: 'stamp', ground: 'test_marsh' } })).toEqual([]);
    expect(await odd({ test_marsh: marsh, test_road: ROAD_LOOK })).toEqual(['test_road']);
    const { look: _look, ...water } = SEED_TILE_TYPES.find(type => type.id === 'water')!;
    const onWater = async (look?: TileTypeLook) => {
      const snapshot = withLooks({ test_marsh: { as: 'field', ground: 'water' } });
      const tileTypes = [...(snapshot.tileTypes ?? []).filter(type => type.id !== 'water'), { ...water, ...(look ? { look } : {}) }];
      return (await m.findContentAdvice({ ...snapshot, tileTypes })).find(a => a.rule === 'tile-look-ground')?.ids;
    };
    expect(await onWater()).toBeUndefined();
    expect(await onWater({})).toEqual(['test_marsh']);
    expect(await odd({ test_shrine: { as: 'stamp', ground: MARSH.id } })).toEqual(['test_shrine']);
  });

  it('advises on looks that a deploy would lose', async () => {
    const old = await draftOf();
    await put(ROAD, ROAD_LOOK);
    const lost = async (id: string) => {
      const res = await (await fetch(`${base}/versions/${id}/problems`)).json() as { advice: { rule: string; ids: string[] }[] };
      return res.advice.find(a => a.rule === 'tile-type-look-lost')?.ids ?? [];
    };
    expect(await lost(old)).toEqual(['test_road']);
    expect(await lost(await draftOf())).toEqual([]);
    expect((await m.callTool(client, 'validate_draft', { versionId: old })).advice.join(' ')).toContain('test_road');
  });

  it('says nothing about rooms without a style when a map only has pictures', async () => {
    const snapshot = { ...structuredClone(live()), mapScenery: [{ id: 'test_map', styles: [{ where: { types: ['test_marsh'] }, paint: [{ kind: 'fill' as const, color: '#fff' }] }] }] };
    expect((await m.findContentAdvice(snapshot)).map(a => a.rule)).not.toContain('scenery-room-unstyled');
  });
});
