import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { removeBrokenLinks } from '../src/game/BrokenLinks.js';
import { diffSnapshots } from '../src/game/ContentDiff.js';
import { findContentAdvice } from '../src/game/ContentLint.js';
import { findContentIssues, findContentProblems } from '../src/game/ContentValidation.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

type Json = Record<string, any>;

const SPOT = { col: 90, row: 90 };
const plan = (changes: Json = {}): Json => ({ id: 'probe_loft', name: 'Probe Loft', description: 'High up.', kind: 'player', cols: 5, rows: 4, price: 10, ...changes });
const chair = (changes: Json = {}): Json => ({ id: 'probe_chair', name: 'Probe Chair', rarity: 'common', furnishing: { width: 1, height: 1 }, ...changes });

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
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'homes-'));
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
    contentStore: () => contentStore, versionStore: () => versionStore, draftEditor: new DraftEditor(versionStore, () => contentStore), assetStore: server.assetStore, callerLabel: 'tester',
  });
  versionId = (await versionStore.createDraft('Draft', null, contentStore.toSnapshot() as ContentSnapshot)).id;
  const [first] = contentStore.getWorld().tiles;
  room = { mapId: first.mapId, ...SPOT, type: first.type, zone: first.zone, name: 'Mill Lane' };
});
afterEach(() => client.close());

const use = (name: string, args: Json = {}): Promise<Json> => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => use(name, { versionId, ...args });
const upsert = (type: string, entry: Json) => inDraft('upsert_content', { type, entry });
const upsertRoom = (extra: Json = {}) => inDraft('upsert_tiles', { tiles: [{ ...room, ...extra }] });
const readRoom = async () => (await inDraft('get_world', { area: { colMin: 90, colMax: 90, rowMin: 90, rowMax: 90 } })).tiles[0];
const readPlan = () => inDraft('get_content', { type: 'homePlans', id: 'probe_loft' });
const snapshot = async () => (await server.loop.versionStore.loadSnapshot(versionId)) as ContentSnapshot;

describe('through the MCP server', () => {
  it('ships no home plan in the code', () => {
    expect(server.loop.contentStore.toSnapshot().homePlans).toEqual([]);
  });

  it('creates, lists, reads, replaces and deletes a plan', async () => {
    expect(await upsert('homePlans', plan({ requiredLevel: 4, blocked: [{ col: 0, row: 0 }] }))).toMatchObject({ success: true });
    expect(await inDraft('list_content', { type: 'homePlans' })).toMatchObject({ count: 1, entries: [{ id: 'probe_loft' }] });
    expect(await readPlan()).toMatchObject(plan({ requiredLevel: 4, blocked: [{ col: 0, row: 0 }] }));
    await upsert('homePlans', plan({ name: 'Renamed' }));
    expect(await readPlan()).toMatchObject({ name: 'Renamed' });
    expect(await readPlan()).not.toHaveProperty('blocked');
    expect((await upsert('homePlans', plan({ cols: 40 }))).error).toMatch(/probe_loft.*cols/);
    expect(await inDraft('delete_content', { type: 'homePlans', id: 'probe_loft' })).toMatchObject({ success: true });
    expect((await inDraft('list_content', { type: 'homePlans' })).count).toBe(0);
  });

  it('links and unlinks a room, and guards a plan in use', async () => {
    await upsert('homePlans', plan());
    expect(await upsertRoom({ homePlanIds: ['probe_loft'] })).toMatchObject({ success: true });
    expect((await readRoom()).homePlanIds).toEqual(['probe_loft']);
    expect((await inDraft('delete_content', { type: 'homePlans', id: 'probe_loft' })).error).toContain('Mill Lane');
    expect(JSON.stringify(await upsertRoom({ homePlanIds: ['a', 'a'] }))).toContain('more than once');
    expect((await inDraft('validate_draft')).problems).toEqual([]);
    expect(await upsertRoom()).toMatchObject({ clearedFields: [{ cleared: { homePlanIds: ['probe_loft'] } }] });
    expect(await readRoom()).not.toHaveProperty('homePlanIds');
    expect(await inDraft('delete_content', { type: 'homePlans', id: 'probe_loft' })).toMatchObject({ success: true });
  });

  it('writes and reads furniture, and refuses it with another use', async () => {
    expect(await upsert('items', chair())).toMatchObject({ success: true });
    expect(await inDraft('get_content', { type: 'items', id: 'probe_chair' })).toMatchObject({ furnishing: { width: 1, height: 1 } });
    expect((await upsert('items', chair({ furnishing: { width: 5, height: 1 } }))).error).toContain('furnishing');
    expect((await upsert('items', chair({ consumable: true }))).error).toContain('consumable');
  });

  it('describes a plan with an example that can be written as it is', async () => {
    const sheet = JSON.stringify(await use('get_content_schema', { type: 'homePlans' }));
    expect(sheet).toContain('blocked');
    const { HOME_PLAN_EXAMPLE, FURNISHING_EXAMPLE } = await import('../src/mcp/homePlanExample.js');
    expect(sheet).toContain(HOME_PLAN_EXAMPLE.id);
    expect(await upsert('homePlans', HOME_PLAN_EXAMPLE as never)).toMatchObject({ success: true });
    expect(await upsert('items', FURNISHING_EXAMPLE as never)).toMatchObject({ success: true });
  });

  it('counts the artwork of a plan', async () => {
    await upsert('homePlans', plan());
    expect(JSON.stringify(await use('list_asset_kinds'))).toContain('home-bg');
    expect(JSON.stringify(await inDraft('get_asset_coverage', { kind: 'home-bg', includeEntries: true }))).toContain('probe_loft');
  });
});

