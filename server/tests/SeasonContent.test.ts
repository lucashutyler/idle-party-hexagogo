import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SEASON_BOARD_INFO, seasonProblems } from '@idle-party-rpg/shared';
import { callTool, connectMcp } from './mcpToolList.js';
import { startServer } from './transferServer.js';

type Json = Record<string, any>;
type Server = Awaited<ReturnType<typeof startServer>>;

const TITLE = { id: 'champion', kind: 'title', name: 'the Champion' };
const DYE = { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] };
const ONCE = { kind: 'once', startsAt: '2031-01-01T00:00:00Z', endsAt: '2031-02-01T00:00:00Z' };
const season = (changes: Json = {}, prizes = ['champion']): Json => ({
  id: 'frost', name: 'Probe Frost', description: 'Climb.', schedule: ONCE,
  ladders: [{ id: 'all', name: 'Everyone', board: { kind: 'player_xp', minLevel: 1, maxLevel: 999 }, rewards: [{ toRank: 1, cosmeticIds: prizes }] }], ...changes,
});

let originalCwd: string;
let tmpDir: string;
let server: Server;
let client: Client;
let versionId: string;

const call = (name: string, args: Json = {}) => callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const upsert = (type: string, entry: Json) => inDraft('upsert_content', { type, entry });
const problems = async () => (await inDraft('validate_draft')).problems.join('\n');

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'season-content-'));
  server = await startServer(tmpDir);
});
afterAll(async () => {
  await server.stop();
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

beforeEach(async () => {
  const { contentStore: content, versionStore } = server.loop;
  const { DraftEditor } = await import('../src/game/DraftEditor.js');
  for (const id of Object.keys(content.getAllSeasons())) await content.deleteSeason(id);
  for (const cosmetic of [TITLE, DYE]) await content.addOrUpdateCosmetic(cosmetic as never);
  client = await connectMcp({
    contentStore: () => content, versionStore: () => versionStore, assetStore: server.assetStore,
    draftEditor: new DraftEditor(versionStore, () => content), callerLabel: 'tester',
  } as never);
  versionId = await server.version('Draft', () => {}, false);
});
afterEach(() => client.close());

describe('seasons over MCP', () => {
  it('starts with none, since the code ships none', () => {
    expect(server.loop.contentStore.toSnapshot().seasons).toEqual([]);
    expect(server.loop.playerManager.seasons.isRunning).toBe(false);
  });

  it('creates, lists, reads, replaces and deletes one in a draft, leaving live content alone', async () => {
    expect(await upsert('seasons', season({ icon: '🍂' }))).toMatchObject({ success: true });
    expect(await inDraft('list_content', { type: 'seasons' })).toMatchObject({ count: 1, entries: [{ id: 'frost' }] });
    expect(await upsert('seasons', season({ name: 'Thaw' }))).toMatchObject({ success: true });
    const read = await inDraft('get_content', { type: 'seasons', id: 'frost' });
    expect(read).toEqual(expect.objectContaining(season({ name: 'Thaw' })));
    expect(read).not.toHaveProperty('icon');
    expect(await problems()).toBe('');
    expect(await call('list_content', { type: 'seasons' })).toMatchObject({ count: 0 });
    expect((await upsert('seasons', season({ gold: 5 }))).error).toContain('gold');
    expect(await inDraft('delete_content', { type: 'seasons', id: 'frost' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await inDraft('delete_content', { type: 'seasons', id: 'frost' })).error).toContain('not found');
  });

  it('advises on seasons that can\'t do their job, and is silent about a sound one', async () => {
    const advice = async () => (await inDraft('validate_draft')).advice.filter((line: string) => /season/i.test(line)).join('\n');
    await upsert('seasons', season());
    expect(await advice()).toBe('');
    const [{ name, board }] = season().ladders;
    await upsert('seasons', season({ schedule: { kind: 'once', startsAt: '2020-01-01T00:00:00Z', endsAt: '2020-02-01T00:00:00Z' }, ladders: [{ id: 'a', name, board: { ...board, minLevel: 10 }, rewards: [] }] }));
    expect(await problems()).toBe('');
    const found = await advice();
    for (const words of ['dates have passed', 'give no titles', 'in none of their player ladders']) expect(found).toMatch(new RegExp(`${words}.*frost`));
    await upsert('seasons', season({ ladders: [{ id: 'g', name, board: { kind: 'guild_xp' }, rewards: season().ladders[0].rewards }] }));
    expect(await advice()).toBe('');
  });

  it('tells where to see how the running season stands', async () => {
    expect((await call('get_overview')).restApi.seasonStatus).toContain('GET /api/admin/season-status');
  });

  it('has an example that can be saved and passes every check', async () => {
    const sheet = await call('get_content_schema', { type: 'seasons' });
    expect(Object.keys(sheet.boards)).toEqual(Object.keys(SEASON_BOARD_INFO));
    expect(seasonProblems(sheet.example)).toEqual([]);
    for (const example of (await call('get_content_schema', { type: 'cosmetics' })).examples) await upsert('cosmetics', example);
    expect(await upsert('seasons', sheet.example)).toMatchObject({ success: true });
    expect(await problems()).toBe('');
  });

  it('reports unknown prizes, dyes as prizes and seasons that run at once, and clears only the unknown ones', async () => {
    await upsert('seasons', season({}, ['champion', 'gone']));
    await upsert('seasons', season({ id: 'late', schedule: { ...ONCE, startsAt: '2031-01-20T00:00:00Z' } }, ['moss']));
    const found = await problems();
    expect(found).toContain('Season \'frost\': ladder \'Everyone\' gives unknown cosmetic \'gone\'.');
    expect(found).toMatch(/'late'.*only titles and badges/);
    expect(found).toMatch(/'late'.*same time as 'frost'/);
    expect((await server.call('POST', `/versions/${versionId}/remove-broken-links`, {})).body).toMatchObject({ removed: 1 });
    expect(await problems()).not.toContain('gone');
  });

  it('keeps a title that a season gives from being deleted or sold', async () => {
    await upsert('seasons', season());
    expect((await inDraft('delete_content', { type: 'cosmetics', id: 'champion' })).error).toContain('Probe Frost');
    expect((await upsert('cosmetics', { ...DYE, id: 'champion' })).error).toContain('Probe Frost');
    expect(await upsert('cosmetics', { ...TITLE, name: 'the Best' })).toMatchObject({ success: true });
  });

  it('replaces text in names, and refuses one that gets too long', async () => {
    await upsert('seasons', season());
    const replace = (by: string) => inDraft('replace_text', { find: 'Probe Frost', replace: by, types: ['seasons'], dryRun: false });
    expect((await replace('x'.repeat(61))).error).toContain('would fail validation');
    expect(await replace('Thaw')).toMatchObject({ applied: true, totalMatches: 1 });
  });

  it('answers for the live ones an older draft would keep', async () => {
    await server.loop.contentStore.addOrUpdateSeason(season({}, ['gone']) as never);
    versionId = await server.version('Old', (snapshot) => { delete snapshot.seasons; }, false);
    expect(await inDraft('list_content', { type: 'seasons' })).toMatchObject({ count: 1 });
    expect(await problems()).toContain('gone');
    expect((await server.loop.versionStore.loadSnapshot(versionId)).seasons).toBeUndefined();
    await upsert('seasons', season({ id: 'two', schedule: { ...ONCE, startsAt: '2031-02-01T00:00:00Z', endsAt: '2031-03-01T00:00:00Z' } }));
    expect((await server.loop.versionStore.loadSnapshot(versionId)).seasons?.map(s => s.id)).toEqual(['frost', 'two']);
  });
});

describe('seasons over REST', () => {
  it('saves a live one only when it fits the rest of the content', async () => {
    expect(await server.call('PUT', '/seasons/frost', season())).toMatchObject({ status: 200, body: { seasons: { frost: { name: 'Probe Frost' } } } });
    expect((await server.call('PUT', '/seasons/late', season())).body.error).toContain('same time as');
    expect((await server.call('PUT', '/seasons/frost', season({}, ['gone']))).body.error).toContain('gone');
    expect((await server.call('PUT', '/seasons/frost', season({}, ['moss']))).body.error).toContain('only titles');
    expect((await server.call('DELETE', '/cosmetics/champion')).body.error).toContain('Probe Frost');
    expect((await server.call('PUT', '/seasons/frost', { ladders: 'many' })).status).toBe(400);
    expect((await server.call('GET', '/seasons')).body.seasons).toHaveProperty('frost');
    expect((await server.call('GET', '/content')).body.seasons).toHaveProperty('frost');
    expect((await server.call('GET', `/versions/${versionId}/content`)).body.seasons).toEqual({});
    expect((await server.call('DELETE', '/seasons/frost')).body.seasons).toEqual({});
    expect((await server.call('DELETE', '/seasons/frost')).status).toBe(400);
  });

  it('edits a draft by version', async () => {
    expect((await server.call('PUT', `/seasons/frost?versionId=${versionId}`, season())).body.seasons).toHaveProperty('frost');
    expect((await server.call('GET', `/versions/${versionId}/content`)).body.seasons).toHaveProperty('frost');
    expect((await server.call('DELETE', `/seasons/frost?versionId=${versionId}`)).body.seasons).toEqual({});
  });

  it('starts with a deploy, runs on when an older version is deployed, and shows its state', async () => {
    const { loop } = server;
    const running = await server.version('Season', (snapshot) => { snapshot.seasons = [season({ schedule: { kind: 'quarterly' } }) as never]; });
    const old = await server.version('Older', (snapshot) => { delete snapshot.seasons; });
    const none = await server.version('None', (snapshot) => { snapshot.seasons = []; });
    expect((await server.call('GET', '/season-status')).body).toEqual({ past: [] });
    expect(await loop.deployVersion(running)).toMatchObject({ success: true });
    await loop.playerManager.tickSeasons();
    expect((await server.call('GET', '/season-status')).body.current).toMatchObject({ name: 'Probe Frost', ladders: [{ entrants: 0 }] });
    await loop.deployVersion(old);
    expect(Object.keys(loop.contentStore.getAllSeasons())).toEqual(['frost']);
    await loop.deployVersion(none);
    await loop.playerManager.tickSeasons();
    expect(loop.contentStore.getAllSeasons()).toEqual({});
    expect((await server.call('GET', '/season-status')).body.current).toMatchObject({ name: 'Probe Frost' });
    expect((await server.call('DELETE', '/cosmetics/champion')).body.error).toContain('still running');
    expect((await server.call('PUT', '/cosmetics/champion', { ...DYE, id: 'champion' })).body.error).toContain('Probe Frost');
    expect(loop.contentStore.getCosmetic('champion')).toMatchObject({ kind: 'title' });
    const lossy = await server.version('Lossy', (snapshot) => { snapshot.seasons = []; snapshot.cosmetics = []; }, false);
    const adviceOn = async (id: string) => (await call('validate_draft', { versionId: id })).advice.join('\n');
    expect(await adviceOn(lossy)).toMatch(/Prizes of the season under way.*champion/);
    expect(await adviceOn(versionId)).not.toContain('Prizes of the season under way');
    await loop.versionStore.publish(lossy);
    expect((await loop.deployVersion(lossy) as Json).warnings).toEqual([expect.stringMatching(/season under way gives cosmetic 'champion'/)]);
    const file = JSON.parse(await fs.readFile(path.join(tmpDir, 'data', 'season-standings', 'standings.json'), 'utf8')) as Json;
    expect(file.current.definition.id).toBe('frost');
  });
});

describe('a version moved from another server', () => {
  it('is refused with a season that breaks the rules', async () => {
    const { SECTION_SHAPES } = await import('../src/game/BundleShapes.js');
    const { entry, keptWhenAbsent } = SECTION_SHAPES.seasons;
    expect(keptWhenAbsent).toBe(true);
    expect(entry.safeParse(season()).success).toBe(true);
    for (const bad of [season({ schedule: { kind: 'weekly' } }), season({ name: '<b>Frost</b>' }), season({}, ['"><img'])]) {
      expect(entry.safeParse(bad).success).toBe(false);
    }
  });
});
