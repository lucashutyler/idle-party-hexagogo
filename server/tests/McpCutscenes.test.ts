import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { CUTSCENE_STEP_INFO, CUTSCENE_TRIGGER_INFO, cutsceneProblems } from '@idle-party-rpg/shared';
import type { CutsceneDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

let modules: {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  AssetStore: typeof import('../src/game/AssetStore.js').AssetStore;
};
let mcp: typeof import('./mcpToolList.js');
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<typeof modules.ContentStore>;
let versions: InstanceType<typeof modules.VersionStore>;
let client: Client;
let versionId: string;

const scene = (changes: Json = {}): Json => ({
  id: 'bay', name: 'The Bay', triggers: [{ kind: 'reach_level', level: 5 }],
  cast: [{ id: 'ada', name: 'Ada', portrait: { kind: 'cutscene', id: 'ada-portrait' } }],
  steps: [
    { kind: 'backdrop', layers: [{ art: { kind: 'cutscene', id: 'bay-sky' } }], alt: 'A quiet harbor.' },
    { kind: 'enter', actorId: 'ada', at: 'left' },
    { kind: 'say', actorId: 'ada', text: 'Welcome to Probe Harbor.' },
  ],
  ...changes,
});

const call = (name: string, args: Json = {}) => mcp.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const read = (id = 'bay') => inDraft('get_content', { type: 'cutscenes', id });
const create = async (changes: Json = {}) => {
  expect(await inDraft('upsert_content', { type: 'cutscenes', entry: scene(changes) })).toMatchObject({ success: true });
};

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-cutscenes-'));
  process.chdir(tmpDir);
  modules = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('../src/game/AssetStore.js'),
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
  versionId = (await versions.createDraft('Draft', null, content.toSnapshot())).id;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await client.close();
});

