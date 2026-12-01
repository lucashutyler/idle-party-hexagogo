import { readFile, writeFile, rename, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { randomBytes, randomUUID } from 'crypto';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
import { hashApiToken } from './ApiTokenStore.js';

const DATA_DIR = path.resolve('data');
const MCP_OAUTH_FILE = path.join(DATA_DIR, 'mcp-oauth.json');

export const OAUTH_ACCESS_TOKEN_PREFIX = 'ipoa_';
export const OAUTH_REFRESH_TOKEN_PREFIX = 'ipor_';
export const OAUTH_ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const OAUTH_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Registration is open to anyone (RFC 7591), so the client list is capped. */
export const MAX_OAUTH_CLIENTS = 500;
const FLUSH_INTERVAL_MS = 60 * 1000;

/** One admin's consent to one OAuth client. Refreshing rotates both secrets in place. */
export interface McpOAuthGrant {
  id: string;
  /** Owner's account email, lowercase. Authorization is re-derived from this on every use. */
  email: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  accessTokenHash: string;
  accessExpiresAt: string;
  refreshTokenHash: string;
  refreshExpiresAt: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface McpOAuthTokens {
  grant: McpOAuthGrant;
  accessToken: string;
  refreshToken: string;
}

interface McpOAuthFile {
  clients: OAuthClientInformationFull[];
  grants: McpOAuthGrant[];
}

export function isExpiredAt(iso: string, now: number = Date.now()): boolean {
  const at = Date.parse(iso);
  return Number.isNaN(at) || at <= now;
}

/**
 * Persists OAuth clients (dynamically registered) and the grants admins have approved for them
 * to data/mcp-oauth.json. Secrets are stored only as sha256 hashes. Authorization codes and
 * pending consents are short-lived and live in memory in McpOAuthProvider.
 */
export class McpOAuthStore {
  private clients = new Map<string, OAuthClientInformationFull>();
  private grants = new Map<string, McpOAuthGrant>();
  private byAccessHash = new Map<string, string>();
  private byRefreshHash = new Map<string, string>();
  private dirty = false;
  private flushTimer?: ReturnType<typeof setInterval>;
  private writeQueue: Promise<void> = Promise.resolve();

  async load(): Promise<void> {
    if (!existsSync(MCP_OAUTH_FILE)) {
      this.reset({ clients: [], grants: [] });
      return;
    }
    try {
      const raw = JSON.parse(await readFile(MCP_OAUTH_FILE, 'utf-8')) as Partial<McpOAuthFile>;
      this.reset({
        clients: Array.isArray(raw.clients) ? raw.clients : [],
        grants: Array.isArray(raw.grants) ? raw.grants : [],
      });
      console.log(`[McpOAuthStore] Loaded ${this.clients.size} clients, ${this.grants.size} grants`);
    } catch (err) {
      console.error('[McpOAuthStore] Failed to load:', err);
      this.reset({ clients: [], grants: [] });
    }
  }

  startFlush(): void {
    this.flushTimer = setInterval(() => {
      if (this.dirty) void this.save().catch(err => console.error('[McpOAuthStore] Failed to flush:', err));
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref();
  }

  async stopFlush(): Promise<void> {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (!this.dirty) return;
    try {
      await this.save();
    } catch (err) {
      console.error('[McpOAuthStore] Failed to flush on shutdown:', err);
    }
  }

  getClient(clientId: string): OAuthClientInformationFull | undefined {
    return this.clients.get(clientId);
  }

  async registerClient(client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'> & Partial<OAuthClientInformationFull>): Promise<OAuthClientInformationFull> {
    const full: OAuthClientInformationFull = {
      ...client,
      client_id: client.client_id ?? randomUUID(),
      client_id_issued_at: client.client_id_issued_at ?? Math.floor(Date.now() / 1000),
    };
    this.clients.set(full.client_id, full);
    this.evictExcessClients();
    await this.save();
    return full;
  }

  listForEmail(email: string): McpOAuthGrant[] {
    const key = email.toLowerCase();
    return Array.from(this.grants.values())
      .filter(g => g.email === key)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  findByAccessToken(token: string): McpOAuthGrant | null {
    const id = this.byAccessHash.get(hashApiToken(token.trim()));
    return id ? this.grants.get(id) ?? null : null;
  }

  findByRefreshToken(token: string): McpOAuthGrant | null {
    const id = this.byRefreshHash.get(hashApiToken(token.trim()));
    return id ? this.grants.get(id) ?? null : null;
  }

  async createGrant(email: string, client: OAuthClientInformationFull, scopes: string[]): Promise<McpOAuthTokens> {
    const now = new Date().toISOString();
    const grant: McpOAuthGrant = {
      id: randomUUID(),
      email: email.toLowerCase(),
      clientId: client.client_id,
      clientName: (client.client_name ?? '').trim().slice(0, 80) || 'MCP client',
      scopes,
      accessTokenHash: '',
      accessExpiresAt: now,
      refreshTokenHash: '',
      refreshExpiresAt: now,
      createdAt: now,
      lastUsedAt: null,
    };
    this.grants.set(grant.id, grant);
    const tokens = this.issueTokens(grant);
    this.pruneExpired();
    await this.save();
    console.log(`[McpOAuthStore] "${grant.email}" approved "${grant.clientName}"`);
    return tokens;
  }

  /** Replaces both secrets of a grant; the old access and refresh tokens stop working at once. */
  async rotate(grantId: string): Promise<McpOAuthTokens | null> {
    const grant = this.grants.get(grantId);
    if (!grant) return null;
    const tokens = this.issueTokens(grant);
    this.pruneExpired();
    await this.save();
    return tokens;
  }

  /** Scoped by owner email so one admin can never revoke another's grant by guessing an id. */
  async revoke(id: string, email: string): Promise<boolean> {
    const grant = this.grants.get(id);
    if (!grant || grant.email !== email.toLowerCase()) return false;
    this.removeGrant(grant);
    await this.save();
    console.log(`[McpOAuthStore] "${grant.email}" revoked "${grant.clientName}"`);
    return true;
  }

  /** RFC 7009 revocation: either secret revokes the whole grant, but only for the client that holds it. */
  async revokeByToken(token: string, clientId: string): Promise<void> {
    const grant = this.findByAccessToken(token) ?? this.findByRefreshToken(token);
    if (!grant || grant.clientId !== clientId) return;
    this.removeGrant(grant);
    await this.save();
  }

  markUsed(id: string): void {
    const grant = this.grants.get(id);
    if (!grant) return;
    grant.lastUsedAt = new Date().toISOString();
    this.dirty = true;
  }

  private issueTokens(grant: McpOAuthGrant): McpOAuthTokens {
    this.byAccessHash.delete(grant.accessTokenHash);
    this.byRefreshHash.delete(grant.refreshTokenHash);
    const accessToken = OAUTH_ACCESS_TOKEN_PREFIX + randomBytes(32).toString('hex');
    const refreshToken = OAUTH_REFRESH_TOKEN_PREFIX + randomBytes(32).toString('hex');
    const now = Date.now();
    grant.accessTokenHash = hashApiToken(accessToken);
    grant.accessExpiresAt = new Date(now + OAUTH_ACCESS_TOKEN_TTL_MS).toISOString();
    grant.refreshTokenHash = hashApiToken(refreshToken);
    grant.refreshExpiresAt = new Date(now + OAUTH_REFRESH_TOKEN_TTL_MS).toISOString();
    this.byAccessHash.set(grant.accessTokenHash, grant.id);
    this.byRefreshHash.set(grant.refreshTokenHash, grant.id);
    return { grant, accessToken, refreshToken };
  }

  private removeGrant(grant: McpOAuthGrant): void {
    this.grants.delete(grant.id);
    this.byAccessHash.delete(grant.accessTokenHash);
    this.byRefreshHash.delete(grant.refreshTokenHash);
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const grant of Array.from(this.grants.values())) {
      if (isExpiredAt(grant.refreshExpiresAt, now)) this.removeGrant(grant);
    }
  }

  /** Drops the oldest clients that no grant uses once the cap is passed. */
  private evictExcessClients(): void {
    if (this.clients.size <= MAX_OAUTH_CLIENTS) return;
    const inUse = new Set(Array.from(this.grants.values()).map(g => g.clientId));
    const evictable = Array.from(this.clients.values())
      .filter(c => !inUse.has(c.client_id))
      .sort((a, b) => (a.client_id_issued_at ?? 0) - (b.client_id_issued_at ?? 0));
    for (const client of evictable) {
      if (this.clients.size <= MAX_OAUTH_CLIENTS) break;
      this.clients.delete(client.client_id);
    }
  }

  private reset(data: McpOAuthFile): void {
    this.clients = new Map(data.clients.filter(c => c?.client_id).map(c => [c.client_id, c]));
    this.grants = new Map(data.grants.filter(g => g?.id && g?.accessTokenHash && g?.refreshTokenHash).map(g => [g.id, g]));
    this.byAccessHash = new Map(Array.from(this.grants.values()).map(g => [g.accessTokenHash, g.id]));
    this.byRefreshHash = new Map(Array.from(this.grants.values()).map(g => [g.refreshTokenHash, g.id]));
    this.dirty = false;
  }

  private save(): Promise<void> {
    this.dirty = false;
    this.writeQueue = this.writeQueue.then(() => this.writeNow(), () => this.writeNow());
    return this.writeQueue;
  }

  private async writeNow(): Promise<void> {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = MCP_OAUTH_FILE + '.tmp';
    const data: McpOAuthFile = { clients: Array.from(this.clients.values()), grants: Array.from(this.grants.values()) };
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8');
    await rename(tmp, MCP_OAUTH_FILE);
  }
}
