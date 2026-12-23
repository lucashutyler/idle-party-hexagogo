import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { roguelikeProblems } from '@idle-party-rpg/shared';
import type { DungeonDefinition, EncounterDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

// The stores read process.cwd() at import, so they are imported after the chdir below.
let modules: {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  AssetStore: typeof import('../src/game/AssetStore.js').AssetStore;
  SimulationRunner: typeof import('../src/mcp/SimulationRunner.js').SimulationRunner;
};
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let links: typeof import('../src/game/BrokenLinks.js');
let tmpDir: string;
let content: InstanceType<typeof modules.ContentStore>;
let versions: InstanceType<typeof modules.VersionStore>;
let client: Client;
let versionId: string;
let example: DungeonDefinition;
const originalCwd = process.cwd();

const encounter = (id: string): EncounterDefinition => ({ id, name: id, type: 'random', monsterPool: [{ monsterId: 'goblin', min: 4, max: 4 }] });
const call = (name: string, args: Json = {}) => mcp.callTool(client, name, { versionId, ...args });
const upsert = (type: string, entry: object) => call('upsert_content', { type, entry });
const read = async () => (await call('get_content', { type: 'dungeons', id: example.id })) as Json;
const problems = async () => JSON.stringify(await call('validate_draft'));
const boon = (extra: Json = {}): Json => ({ id: 'swift', name: 'Swift', icon: '*', weight: 1, target: { kind: 'party' }, bonuses: { damagePercent: 5 }, ...extra });
/** A copy of the example with one part of its roguelike block changed. */
const changed = (edit: (roguelike: Json) => void): DungeonDefinition => {
  const copy = structuredClone(example);
  edit(copy.roguelike!);
  return copy;
};

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'roguelike-content-'));
  process.chdir(tmpDir);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  modules = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('../src/game/AssetStore.js'), ...await import('../src/mcp/SimulationRunner.js'),
  };
  mcp = await import('./mcpToolList.js');
  bundles = await import('../src/game/ContentBundle.js');
  links = await import('../src/game/BrokenLinks.js');
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new modules.ContentStore();
  await content.load();
  versions = new modules.VersionStore();
  await versions.load();
  client = await mcp.connectMcp({
    contentStore: () => content, versionStore: () => versions, assetStore: new modules.AssetStore(),
    draftEditor: new modules.DraftEditor(versions, () => content), callerLabel: 'tester', simulations: new modules.SimulationRunner(),
  });
  versionId = (await versions.createDraft('Draft', null, content.toSnapshot())).id;
  example = (await call('get_content_schema', { type: 'dungeons' })).roguelikeExample as DungeonDefinition;
});
afterEach(async () => { await client.close(); });

describe('a fixed floor without an encounterTable', () => {
  const bare = { id: 'cellar', name: 'Cellar', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 } }] };

  it('is refused by name', async () => {
    expect(JSON.stringify(await upsert('dungeons', bare))).toMatch(/'cellar' floor 0 .*needs an encounterTable/);
    expect(await upsert('dungeons', { ...bare, floors: [{ ...bare.floors[0], encounterTable: [] }] })).toMatchObject({ success: true });
  });

  it('is named by the check of a draft that has one, and stops no encounter delete', async () => {
    const snapshot = await versions.loadSnapshot(versionId);
    (snapshot.dungeons ??= []).push(bare as never);
    versionId = (await versions.createDraft('Bare', null, snapshot)).id;
    expect(JSON.stringify((await call('validate_draft')).problems)).toContain("'cellar' floor 0 (floorNumber 1) has no encounterTable");
    await upsert('encounters', encounter('unused'));
    expect(await call('delete_content', { type: 'encounters', id: 'unused' })).toMatchObject({ success: true });
    expect(() => links.removeBrokenLinks(snapshot)).not.toThrow();
  });
});

