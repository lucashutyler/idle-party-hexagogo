import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { mapSceneryProblems } from '@idle-party-rpg/shared';
import type { MapSceneryDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { TEST_MAP, testScenery, withTestMap } from './sceneryFixture.js';
import { makeWebp } from './webpFile.js';

let tmpDir: string;
let originalCwd: string;
let m: typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js')
  & typeof import('../src/game/AssetStore.js') & typeof import('../src/game/DraftEditor.js') & typeof import('./mcpToolList.js');
let content: InstanceType<typeof m.ContentStore>;
let versions: InstanceType<typeof m.VersionStore>;
let client: Client;
let versionId: string;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-map-scenery-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/AssetStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('./mcpToolList.js'),
  };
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
  client = await m.connectMcp({
    contentStore: () => content, versionStore: () => versions, draftEditor: new m.DraftEditor(versions, () => content),
    assetStore: new m.AssetStore(), callerLabel: 'tester',
  });
  versionId = (await versions.createDraft('Draft', null, content.toSnapshot() as ContentSnapshot)).id;
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => m.callTool(client, name, args);
const edit = (name: string, args: Record<string, unknown>) => use(name, { versionId, mapId: TEST_MAP, ...args });
const read = (from: string | undefined = versionId): Promise<MapSceneryDefinition> => use('get_content', { type: 'mapScenery', id: TEST_MAP, versionId: from });
const save = (entry: object = testScenery()) => use('upsert_content', { type: 'mapScenery', versionId, entry });

describe('whole entries', () => {
  it('creates, lists, reads, replaces and deletes a map\'s scenery in a draft, leaving live alone', async () => {
    expect(await save()).toMatchObject({ success: true, upserted: [TEST_MAP], totalOfType: 1 });
    expect(await use('list_content', { type: 'mapScenery', versionId })).toMatchObject({ count: 1, entries: [{ id: TEST_MAP, label: 'Test Map' }] });
    expect(await read()).toEqual(testScenery());
    await save(testScenery({ features: [] }));
    expect((await read()).features).toEqual([]);
    expect(await use('list_content', { type: 'mapScenery' })).toMatchObject({ count: 0 });
    expect(await use('delete_content', { type: 'mapScenery', versionId, id: TEST_MAP })).toMatchObject({ success: true, totalOfType: 0 });
    expect(await use('delete_content', { type: 'mapScenery', versionId, id: TEST_MAP })).toEqual({ error: 'This map has no scenery.' });
  });

  it('reads live scenery, also through a draft made before there was any', async () => {
    const { mapScenery: _none, ...old } = content.toSnapshot() as ContentSnapshot;
    const oldDraft = await versions.createDraft('Old', null, old);
    await content.addOrUpdateMapScenery(testScenery());
    expect(await use('get_content', { type: 'mapScenery', id: TEST_MAP })).toEqual(testScenery());
    expect(await read(oldDraft.id)).toEqual(testScenery());
    expect(await use('get_overview')).toMatchObject({ counts: { mapScenery: 1 } });

    await use('update_scenery_feature', { versionId: oldDraft.id, mapId: TEST_MAP, id: 'tower_1', size: 50 });
    expect((await read(oldDraft.id)).features?.[0].size).toBe(50);
    expect(content.getMapScenery(TEST_MAP)?.features?.[0].size).toBe(90);
  });

  it('takes several entries at once, or none of them', async () => {
    const entries = [testScenery(), testScenery({ id: 'nowhere' })];
    expect((await use('upsert_content_bulk', { type: 'mapScenery', versionId, entries })).error).toContain("Map 'nowhere' not found");
    expect(await use('list_content', { type: 'mapScenery', versionId })).toMatchObject({ count: 0 });
  });

  it('says what is wrong with an entry', async () => {
    expect((await save({ ...testScenery(), sparkle: 1 })).error).toContain('sparkle is not a field here');
  });

  it('gives pictures sent without an id one', async () => {
    await save({ ...testScenery(), features: [{ sprite: 'tower', at: [1, 2], size: 40 }, { sprite: 'tower', at: [2, 2], size: 40 }] });
    expect((await read()).features?.map(f => f.id)).toEqual(['tower_1', 'tower_2']);
  });

  it('removes scenery with its map', async () => {
    await save();
    const tiles = content.getWorld().tiles.filter(t => t.mapId === TEST_MAP).map(({ mapId, col, row }) => ({ mapId, col, row }));
    await use('delete_tiles', { versionId, tiles });
    expect(await edit('delete_map', {})).toMatchObject({ success: true });
    expect(await use('list_content', { type: 'mapScenery', versionId })).toMatchObject({ count: 0 });
  });
});