describe('checks', () => {
  it('names a plan that is gone, and clears the link', async () => {
    const draft = await snapshot();
    draft.world.tiles.push({ ...room, id: 'probe-room', homePlanIds: ['gone'] });
    expect(findContentProblems(draft).join('\n')).toContain('gone');
    expect(findContentIssues(draft).some(({ type }) => type === 'rooms')).toBe(true);
    expect(removeBrokenLinks(draft)).toBe(1);
    expect(draft.world.tiles.at(-1)).not.toHaveProperty('homePlanIds');
    expect(findContentProblems(draft)).toEqual([]);
  });

  it('advises on a plan no room offers, homes nobody can reach, and furniture nothing gives', async () => {
    await upsert('homePlans', plan());
    await upsert('items', chair());
    const kinds = async () => (await findContentAdvice(await snapshot())).map(({ rule }) => rule);
    expect(await kinds()).toEqual(expect.arrayContaining(['home-plan-unused', 'furniture-unsupplied']));
    await upsertRoom({ homePlanIds: ['probe_loft'] });
    expect(await kinds()).toContain('home-cut-off');
    expect(await kinds()).not.toContain('home-plan-unused');
  });

  it('shows in a comparison of versions, and goes live with one', async () => {
    const before = await snapshot();
    await upsert('homePlans', plan());
    await upsertRoom({ homePlanIds: ['probe_loft'] });
    const after = await snapshot();
    expect(diffSnapshots(before, after)).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'homePlans', added: 1 }), expect.objectContaining({ type: 'rooms', added: 1 })]));
    const { contentStore } = server.loop;
    await contentStore.replaceAll(after);
    expect(contentStore.getHomePlan('probe_loft')).toEqual(plan());
    expect(await contentStore.deleteHomePlan('probe_loft')).not.toBe(true);
    const old = { ...before };
    delete old.homePlans;
    await contentStore.replaceAll(old);
    expect(contentStore.getHomePlan('probe_loft')).toEqual(plan());
    await contentStore.replaceAll(before);
    expect(contentStore.getHomePlan('probe_loft')).toBeUndefined();
  });

  it('travels between servers whole, and refuses what is malformed', async () => {
    await upsert('homePlans', plan());
    await upsert('items', chair());
    await upsertRoom({ homePlanIds: ['probe_loft'] });
    const version = server.loop.versionStore.get(versionId)!;
    const travel = async (change: (content: ContentSnapshot) => void) => {
      const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
      change(made.content);
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    const { content } = await travel(() => {});
    expect(content.homePlans).toEqual([plan()]);
    expect(content.items.find(({ id }) => id === 'probe_chair')).toMatchObject({ furnishing: { width: 1, height: 1 } });
    expect(content.world.tiles.find(({ col, row }) => col === SPOT.col && row === SPOT.row)!.homePlanIds).toEqual(['probe_loft']);
    await expect(travel(c => { c.homePlans![0].cols = 90; })).rejects.toThrow('Home plans');
    await expect(travel(c => { c.homePlans![0].name = '<img src=x>'; })).rejects.toThrow('HTML');
  });
});

