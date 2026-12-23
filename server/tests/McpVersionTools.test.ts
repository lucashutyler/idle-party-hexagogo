import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLoop as GameLoopType } from '../src/game/GameLoop.js';
import { activeSetLook } from '@idle-party-rpg/shared';
import { DraftEditor } from '../src/game/DraftEditor.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';
import { OVERVIEW_ENTRIES, SECTION_ENTRIES } from '../src/mcp/tools/versionTools.js';
import { callTool, connectMcp } from './mcpToolList.js';

let GameLoop: typeof GameLoopType;
let tmpDir: string;
const originalCwd = process.cwd();
const originalEnv = process.env.NODE_ENV;

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-version-tools-'));
  process.chdir(tmpDir);
  process.env.NODE_ENV = 'production';
  ({ GameLoop } = await import('../src/game/GameLoop.js'));
});

afterAll(async () => {
  process.env.NODE_ENV = originalEnv;
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('MCP version tools', () => {
  let loop: GameLoopType;
  let client: Client;
  let deps: McpToolDeps;
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await fs.rm('data', { recursive: true, force: true });
    await fs.mkdir('data', { recursive: true });
    loop = new GameLoop({ load: async () => null, loadAll: async () => [], save: async () => {}, saveAll: async () => {} } as never);
    await loop.init({ findByUsername: () => null, getAllUsernames: () => [], getAllAccounts: () => [] } as never);
    deps = {
      contentStore: () => loop.contentStore,
      versionStore: () => loop.versionStore,
      deploy: (id, options) => loop.deployVersion(id, options),
      scheduledDeploy: () => loop.deploySchedule.pending(),
      callerLabel: 'boss',
    } as McpToolDeps;
    client = await connectMcp(deps);
  });

  afterEach(async () => {
    await client.close();
    await loop.shutdown();
    vi.restoreAllMocks();
  });

  async function draft(name: string, edit: (snapshot: ContentSnapshot) => void = () => {}): Promise<string> {
    const snapshot = structuredClone(loop.contentStore.toSnapshot()) as ContentSnapshot;
    edit(snapshot);
    return (await loop.versionStore.createDraft(name, null, snapshot)).id;
  }

  const live = () => loop.versionStore.getActiveVersionId()!;
  const firstItemName = () => loop.contentStore.toSnapshot().items[0].name;
  const rename = (name: string) => (s: ContentSnapshot) => { s.items[0].name = name; };

  it('takes a draft live, and back again', async () => {
    const before = firstItemName();
    const first = live();
    const id = await draft('Renamed', rename('Something else'));

    expect(await callTool(client, 'compare_versions', { versionId: id })).toMatchObject({
      against: 'live', liveVersionId: first, sections: [{ type: 'items', added: 0, removed: 0, changed: 1, entries: [{ change: 'changed', fields: ['name'] }] }],
    });
    expect(await callTool(client, 'publish_version', { versionId: id })).toMatchObject({ success: true, version: { id, status: 'published' } });
    expect(firstItemName()).toBe(before);

    expect(await callTool(client, 'deploy_version', { versionId: id, liveVersionId: first })).toMatchObject({
      success: true, undoVersionId: first, relocated: 0, changes: [{ type: 'items', changed: 1 }],
    });
    expect(loop.versionStore.getAll()).toHaveLength(2);
    expect(firstItemName()).toBe('Something else');
    expect(live()).toBe(id);
    expect(log.mock.calls.flat().join('\n')).toContain('boss');

    expect(await callTool(client, 'deploy_version', { versionId: first, liveVersionId: id })).toMatchObject({ success: true });
    expect(firstItemName()).toBe(before);
  });

  it('takes the look of a set live, and shows it in the comparison', async () => {
    deps.draftEditor = new DraftEditor(loop.versionStore, () => loop.contentStore);
    const [first, id] = [live(), await draft('Looks')];
    const look = { effect: 'embers', color: '#ff8a3d', name: 'Probe Aura' };
    const save = (type: string, entry: object) => callTool(client, 'upsert_content', { versionId: id, type, entry });
    const saveSet = (tier: object) => save('sets', { id: 'probe_set', name: 'Probe Set', itemIds: ['probe_ring'], breakpoints: [{ piecesRequired: 1, bonuses: {}, ...tier }] });
    await save('items', { id: 'probe_ring', name: 'Probe Ring', rarity: 'common', equipSlot: 'ring', value: 1 });
    await saveSet({});
    const plain = (await loop.versionStore.createDraft('Plain', null, await loop.versionStore.loadSnapshot(id))).id;
    expect(await saveSet({ look })).toMatchObject({ success: true });

    expect(await callTool(client, 'compare_versions', { versionId: id, against: plain })).toMatchObject({
      sections: [{ type: 'sets', changed: 1, entries: [{ change: 'changed', id: 'probe_set' }] }],
    });
    expect(await callTool(client, 'publish_version', { versionId: id })).toMatchObject({ success: true });
    expect(await callTool(client, 'deploy_version', { versionId: id, liveVersionId: first })).toMatchObject({ success: true });
    const reloaded = new (await import('../src/game/ContentStore.js')).ContentStore();
    await reloaded.load();
    expect(activeSetLook({ ring: 'probe_ring~u1' }, reloaded.getAllSets(), 'Knight')).toEqual(look);
  });

  it('refuses to publish a wrong set look', async () => {
    const id = await draft('Wrong look', s => {
      s.sets = [{ id: 'probe_set', name: 'Probe Set', itemIds: [s.items[0].id], breakpoints: [{ piecesRequired: 1, bonuses: {}, look: { effect: 'embers', color: 'red' } }] }];
    });
    expect((await callTool(client, 'publish_version', { versionId: id })).problems).toEqual([expect.stringContaining('look.color')]);
  });

  it('refuses to publish a draft with problems, and names them', async () => {
    const id = await draft('Broken', s => { (s.monsters[0].drops ??= []).push({ itemId: 'gone', chance: 0.1 }); });
    const refused = await callTool(client, 'publish_version', { versionId: id });
    expect(refused.error).toContain("Can't publish");
    expect(refused.problems).toEqual([expect.stringContaining("'gone'")]);
    expect(loop.versionStore.get(id)?.status).toBe('draft');
  });

  it('deploys nothing when another version went live meanwhile', async () => {
    const first = live();
    const mine = await draft('Mine', rename('Mine'));
    const theirs = await draft('Theirs', rename('Theirs'));
    for (const id of [mine, theirs]) await loop.versionStore.publish(id);
    await loop.deployVersion(theirs);

    const refused = await callTool(client, 'deploy_version', { versionId: mine, liveVersionId: first });
    expect(refused.error).toContain('is now "Theirs"');
    expect(firstItemName()).toBe('Theirs');
    expect(live()).toBe(theirs);
  });

  it('refuses drafts, unknown versions and a call that does not say what is live', async () => {
    const id = await draft('Still a draft', rename('Draft'));
    expect((await callTool(client, 'deploy_version', { versionId: id, liveVersionId: live() })).error).toContain('Only published');
    expect((await callTool(client, 'deploy_version', { versionId: 'nope', liveVersionId: live() })).error).toContain('not found');
    expect((await callTool(client, 'publish_version', { versionId: 'nope' })).error).toContain('not found');
    expect((await callTool(client, 'publish_version', { versionId: live() })).error).toContain('Only drafts');
    expect((await callTool(client, 'compare_versions', { versionId: id, against: 'nope' })).error).toContain('not found');
    expect((await callTool(client, 'deploy_version', { versionId: id })).rejected).toContain('liveVersionId');
    expect(firstItemName()).not.toBe('Draft');
  });

  it('says so when a deploy breaks part-way', async () => {
    const id = await draft('Unlucky');
    await loop.versionStore.publish(id);
    deps.deploy = async () => { throw new Error('disk full'); };
    const { error } = await callTool(client, 'deploy_version', { versionId: id, liveVersionId: live() });
    expect(error).toContain('half updated');
    expect(error).toContain('disk full');
    expect(error).toContain('compare_versions');
  });

  it('shows removals first, counts what it leaves out, and pages through one section with values', async () => {
    const id = await draft('Many', s => {
      s.items[0].name = 'New name';
      for (let i = 0; i < SECTION_ENTRIES + 3; i++) s.items.push({ ...s.items[0], id: `extra_${i}`, name: `Extra ${i}` });
    });
    const wiped = loop.contentStore.toSnapshot().items[1].id;
    const smaller = await draft('Smaller', s => { s.items = s.items.filter(i => i.id !== wiped); });

    const { sections: [items] } = await callTool(client, 'compare_versions', { versionId: id, against: smaller, section: 'items' });
    expect(items).toMatchObject({ added: SECTION_ENTRIES + 4, changed: 1, notShown: 5 });
    expect(items.entries[0]).toMatchObject({ change: 'changed', fields: [{ field: 'name', after: 'New name' }] });

    const back = await callTool(client, 'compare_versions', { versionId: smaller, against: id });
    const [overview] = back.sections.filter((s: { type: string }) => s.type === 'items');
    expect(overview.entries).toHaveLength(OVERVIEW_ENTRIES);
    expect(overview.entries.every((e: { change: string }) => e.change === 'removed')).toBe(true);
    const last = await callTool(client, 'compare_versions', { versionId: smaller, against: id, section: 'items', offset: SECTION_ENTRIES });
    expect(last.sections[0].entries).toHaveLength(5);
    expect(last.sections[0].notShown).toBeUndefined();
  });

  it('keeps live edits that no version holds, so an undo brings them back', async () => {
    const id = await draft('New', rename('New'));
    await loop.versionStore.publish(id);
    loop.contentStore.toSnapshot().items[0].name = 'Fixed live';
    expect(firstItemName()).toBe('Fixed live');

    const done = await callTool(client, 'deploy_version', { versionId: id, liveVersionId: live() });
    expect(done).toMatchObject({ success: true, backup: { name: 'Live before "New"' }, undoVersionId: done.backup.id });
    expect(firstItemName()).toBe('New');
    const undone = await callTool(client, 'deploy_version', { versionId: done.undoVersionId, liveVersionId: id });
    expect(undone.backup).toBeUndefined();
    expect(firstItemName()).toBe('Fixed live');
  });

  it('checks a write that is still being saved before it publishes', async () => {
    const id = await draft('Busy');
    const editor = new DraftEditor(loop.versionStore, () => loop.contentStore);
    const monster = structuredClone(loop.contentStore.toSnapshot().monsters[0]);
    const writing = editor.upsertContent('monsters', id, { ...monster, drops: [{ itemId: 'gone', chance: 0.1 }] });
    const published = await callTool(client, 'publish_version', { versionId: id });
    expect((await writing).success).toBe(true);
    expect(published.problems).toEqual([expect.stringContaining("'gone'")]);
    expect((await editor.upsertContent('monsters', id, monster)).success).toBe(true);
    expect((await callTool(client, 'publish_version', { versionId: id })).success).toBe(true);
    expect((await editor.upsertContent('monsters', id, monster)).success).toBe(false);
  });

  it('names a scheduled deploy that will be refused', async () => {
    const [winter, fix] = [await draft('Winter', rename('Winter')), await draft('Fix', rename('Fix'))];
    for (const id of [winter, fix]) await loop.versionStore.publish(id);
    await loop.deploySchedule.schedule(winter, new Date(Date.now() + 3_600_000).toISOString(), 'boss');
    const waiting = { scheduledDeploy: { versionId: winter, versionName: 'Winter' } };
    expect(await callTool(client, 'compare_versions', { versionId: fix })).toMatchObject(waiting);
    expect(await callTool(client, 'deploy_version', { versionId: fix, liveVersionId: live() })).toMatchObject({ success: true, ...waiting });
  });

  it('deploys nothing once the server is stopping', async () => {
    const id = await draft('Too late', rename('Too late'));
    await loop.versionStore.publish(id);
    await loop.shutdown();
    expect((await callTool(client, 'deploy_version', { versionId: id, liveVersionId: live() })).error).toContain('shutting down');
    expect(firstItemName()).not.toBe('Too late');
  });
});
