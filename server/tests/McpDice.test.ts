import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { shopPriceProblems } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

let mcp: typeof import('./mcpToolList.js');
let modules: typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js') & typeof import('../src/game/DraftEditor.js') & typeof import('../src/game/AssetStore.js');
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<typeof modules.ContentStore>;
let versions: InstanceType<typeof modules.VersionStore>;
let client: Client;
let versionId: string;

const TABLE = { stakes: [5, 20], dailyStakeLimit: 200, evenPays: 2, sevenPays: 5 };
const shop = (diceTable?: Json): Json => ({ id: 'probe_den', name: 'Den', inventory: [], ...(diceTable && { diceTable }) });
const inDraft = (name: string, args: Json = {}) => mcp.callTool(client, name, { versionId, ...args });
const upsert = (entry: Json) => inDraft('upsert_content', { type: 'shops', entry });
const read = () => inDraft('get_content', { type: 'shops', id: 'probe_den' });

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-dice-'));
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
afterEach(() => client.close());

describe('dice tables over MCP', () => {
  it('has none in the content the code ships', () => {
    expect(content.toSnapshot().shops.filter(s => s.diceTable)).toEqual([]);
  });

  it('adds one to a shop, changes it and takes it away', async () => {
    expect(await upsert(shop(TABLE))).toMatchObject({ success: true });
    expect((await read()).diceTable).toEqual(TABLE);
    expect((await inDraft('validate_draft')).problems).toEqual([]);
    expect(await upsert(shop({ ...TABLE, dailyStakeLimit: 50 }))).toMatchObject({ success: true });
    expect((await read()).diceTable.dailyStakeLimit).toBe(50);
    expect(await upsert(shop())).toMatchObject({ success: true });
    expect(await read()).not.toHaveProperty('diceTable');
  });

  it('refuses one that players could gain from, and reports it in a draft that has it', async () => {
    const generous = shop({ ...TABLE, evenPays: 2.4 });
    expect((await upsert(generous)).error).toContain('evenPays');
    expect((await inDraft('upsert_content_bulk', { type: 'shops', entries: [generous] })).error).toContain('evenPays');
    const snapshot = structuredClone(await versions.loadSnapshot(versionId)) as ContentSnapshot;
    snapshot.shops.push(generous as never);
    versionId = (await versions.createDraft('Generous', null, snapshot)).id;
    expect((await inDraft('validate_draft')).problems.join()).toMatch(/probe_den.*evenPays/);
  });

  it('describes it with an example that passes', async () => {
    const sheet = await inDraft('get_content_schema', { type: 'shops' });
    expect(sheet.description).toContain('diceTable');
    expect(sheet.example.diceTable).toBeDefined();
    expect(shopPriceProblems(sheet.example)).toEqual([]);
  });
});
