import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import { mapSceneryProblems } from '@idle-party-rpg/shared';
import type { MapSceneryDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { TEST_MAP, testScenery, withTestMap } from './sceneryFixture.js';
import { makeWebp } from './webpFile.js';

type Modules = typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js') & typeof import('../src/game/AssetStore.js')
  & typeof import('../src/game/DraftEditor.js') & typeof import('../src/admin/adminRoutes.js') & typeof import('../src/game/ContentValidation.js')
  & typeof import('../src/game/BrokenLinks.js') & typeof import('../src/game/ContentLint.js');

let m: Modules;
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<Modules['ContentStore']>;
let versions: InstanceType<Modules['VersionStore']>;
let assets: InstanceType<Modules['AssetStore']>;
let editor: InstanceType<Modules['DraftEditor']>;
let server: Server;
let base: string;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'map-scenery-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/AssetStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('../src/admin/adminRoutes.js'), ...await import('../src/game/ContentValidation.js'),
    ...await import('../src/game/BrokenLinks.js'), ...await import('../src/game/ContentLint.js'),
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
  assets = new m.AssetStore();
  editor = new m.DraftEditor(versions, () => content);
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(m.createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore: assets,
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise(resolve => server.close(resolve)));

async function call(method: string, url: string, body?: unknown) {
  const form = body instanceof FormData;
  const res = await fetch(base + url, {
    method,
    headers: form ? {} : { 'Content-Type': 'application/json' },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const live = () => content.toSnapshot() as ContentSnapshot;
const draftOf = (snapshot: ContentSnapshot = live()) => versions.createDraft('Draft', null, snapshot);
const picture = (file: Buffer) => {
  const form = new FormData();
  form.append('artwork', new Blob([new Uint8Array(file)]), 'sheet.webp');
  return form;
};

describe('map scenery as content', () => {
  it('starts without any, and keeps it across a restart', async () => {
    expect(content.getAllMapScenery()).toEqual({});
    await content.addOrUpdateMapScenery(testScenery());
    const again = new m.ContentStore();
    await again.load();
    expect(again.getMapScenery(TEST_MAP)).toEqual(testScenery());
  });

  it('ships in a snapshot; one without the key keeps it, an empty list clears it', async () => {
    await content.addOrUpdateMapScenery(testScenery());
    const { mapScenery, ...old } = live();
    expect(mapScenery).toEqual([testScenery()]);
    await content.replaceAll(old);
    expect(content.getMapScenery(TEST_MAP)).toEqual(testScenery());
    await content.replaceAll({ ...old, mapScenery: [] });
    expect(content.getAllMapScenery()).toEqual({});
  });

  it('drops the scenery of a map that a deploy leaves out, so later drafts can still be published', async () => {
    await content.addOrUpdateMapScenery(testScenery());
    const { mapScenery: _kept, ...old } = live();
    const world = { ...old.world, maps: old.world.maps.filter(map => map.id !== TEST_MAP), tiles: old.world.tiles.filter(t => t.mapId !== TEST_MAP) };
    await content.replaceAll({ ...old, world });
    expect(live().mapScenery).toEqual([]);
    expect(m.findContentProblems(live()).filter(p => p.includes('cenery'))).toEqual([]);
  });

  it('goes with its map when the map is deleted, live and in a draft that never named it', async () => {
    await content.addOrUpdateMapScenery(testScenery());
    const emptied = live();
    emptied.world = { ...emptied.world, tiles: emptied.world.tiles.filter(t => t.mapId !== TEST_MAP) };
    const { mapScenery: _live, ...old } = emptied;
    const draft = await draftOf(old);
    expect(await editor.deleteMap(draft.id, TEST_MAP)).toMatchObject({ success: true });
    expect((await versions.loadSnapshot(draft.id)).mapScenery).toEqual([]);

    await content.replaceAll(emptied);
    expect(await content.deleteMap(TEST_MAP)).toEqual({ success: true });
    expect(content.getAllMapScenery()).toEqual({});
  });
});

describe('over REST', () => {
  it('saves, exports and deletes live scenery', async () => {
    expect((await call('PUT', `/map-scenery/${TEST_MAP}`, testScenery())).status).toBe(200);
    expect((await call('GET', '/map-scenery')).body).toEqual({ mapScenery: { [TEST_MAP]: testScenery() } });
    expect((await call('GET', '/content')).body.mapScenery).toEqual({ [TEST_MAP]: testScenery() });
    expect((await call('DELETE', `/map-scenery/${TEST_MAP}`)).status).toBe(200);
    expect((await call('DELETE', `/map-scenery/${TEST_MAP}`)).status).toBe(400);
  });

  it('refuses an unknown map and a bad entry, live and in a draft', async () => {
    const draft = await draftOf();
    for (const query of ['', `?versionId=${draft.id}`]) {
      expect((await call('PUT', `/map-scenery/nowhere${query}`, testScenery())).status).toBe(400);
      const bad = await call('PUT', `/map-scenery/${TEST_MAP}${query}`, { ...testScenery(), glitter: true });
      expect([bad.status, bad.body.error]).toEqual([400, expect.stringContaining('glitter is not a field here')]);
      expect((await call('PUT', `/map-scenery/${TEST_MAP}${query}`, { styles: 'all' })).status).toBe(400);
    }
    expect(content.getAllMapScenery()).toEqual({});
  });

  it('edits a draft without touching live, starting from what is live', async () => {
    await content.addOrUpdateMapScenery(testScenery());
    const { mapScenery: _live, ...old } = live();
    const draft = await draftOf(old);
    expect((await call('GET', `/versions/${draft.id}/content`)).body.mapScenery).toEqual({ [TEST_MAP]: testScenery() });
    expect((await call('PUT', `/map-scenery/${TEST_MAP}?versionId=${draft.id}`, testScenery({ shores: false }))).status).toBe(200);
    expect((await call('GET', `/versions/${draft.id}/content`)).body.mapScenery[TEST_MAP].shores).toBe(false);
    expect(content.getMapScenery(TEST_MAP)?.shores).toBeUndefined();
    expect((await call('DELETE', `/map-scenery/${TEST_MAP}?versionId=${draft.id}`)).body.mapScenery).toEqual({});
  });

  it('takes the largest entry allowed through the body limit', async () => {
    const rooms = (n: number) => Array.from({ length: 60 }, (_, i) => [i, n] as [number, number]);
    const styles = Array.from({ length: 79 }, (_, n) => ({ where: { rooms: rooms(n) }, paint: [{ kind: 'fill' as const, color: '#00000080' }] }));
    const features = Array.from({ length: 200 }, (_, i) => ({ id: `tower_${i}`, sprite: 'tower', at: [i, 3.5] as [number, number], size: 90 }));
    const entry = testScenery({ styles, features });
    expect(JSON.stringify(entry).length).toBeGreaterThan(50_000);
    expect(mapSceneryProblems(entry)).toEqual([]);
    expect((await call('PUT', `/map-scenery/${TEST_MAP}`, entry)).status).toBe(200);
  });

  it('refuses to replace or delete a sheet on a live map without force, through every route', async () => {
    const upload = (url: string) => call('POST', url, picture(makeWebp(64, 64)));
    await content.addOrUpdateMapScenery(testScenery());
    expect((await upload('/assets/map-sheet/test_sheet')).status).toBe(200);
    for (const url of ['/assets/map-sheet/test_sheet', '/artwork/map-sheet/test_sheet']) {
      const [replaced, removed] = [await upload(url), await call('DELETE', url)];
      expect([replaced.status, removed.status]).toEqual([400, 400]);
      expect(replaced.body.error).toContain('live map "Test Map"');
    }
    expect((await upload('/assets/map-sheet/test_sheet?force=true')).status).toBe(200);
    expect((await upload('/assets/map-sheet/test_sheet_2')).status).toBe(200);
    expect((await call('DELETE', '/assets/map-sheet/test_sheet?force=true')).body.removed).toBe(true);
  });

  it('counts sheets by who needs them: a live map, a version, or nobody', async () => {
    await content.addOrUpdateMapScenery(testScenery());
    await draftOf({ ...live(), mapScenery: [testScenery({ sheet: { ...testScenery().sheet!, art: 'next_sheet' } })] });
    for (const id of ['next_sheet', 'old_sheet']) await assets.write('map-sheet', id, makeWebp(64, 64));
    const coverage = async () => (await call('GET', '/assets/coverage?kind=map-sheet')).body.kinds[0];
    expect(await coverage()).toMatchObject({ required: 1, missing: 1, usedByVersions: ['next_sheet'], orphans: ['old_sheet'] });
    await assets.write('map-sheet', 'test_sheet', makeWebp(64, 64));
    expect(await coverage()).toMatchObject({ required: 1, present: 1, missing: 0 });
  });
});

describe('checks on a version', () => {
  const sceneryIssues = (snapshot: ContentSnapshot) => m.findContentIssues(snapshot).filter(issue => issue.type === 'mapScenery');
  const withScenery = (scenery: MapSceneryDefinition): ContentSnapshot => ({ ...structuredClone(live()), mapScenery: [scenery] });

  it('finds nothing wrong with sound scenery', () => {
    expect(sceneryIssues(withScenery(testScenery()))).toEqual([]);
    expect(m.findContentAdvice(withScenery(testScenery())).filter(a => a.type === 'mapScenery')).toEqual([]);
  });

  it('names a missing map and removes the entry', () => {
    const snapshot = withScenery(testScenery({ id: 'gone' }));
    expect(sceneryIssues(snapshot)).toEqual([expect.objectContaining({ id: 'gone', fixable: true })]);
    expect(m.removeBrokenLinks(snapshot, { type: 'mapScenery', id: 'other' })).toBe(0);
    expect(m.removeBrokenLinks(snapshot, { type: 'mapScenery', id: 'gone' })).toBe(1);
    expect(snapshot.mapScenery).toEqual([]);
  });

  it('names every missing tile type, and removing them never makes a rule fit more rooms', () => {
    const { styles } = testScenery();
    const path = { kind: 'path' as const, look: 'trail' as const, bands: [[9, '#fff']] as [number, string][] };
    const snapshot = withScenery(testScenery({
      keepArt: { types: ['lost'], layer: 'under' },
      styles: [
        { where: { types: ['lost'] } },
        { where: { types: ['lost', 'test_road'] }, ground: { type: 'lost' }, paint: [
          { ...path, joins: { types: ['lost'], grow: 2 } },
          { ...path, joins: { notTypes: ['lost'], grow: 3 } },
          { kind: 'edge', toward: { notTypes: ['lost'] }, bands: [[0, 1, '#fff']], length: 9 },
        ] },
        ...styles.slice(1),
      ],
      placed: [
        { kind: 'gusts', at: [[1, 1]], colors: ['#fff', '#eee'], on: { types: ['lost'] } },
        { kind: 'river', lines: [[[0, 0], [2, 2]]], bands: [[9, '#fff']], texture: { type: 'lost', width: 9, alpha: 1 } },
      ],
    }));
    const issues = sceneryIssues(snapshot);
    expect(issues).toHaveLength(9);
    expect(issues.every(issue => issue.fixable && issue.message.includes("unknown tile type 'lost'"))).toBe(true);

    expect(m.removeBrokenLinks(snapshot)).toBeGreaterThanOrEqual(9);
    expect(sceneryIssues(snapshot)).toEqual([]);
    const [fixed] = snapshot.mapScenery!;
    expect(JSON.stringify(fixed)).not.toContain('lost');
    expect(fixed.keepArt).toBeUndefined();
    expect(fixed.styles[0]).toEqual({ where: { types: ['test_road'] }, paint: [
      path, { ...path, joins: { grow: 3 } }, { kind: 'edge', toward: { notTypes: [] }, bands: [[0, 1, '#fff']], length: 9 },
    ] });
    expect(fixed.placed).toEqual([{ kind: 'river', lines: [[[0, 0], [2, 2]]], bands: [[9, '#fff']] }]);
  });

  it('reports a malformed entry without failing on it', () => {
    const snapshot = withScenery({ id: TEST_MAP, styles: 5 } as never);
    expect(sceneryIssues(snapshot)).toEqual([expect.objectContaining({ fixable: false })]);
    expect(() => m.removeBrokenLinks(snapshot)).not.toThrow();
    expect(() => m.findContentAdvice(snapshot)).not.toThrow();
  });

  it('advises on pictures and styles nobody will see, rooms without a style and sheets not uploaded', async () => {
    const { styles } = testScenery();
    const snapshot = withScenery(testScenery({
      styles: [styles[1], { where: { types: ['test_shrine'] } }],
      features: [
        { id: 'far_tower', sprite: 'tower', at: [40, 40], size: 40 },
        { id: 'shut_tower', sprite: 'tower', at: [2, 2], size: 40, revealAt: [2, 0] },
      ],
    }));
    const advice = m.findContentAdvice(snapshot).filter(a => a.type === 'mapScenery');
    expect(Object.fromEntries(advice.map(a => [a.rule, a.title]))).toMatchObject({
      'scenery-feature-lost': expect.stringContaining('far_tower'),
      'scenery-reveal-never': expect.stringContaining('shut_tower'),
      'scenery-style-unused': expect.stringContaining('styles[1]'),
      'scenery-room-unstyled': expect.stringContaining('0,2'),
    });
    expect(await m.findMissingSheets(snapshot, assets)).toMatchObject([{ ids: [TEST_MAP] }]);
    await assets.write('map-sheet', 'test_sheet', makeWebp(64, 64));
    expect(await m.findMissingSheets(snapshot, assets)).toEqual([]);

    const draft = await draftOf(snapshot);
    expect((await call('GET', `/versions/${draft.id}/problems`)).body.advice.map((a: { rule: string }) => a.rule)).toContain('scenery-feature-lost');
  });
});
