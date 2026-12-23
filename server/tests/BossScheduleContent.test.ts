import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bossScheduleProblems } from '@idle-party-rpg/shared';
import type { BossSchedule } from '@idle-party-rpg/shared';
import { removeBrokenLinks } from '../src/game/BrokenLinks.js';
import { findContentAdvice } from '../src/game/ContentLint.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const CROWN = { id: 'test_crown', name: 'Test Crown', rarity: 'common' };
const KING = { id: 'test_king', name: 'Test King', hp: 50, damage: 1, damageType: 'physical', xp: 5, goldMin: 1, goldMax: 1, level: 3, tier: 'boss' };
const RAT = { ...KING, id: 'test_rat', name: 'Test Rat', tier: 'trash' };
const court = (monsterId = KING.id) => ({ id: 'test_court', name: 'Court', type: 'explicit', placements: [{ monsterId, gridPosition: 4 }] });
const SPOT = { col: 90, row: 90 };

let dir: string;
const originalCwd = process.cwd();
let server: Awaited<ReturnType<typeof startServer>>;
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let client: Client;
let versionId: string;
let clean: ContentSnapshot;
let roomId: string;

const boss = (changes: Partial<BossSchedule> = {}): BossSchedule => ({
  id: 'warden', name: 'The Warden', description: 'Rises from Probe Bay.', tileId: roomId, encounterId: 'test_court',
  schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 60 }, rewardXp: 5, rewards: [{ itemId: CROWN.id, chance: 1 }], ...changes,
});
const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Record<string, unknown> = {}) => use(name, { versionId, ...args });
const upsert = (changes: Partial<BossSchedule> & Record<string, unknown> = {}) => inDraft('upsert_content', { type: 'bossSchedules', entry: boss(changes) });
const read = (id = 'warden') => inDraft('get_content', { type: 'bossSchedules', id });
const problems = async (): Promise<string[]> => (await inDraft('validate_draft')).problems.filter((p: string) => p.includes('Timed boss'));
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);
const put = (body: object, query = '', id = 'warden') => server.call('PUT', `/boss-schedules/${id}${query}`, body);
const goLive = async () => {
  await server.loop.versionStore.publish(versionId);
  expect(await server.loop.deployVersion(versionId)).toMatchObject({ success: true });
};
const live = () => server.loop.contentStore.getAllBossSchedules();

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'production');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bosses-'));
  server = await startServer(dir);
  mcp = await import('./mcpToolList.js');
  bundles = await import('../src/game/ContentBundle.js');
  const { contentStore } = server.loop;
  await contentStore.addOrUpdateItem(CROWN as never);
  for (const monster of [KING, RAT]) await contentStore.addOrUpdateMonster(monster as never);
  await contentStore.addOrUpdateEncounter(court() as never);
  clean = structuredClone(contentStore.toSnapshot()) as ContentSnapshot;
  const [first] = clean.world.tiles;
  const start = clean.world.tiles.find(t => t.col === clean.world.startTile.col && t.row === clean.world.startTile.row && t.mapId === clean.world.defaultMapId)!;
  roomId = 'room-gull';
  clean.world.tiles.push({ id: roomId, mapId: first.mapId, ...SPOT, type: start.type, zone: start.zone, name: 'Gull Point' });
}, 60_000);
afterAll(async () => {
  await server.stop();
  vi.unstubAllEnvs();
  process.chdir(originalCwd);
  await fs.rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const { contentStore, versionStore } = server.loop;
  await contentStore.replaceAll(structuredClone(clean));
  const { DraftEditor } = await import('../src/game/DraftEditor.js');
  client = await mcp.connectMcp({
    contentStore: () => contentStore, versionStore: () => versionStore, draftEditor: new DraftEditor(versionStore, () => contentStore),
    assetStore: server.assetStore, callerLabel: 'tester',
  });
  versionId = (await versionStore.createDraft('Draft', null, contentStore.toSnapshot() as ContentSnapshot)).id;
});
afterEach(() => client.close());

