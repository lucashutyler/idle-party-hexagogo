import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ARENA_RULE_KEYS, arenaProblems } from '@idle-party-rpg/shared';
import { callTool, connectMcp } from './mcpToolList.js';
import { startServer } from './transferServer.js';

type Json = Record<string, any>;
type Server = Awaited<ReturnType<typeof startServer>>;

const TITLE = { id: 'champion', kind: 'title', name: 'the Champion' };
const DYE = { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] };
const WEEKLY = { kind: 'weekly', days: [6], time: '12:00', durationMinutes: 60 };
const cup = (prizes = ['champion'], schedule: Json = WEEKLY): Json => ({ id: 'cup', name: 'Probe Cup', schedule, maxTeams: 8, roundMinutes: 10, rewards: [{ toPlace: 1, cosmeticIds: prizes }] });
const arena = (changes: Json = {}): Json => ({ id: 'pit', name: 'Probe Pit', description: 'Fight.', teamSize: 3, roundMinutes: 60, ...changes });
const season = (arenaId = 'pit'): Json => ({
  id: 'frost', name: 'Frost', description: 'Climb.', schedule: { kind: 'once', startsAt: '2031-01-01T00:00:00Z', endsAt: '2031-02-01T00:00:00Z' },
  ladders: [{ id: 'teams', name: 'Teams', board: { kind: 'arena', arenaId }, rewards: [{ toRank: 1, cosmeticIds: ['champion'] }] }],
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
const advice = async () => (await inDraft('validate_draft')).advice.filter((line: string) => /arena/i.test(line)).join('\n');

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-content-'));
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
  for (const id of Object.keys(content.getAllArenas())) await content.deleteArena(id);
  for (const cosmetic of [TITLE, DYE]) await content.addOrUpdateCosmetic(cosmetic as never);
  client = await connectMcp({
    contentStore: () => content, versionStore: () => versionStore, assetStore: server.assetStore,
    draftEditor: new DraftEditor(versionStore, () => content), callerLabel: 'tester',
  } as never);
  versionId = await server.version('Draft', () => {}, false);
});
afterEach(() => client.close());

