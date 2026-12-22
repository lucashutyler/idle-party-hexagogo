import express from 'express';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { vi } from 'vitest';
import { ASSET_KIND_INFO } from '@idle-party-rpg/shared';
import type { AssetKind } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

export const ADMIN_EMAIL = 'boss@example.com';

/** A whole game server's admin side in its own folder, with its own copy of every module, so two can run in one test. */
export async function startServer(dir: string) {
  await fs.mkdir(path.join(dir, 'data'), { recursive: true });
  process.chdir(dir);
  vi.resetModules();
  const { GameLoop } = await import('../src/game/GameLoop.js');
  const { AssetStore } = await import('../src/game/AssetStore.js');
  const { ApiTokenStore } = await import('../src/auth/ApiTokenStore.js');
  const { createAdminAuth } = await import('../src/admin/adminMiddleware.js');
  const { createAdminRoutes } = await import('../src/admin/adminRoutes.js');
  const { createMcpRouter } = await import('../src/mcp/McpEndpoint.js');

  const accountStore = {
    findByUsername: () => null, getAllUsernames: () => [], getAllAccounts: () => [],
    findByEmail: (email: string) => ({ email, username: 'boss', role: 'admin' }),
  };
  const loop = new GameLoop({ load: async () => null, loadAll: async () => [], save: async () => {}, saveAll: async () => {} } as never);
  await loop.init(accountStore as never);
  const assetDir = (kind: AssetKind) => path.join(dir, ASSET_KIND_INFO[kind].dir);
  const assetStore = new AssetStore();
  Object.assign(assetStore, { dirFor: assetDir });
  const apiTokenStore = new ApiTokenStore();
  const adminAuth = createAdminAuth({ accountStore: accountStore as never, apiTokenStore });

  const app = express();
  app.use(express.json());
  const requests: { url: string; authorization?: string }[] = [];
  app.use((req, _res, next) => { requests.push({ url: req.originalUrl, authorization: req.headers.authorization }); next(); });
  const admin = createAdminRoutes({
    playerManager: () => loop.playerManager, accountStore, contentStore: () => loop.contentStore, versionStore: () => loop.versionStore,
    apiTokenStore, assetStore, adminAuth, staff: {}, deployVersion: (id: string) => loop.deployVersion(id), deploySchedule: loop.deploySchedule,
    rebuildGrid: () => 0,
  } as unknown as Parameters<typeof createAdminRoutes>[0]);
  app.use('/api/admin', admin);
  app.use('/mcp', createMcpRouter({ contentStore: () => loop.contentStore, versionStore: () => loop.versionStore, assetStore, adminAuth } as never));
  for (const kind of Object.keys(ASSET_KIND_INFO) as AssetKind[]) app.use(ASSET_KIND_INFO[kind].mount, express.static(assetDir(kind)));
  const server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { token: fullToken } = await apiTokenStore.create(ADMIN_EMAIL, 'full', null);
  const { token: readToken } = await apiTokenStore.create(ADMIN_EMAIL, 'read', null, 'content-read');

  const request = (method: string, url: string, body?: object | Buffer, token = fullToken) => fetch(`${base}${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': Buffer.isBuffer(body) ? 'application/gzip' : 'application/json' } : {}) },
    body: body && (Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body)),
  });
  return {
    loop, base, assetStore, apiTokenStore, admin, requests, readToken, request,
    async call(method: string, url: string, body?: object | Buffer, token?: string) {
      const res = await request(method, `/api/admin${url}`, body, token);
      return { status: res.status, body: await res.json() as Record<string, any> };
    },
    async version(name: string, edit: (snapshot: ContentSnapshot) => void = () => {}, publish = true) {
      const snapshot = structuredClone(loop.contentStore.toSnapshot()) as ContentSnapshot;
      edit(snapshot);
      const { id } = await loop.versionStore.createDraft(name, null, snapshot);
      if (publish) await loop.versionStore.publish(id);
      return id;
    },
    async stop() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await loop.shutdown();
    },
  };
}

export type TransferServer = Awaited<ReturnType<typeof startServer>>;

/** A square PNG header with some pixels' worth of `shade`, enough for the checks. */
export function png(shade: number, side = 8): Buffer {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'latin1');
  header.writeUInt32BE(side, 16);
  header.writeUInt32BE(side, 20);
  return Buffer.concat([header, deflateSync(Buffer.alloc(16, shade))]);
}
