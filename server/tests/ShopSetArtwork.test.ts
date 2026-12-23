import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII=', 'base64');
const ENTRIES = {
  shop: { id: 'test_store', name: 'Test Store', inventory: [] },
  set: { id: 'test_garb', name: 'Test Garb', itemIds: [] as string[], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 } }] },
};
const KINDS = ['shop', 'set'] as const;

let tmpDir: string;
let originalCwd: string;
let server: Server;
let base: string;
let client: Client;
let mcp: typeof import('./mcpToolList.js');
let content: InstanceType<typeof import('../src/game/ContentStore.js').ContentStore>;
let versions: InstanceType<typeof import('../src/game/VersionStore.js').VersionStore>;
let assetStore: InstanceType<typeof import('../src/game/AssetStore.js').AssetStore>;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shop-set-art-'));
  process.chdir(tmpDir);
  mcp = await import('./mcpToolList.js');
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  const { ContentStore } = await import('../src/game/ContentStore.js');
  const { VersionStore } = await import('../src/game/VersionStore.js');
  const { DraftEditor } = await import('../src/game/DraftEditor.js');
  const { AssetStore } = await import('../src/game/AssetStore.js');
  const { createAdminRoutes } = await import('../src/admin/adminRoutes.js');
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new ContentStore();
  await content.load();
  versions = new VersionStore();
  await versions.load();
  assetStore = new AssetStore();
  const itemIds = [Object.keys(content.getAllItems())[0]];
  await content.addOrUpdateShop(ENTRIES.shop);
  await content.addOrUpdateSet({ ...ENTRIES.set, itemIds });

  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore,
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = await mcp.connectMcp({
    contentStore: () => content, versionStore: () => versions, assetStore, callerLabel: 'test',
    draftEditor: new DraftEditor(versions, () => content),
  } as McpToolDeps);
});
afterEach(async () => {
  await client.close();
  await new Promise(resolve => server.close(resolve));
});

async function rest(method: string, url: string, picture?: Buffer): Promise<{ status: number; body: Record<string, any> }> {
  const form = picture && new FormData();
  form?.append('artwork', new Blob([new Uint8Array(picture!)], { type: 'image/png' }), 'art.png');
  const res = await fetch(base + url, { method, body: form });
  return { status: res.status, body: await res.json() };
}

describe.each(KINDS)('%s pictures', (kind) => {
  const { id } = ENTRIES[kind];

  it('are uploaded, listed, counted and deleted over REST', async () => {
    expect((await rest('GET', '/assets')).body.kinds[kind]).toMatchObject({ kind, shape: 'square', urlTemplate: `/${kind}-artwork/{id}.png` });
    expect((await rest('GET', `/assets/coverage?kind=${kind}`)).body.kinds[0]).toMatchObject({ kind, present: 0 });
    expect((await rest('POST', `/assets/${kind}/${id}`, PNG)).status).toBe(200);
    expect((await rest('GET', `/assets/${kind}`)).body.assets).toMatchObject([{ id, width: 2, height: 2 }]);
    expect((await rest('GET', `/assets/coverage?kind=${kind}`)).body.kinds[0]).toMatchObject({ present: 1, orphans: [] });
    expect((await rest('DELETE', `/assets/${kind}/${id}`)).body).toMatchObject({ removed: true });
    expect((await rest('GET', `/assets/${kind}`)).body.count).toBe(0);
  });

  it('go through the old artwork routes too', async () => {
    expect((await rest('POST', `/artwork/${kind}/${id}`, PNG)).status).toBe(200);
    expect(await assetStore.has(kind, id)).toBe(true);
    expect((await rest('DELETE', `/artwork/${kind}/${id}`)).status).toBe(200);
    expect(await assetStore.has(kind, id)).toBe(false);
  });

  it('are uploaded, listed, counted and deleted over MCP', async () => {
    expect((await mcp.callTool(client, 'list_asset_kinds')).kinds).toHaveProperty(kind);
    expect(await mcp.callTool(client, 'upsert_asset', { kind, id, pngBase64: PNG.toString('base64') })).toMatchObject({ success: true });
    expect((await mcp.callTool(client, 'list_assets', { kind })).assets).toMatchObject([{ id }]);
    expect((await mcp.callTool(client, 'get_asset_coverage', { kind })).kinds[0]).toMatchObject({ kind, present: 1, orphans: [] });
    expect(await mcp.callTool(client, 'delete_asset', { kind, id })).toEqual({ success: true, removed: true });
  });

  it('are asked for by a draft that adds one', async () => {
    const live = content.toSnapshot();
    const added = { ...ENTRIES[kind], id: 'drafted', name: 'Drafted' };
    const { id: versionId } = await versions.createDraft('Draft', null, structuredClone({
      ...live, ...(kind === 'shop' ? { shops: [...(live.shops ?? []), added] } : { sets: [...(live.sets ?? []), added] }),
    } as typeof live));
    const missing = async (args: object) => (await mcp.callTool(client, 'get_asset_coverage', { kind, includeEntries: true, missingOnly: true, ...args })).kinds[0].entries.map((entry: { id: string }) => entry.id);
    expect(await missing({ versionId })).toContain('drafted');
    expect(await missing({})).not.toContain('drafted');
  });
});
