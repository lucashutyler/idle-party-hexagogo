import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLoop as GameLoopType } from '../src/game/GameLoop.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';
import { MAX_COMPARED_ENTRIES } from '../src/mcp/tools/versionTools.js';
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
      success: true, previousVersionId: first, relocated: 0, changes: [{ type: 'items', changed: 1 }],
    });
    expect(firstItemName()).toBe('Something else');
    expect(live()).toBe(id);
    expect(log.mock.calls.flat().join('\n')).toContain('boss');

    expect(await callTool(client, 'deploy_version', { versionId: first, liveVersionId: id })).toMatchObject({ success: true });
    expect(firstItemName()).toBe(before);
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
  });

  it('counts the entries it leaves out of a long comparison', async () => {
    const id = await draft('Many', s => {
      for (let i = 0; i < MAX_COMPARED_ENTRIES + 3; i++) s.items.push({ ...s.items[0], id: `extra_${i}`, name: `Extra ${i}` });
    });
    const { sections: [items] } = await callTool(client, 'compare_versions', { versionId: id });
    expect(items).toMatchObject({ added: MAX_COMPARED_ENTRIES + 3, notShown: 3 });
    expect(items.entries).toHaveLength(MAX_COMPARED_ENTRIES);
  });
});
