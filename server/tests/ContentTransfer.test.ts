import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_VERSION } from '@idle-party-rpg/shared';
import type { LinkedImport, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { TEST_MAP, testScenery, withTestMap } from './sceneryFixture.js';
import { png, startServer } from './transferServer.js';
import type { TransferServer } from './transferServer.js';
import { makeWebp } from './webpFile.js';

const originalCwd = process.cwd();
const originalEnv = { ...process.env };
let tmpDir: string;
let staging: TransferServer;
let live: TransferServer;

beforeAll(() => { process.env.NODE_ENV = 'production'; });

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'transfer-'));
  staging = await startServer(path.join(tmpDir, 'staging'));
  live = await startServer(path.join(tmpDir, 'live'));
  process.env.CONTENT_LINK_NAME = 'Staging';
  process.env.CONTENT_LINK_URL = staging.base;
  process.env.CONTENT_LINK_TOKEN = staging.readToken;
});

afterEach(async () => {
  await staging.stop();
  await live.stop();
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
  process.env = { ...originalEnv, NODE_ENV: 'production' };
  vi.restoreAllMocks();
});

afterAll(() => { process.env = originalEnv; });

async function exported(server: TransferServer, id: string, token?: string) {
  const res = await server.request('GET', `/api/admin/versions/${id}/bundle`, undefined, token);
  return { status: res.status, headers: res.headers, file: Buffer.from(await res.arrayBuffer()) };
}

function repacked(file: Buffer, edit: (bundle: any) => void): Buffer {
  const bundle = JSON.parse(gunzipSync(file).toString());
  edit(bundle);
  return gzipSync(JSON.stringify(bundle));
}

async function finished(): Promise<LinkedImport> {
  return vi.waitFor(async () => {
    const { body } = await live.call('GET', '/linked-server/import');
    expect(body.import?.status).not.toBe('running');
    return body.import;
  }, { timeout: 10_000 });
}

async function bring(versionId: string): Promise<LinkedImport> {
  expect((await live.call('POST', '/linked-server/import', { versionId })).status).toBe(202);
  return finished();
}