describe('through the MCP server', () => {
  it('creates, lists, reads, replaces and deletes a boss in a draft, leaving live content alone', async () => {
    expect(await upsert()).toMatchObject({ success: true });
    expect(await read()).toMatchObject(boss());
    expect(await inDraft('list_content', { type: 'bossSchedules' })).toMatchObject({ count: 1 });
    expect(await upsert({ name: 'The Watcher' })).toMatchObject({ success: true, totalOfType: 1 });
    expect(await read()).toMatchObject({ name: 'The Watcher' });
    expect(await problems()).toEqual([]);
    expect(live()).toEqual({});
    expect(await inDraft('delete_content', { type: 'bossSchedules', id: 'warden' })).toMatchObject({ success: true });
    expect(await read()).toHaveProperty('error');
  });

  it('reads and counts live ones', async () => {
    await server.loop.contentStore.addOrUpdateBossSchedule(boss());
    expect(await use('get_content', { type: 'bossSchedules', id: 'warden' })).toMatchObject({ name: 'The Warden' });
    expect((await use('get_overview')).counts.bossSchedules).toBe(1);
  });

  it('refuses a bad value and saves a batch whole or not at all', async () => {
    expect(await upsert({ announceMinutes: 90 })).toMatchObject({ error: expect.stringContaining('announceMinutes') });
    expect(await upsert({ rewardXP: 5 })).toMatchObject({ error: expect.stringContaining("'rewardXP'") });
    const entries = [boss(), boss({ id: 'two', schedule: { kind: 'weekly', days: [], time: '18:00', durationMinutes: 60 } })];
    expect(await inDraft('upsert_content_bulk', { type: 'bossSchedules', entries })).toHaveProperty('error');
    expect(await inDraft('list_content', { type: 'bossSchedules' })).toMatchObject({ count: 0 });
  });

  it('documents every field, with an example that saves as it stands', async () => {
    const { description, example } = await use('get_content_schema', { type: 'bossSchedules' });
    expect(bossScheduleProblems(example)).toEqual([]);
    for (const field of Object.keys(example)) expect(description).toContain(field);
    expect(await inDraft('upsert_content', { type: 'bossSchedules', entry: example })).toMatchObject({ success: true });
  });

  it.each<[string, () => Partial<BossSchedule>, string]>([
    ['a missing room', () => ({ tileId: 'nowhere' }), "unknown room 'nowhere'"],
    ['the start room', () => ({ tileId: clean.world.tiles.find(t => t.col === clean.world.startTile.col && t.row === clean.world.startTile.row && t.mapId === clean.world.defaultMapId)!.id }), 'new players start'],
    ['a missing encounter', () => ({ encounterId: 'nothing' }), "unknown encounter 'nothing'"],
    ['a missing item', () => ({ rewards: [{ itemId: 'nothing', chance: 1 }] }), "unknown item 'nothing'"],
  ])('validate_draft reports %s, and a live save refuses it', async (_what, changes, message) => {
    await upsert(changes());
    expect(await problems()).toEqual([expect.stringContaining(message)]);
    expect(await put(boss(changes()))).toMatchObject({ status: 400, body: { error: expect.stringContaining(message) } });
  });

  it('validate_draft reports a blocked room, an encounter without a boss and two bosses up together', async () => {
    await upsert();
    await upsert({ id: 'two', schedule: { kind: 'weekly', days: [5], time: '18:30', durationMinutes: 60 } });
    expect(await problems()).toEqual([expect.stringMatching(/'two' is up at the same time as 'warden'/)]);
    await inDraft('delete_content', { type: 'bossSchedules', id: 'two' });
    await inDraft('upsert_content', { type: 'encounters', entry: court(RAT.id) });
    expect(await problems()).toEqual([expect.stringContaining('without a boss')]);
    await inDraft('upsert_content', { type: 'encounters', entry: court() });
    const content = await snapshot();
    const type = { id: 'test_wall', name: 'Wall', icon: '', color: '#000000', traversable: false };
    content.tileTypes!.push(type);
    content.world.tiles.find(t => t.id === roomId)!.type = type.id;
    await server.loop.versionStore.saveSnapshot(versionId, content);
    expect(await problems()).toEqual([expect.stringContaining("can't be walked into")]);
  });

  it('advises on short windows and big rewards, and counts what a boss uses as used', async () => {
    const rule = async (name: string) => (await findContentAdvice(await snapshot())).find(a => a.rule === name)?.ids ?? [];
    expect(await rule('item-no-source')).toContain(CROWN.id);
    expect(await rule('encounter-unused')).toContain('test_court');
    await upsert({ rewardXp: 100_000_000, schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 20 } });
    expect([await rule('boss-short-window'), await rule('boss-xp-high')]).toEqual([['warden'], ['warden']]);
    expect(await rule('item-no-source')).not.toContain(CROWN.id);
    expect(await rule('encounter-unused')).not.toContain('test_court');
    await upsert();
    expect([await rule('boss-short-window'), await rule('boss-xp-high')]).toEqual([[], []]);
  });

  it('keeps its room, encounter and items from being deleted', async () => {
    await upsert();
    const remove = (type: string, id: string) => inDraft('delete_content', { type, id });
    expect(await remove('items', CROWN.id)).toMatchObject({ error: expect.stringContaining('The Warden') });
    expect(await remove('encounters', 'test_court')).toMatchObject({ error: expect.stringContaining('The Warden') });
    const refused = await inDraft('delete_tiles', { tiles: [{ mapId: clean.world.tiles.at(-1)!.mapId, ...SPOT }] });
    expect(JSON.stringify(refused)).toContain('The Warden');
    expect((await snapshot()).world.tiles.some(t => t.id === roomId)).toBe(true);
    const room = (await snapshot()).world.tiles.find(t => t.id === roomId)!;
    expect(await server.call('POST', `/world/edits?versionId=${versionId}`, { edit: { deletes: [room] } })).toMatchObject({ status: 400, body: { error: expect.stringContaining('The Warden') } });
    await inDraft('delete_content', { type: 'bossSchedules', id: 'warden' });
    expect(await remove('items', CROWN.id)).toMatchObject({ success: true });
  });

  it('replace_text reaches names and descriptions, within their limits', async () => {
    await upsert();
    const replace = (by: string) => inDraft('replace_text', { find: 'Probe Bay', replace: by, types: ['bossSchedules'], dryRun: false });
    expect(await replace('x'.repeat(300))).toMatchObject({ error: expect.stringContaining('would fail validation') });
    expect(await replace('the deep')).toMatchObject({ applied: true });
    expect(await read()).toMatchObject({ description: 'Rises from the deep.' });
  });
});