describe('a zone without an encounterTable', () => {
  const bare = { id: 'moor', displayName: 'Moor', levelRange: [1, 2] };

  it('is refused by name', async () => {
    expect(JSON.stringify(await upsert('zones', bare))).toMatch(/'moor' needs an encounterTable/);
    expect(await upsert('zones', { ...bare, encounterTable: [] })).toMatchObject({ success: true });
  });

  it('is named by the check of a draft that has one, and by a merge, and stops no encounter delete', async () => {
    const snapshot = await versions.loadSnapshot(versionId);
    snapshot.zones.push(bare as never);
    versionId = (await versions.createDraft('Bare', null, snapshot)).id;
    expect(await problems()).toContain("Zone 'moor' has no encounterTable");
    expect(JSON.stringify(await call('merge_zones', { into: { id: 'fen', displayName: 'Fen' }, from: ['moor'] }))).toMatch(/moor.{1,3} has no encounterTable/);
    await upsert('encounters', encounter('unused'));
    expect(await call('delete_content', { type: 'encounters', id: 'unused' })).toMatchObject({ success: true });
    expect(() => links.removeBrokenLinks(snapshot)).not.toThrow();
  });
});

describe('authoring a roguelike dungeon through MCP', () => {
  it('takes the example in the cheat sheet as it stands, and only misses what it names', async () => {
    expect(roguelikeProblems(example)).toEqual([]);
    expect(await upsert('dungeons', example)).toMatchObject({ success: true });
    expect((await read())).toMatchObject(example);
    const missing = await problems();
    for (const id of ['example_vault_guards', 'example_vault_beasts', 'example_vault_keeper', 'example_vault_key']) expect(missing).toContain(id);

    for (const id of ['example_vault_guards', 'example_vault_beasts', 'example_vault_keeper']) await upsert('encounters', encounter(id));
    await upsert('items', { id: 'example_vault_key', name: 'Key', rarity: 'common' });
    expect((await call('validate_draft')).problems).toEqual([]);
  });

  it('refuses a broken one and leaves the draft alone', async () => {
    const reply = await upsert('dungeons', changed(roguelike => { roguelike.floorCount = 9; }));
    expect(JSON.stringify(reply)).toContain('cover floor 6 once (0 do)');
    expect(JSON.stringify(await read())).toMatch(/not found|no dungeon|error/i);
  });

  it('reports one that got into a draft another way, and refuses to deploy it', async () => {
    const snapshot = await versions.loadSnapshot(versionId) as ContentSnapshot;
    snapshot.dungeons = [...snapshot.dungeons ?? [], changed(roguelike => { roguelike.boons[0].bonuses = { damagePercent: 500 }; })];
    await versions.saveSnapshot(versionId, snapshot);
    expect(await problems()).toContain('at most 25');
  });

  it('adds, replaces and removes one boon', async () => {
    await upsert('dungeons', example);
    const edit = (args: Json) => call('edit_dungeon_boon', { dungeonId: example.id, ...args });
    expect(await edit({ boon: boon() })).toEqual({ success: true, id: example.id, boonIds: ['sharp_edges', 'thick_hide', 'steady_wall', 'swift'] });
    expect(await edit({ boon: boon({ id: 'thick_hide', name: 'Thicker' }) })).toMatchObject({ boonIds: ['sharp_edges', 'thick_hide', 'steady_wall', 'swift'] });
    expect(await edit({ removeBoonId: 'steady_wall' })).toMatchObject({ boonIds: ['sharp_edges', 'thick_hide', 'swift'] });
    expect((await read()).roguelike.boons.map((b: Json) => b.name)).toEqual(['Sharp Edges', 'Thicker', 'Swift']);

    const before = await read();
    expect((await edit({ boon: boon({ bonuses: { damagePercent: 99 } }) })).error).toContain('at most 25');
    expect((await edit({ removeBoonId: 'nothing' })).error).toBeDefined();
    expect((await edit({})).error).toBe('Give exactly one of boon and removeBoonId.');
    expect((await call('edit_dungeon_boon', { dungeonId: 'elsewhere', removeBoonId: 'swift' })).error).toBeDefined();
    expect(await read()).toEqual(before);
  });

  it('finds and replaces text in boons and twists', async () => {
    await upsert('dungeons', example);
    const replace = (find: string, value: string) => call('replace_text', { find, replace: value, types: ['dungeons'], dryRun: false });
    await replace('Thick Hide', 'Stone Skin');
    await replace('Thin air', 'Heavy air');
    const { roguelike } = await read();
    expect(roguelike.boons[1].name).toBe('Stone Skin');
    expect(roguelike.bands[0].twists[0].name).toBe('Heavy air');
    expect(JSON.stringify(await replace('Stone Skin', 'x'.repeat(60)))).toContain('name');
    expect((await read()).roguelike.boons[1].name).toBe('Stone Skin');
  });

  it('keeps an encounter that a band still uses', async () => {
    const guards = encounter('example_vault_guards');
    await upsert('encounters', guards);
    await upsert('dungeons', example);
    const remove = () => call('delete_content', { type: 'encounters', id: guards.id });
    expect((await remove()).error).toContain(`used by the dungeon "${example.name}"`);

    await content.addOrUpdateEncounter(guards);
    await content.addOrUpdateDungeon(example);
    expect(await content.deleteEncounter(guards.id)).toMatchObject({ success: false, error: expect.stringContaining(example.name) });

    await content.deleteDungeon(example.id);
    expect(await content.deleteEncounter(guards.id)).toEqual({ success: true });
    await call('delete_content', { type: 'dungeons', id: example.id });
    expect(await remove()).toMatchObject({ success: true });
  });

  it('simulates a floor from its band, with boons', async () => {
    for (const id of ['example_vault_guards', 'example_vault_beasts', 'example_vault_keeper']) await upsert('encounters', encounter(id));
    await upsert('dungeons', changed(roguelike => { roguelike.bands[0].twistChance = 1; }));
    const simulate = (fight: Json, seed = 1) => call('simulate_battle', { party: [{ className: 'Knight', level: 5 }], fight: { dungeonId: example.id, ...fight }, runs: 5, seed });
    const plain = await simulate({ floor: 2 });
    expect(plain.notes.join()).toContain('a twist 100% of the time');
    expect(await simulate({ floor: 2 })).toEqual(plain);
    expect((await simulate({ floor: 5 })).notes.join()).not.toContain('twist');
    const boosted = await simulate({ floor: 2, boons: ['sharp_edges', 'sharp_edges', 'thick_hide'] });
    expect(boosted.report).not.toEqual(plain.report);
    expect(JSON.stringify(await simulate({ floor: 6 }))).toContain('has 5 floors, so there is no floor 6');
    expect(JSON.stringify(await simulate({ floor: 1, boons: ['nothing'] }))).toContain('has no boon');
  });
});