describe('files', () => {
  it('exports a version and imports it as a draft that changes nothing live', async () => {
    const id = await staging.version('Winter', s => { s.items[0].name = 'Icicle'; });
    const { status, headers, file } = await exported(staging, id);
    expect(status).toBe(200);
    expect(headers.get('content-disposition')).toContain('winter.json.gz');

    const before = JSON.stringify(live.loop.contentStore.toSnapshot());
    const active = live.loop.versionStore.getActiveVersionId();
    const { status: imported, body } = await live.call('POST', '/versions/import', file);
    expect(imported).toBe(200);
    expect(body.draft).toMatchObject({ name: 'Winter', problems: 0, warnings: [] });
    expect(body.draft.blocked).toBeUndefined();
    expect(live.loop.versionStore.get(body.draft.id)).toMatchObject({ status: 'draft', importedFrom: 'a file', needs: { gameVersion: GAME_VERSION } });
    expect((await live.loop.versionStore.loadSnapshot(body.draft.id)).items[0].name).toBe('Icicle');
    expect(JSON.stringify(live.loop.contentStore.toSnapshot())).toBe(before);
    expect(live.loop.versionStore.getActiveVersionId()).toBe(active);
  });

  it('brings a guild room and the war settings to the same room here, whatever its id was there', async () => {
    const place = live.loop.contentStore.getWorld().tiles[0];
    const defendable = { gold: 5, to: 'bank' as const };
    const id = await staging.version('War', s => {
      s.world.guildWar = { battleTime: '18:00', maxRoomsPerGuild: 1 };
      Object.assign(s.world.tiles.find(t => t.mapId === place.mapId && t.col === place.col && t.row === place.row)!, { defendable });
    });
    const { body } = await live.call('POST', '/versions/import', (await exported(staging, id)).file);
    expect(body.draft).toMatchObject({ problems: 0, warnings: [] });
    const { world } = await live.loop.versionStore.loadSnapshot(body.draft.id);
    expect(world.guildWar).toEqual({ battleTime: '18:00', maxRoomsPerGuild: 1 });
    expect(world.tiles.filter(t => t.defendable && t.id === place.id).map(t => t.defendable)).toEqual([defendable]);
  });

  it('lists artwork this server lacks or has another picture of', async () => {
    const [first, second, third] = staging.loop.contentStore.toSnapshot().items.map(item => item.id);
    for (const id of [first, second, third, 'unused_thing']) await staging.assetStore.write('item', id, png(1));
    await live.assetStore.write('item', second, png(2));
    await live.assetStore.write('item', third, png(1));
    const { file } = await exported(staging, await staging.version('Art'));
    const { body } = await live.call('POST', '/versions/import', file);
    expect(body.missing).toEqual({ count: 1, shown: [{ kind: 'item', id: first }] });
    expect(body.different).toEqual({ count: 1, shown: [{ kind: 'item', id: second }] });
  });

  it('refuses to export what an import would refuse, and says why', async () => {
    const cases: [string, (s: ContentSnapshot) => void][] = [
      ['knight\'s_blade', s => { s.items.push({ ...s.items[0], id: 'knight\'s_blade' }); }],
      ['HTML tag', s => { s.npcs = [{ id: 'n', name: 'N', emoji: 'x', greeting: 'Hail <Knight>' }]; }],
      ['roomMax', s => { s.encounters![0].roomMax = 101; }],
    ];
    for (const [message, edit] of cases) {
      const { status, file } = await exported(staging, await staging.version('Odd', edit));
      expect(status).toBe(409);
      expect(JSON.parse(file.toString()).error).toMatch(/^Another server would refuse this version\. /);
      expect(JSON.parse(file.toString()).error).toContain(message);
    }
    const odd = staging.loop.versionStore.getAll().find(v => v.name === 'Odd')!;
    expect(await bring(odd.id)).toMatchObject({ status: 'failed', error: expect.stringContaining('can\'t export that version') });

    const { status, file } = await exported(staging, await staging.version('Blank', s => {
      s.npcs = [{ id: 'n', name: 'N', emoji: 'x', greeting: '', artworkUrl: '' }];
    }));
    expect(status).toBe(200);
    expect((await live.call('POST', '/versions/import', file)).status).toBe(200);
  });

  it('names room artwork by this server\'s room ids', async () => {
    const theirs = staging.loop.contentStore.getWorld().tiles[3];
    const ours = roomAt(live, theirs);
    expect(ours.id).not.toBe(theirs.id);
    await staging.assetStore.write('tile', theirs.id, png(1));
    const { file } = await exported(staging, await staging.version('Art'));
    expect((await live.call('POST', '/versions/import', file)).body.missing).toEqual({ count: 1, shown: [{ kind: 'tile', id: ours.id }] });
  });

  it('brings lore along, with its rooms under this server\'s ids', async () => {
    const theirs = staging.loop.contentStore.getWorld().tiles[3];
    const page = (roomId: string) => ({ id: 'tale', title: 'Tale', text: 'Long ago.', triggers: [{ kind: 'room' as const, roomId }] });
    const { file } = await exported(staging, await staging.version('Tales', s => { s.lore = [page(theirs.id)]; }));
    const { draft } = (await live.call('POST', '/versions/import', file)).body;
    expect((await live.loop.versionStore.loadSnapshot(draft.id)).lore).toEqual([page(roomAt(live, theirs).id)]);
  });

  it('puts timed bosses in this server\'s rooms', async () => {
    const theirs = staging.loop.contentStore.getWorld().tiles[3];
    const boss = (tileId: string) => ({ id: 'ogre', name: 'Ogre', description: 'Big.', tileId, encounterId: staging.loop.contentStore.toSnapshot().encounters[0].id, schedule: { kind: 'weekly' as const, days: [1], time: '18:00', durationMinutes: 60 } });
    const { file } = await exported(staging, await staging.version('Bosses', s => { s.bossSchedules = [boss(theirs.id)]; }));
    const { draft } = (await live.call('POST', '/versions/import', file)).body;
    expect((await live.loop.versionStore.loadSnapshot(draft.id)).bossSchedules).toEqual([boss(roomAt(live, theirs).id)]);
  });

  it('refuses a bad file, a wrong type and one that is too large, and makes no draft', async () => {
    const drafts = live.loop.versionStore.getAll().length;
    expect((await live.call('POST', '/versions/import', Buffer.from('nope'))).status).toBe(400);
    expect((await live.call('POST', '/versions/import', { format: 'x' })).status).toBe(415);
    expect((await live.call('POST', '/versions/import', Buffer.alloc(16 * 1024 * 1024 + 10))).status).toBe(413);
    expect(live.loop.versionStore.getAll()).toHaveLength(drafts);
    expect((await exported(live, 'nope')).status).toBe(404);
  });

  it('keeps a version for a newer update out of the game until the update', async () => {
    const { file } = await exported(staging, await staging.version('Next'));
    const { body } = await live.call('POST', '/versions/import', repacked(file, b => { b.gameVersion = '2999.1.1.10'; }));
    const { id } = body.draft;
    expect(body.draft.blocked).toContain('2999.1.1.10');
    const refused = await live.call('POST', `/versions/${id}/publish`);
    expect(refused).toMatchObject({ status: 409, body: { error: expect.stringContaining('Update the game first.') } });
    expect(await live.loop.versionStore.publish(id)).toMatchObject({ success: false });

    const copy = await live.call('POST', '/versions', { name: 'Copy', fromVersionId: id });
    expect(copy.body.version.needs.gameVersion).toBe('2999.1.1.10');

    const version = live.loop.versionStore.get(id)!;
    version.status = 'published';
    const runAt = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(await live.loop.deploySchedule.schedule(id, runAt, 'boss')).toMatchObject({ success: false, status: 409 });
    expect(await live.loop.deployVersion(id)).toMatchObject({ success: false, error: expect.stringContaining('Update the game first.') });

    version.needs = { ...version.needs!, gameVersion: GAME_VERSION };
    expect(await live.loop.deploySchedule.schedule(id, runAt, 'boss')).toMatchObject({ success: true });
    expect(await live.loop.deployVersion(id)).toMatchObject({ success: true });
  });
});