describe('cutscenes over MCP', () => {
  it('creates, lists, reads, replaces and deletes a scene in a draft, leaving live content alone', async () => {
    await create();
    expect(await inDraft('list_content', { type: 'cutscenes' })).toMatchObject({ count: 1, entries: [{ id: 'bay', label: 'The Bay' }] });
    expect((await read()).steps.map((s: Json) => s.id)).toEqual(['s1', 's2', 's3']);
    await create({ name: 'Renamed' });
    expect(await read()).toMatchObject({ name: 'Renamed' });
    expect(await call('list_content', { type: 'cutscenes' })).toMatchObject({ count: 0 });

    expect(await inDraft('delete_content', { type: 'cutscenes', id: 'bay' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await read()).error).toContain('Not found');
    expect((await inDraft('delete_content', { type: 'cutscenes', id: 'bay' })).error).toContain('not found');
  });

  it('reads live scenes and counts them', async () => {
    await content.addOrUpdateCutscene({ ...scene(), steps: [{ id: 's1', kind: 'say', text: 'Hi.' }] } as unknown as CutsceneDefinition);
    expect(await call('get_content', { type: 'cutscenes', id: 'bay' })).toMatchObject({ name: 'The Bay' });
    expect((await call('get_overview')).counts.cutscenes).toBe(1);
  });

  it('saves a batch whole or not at all', async () => {
    const bulk = (...entries: Json[]) => inDraft('upsert_content_bulk', { type: 'cutscenes', entries });
    expect((await bulk(scene(), scene({ id: 'two', steps: [] }))).error).toContain("'two'");
    expect(await inDraft('list_content', { type: 'cutscenes' })).toMatchObject({ count: 0 });
    expect(await bulk(scene(), scene({ id: 'two' }))).toMatchObject({ upserted: ['bay', 'two'], totalOfType: 2 });
  });

  it('refuses a scene with a misspelt field, naming it', async () => {
    expect((await inDraft('upsert_content', { type: 'cutscenes', entry: scene({ trigers: [] }) })).error).toContain('trigers');
  });

  it('changes only the fields given to update_cutscene', async () => {
    await create({ triggers: [{ kind: 'enter_zone', zoneId: content.toSnapshot().zones[0].id }] });
    const before = await read();
    const update = (set: Json) => inDraft('update_cutscene', { id: 'bay', set });
    expect(await update({ name: 'Dawn', repeat: { everyMinutes: 90 } })).toEqual({ success: true, id: 'bay', stepIds: ['s1', 's2', 's3'] });
    expect(await read()).toEqual({ ...before, name: 'Dawn', repeat: { everyMinutes: 90 } });
    expect(await update({ repeat: null })).toMatchObject({ success: true });
    expect(await read()).toEqual({ ...before, name: 'Dawn' });

    expect((await update({ cast: [] })).error).toContain('nobody in the cast');
    expect((await update({})).error).toContain('Nothing to change');
    expect((await update({ steps: [] })).rejected).toContain('steps');
    expect((await inDraft('update_cutscene', { id: 'gone', set: { name: 'X' } })).error).toContain("'gone'");
    expect(await read()).toEqual({ ...before, name: 'Dawn' });
  });

  it('adds a step first, last or after another, and replaces one where it stands', async () => {
    await create();
    const step = (args: Json) => inDraft('upsert_cutscene_step', { id: 'bay', ...args });
    const line = (text: string, extra: Json = {}) => ({ kind: 'say', text, ...extra });
    expect(await step({ step: line('Last.') })).toEqual({ success: true, id: 'bay', stepId: 's4', stepIds: ['s1', 's2', 's3', 's4'] });
    expect((await step({ step: line('First.', { id: 'intro' }), afterStepId: '' })).stepIds).toEqual(['intro', 's1', 's2', 's3', 's4']);
    expect((await step({ step: line('Between.'), afterStepId: 's1' })).stepIds).toEqual(['intro', 's1', 's5', 's2', 's3', 's4']);
    expect(await step({ step: line('New words.', { id: 's3' }) })).toMatchObject({ stepId: 's3', stepIds: ['intro', 's1', 's5', 's2', 's3', 's4'] });
    expect((await read()).steps[4]).toEqual({ id: 's3', kind: 'say', text: 'New words.' });

    const before = await read();
    expect((await step({ step: line('x', { id: 's3' }), afterStepId: 's1' })).error).toContain('move_cutscene_step');
    expect((await step({ step: line('x'), afterStepId: 'gone' })).error).toContain("no step 'gone'");
    expect((await step({ step: { kind: 'say', text: '' } })).error).toContain('text must be');
    expect((await step({ step: line('x', { id: 7 }) })).error).toContain('id must be');
    expect(await read()).toEqual(before);
  });

  it('moves and removes a step, refusing an order that breaks the scene', async () => {
    await create();
    await inDraft('upsert_cutscene_step', { id: 'bay', step: { id: 'dark', kind: 'fade', to: 'black', together: true }, afterStepId: 's1' });
    const move = (stepId: string, afterStepId: string) => inDraft('move_cutscene_step', { id: 'bay', stepId, afterStepId });
    expect((await move('dark', '')).stepIds).toEqual(['dark', 's1', 's2', 's3']);
    expect((await move('dark', 's2')).stepIds).toEqual(['s1', 's2', 'dark', 's3']);
    expect((await move('dark', 's3')).error).toContain('nothing follows it');
    expect((await move('dark', 'dark')).error).toContain('after itself');
    expect((await move('gone', 's1')).error).toContain("no step 'gone'");

    const remove = (stepId: string) => inDraft('delete_cutscene_step', { id: 'bay', stepId });
    expect((await remove('s3')).error).toContain('nothing follows it');
    expect(await remove('dark')).toEqual({ success: true, id: 'bay', stepIds: ['s1', 's2', 's3'] });
    expect((await remove('dark')).error).toContain("no step 'dark'");
  });

  it('refuses to edit a published version', async () => {
    await create();
    await versions.publish(versionId);
    expect((await inDraft('delete_cutscene_step', { id: 'bay', stepId: 's1' })).error).toContain('Only drafts');
  });

  it('replaces text in names, lines and descriptions, and refuses one that gets too long', async () => {
    await create();
    const replace = (find: string, by: string, dryRun: boolean) => inDraft('replace_text', { find, replace: by, types: ['cutscenes'], dryRun });
    expect((await replace('arbor', 'aven', true)).changes.map((c: Json) => c.field)).toEqual(['steps[s3].text', 'steps[s1].alt']);
    expect(await replace('Probe Harbor', 'Calm Bay', false)).toMatchObject({ applied: true, totalMatches: 1 });
    expect((await read()).steps[2].text).toBe('Welcome to Calm Bay.');
    expect((await replace('Calm Bay', 'x'.repeat(300), false)).error).toContain('would fail validation');
    expect((await read()).steps[2].text).toBe('Welcome to Calm Bay.');
  });

  it('repoints a scene when its zone is merged', async () => {
    const zones = content.toSnapshot().zones;
    const extra = { ...zones[0], id: 'z_extra', displayName: 'Extra' };
    await inDraft('upsert_content', { type: 'zones', entry: extra });
    await create({ triggers: [{ kind: 'enter_zone', zoneId: 'z_extra' }] });
    expect(await inDraft('merge_zones', { into: { id: zones[0].id }, from: ['z_extra'] })).toMatchObject({ success: true, cutscenesRepointed: 1 });
    expect((await read()).triggers).toEqual([{ kind: 'enter_zone', zoneId: zones[0].id }]);
  });

  it('reports broken targets and advice in validate_draft', async () => {
    await create({ triggers: [{ kind: 'npc_talk', npcId: 'gone' }] });
    await create({ id: 'idle', triggers: [] });
    const { problems, advice } = await inDraft('validate_draft');
    expect(problems).toEqual(["Cutscene 'bay' trigger npc_talk names unknown npc 'gone'."]);
    expect(advice.join()).toContain('Cutscenes with no trigger, so they never play (1): idle.');
  });

  it('describes every trigger and step, with an example that passes its own checks', async () => {
    const sheet = await call('get_content_schema', { type: 'cutscenes' });
    expect(Object.keys(sheet.cutsceneTriggers)).toEqual(Object.keys(CUTSCENE_TRIGGER_INFO));
    expect(Object.keys(sheet.cutsceneSteps)).toEqual(Object.keys(CUTSCENE_STEP_INFO));
    expect(cutsceneProblems(sheet.example)).toEqual([]);
    expect(new Set(sheet.example.steps.map((s: Json) => s.kind))).toEqual(new Set(Object.keys(CUTSCENE_STEP_INFO)));
    expect(await inDraft('upsert_content', { type: 'cutscenes', entry: sheet.example })).toMatchObject({ success: true });
  });
});

describe('a draft saved before cutscenes existed', () => {
  beforeEach(async () => {
    await content.addOrUpdateCutscene({ ...scene(), steps: [{ id: 's1', kind: 'say', text: 'Hi.' }], triggers: [{ kind: 'npc_talk', npcId: 'gone' }] } as unknown as CutsceneDefinition);
    const { cutscenes: _none, ...old } = content.toSnapshot();
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
  });

  it('lists, reads and checks the live scenes it would keep, without taking them in', async () => {
    expect(await inDraft('list_content', { type: 'cutscenes' })).toMatchObject({ count: 1 });
    expect(await read()).toMatchObject({ id: 'bay' });
    expect((await inDraft('validate_draft')).problems).toEqual([expect.stringContaining("unknown npc 'gone'")]);
    expect((await versions.loadSnapshot(versionId)).cutscenes).toBeUndefined();
  });

  it('starts from them on the first edit of a step', async () => {
    expect((await inDraft('upsert_cutscene_step', { id: 'bay', step: { kind: 'say', text: 'More.' } })).stepIds).toEqual(['s1', 's2']);
    expect((await versions.loadSnapshot(versionId)).cutscenes).toHaveLength(1);
    expect(content.getCutscene('bay')?.steps).toHaveLength(1);
  });
});

describe('cutscene pictures over MCP', () => {
  function png(width: number, height: number): Buffer {
    const header = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
    header.writeUInt32BE(13, 8);
    header.write('IHDR', 12, 'ascii');
    header.writeUInt32BE(width, 16);
    header.writeUInt32BE(height, 20);
    return header;
  }
  const upload = (id: string) => call('upsert_asset', { kind: 'cutscene', id, pngBase64: png(960, 540).toString('base64') });
  const coverage = async (args: Json = {}) => (await call('get_asset_coverage', { kind: 'cutscene', includeEntries: true, ...args })).kinds[0];

  it('uploads both ways, lists and deletes', async () => {
    expect((await call('list_asset_kinds')).kinds.cutscene).toMatchObject({ shape: 'any', urlTemplate: '/cutscene-artwork/{id}.png' });
    expect(await upload('bay-sky')).toMatchObject({ success: true, asset: { width: 960, height: 540 }, uploadedBy: 'tester' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(png(300, 400)))));
    const file = { download_url: 'https://93.184.216.34/ada.png', file_id: 'f' };
    expect(await call('upload_asset_file', { kind: 'cutscene', id: 'ada-portrait', file })).toMatchObject({ success: true });
    expect((await call('list_assets', { kind: 'cutscene' })).assets.map((a: Json) => a.id)).toEqual(['ada-portrait', 'bay-sky']);
    expect(await call('delete_asset', { kind: 'cutscene', id: 'bay-sky' })).toMatchObject({ removed: true });
  });

  it('says what a draft still needs, and never calls art that live or the draft uses an orphan', async () => {
    const live = scene({ id: 'old', cast: [], steps: [{ id: 's1', kind: 'backdrop', layers: [{ art: { kind: 'cutscene', id: 'live-only' } }] }] });
    await content.addOrUpdateCutscene(live as unknown as CutsceneDefinition);
    await create();
    for (const id of ['bay-sky', 'live-only', 'forgotten']) await upload(id);

    const draft = await coverage({ versionId });
    expect(draft).toMatchObject({ required: 2, present: 1, missing: 1, overrides: 1, orphans: ['forgotten'] });
    expect(draft.entries).toContainEqual({ id: 'ada-portrait', label: 'The Bay', hasOwnAsset: false, resolvedVia: 'placeholder' });
    expect(await coverage()).toMatchObject({ required: 1, present: 1, orphans: ['bay-sky', 'forgotten'] });
    expect((await call('get_asset_coverage', { versionId: 'gone' })).error).toContain("'gone'");
  });
});