describe('over REST', () => {
  it('saves, exports and deletes a live one, and guards what it uses', async () => {
    expect(await put(boss())).toMatchObject({ status: 200, body: { bossSchedules: { warden: boss() } } });
    expect((await server.call('GET', '/boss-schedules')).body).toEqual({ bossSchedules: { warden: boss() } });
    expect((await server.call('GET', '/content')).body.bossSchedules).toEqual({ warden: boss() });
    const { contentStore } = server.loop;
    expect(await contentStore.deleteItem(CROWN.id)).toMatchObject({ success: false, error: expect.stringContaining('The Warden') });
    expect(await contentStore.deleteEncounter('test_court')).toMatchObject({ success: false, error: expect.stringContaining('The Warden') });
    expect(await put(boss({ id: 'two' }), '', 'two')).toMatchObject({ status: 400, body: { error: expect.stringContaining('same time') } });
    expect((await server.call('DELETE', '/boss-schedules/warden')).status).toBe(200);
    expect((await server.call('DELETE', '/boss-schedules/warden')).status).toBe(400);
  });

  it('edits a draft without touching live content', async () => {
    const query = `?versionId=${versionId}`;
    expect((await put(boss(), query)).status).toBe(200);
    expect((await put(boss({ announceMinutes: -1 }), query)).status).toBe(400);
    expect((await server.call('GET', `/versions/${versionId}/content`)).body.bossSchedules).toEqual({ warden: boss() });
    expect(live()).toEqual({});
    expect((await server.call('DELETE', `/boss-schedules/warden${query}`)).status).toBe(200);
  });
});

