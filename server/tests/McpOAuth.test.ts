import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createHash, randomBytes } from 'crypto';
import type { Account, AccountStore } from '../src/auth/AccountStore.js';

// The store resolves data/ from process.cwd() at module load, so chdir before importing it.
type OAuthModule = typeof import('../src/mcp/oauth/mcpOAuth.js');
type StoreModule = typeof import('../src/auth/McpOAuthStore.js');
type AdminModule = typeof import('../src/admin/adminMiddleware.js');
type McpAuthModule = typeof import('../src/mcp/mcpAuthMiddleware.js');

let oauthModule: OAuthModule;
let storeModule: StoreModule;
let adminModule: AdminModule;
let mcpAuthModule: McpAuthModule;
let tmpDir: string;
let originalCwd: string;

const ADMIN = 'admin@example.com';
const PLAYER = 'player@example.com';
const REDIRECT_URI = 'http://127.0.0.1:9999/callback';

const accounts = new Map<string, Account>();
const accountStore = { findByEmail: (email: string) => accounts.get(email.toLowerCase()) ?? null } as unknown as AccountStore;

function setAccount(email: string, role: Account['role'] | undefined): void {
  accounts.set(email, { email, username: email.split('@')[0], verified: true, createdAt: '2026-01-01T00:00:00.000Z', lastActiveAt: null, role } as Account);
}

let server: Server;
let base: string;
let store: InstanceType<StoreModule['McpOAuthStore']>;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-oauth-'));
  process.chdir(tmpDir);
  oauthModule = await import('../src/mcp/oauth/mcpOAuth.js');
  storeModule = await import('../src/auth/McpOAuthStore.js');
  adminModule = await import('../src/admin/adminMiddleware.js');
  mcpAuthModule = await import('../src/mcp/mcpAuthMiddleware.js');
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  delete process.env.ADMIN_EMAILS;
  accounts.clear();
  setAccount(ADMIN, 'admin');
  setAccount(PLAYER, undefined);

  store = new storeModule.McpOAuthStore();
  await store.load();

  const app = express();
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Stands in for express-session: the test names the signed-in email in a header.
  app.use((req, _res, next) => {
    const email = req.header('x-test-session');
    (req as unknown as { session: unknown }).session = email ? { email } : {};
    next();
  });
  app.use(express.json());

  const oauth = oauthModule.createMcpOAuth({ store, accountStore, publicUrl: base, appUrl: 'http://localhost:3000' });
  if (!oauth) throw new Error('OAuth should be enabled on a loopback issuer');
  app.use(oauth.router);

  const adminAuth = adminModule.createAdminAuth({ accountStore, apiTokenStore: { findByToken: () => null } as never, oauthStore: store });
  app.post('/mcp', mcpAuthModule.createMcpAuthMiddleware(adminAuth, oauth.resourceMetadataUrl), (req, res) => {
    res.json({ caller: req.mcpCallerLabel });
  });
});

afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function register(): Promise<string> {
  const res = await fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Test Client', redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: 'none' }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

function authorizeUrl(clientId: string, challenge: string): string {
  const url = new URL(`${base}/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', REDIRECT_URI);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', 'xyz');
  url.searchParams.set('resource', `${base}/mcp`);
  return url.href;
}

async function startConsent(clientId: string, challenge: string, email = ADMIN): Promise<string> {
  const res = await fetch(authorizeUrl(clientId, challenge), { headers: { 'x-test-session': email } });
  expect(res.status).toBe(200);
  const html = await res.text();
  const match = /name="pending" value="([0-9a-f]+)"/.exec(html);
  expect(match).not.toBeNull();
  return match![1];
}

async function consent(pending: string, decision: 'approve' | 'deny', email = ADMIN): Promise<Response> {
  return fetch(`${base}/mcp-oauth/consent`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-test-session': email },
    body: new URLSearchParams({ pending, decision }).toString(),
  });
}

async function token(params: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function callMcp(accessToken?: string): Promise<Response> {
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  });
}

async function fullFlow(): Promise<{ clientId: string; access: string; refresh: string }> {
  const clientId = await register();
  const { verifier, challenge } = pkce();
  const pending = await startConsent(clientId, challenge);
  const res = await consent(pending, 'approve');
  const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
  const { body } = await token({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT_URI });
  return { clientId, access: body.access_token as string, refresh: body.refresh_token as string };
}

describe('MCP OAuth discovery', () => {
  it('challenges an unauthenticated MCP call with the resource metadata URL', async () => {
    const res = await callMcp();
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
  });

  it('serves protected-resource and authorization-server metadata', async () => {
    const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json() as Record<string, unknown>;
    expect(resource.resource).toBe(`${base}/mcp`);
    expect(resource.authorization_servers).toEqual([`${base}/`]);

    const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as Record<string, unknown>;
    expect(as.authorization_endpoint).toBe(`${base}/authorize`);
    expect(as.token_endpoint).toBe(`${base}/token`);
    expect(as.registration_endpoint).toBe(`${base}/register`);
    expect(as.code_challenge_methods_supported).toEqual(['S256']);
  });
});

describe('MCP OAuth authorization', () => {
  it('asks a signed-out visitor to sign in instead of showing consent', async () => {
    const clientId = await register();
    const res = await fetch(authorizeUrl(clientId, pkce().challenge));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Sign in first');
    expect(html).not.toContain('name="pending"');
  });

  it('refuses a signed-in player without an admin role', async () => {
    const clientId = await register();
    const res = await fetch(authorizeUrl(clientId, pkce().challenge), { headers: { 'x-test-session': PLAYER } });
    expect(res.status).toBe(403);
  });

  it('issues tokens after approval that authenticate the MCP endpoint as the admin', async () => {
    const { access, refresh } = await fullFlow();
    expect(access.startsWith(storeModule.OAUTH_ACCESS_TOKEN_PREFIX)).toBe(true);
    expect(refresh.startsWith(storeModule.OAUTH_REFRESH_TOKEN_PREFIX)).toBe(true);

    const res = await callMcp(access);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ caller: 'admin' });

    const onDisk = await fs.readFile(path.join(tmpDir, 'data', 'mcp-oauth.json'), 'utf-8');
    expect(onDisk).not.toContain(access);
    expect(onDisk).not.toContain(refresh);
  });

  it('returns state with the code and accepts a code only once', async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const res = await consent(await startConsent(clientId, challenge), 'approve');
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    expect(location.searchParams.get('state')).toBe('xyz');
    const code = location.searchParams.get('code')!;

    const first = await token({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier });
    expect(first.status).toBe(200);
    const second = await token({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier });
    expect(second.status).toBe(400);
  });

  it('rejects a code exchanged with the wrong PKCE verifier', async () => {
    const clientId = await register();
    const { challenge } = pkce();
    const res = await consent(await startConsent(clientId, challenge), 'approve');
    const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
    const result = await token({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: pkce().verifier });
    expect(result.status).toBe(400);
  });

  it('redirects with access_denied when the admin denies', async () => {
    const clientId = await register();
    const res = await consent(await startConsent(clientId, pkce().challenge), 'deny');
    const location = new URL(res.headers.get('location')!);
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('code')).toBeNull();
  });

  it('refuses consent posted from a different session than the one that saw the page', async () => {
    setAccount('other@example.com', 'admin');
    const clientId = await register();
    const pending = await startConsent(clientId, pkce().challenge);
    const res = await consent(pending, 'approve', 'other@example.com');
    expect(res.status).toBe(403);
    expect(res.headers.get('location')).toBeNull();
  });

  it('rejects a resource other than this MCP endpoint', async () => {
    const clientId = await register();
    const url = new URL(authorizeUrl(clientId, pkce().challenge));
    url.searchParams.set('resource', 'https://elsewhere.example.com/mcp');
    const res = await fetch(url, { redirect: 'manual', headers: { 'x-test-session': ADMIN } });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('invalid_target');
  });
});

describe('MCP OAuth tokens', () => {
  it('rotates on refresh: the new access token works and the old pair stops working', async () => {
    const { clientId, access, refresh } = await fullFlow();
    const refreshed = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refresh });
    expect(refreshed.status).toBe(200);
    const newAccess = refreshed.body.access_token as string;

    expect((await callMcp(newAccess)).status).toBe(200);
    expect((await callMcp(access)).status).toBe(401);
    expect((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refresh })).status).toBe(400);
  });

  it('stops honouring the tokens of an admin who is demoted', async () => {
    const { clientId, access, refresh } = await fullFlow();
    setAccount(ADMIN, undefined);
    expect((await callMcp(access)).status).toBe(403);
    expect((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refresh })).status).toBe(400);
  });

  it('revokes the grant through the revocation endpoint', async () => {
    const { clientId, access } = await fullFlow();
    const res = await fetch(`${base}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, token: access }).toString(),
    });
    expect(res.status).toBe(200);
    const after = await callMcp(access);
    expect(after.status).toBe(401);
    expect(after.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('lets only the owner revoke a grant, and survives a reload from disk', async () => {
    const { access } = await fullFlow();
    const [grant] = store.listForEmail(ADMIN);
    expect(await store.revoke(grant.id, 'other@example.com')).toBe(false);

    const reloaded = new storeModule.McpOAuthStore();
    await reloaded.load();
    expect(reloaded.findByAccessToken(access)?.id).toBe(grant.id);
    expect(await reloaded.revoke(grant.id, ADMIN)).toBe(true);
    expect(reloaded.findByAccessToken(access)).toBeNull();
  });
});

describe('resolveMcpPublicUrl', () => {
  it('prefers MCP_PUBLIC_URL, then APP_URL in production, then the local port', () => {
    expect(oauthModule.resolveMcpPublicUrl({ MCP_PUBLIC_URL: 'https://game.example.com/', APP_URL: 'https://x' })).toBe('https://game.example.com');
    expect(oauthModule.resolveMcpPublicUrl({ NODE_ENV: 'production', APP_URL: 'https://play.example.com' })).toBe('https://play.example.com');
    expect(oauthModule.resolveMcpPublicUrl({ APP_URL: 'http://localhost:3000', PORT: '4000' })).toBe('http://localhost:4000');
  });

  it('disables OAuth rather than crash on a plain-http public origin', () => {
    expect(oauthModule.createMcpOAuth({ store, accountStore, publicUrl: 'http://game.example.com', appUrl: 'x' })).toBeNull();
  });
});