describe('floors for guild halls', () => {
  const HALL_TYPE = { id: 'probe_hall', name: 'Probe Hall', icon: 'H', color: '#556688', traversable: true, guildHall: true };
  const floor = (changes: Json = {}) => plan({ id: 'probe_floor', name: 'Probe Floor', kind: 'guild', ...changes });
  const problems = async () => (await inDraft('validate_draft')).problems.join('\n');

  it('go through the MCP server, and only into guild halls', async () => {
    const { HALL_PLAN_EXAMPLE } = await import('../src/mcp/homePlanExample.js');
    const sheet = await use('get_content_schema', { type: 'homePlans' });
    expect(sheet.guildExample).toEqual(HALL_PLAN_EXAMPLE);
    expect(await upsert('homePlans', HALL_PLAN_EXAMPLE as never)).toMatchObject({ success: true });
    expect((await upsert('homePlans', floor({ kind: 'town' }))).error).toContain("'player' or 'guild'");
    await upsert('homePlans', floor());
    await upsert('homePlans', plan());
    expect(await inDraft('get_content', { type: 'homePlans', id: 'probe_floor' })).toMatchObject(floor());
    await upsertRoom({ homePlanIds: ['probe_floor'] });
    expect(await problems()).toContain("is no guild hall, so it can't have home plan 'probe_floor'");
    expect(await upsert('tileTypes', HALL_TYPE)).toMatchObject({ success: true });
    await upsertRoom({ type: 'probe_hall', homePlanIds: ['probe_floor'] });
    expect(await problems()).toBe('');
    await upsertRoom({ type: 'probe_hall', homePlanIds: ['probe_floor', 'probe_loft'] });
    expect(await problems()).toContain("is a guild hall, so it can't have home plan 'probe_loft'");
  });

  it('get advice when no guild can reach the level', async () => {
    await upsert('homePlans', floor({ requiredLevel: 2 }));
    await upsert('homePlans', plan({ requiredLevel: 2 }));
    expect((await findContentAdvice(await snapshot())).find(({ rule }) => rule === 'hall-plan-too-high')?.ids).toEqual(['probe_floor']);
  });

  it('are refused in the live game where they would be out of place', async () => {
    const { contentStore } = server.loop;
    const before = contentStore.toSnapshot() as ContentSnapshot;
    const live = async (path: string, body: Json) => {
      const res = await server.request('PUT', `/api/admin/${path}`, body);
      return res.status === 200 ? 'ok' : String((await res.json() as Json).error);
    };
    expect(await live('home-plans/probe_floor', floor())).toBe('ok');
    expect(await live('home-plans/probe_loft', plan())).toBe('ok');
    expect(await live('world/tile', { ...room, homePlanIds: ['probe_floor'] })).toContain('is no guild hall');
    expect(await live('world/tile', { ...room, homePlanIds: ['probe_loft'] })).toBe('ok');
    expect(await live('home-plans/probe_loft', plan({ kind: 'guild' }))).toContain("Room 'Mill Lane' is no guild hall");
    expect(await live('tile-types/probe_hall', HALL_TYPE)).toBe('ok');
    expect(await live('world/tile', { ...room, type: 'probe_hall', homePlanIds: ['probe_loft'] })).toContain('is a guild hall');
    expect(await live('world/tile', { ...room, type: 'probe_hall', homePlanIds: ['probe_floor'] })).toBe('ok');
    expect(await live('tile-types/probe_hall', { ...HALL_TYPE, guildHall: undefined })).toContain('is no guild hall');
    await contentStore.replaceAll(before);
  });
});

describe('over REST', () => {
  const put = (homePlanIds: unknown, draft = true) => server.request('PUT', `/api/admin/world/tile${draft ? `?versionId=${versionId}` : ''}`, { ...room, homePlanIds });

  it('saves and checks plans and the rooms they are in', async () => {
    expect((await server.request('PUT', `/api/admin/home-plans/probe_loft?versionId=${versionId}`, plan())).status).toBe(200);
    expect((await server.request('PUT', `/api/admin/home-plans/probe_loft?versionId=${versionId}`, plan({ rows: 0 }))).status).toBe(400);
    expect((await put(['probe_loft'])).status).toBe(200);
    expect((await readRoom()).homePlanIds).toEqual(['probe_loft']);
    expect((await put('probe_loft')).status).toBe(400);
    expect((await put(['probe_loft'], false)).status).toBe(400);
    expect((await put(null)).status).toBe(200);
    expect(await readRoom()).not.toHaveProperty('homePlanIds');
    expect((await server.request('DELETE', `/api/admin/home-plans/probe_loft?versionId=${versionId}`)).status).toBe(200);
  });
});