describe('one picture at a time', () => {
  beforeEach(() => save());

  it('adds one on top, under another, and with an id of its own', async () => {
    expect(await edit('add_scenery_feature', { sprite: 'tower', at: [4, 2], size: 60 }))
      .toEqual({ success: true, mapId: TEST_MAP, feature: { id: 'tower_2', sprite: 'tower', at: [4, 2], size: 60 }, totalFeatures: 3 });
    expect(await edit('add_scenery_feature', { id: 'raft', sprite: 'boat', at: [5, 2], size: 60, revealAt: [5, 2], before: 'boat_1' }))
      .toMatchObject({ feature: { id: 'raft', revealAt: [5, 2] } });
    expect((await read()).features?.map(f => f.id)).toEqual(['tower_1', 'raft', 'boat_1', 'tower_2']);
  });

  it('stretches one, and makes it as high as wide again', async () => {
    expect(await edit('add_scenery_feature', { sprite: 'boat', at: [4, 2], size: 60, height: 30 })).toMatchObject({ feature: { size: 60, height: 30 } });
    expect(await edit('update_scenery_feature', { id: 'tower_1', height: 140 })).toMatchObject({ feature: { size: 90, height: 140 } });
    expect(await edit('update_scenery_feature', { id: 'tower_1', size: 80 })).toMatchObject({ feature: { size: 80, height: 140 } });
    expect((await edit('update_scenery_feature', { id: 'tower_1', height: 4 })).error).toContain('height must be a number from 8 to 256');
    expect((await edit('update_scenery_feature', { id: 'tower_1', height: null })).feature).not.toHaveProperty('height');
  });

  it('moves, resizes, reorders and hides one, changing nothing else', async () => {
    expect(await edit('update_scenery_feature', { id: 'tower_1', at: [3.5, 1.25] })).toMatchObject({ feature: { at: [3.5, 1.25], size: 90 } });
    expect(await edit('update_scenery_feature', { id: 'tower_1', size: 120 })).toMatchObject({ feature: { at: [3.5, 1.25], size: 120 } });
    await edit('update_scenery_feature', { id: 'tower_1', before: null, revealAt: [3, 2] });
    const { features, ...rest } = await read();
    expect(features).toEqual([testScenery().features![1], { id: 'tower_1', sprite: 'tower', at: [3.5, 1.25], size: 120, revealAt: [3, 2] }]);
    const { features: _before, ...original } = testScenery();
    expect(rest).toEqual(original);
    expect((await edit('update_scenery_feature', { id: 'tower_1', revealAt: null })).feature).not.toHaveProperty('revealAt');
  });

  it('removes one', async () => {
    expect(await edit('remove_scenery_feature', { id: 'tower_1' })).toMatchObject({ removed: 'tower_1', totalFeatures: 1 });
    expect((await read()).features?.map(f => f.id)).toEqual(['boat_1']);
  });

  it('refuses what can\'t be done and saves nothing', async () => {
    const refused = [
      await edit('update_scenery_feature', { id: 'nobody', size: 40 }),
      await edit('remove_scenery_feature', { id: 'nobody' }),
      await edit('update_scenery_feature', { id: 'tower_1', size: 9000 }),
      await edit('update_scenery_feature', { id: 'tower_1', before: 'tower_1' }),
      await edit('add_scenery_feature', { sprite: 'castle', at: [1, 1], size: 40 }),
      await edit('add_scenery_feature', { id: 'tower_1', sprite: 'tower', at: [1, 1], size: 40 }),
      await edit('add_scenery_feature', { sprite: 'tower', at: [1, 1], size: 40, before: 'nobody' }),
      await use('add_scenery_feature', { versionId, mapId: 'overworld', sprite: 'tower', at: [1, 1], size: 40 }),
      await use('remove_scenery_feature', { versionId: 'gone', mapId: TEST_MAP, id: 'tower_1' }),
    ];
    for (const result of refused) expect(result).toEqual({ error: expect.any(String) });
    expect(await read()).toEqual(testScenery());
  });

  it('only edits drafts', async () => {
    await versions.publish(versionId);
    expect(await edit('remove_scenery_feature', { id: 'tower_1' })).toEqual({ error: 'Only drafts can be edited.' });
  });
});