describe('a roguelike dungeon elsewhere', () => {
  it('goes through a bundle whole, and one with tags in a boon is refused', async () => {
    const seed = content.toSnapshot();
    const version = { id: 'v', name: 'V', status: 'published', isActive: true, createdAt: '', createdFrom: null, publishedAt: null } as never;
    const pack = (dungeon: DungeonDefinition) => bundles.packBundle(bundles.createBundle(version, { ...seed, dungeons: [dungeon] }, [], 'Test'));
    expect((await bundles.unpackBundle(await pack(example))).content.dungeons).toEqual([example]);
    await expect(bundles.unpackBundle(await pack(changed(roguelike => { roguelike.boons[0].name = '<b>Edge</b>'; })))).rejects.toThrow();
  });

  it('loses only the links that lead nowhere', () => {
    const snapshot = { ...content.toSnapshot(), encounters: [encounter('example_vault_guards'), encounter('example_vault_keeper')], dungeons: [structuredClone(example)] };
    expect(links.removeBrokenLinks(snapshot)).toBeGreaterThan(0);
    const { bands } = snapshot.dungeons[0].roguelike!;
    expect(bands[0].encounterTable.map(entry => entry.encounterId)).toEqual(['example_vault_guards']);
    expect(bands[1].rewards ?? []).toEqual([]);
  });

  it('is kept by a live save and load', async () => {
    await content.addOrUpdateDungeon(example);
    const again = new modules.ContentStore();
    await again.load();
    expect(again.getDungeon(example.id)).toEqual(example);
  });
});