describe('the linked server', () => {
  it('says what it is, and lists only published versions', async () => {
    const id = await staging.version('Winter');
    await staging.version('Unfinished', () => {}, false);
    expect((await live.call('GET', '/linked-server')).body).toEqual({ configured: true, name: 'Staging', reachable: true, gameVersion: GAME_VERSION });
    const { versions } = (await live.call('GET', '/linked-server/versions')).body;
    expect(versions.map((v: { name: string }) => v.name)).toContain('Winter');
    expect(versions.map((v: { name: string }) => v.name)).not.toContain('Unfinished');
    expect(versions.find((v: { id: string }) => v.id === id)).toMatchObject({ isActive: false });
  });

  it('brings a version with its unseen artwork, and holds back what players would see', async () => {
    const known = live.loop.contentStore.toSnapshot().items.slice(0, 2).map(item => item.id);
    await live.assetStore.write('item', known[0], png(9));
    for (const id of [...known, 'icicle']) await staging.assetStore.write('item', id, png(1));
    const id = await staging.version('Winter', s => { s.items.push({ ...s.items[0], id: 'icicle', name: 'Icicle' }); });

    const first = await bring(id);
    expect(first).toMatchObject({ status: 'done', versionName: 'Winter', by: 'boss', draft: { name: 'Winter' }, artwork: { total: 1, copied: 1, failed: { count: 0 }, held: { count: 2 } } });
    expect(await live.assetStore.has('item', 'icicle')).toBe(true);
    expect((await live.assetStore.listDigests('item')).find(d => d.id === known[0])!.sha256).toBe(first.artwork.held.shown.length ? (await digestOf(png(9))) : '');
    expect(await live.assetStore.has('item', known[1])).toBe(false);
    expect(live.loop.versionStore.get(first.draft!.id)!.importedFrom).toBe('Staging');

    expect((await live.call('POST', '/linked-server/artwork', { held: false })).status).toBe(409);
    expect((await live.call('POST', '/linked-server/artwork', { held: true })).status).toBe(202);
    expect((await finished()).artwork).toMatchObject({ total: 3, copied: 3, held: { count: 0 } });
    expect((await live.assetStore.listDigests('item')).find(d => d.id === known[0])!.sha256).toBe(await digestOf(png(1)));

    const pictures = staging.requests.filter(r => r.url.endsWith('.png'));
    expect(pictures).toHaveLength(3);
    expect(pictures.every(r => r.authorization === undefined)).toBe(true);
  });

  it('stores room artwork where the deployed room looks for it, and holds it until a yes', async () => {
    const tiles = staging.loop.contentStore.getWorld().tiles;
    const [same, other, bare] = [tiles[3], tiles[4], tiles[5]];
    const kinds = ['tile', 'room-bg', 'combat-bg'] as const;
    for (const kind of kinds) for (const { id } of [same, other, bare]) await staging.assetStore.write(kind, id, png(1));
    await staging.assetStore.write('tile', 'new-room', png(1));
    for (const kind of kinds) {
      await live.assetStore.write(kind, roomAt(live, same).id, png(1));
      await live.assetStore.write(kind, roomAt(live, other).id, png(9));
    }
    const id = await staging.version('Rooms', s => {
      s.world.tiles.push({ ...s.world.tiles[0], id: 'new-room', col: 500, row: 500 });
      s.world.tiles[0].transitions = [{ mapId: other.mapId, tileId: other.id }];
    });

    const first = await bring(id);
    expect(first).toMatchObject({ status: 'done', draft: { problems: 0 }, artwork: { copied: 1, held: { count: 6 }, failed: { count: 0 } } });
    expect(await live.assetStore.has('tile', 'new-room')).toBe(true);
    expect(first.artwork.held.shown.map(p => p.id)).toContain(roomAt(live, bare).id);
    expect((await live.assetStore.listDigests('tile')).find(d => d.id === roomAt(live, other).id)!.sha256).toBe(await digestOf(png(9)));

    await live.call('POST', '/linked-server/artwork', { held: true });
    expect((await finished()).artwork).toMatchObject({ copied: 7, held: { count: 0 }, failed: { count: 0 } });
    expect((await live.call('POST', `/versions/${first.draft!.id}/publish`)).status).toBe(200);
    expect(await live.loop.deployVersion(first.draft!.id)).toMatchObject({ success: true });
    for (const kind of kinds) {
      const digests = new Map((await live.assetStore.listDigests(kind)).map(d => [d.id, d.sha256]));
      for (const room of [same, other, bare]) {
        expect(digests.get(roomAt(live, room).id)).toBe(await digestOf(png(1)));
        expect(digests.has(room.id)).toBe(false);
      }
    }
    expect(roomAt(live, tiles[0]).transitions![0].tileId).toBe(roomAt(live, other).id);
  });

  it('refuses a picture that is not the one listed, and tries again without another draft', async () => {
    await staging.assetStore.write('item', 'icicle', png(1));
    await staging.assetStore.write('item', 'huge', png(1, 5000));
    const id = await staging.version('Winter', s => { for (const name of ['icicle', 'huge']) s.items.push({ ...s.items[0], id: name, name }); });
    const listed = await staging.assetStore.listDigests('item');
    vi.spyOn(staging.assetStore, 'listDigests').mockImplementation(async kind => (kind === 'item' ? listed : []));
    await staging.assetStore.write('item', 'icicle', png(3));

    expect((await bring(id)).artwork).toMatchObject({ copied: 0, failed: { count: 2 } });
    expect(await live.assetStore.has('item', 'icicle')).toBe(false);

    await staging.assetStore.write('item', 'icicle', png(1));
    const versions = live.loop.versionStore.getAll().length;
    expect((await live.call('POST', '/linked-server/artwork', { held: false })).status).toBe(202);
    expect((await finished()).artwork).toMatchObject({ total: 2, copied: 1, failed: { count: 1, shown: [{ kind: 'item', id: 'huge' }] } });
    expect(live.loop.versionStore.getAll()).toHaveLength(versions);
  });

  it('brings map scenery with its sheet, and holds a sheet players see', async () => {
    const sheet = makeWebp(64, 32, 'VP8X');
    await staging.assetStore.write('map-sheet', 'test_sheet', sheet);
    await staging.assetStore.write('map-sheet', 'unused_sheet', sheet);
    const withScenery = (s: ContentSnapshot) => { Object.assign(s, withTestMap(s), { mapScenery: [testScenery()] }); };

    const first = await bring(await staging.version('Scenery', withScenery));
    expect(first).toMatchObject({ status: 'done', draft: { problems: 0, warnings: [] }, artwork: { copied: 1, failed: { count: 0 }, held: { count: 0 } } });
    expect(await live.assetStore.list('map-sheet')).toMatchObject([{ id: 'test_sheet', width: 64, height: 32, bytes: sheet.length }]);
    expect(staging.requests.map(r => r.url)).toContain('/map-sheet-artwork/test_sheet.webp');

    expect((await live.call('POST', `/versions/${first.draft!.id}/publish`)).status).toBe(200);
    expect(await live.loop.deployVersion(first.draft!.id)).toMatchObject({ success: true });
    expect(live.loop.contentStore.getMapScenery(TEST_MAP)).toEqual(testScenery());

    const redrawn = makeWebp(128, 64);
    await staging.assetStore.write('map-sheet', 'test_sheet', redrawn);
    expect((await bring(await staging.version('Redrawn', withScenery))).artwork).toMatchObject({ copied: 0, held: { count: 1, shown: [{ kind: 'map-sheet', id: 'test_sheet' }] } });
    expect(await live.assetStore.stat('map-sheet', 'test_sheet')).toMatchObject({ width: 64 });
    await live.call('POST', '/linked-server/artwork', { held: true });
    expect((await finished()).artwork).toMatchObject({ copied: 1, held: { count: 0 }, failed: { count: 0 } });
    expect((await live.assetStore.listDigests('map-sheet'))[0].sha256).toBe(await digestOf(redrawn));
  });

  it('refuses a sheet in another format or over its kind\'s size', async () => {
    const dir = path.join(tmpDir, 'staging/data/map-sheet-artwork');
    await fs.mkdir(dir, { recursive: true });
    const sheets = { png_inside: png(1), too_wide: makeWebp(1025, 64) };
    for (const [id, file] of Object.entries(sheets)) await fs.writeFile(path.join(dir, `${id}.webp`), file);
    const id = await staging.version('Odd sheets', s => {
      Object.assign(s, withTestMap(s));
      const [first, second] = s.world.maps;
      s.mapScenery = [[first, 'png_inside'], [second, 'too_wide']].map(([map, art]) =>
        ({ id: (map as { id: string }).id, sheet: { art: art as string, columns: 1, rows: 1, sprites: [{ name: 'tower' }] }, styles: [] }));
    });
    expect((await bring(id)).artwork).toMatchObject({ copied: 0, failed: { count: 2 } });
    expect(await live.assetStore.listIds('map-sheet')).toEqual([]);
  });

  it('runs one import at a time, and reports one that fails', async () => {
    const id = await staging.version('Winter');
    const answers = await Promise.all([1, 2].map(() => live.call('POST', '/linked-server/import', { versionId: id })));
    expect(answers.map(a => a.status).sort()).toEqual([202, 409]);
    await finished();
    expect(await bring('missing')).toMatchObject({ status: 'failed', error: 'Staging doesn\'t have that.' });
    process.env.CONTENT_LINK_TOKEN = 'ipr_wrong';
    expect(await bring(id)).toMatchObject({ status: 'failed', error: expect.stringContaining('refused this server\'s token') });
    expect((await live.call('GET', '/linked-server')).body).toMatchObject({ reachable: false });
  });

  it('follows no redirect and shows none of the other server\'s own words', async () => {
    const answer = vi.fn((): Response => new Response(JSON.stringify({ error: '<b>pwned</b>' }), { status: 500 }));
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((async (url: string, init?: RequestInit) => {
      if (!String(url).startsWith(staging.base)) return real(url, init);
      expect(init?.redirect).toBe('error');
      return answer();
    }) as typeof fetch);
    expect(JSON.stringify((await live.call('GET', '/linked-server/versions')).body)).not.toContain('pwned');
    answer.mockImplementation(() => new Response('x'.repeat(1024 * 1024 + 1)));
    expect((await live.call('GET', '/linked-server/versions')).body.error).toContain('more than it should');
    answer.mockImplementation(() => new Response(JSON.stringify({ gameVersion: '1.1', versions: [{ id: '../../x', name: 'a', status: 'published', isActive: false, publishedAt: null }] })));
    expect((await live.call('GET', '/linked-server/versions')).body.error).toContain('can\'t read');
  });

  it('is only what .env says, over https or on this machine', async () => {
    delete process.env.CONTENT_LINK_TOKEN;
    expect((await live.call('GET', '/linked-server')).body).toMatchObject({ configured: false, problem: expect.stringContaining('must both be set') });
    delete process.env.CONTENT_LINK_URL;
    expect((await live.call('GET', '/linked-server')).body).toEqual({ configured: false, name: '' });
    expect((await live.call('POST', '/linked-server/import', { versionId: 'x' })).status).toBe(409);
    process.env.CONTENT_LINK_TOKEN = 'ipr_x';
    process.env.CONTENT_LINK_URL = 'http://other.example';
    expect((await live.call('GET', '/linked-server')).body.problem).toContain('https');
  });
});