describe('in versions', () => {
  it('goes live with a deploy, survives a restart, and follows a room whose id changes', async () => {
    await upsert();
    const content = await snapshot();
    content.world.tiles.find(t => t.id === roomId)!.id = 'renumbered';
    content.bossSchedules![0].tileId = 'renumbered';
    await server.loop.versionStore.saveSnapshot(versionId, content);
    await goLive();
    expect(live()).toEqual({ warden: boss() });
    const { ContentStore } = await import('../src/game/ContentStore.js');
    const again = new ContentStore();
    await again.load();
    expect(again.getAllBossSchedules()).toEqual({ warden: boss() });
  });

  it('keeps live ones when an older version is deployed, and an empty list clears them', async () => {
    await server.loop.contentStore.addOrUpdateBossSchedule(boss());
    const old = await snapshot();
    delete old.bossSchedules;
    await server.loop.versionStore.saveSnapshot(versionId, old);
    await goLive();
    expect(live()).toEqual({ warden: boss() });
    versionId = await server.version('Empty', content => { content.bossSchedules = []; }, false);
    await goLive();
    expect(live()).toEqual({});
  });

  it('checks an older draft against the live ones it keeps, and copies them in at the first edit', async () => {
    await server.loop.contentStore.addOrUpdateBossSchedule(boss());
    const old = await snapshot();
    delete old.bossSchedules;
    old.encounters = old.encounters!.filter(e => e.id !== 'test_court');
    await server.loop.versionStore.saveSnapshot(versionId, old);
    expect(await problems()).toEqual([expect.stringContaining("unknown encounter 'test_court'")]);
    expect(await snapshot()).not.toHaveProperty('bossSchedules');
    expect(await inDraft('delete_content', { type: 'items', id: CROWN.id })).toMatchObject({ error: expect.stringContaining('The Warden') });
    await upsert({ id: 'two' });
    expect((await snapshot()).bossSchedules!.map(b => b.id)).toEqual(['warden', 'two']);
  });

  it('drops a reward whose item is gone, and nothing else', async () => {
    await upsert({ rewards: [{ itemId: CROWN.id, chance: 1 }, { itemId: 'nothing', chance: 1 }] });
    const content = await snapshot();
    expect(removeBrokenLinks(content, { type: 'bossSchedules', id: 'warden' })).toBe(1);
    expect(content.bossSchedules).toEqual([boss()]);
  });

  it('drops a broken reward of a live boss that an older draft keeps, and copies nothing in when none is broken', async () => {
    await server.loop.contentStore.addOrUpdateBossSchedule(boss());
    const old = await snapshot();
    delete old.bossSchedules;
    await server.loop.versionStore.saveSnapshot(versionId, old);
    const clear = (body = {}) => server.call('POST', `/versions/${versionId}/remove-broken-links`, body);
    expect(await clear()).toMatchObject({ status: 200, body: { removed: 0 } });
    expect(await snapshot()).not.toHaveProperty('bossSchedules');
    old.items = old.items.filter(item => item.id !== CROWN.id);
    await server.loop.versionStore.saveSnapshot(versionId, old);
    expect(await problems()).toEqual([expect.stringContaining("unknown item 'test_crown'")]);
    expect(await clear({ type: 'bossSchedules', id: 'warden' })).toMatchObject({ status: 200, body: { removed: 1 } });
    expect(await problems()).toEqual([]);
    expect((await snapshot()).bossSchedules).toEqual([boss({ rewards: [] })]);
    expect(live()).toEqual({ warden: boss() });
  });

  it('shows up in a comparison', async () => {
    await upsert();
    const compared = JSON.stringify(await use('compare_versions', { versionId }));
    expect(compared).toContain('bossSchedules');
  });

  it('travels between servers whole, and is refused when it is malformed', async () => {
    await upsert();
    const travel = async (edit: (entry: BossSchedule) => void) => {
      const made = structuredClone(bundles.createBundle(server.loop.versionStore.get(versionId)!, await snapshot(), [], 'Test'));
      edit(made.content.bossSchedules![0]);
      return bundles.unpackBundle(await bundles.packBundle(made));
    };
    expect((await travel(() => {})).content.bossSchedules).toEqual([boss()]);
    await expect(travel(entry => { entry.name = '<img src=x>'; })).rejects.toThrow('HTML');
    await expect(travel(entry => { entry.tileId = '"><b'; })).rejects.toThrow('tileId');
    await expect(travel(entry => { entry.announceMinutes = 500; })).rejects.toThrow('announceMinutes');
  });
});