describe('the style of one tile type', () => {
  const style = { paint: [{ kind: 'fill', color: '#ffffff40' }] };

  it('replaces the style of a type in place', async () => {
    await save();
    expect(await edit('set_scenery_type_style', { tileType: 'test_road', style })).toMatchObject({ success: true, styleIndex: 0, totalStyles: 2 });
    expect((await read()).styles).toEqual([{ where: { types: ['test_road'] }, ...style }, testScenery().styles[1]]);
  });

  it('takes a type out of a shared style, and goes before a style for every room', async () => {
    const shared = { where: { types: ['test_road', 'test_marsh'] } };
    await save(testScenery({ features: [], styles: [shared, {}] }));
    await edit('set_scenery_type_style', { tileType: 'test_marsh', style });
    await edit('set_scenery_type_style', { tileType: 'test_shrine', style });
    expect((await read()).styles).toEqual([
      { where: { types: ['test_marsh'] }, ...style }, { where: { types: ['test_road'] } }, { where: { types: ['test_shrine'] }, ...style }, {},
    ]);
  });

  it('leaves styles for an area alone and says that they come first', async () => {
    const corner = { where: { area: { cols: [0, 3] as [number, number] } } };
    await save(testScenery({ features: [], styles: [corner] }));
    expect(await edit('set_scenery_type_style', { tileType: 'test_road', style })).toMatchObject({ styleIndex: 1, earlierStyles: [0] });
    expect((await read()).styles[0]).toEqual(corner);
  });

  it('clears one, once', async () => {
    await save();
    expect(await edit('set_scenery_type_style', { tileType: 'test_road', style: null })).toMatchObject({ cleared: 'test_road', totalStyles: 1 });
    expect((await read()).styles).toEqual([testScenery().styles[1]]);
    expect((await edit('set_scenery_type_style', { tileType: 'test_road', style: null })).error).toContain('no style of its own');
  });

  it('starts the scenery of a map that has none, and refuses a bad style', async () => {
    expect((await edit('set_scenery_type_style', { tileType: 'test_road', style: { paint: [{ kind: 'confetti' }] } })).error).toContain('kind must be one of');
    expect((await read() as { error?: string }).error).toContain('Not found');
    await edit('set_scenery_type_style', { tileType: 'test_road', style });
    expect(await read()).toEqual({ id: TEST_MAP, styles: [{ where: { types: ['test_road'] }, ...style }] });
  });
});