describe('a read-only token', () => {
  it('reaches the version list and downloads, and no other admin route', async () => {
    const routes = (staging.admin as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack.flatMap(({ route }) =>
      route ? Object.keys(route.methods).map(method => [method.toUpperCase(), route.path] as const) : []);
    const open: string[] = [];
    for (const [method, route] of routes) {
      const res = await staging.request(method, `/api/admin${route.replace(/:\w+/g, 'x')}`, method === 'GET' ? undefined : {}, staging.readToken);
      await res.arrayBuffer();
      if (res.status !== 403) open.push(`${method} ${route}`);
    }
    expect(routes.length).toBeGreaterThan(80);
    expect([...new Set(open)].sort()).toEqual(['GET /versions', 'GET /versions/:id/bundle']);
    expect((await staging.request('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, staging.readToken)).status).toBe(403);
  });

  it('sees nothing of a draft', async () => {
    const draft = await staging.version('Secret plans', () => {}, false);
    const { body } = await staging.call('GET', '/versions', undefined, staging.readToken);
    expect(JSON.stringify(body)).not.toContain('Secret plans');
    expect(JSON.stringify((await staging.call('GET', '/versions')).body)).toContain('Secret plans');
    expect((await exported(staging, draft, staging.readToken)).status).toBe(404);
    expect((await exported(staging, draft)).status).toBe(200);
  });

  it('can only download so often', async () => {
    const id = await staging.version('Winter');
    const answers: number[] = [];
    for (let i = 0; i < 21; i++) answers.push((await exported(staging, id, staging.readToken)).status);
    expect(answers.slice(0, 20).every(status => status === 200)).toBe(true);
    expect(answers[20]).toBe(429);
  });
});

function roomAt(server: TransferServer, { mapId, col, row }: Pick<WorldTileDefinition, 'mapId' | 'col' | 'row'>): WorldTileDefinition {
  return server.loop.contentStore.getWorld().tiles.find(t => t.mapId === mapId && t.col === col && t.row === row)!;
}

async function digestOf(data: Buffer): Promise<string> {
  return (await import('../src/game/AssetStore.js')).sha256Hex(data);
}