describe('arenas over MCP', () => {
  it('starts with none, since the code ships none, and writes nothing about them', async () => {
    expect(server.loop.contentStore.toSnapshot().arenas).toEqual([]);
    await server.loop.playerManager.tickArenas();
    await server.loop.playerManager.arenas.flush();
    await expect(fs.access(path.join(tmpDir, 'data', 'arena'))).rejects.toThrow();
  });

  it('creates, lists, reads, replaces and deletes one in a draft, leaving live content alone', async () => {
    expect(await upsert('arenas', arena({ icon: '🏟️' }))).toMatchObject({ success: true });
    expect(await inDraft('list_content', { type: 'arenas' })).toMatchObject({ count: 1, entries: [{ id: 'pit' }] });
    expect(await upsert('arenas', arena({ name: 'Cave' }))).toMatchObject({ success: true });
    const read = await inDraft('get_content', { type: 'arenas', id: 'pit' });
    expect(read).toEqual(expect.objectContaining(arena({ name: 'Cave' })));
    expect(read).not.toHaveProperty('icon');
    expect(await problems()).toBe('');
    expect(await call('list_content', { type: 'arenas' })).toMatchObject({ count: 0 });
    expect((await upsert('arenas', arena({ gold: 5 }))).error).toContain('gold');
    expect(await inDraft('delete_content', { type: 'arenas', id: 'pit' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await inDraft('delete_content', { type: 'arenas', id: 'pit' })).error).toContain('not found');
  });

  it('has an example that can be saved and passes every check, with every rule explained', async () => {
    const sheet = await call('get_content_schema', { type: 'arenas' });
    expect(Object.keys(sheet.rules)).toEqual(ARENA_RULE_KEYS);
    expect(sheet.rules).not.toHaveProperty('headStartSeconds');
    expect(arenaProblems(sheet.example)).toEqual([]);
    for (const example of (await call('get_content_schema', { type: 'cosmetics' })).examples) await upsert('cosmetics', example);
    expect(await upsert('arenas', sheet.example)).toMatchObject({ success: true });
    expect(await problems()).toBe('');
    expect((await call('get_overview')).restApi.arenaStatus).toContain('GET /api/admin/arena-status');
  });

  it('reports unknown prizes and dyes as prizes, and clears only the unknown ones', async () => {
    await upsert('arenas', arena({ tournaments: [cup(['champion', 'gone'])] }));
    await upsert('arenas', arena({ id: 'cave', tournaments: [cup(['moss'])] }));
    const found = await problems();
    expect(found).toMatch(/'pit'.*'gone'/);
    expect(found).toMatch(/'cave'.*titles and badges/);
    expect((await server.call('POST', `/versions/${versionId}/remove-broken-links`, {})).body).toMatchObject({ removed: 1 });
    expect(await problems()).not.toContain('gone');
  });

  it('advises on a tournament that is over for good', async () => {
    await upsert('arenas', arena({ tournaments: [cup()] }));
    expect(await advice()).toBe('');
    await upsert('arenas', arena({ tournaments: [cup(['champion'], { kind: 'once', startsAt: '2020-01-01T00:00:00Z', endsAt: '2020-01-02T00:00:00Z' })] }));
    expect(await advice()).toMatch(/dates have passed.*pit/);
    expect(await problems()).toBe('');
  });

  it('keeps a title that a tournament gives, and an arena that a season ranks', async () => {
    await upsert('arenas', arena({ tournaments: [cup()] }));
    expect((await inDraft('delete_content', { type: 'cosmetics', id: 'champion' })).error).toContain('Probe Cup');
    expect((await upsert('cosmetics', { ...DYE, id: 'champion' })).error).toContain('Probe Cup');
    await upsert('seasons', season('cave'));
    expect(await problems()).toContain('unknown arena \'cave\'');
    await upsert('seasons', season());
    expect(await problems()).toBe('');
    expect((await inDraft('delete_content', { type: 'arenas', id: 'pit' })).error).toContain('Frost');
  });

  it('replaces text in names, and refuses one that gets too long', async () => {
    await upsert('arenas', arena({ tournaments: [cup()] }));
    const replace = (by: string) => inDraft('replace_text', { find: 'Probe', replace: by, types: ['arenas'], dryRun: false });
    expect((await replace('x'.repeat(41))).error).toContain('would fail validation');
    expect(await replace('Deep')).toMatchObject({ applied: true, totalMatches: 2 });
  });

  it('answers for the live ones an older draft would keep', async () => {
    await server.loop.contentStore.addOrUpdateArena(arena({ tournaments: [cup(['gone'])] }) as never);
    versionId = await server.version('Old', (snapshot) => { delete snapshot.arenas; }, false);
    expect(await inDraft('list_content', { type: 'arenas' })).toMatchObject({ count: 1 });
    expect(await problems()).toContain('gone');
    await upsert('seasons', season());
    expect(await problems()).not.toContain('unknown arena');
    expect((await server.loop.versionStore.loadSnapshot(versionId)).arenas).toBeUndefined();
    await upsert('arenas', arena({ id: 'two' }));
    expect((await server.loop.versionStore.loadSnapshot(versionId)).arenas?.map(a => a.id)).toEqual(['pit', 'two']);
  });
});

describe('arenas over REST', () => {
  it('saves a live one only when it fits the rest of the content', async () => {
    expect(await server.call('PUT', '/arenas/pit', arena({ tournaments: [cup()] }))).toMatchObject({ status: 200, body: { arenas: { pit: { name: 'Probe Pit' } } } });
    expect((await server.call('PUT', '/arenas/pit', arena({ tournaments: [cup(['gone'])] }))).body.error).toContain('gone');
    expect((await server.call('PUT', '/arenas/pit', arena({ tournaments: [cup(['moss'])] }))).body.error).toContain('titles and badges');
    expect((await server.call('PUT', '/arenas/pit', arena({ tournaments: 'many' }))).status).toBe(400);
    expect((await server.call('DELETE', '/cosmetics/champion')).body.error).toContain('Probe Cup');
    expect((await server.call('PUT', '/seasons/frost', season('cave'))).body.error).toContain('unknown arena');
    expect((await server.call('PUT', '/seasons/frost', season())).status).toBe(200);
    expect((await server.call('DELETE', '/arenas/pit')).body.error).toContain('Frost');
    await server.call('DELETE', '/seasons/frost');
    for (const url of ['/arenas', '/content']) expect((await server.call('GET', url)).body.arenas).toHaveProperty('pit');
    expect((await server.call('GET', `/versions/${versionId}/content`)).body.arenas).toEqual({});
    expect((await server.call('GET', '/arena-status')).body.arenas).toMatchObject([{ id: 'pit', name: 'Probe Pit', active: 0, matchesLeft: 0 }]);
    expect((await server.call('DELETE', '/arenas/pit')).body.arenas).toEqual({});
    expect((await server.call('DELETE', '/arenas/pit')).status).toBe(400);
  });

  it('refuses the eleventh', async () => {
    for (let i = 0; i < 10; i++) expect((await server.call('PUT', `/arenas/a${i}`, arena({ id: `a${i}` }))).status).toBe(200);
    expect((await server.call('PUT', '/arenas/a10', arena({ id: 'a10' }))).body.error).toContain('at most 10');
    expect((await server.call('PUT', '/arenas/a9', arena({ id: 'a9', closed: true }))).status).toBe(200);
  });

  it('edits a draft by version', async () => {
    expect((await server.call('PUT', `/arenas/pit?versionId=${versionId}`, arena())).body.arenas).toHaveProperty('pit');
    expect((await server.call('GET', `/versions/${versionId}/content`)).body.arenas).toHaveProperty('pit');
    expect((await server.call('DELETE', `/arenas/pit?versionId=${versionId}`)).body.arenas).toEqual({});
  });

  it('comes with a deploy, stays with an older version, and goes with an empty list', async () => {
    const { loop } = server;
    const first = await server.version('Arena', (snapshot) => { snapshot.arenas = [arena() as never]; });
    const old = await server.version('Older', (snapshot) => { delete snapshot.arenas; });
    const none = await server.version('None', (snapshot) => { snapshot.arenas = []; });
    expect(await loop.deployVersion(first)).toMatchObject({ success: true });
    await loop.deployVersion(old);
    expect(Object.keys(loop.contentStore.getAllArenas())).toEqual(['pit']);
    await loop.deployVersion(none);
    expect(loop.contentStore.getAllArenas()).toEqual({});
  });

  it('keeps the prizes of a tournament under way', async () => {
    const { contentStore, playerManager } = server.loop;
    playerManager.arenas.parts.book.state.tournaments.push({ state: 'over', arena: arena(), tournament: cup(), entrants: [], rounds: [], owed: [{ username: 'Ada', place: 1, cosmeticIds: ['champion'] }] } as never);
    expect((await contentStore.deleteCosmetic('champion')).error).toContain('Probe Cup');
    const lossy = await server.version('Lossy', (snapshot) => { snapshot.cosmetics = []; }, false);
    expect((await call('validate_draft', { versionId: lossy })).advice.join('\n')).toMatch(/arena tournaments under way.*champion/);
    await server.loop.versionStore.publish(lossy);
    expect((await server.loop.deployVersion(lossy) as Json).warnings).toEqual([expect.stringMatching(/"Probe Cup" gives cosmetic 'champion'/)]);
    playerManager.arenas.parts.book.state.tournaments.length = 0;
  });

  it('warns after a deploy that takes away what the live arenas and factions give', async () => {
    const { contentStore } = server.loop;
    await contentStore.addOrUpdateArena(arena({ tournaments: [cup()] }) as never);
    const older = await server.version('No titles', (snapshot) => {
      delete snapshot.arenas;
      snapshot.cosmetics = [];
      snapshot.factions = [{
        id: 'owls', name: 'Owls', description: 'Wise.', min: 0, max: 100, killFloor: 0, killCap: 50, tiers: [{ name: 'Known', at: 0 }, { name: 'Friend', at: 10, cosmeticId: 'champion' }],
      }];
    });
    const { warnings } = await server.loop.deployVersion(older) as Json;
    expect(warnings).toEqual([expect.stringMatching(/owls.*champion/i), expect.stringMatching(/'pit'.*unknown cosmetic 'champion'/)]);
    await contentStore.deleteFaction('owls');
  });
});

describe('a version moved from another server', () => {
  it('is refused with an arena that breaks the rules', async () => {
    const { SECTION_SHAPES } = await import('../src/game/BundleShapes.js');
    const { entry, keptWhenAbsent } = SECTION_SHAPES.arenas;
    expect(keptWhenAbsent).toBe(true);
    expect(entry.safeParse(arena({ tournaments: [cup()] })).success).toBe(true);
    for (const bad of [arena({ teamSize: 9 }), arena({ name: '<b>Pit</b>' }), arena({ tournaments: [cup(['"><img'])] })]) expect(entry.safeParse(bad).success).toBe(false);
  });
});