describe('sheets, checks and the cheat sheet', () => {
  const pngBase64 = makeWebp(256, 256).toString('base64');

  it('uploads, lists, covers and guards a sheet', async () => {
    expect((await use('list_asset_kinds')).kinds['map-sheet']).toMatchObject({ format: 'webp', maxSide: 1024, urlTemplate: '/map-sheet-artwork/{id}.webp' });
    await save();
    expect(await use('upsert_asset', { kind: 'map-sheet', id: 'test_sheet', pngBase64 })).toMatchObject({ success: true, asset: { width: 256 } });
    expect(await use('list_assets', { kind: 'map-sheet' })).toMatchObject({ count: 1, assets: [{ id: 'test_sheet' }] });
    const coverage = async () => (await use('get_asset_coverage', { kind: 'map-sheet' })).kinds[0];
    expect(await coverage()).toMatchObject({ required: 0, usedByVersions: ['test_sheet'], orphans: [] });

    await content.addOrUpdateMapScenery(testScenery());
    expect(await coverage()).toMatchObject({ required: 1, present: 1, orphans: [] });
    expect((await use('upsert_asset', { kind: 'map-sheet', id: 'test_sheet', pngBase64 })).error).toContain('in use on the live map');
    expect((await use('delete_asset', { kind: 'map-sheet', id: 'test_sheet' })).error).toContain('in use on the live map');
    expect(await use('delete_asset', { kind: 'map-sheet', id: 'test_sheet', force: true })).toMatchObject({ removed: true });
  });

  it('takes a sheet as a file, and replaces one in use only by force', async () => {
    const served = vi.fn(async () => new Response(new Uint8Array(makeWebp(128, 64))));
    vi.stubGlobal('fetch', served);
    try {
      const upload = (args: object = {}) => use('upload_asset_file', {
        kind: 'map-sheet', id: 'test_sheet', file: { download_url: 'https://93.184.216.34/sheet.webp', file_id: 'f1' }, ...args,
      });
      expect(await upload()).toMatchObject({ success: true, asset: { id: 'test_sheet', width: 128, height: 64 } });
      await content.addOrUpdateMapScenery(testScenery());
      expect((await upload()).error).toContain('in use on the live map');
      served.mockImplementation(async () => new Response(new Uint8Array(makeWebp(256, 64))));
      expect(await upload({ force: true })).toMatchObject({ success: true, asset: { width: 256 } });
      served.mockImplementation(async () => new Response(Buffer.from('not a picture')));
      expect(await upload({ id: 'other_sheet' })).toEqual({ error: expect.any(String) });
      expect(await use('list_assets', { kind: 'map-sheet' })).toMatchObject({ count: 1, assets: [{ id: 'test_sheet', width: 256 }] });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports scenery problems and advice on a draft', async () => {
    await save(testScenery({ styles: [{ where: { types: ['test_lost'] } }, { where: { rooms: [[1, 2]] } }] }));
    const { problems, advice } = await use('validate_draft', { versionId });
    expect(problems).toContain("Scenery of map 'test_map': styles[0].where.types[0] references unknown tile type 'test_lost'.");
    expect(advice.join('\n')).toContain('sheet isn\'t uploaded');
    expect(advice.join('\n')).toContain('Walkable rooms no scenery style fits');
  });

  it('checks a draft from before there was scenery against the live scenery it keeps', async () => {
    const { mapScenery: _none, ...old } = content.toSnapshot() as ContentSnapshot;
    const { id } = await versions.createDraft('Old', null, old);
    await content.addOrUpdateMapScenery(testScenery());
    expect((await use('validate_draft', { versionId: id })).advice.join('\n')).toContain('sheet isn\'t uploaded');
  });

  it('documents every field, with an example that works', async () => {
    const { fields, example } = await use('get_content_schema', { type: 'mapScenery' });
    expect(mapSceneryProblems(example)).toEqual([]);
    for (const key of Object.keys(example)) expect(fields.entry).toHaveProperty(key);

    const types = [...new Set(JSON.stringify(example).match(/my_(?:road|grass|marsh|shrine)/g))];
    await use('create_map', { versionId, id: example.id, name: 'My Map' });
    await use('upsert_content_bulk', { type: 'tileTypes', versionId, entries: types.map(id => ({ id, name: id, icon: '.', color: '#888888', traversable: id !== 'my_marsh' })) });
    expect(await use('upsert_content', { type: 'mapScenery', versionId, entry: example })).toMatchObject({ success: true });
    expect((await use('validate_draft', { versionId })).problems.filter((p: string) => p.includes('cenery'))).toEqual([]);
  });
});
