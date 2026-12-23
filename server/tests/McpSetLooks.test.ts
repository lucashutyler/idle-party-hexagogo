import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SET_EFFECTS, activeSetLook, setLooksProblems } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

let modules: {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  AssetStore: typeof import('../src/game/AssetStore.js').AssetStore;
  diffSnapshots: typeof import('../src/game/ContentDiff.js').diffSnapshots;
};
let mcp: typeof import('./mcpToolList.js');
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<typeof modules.ContentStore>;
let versions: InstanceType<typeof modules.VersionStore>;
let client: Client;
let versionId: string;

const LOOK = { effect: 'embers', color: '#ff8a3d', color2: '#ffd27a', name: 'Probe Aura' };
const probeSet = (look?: Json): Json => ({
  id: 'probe_set', name: 'Probe Set', itemIds: ['probe_ring'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 1 }, ...(look && { look }) }],
});
const call = (name: string, args: Json = {}) => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const save = (look?: Json) => inDraft('upsert_content', { type: 'sets', entry: probeSet(look) });
const saved = async (id = versionId) => (await versions.loadSnapshot(id)).sets!.find(s => s.id === 'probe_set')!;
const FAINT = /too dark to show.*probe_set/;
const LOST = /takes the look away.*probe_set/;
const advice = async (): Promise<string> => (await inDraft('validate_draft')).advice.filter((line: string) => /Sets with|Sets that/.test(line)).join('\n');

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-set-looks-'));
  process.chdir(tmpDir);
  modules = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/DraftEditor.js'),
    ...await import('../src/game/AssetStore.js'), ...await import('../src/game/ContentDiff.js'),
  };
  mcp = await import('./mcpToolList.js');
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
    draftEditor: new modules.DraftEditor(versions, () => content), callerLabel: 'tester',
  });
  versionId = (await versions.createDraft('Looks', null, content.toSnapshot())).id;
  await inDraft('upsert_content', { type: 'items', entry: { id: 'probe_ring', name: 'Probe Ring', rarity: 'common', equipSlot: 'ring', value: 1 } });
});
afterEach(async () => { await client.close(); });

describe('set looks over MCP', () => {
  it('are explained, each effect too, with an example that saves', async () => {
    const schema = await call('get_content_schema', { type: 'sets' });
    expect(Object.keys(schema.setEffects)).toEqual(SET_EFFECTS);
    for (const effect of SET_EFFECTS) expect(schema.description).toContain(`'${effect}'`);
    expect(schema.example.breakpoints.some((bp: Json) => bp.look)).toBe(true);
    expect(setLooksProblems(schema.example)).toEqual([]);
  });

  it('are made, read, changed and taken off', async () => {
    expect(await save(LOOK)).toMatchObject({ success: true });
    expect(JSON.stringify(await inDraft('get_content', { type: 'sets', id: 'probe_set' }))).toContain('Probe Aura');
    await save({ effect: 'glow', color: '#ffffff' });
    expect((await saved()).breakpoints[0].look).toEqual({ effect: 'glow', color: '#ffffff' });
    await save();
    expect((await saved()).breakpoints[0]).not.toHaveProperty('look');
  });

  it('are refused when wrong, saying where, and nothing is saved', async () => {
    await save(LOOK);
    expect((await save({ ...LOOK, color: 'red' })).error).toContain("Set 'probe_set' breakpoint 0 look.color");
    expect((await save({ ...LOOK, effect: 'lasers' })).error).toContain('look.effect');
    expect((await save({ ...LOOK, flatHp: 5 })).error).toContain('flatHp');
    expect((await saved()).breakpoints[0].look).toEqual(LOOK);
  });

  it('can be renamed with replace_text, but not into something refused', async () => {
    await save(LOOK);
    const replace = (by: string) => inDraft('replace_text', { find: 'Probe Aura', replace: by, types: ['sets'], dryRun: false });
    expect((await replace('<b>')).error).toContain('look.name');
    expect((await replace('Probe Halo')).changes).toMatchObject([{ id: 'probe_set', field: 'breakpoints[0].look.name' }]);
    expect((await saved()).breakpoints[0].look).toEqual({ ...LOOK, name: 'Probe Halo' });
  });

  it('survive a publish and a deploy, and show in the difference between versions', async () => {
    const before = await versions.loadSnapshot(versionId);
    await save();
    const plain = await versions.loadSnapshot(versionId);
    await save(LOOK);
    await versions.publish(versionId);
    const after = await versions.loadSnapshot(versionId);
    await content.replaceAll(after);
    const reloaded = new modules.ContentStore();
    await reloaded.load();
    expect(activeSetLook({ ring: 'probe_ring~u1' }, reloaded.getAllSets(), 'Knight')).toEqual(LOOK);
    expect(JSON.stringify(modules.diffSnapshots(plain, after))).toContain('probe_set');
    expect(JSON.stringify(modules.diffSnapshots(after, after))).not.toContain('probe_set');
    expect(before.sets!.some(s => s.breakpoints.some(bp => bp.look))).toBe(false);
  });

  it('bring advice when one is too dark, or would be lost by a deploy', async () => {
    await save({ effect: 'shadow', color: '#050505' });
    expect(await advice()).toMatch(FAINT);
    await save(LOOK);
    expect(await advice()).toBe('');
    await content.replaceAll(await versions.loadSnapshot(versionId));
    expect(await advice()).toBe('');
    await save();
    expect(await advice()).toMatch(LOST);
  });

  it('are none in a version from before looks and tiers, which still deploys', async () => {
    const old = structuredClone(content.toSnapshot()) as Json;
    old.sets = [{ id: 'old_set', name: 'Old', itemIds: [content.toSnapshot().items[0].id], bonuses: { flatHp: 2 } }];
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
    expect(await advice()).toBe('');
    await content.replaceAll(old as ContentSnapshot);
    expect(activeSetLook({ head: old.items[0].id }, content.getAllSets())).toBeNull();
  });
});
