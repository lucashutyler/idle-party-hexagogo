import { randomBytes } from 'crypto';
import type { Request, Response } from 'express';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { InvalidGrantError, InvalidTargetError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { AccountStore } from '../../auth/AccountStore.js';
import { resolveAdminRole } from '../../auth/AdminRoles.js';
import type { McpOAuthStore, McpOAuthTokens } from '../../auth/McpOAuthStore.js';
import { isExpiredAt, OAUTH_ACCESS_TOKEN_TTL_MS } from '../../auth/McpOAuthStore.js';
import { renderConsentPage, renderMessagePage, renderSignInPage } from './consentPages.js';

export const OAUTH_CONSENT_PATH = '/mcp-oauth/consent';
export const PENDING_CONSENT_TTL_MS = 10 * 60 * 1000;
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING = 1000;

interface PendingAuthorization {
  clientId: string;
  params: AuthorizationParams;
  email: string;
  expiresAt: number;
}

export interface McpOAuthProviderOptions {
  store: McpOAuthStore;
  accountStore: AccountStore;
  /** Where an admin signs in to the game. */
  appUrl: string;
  /** The MCP endpoint's public URL; a `resource` parameter must name it. */
  resourceUrl: URL;
}

/**
 * OAuth 2.1 authorization server for the MCP endpoint. Identity comes from the game's own
 * browser session: an admin signed in to the game approves the client on a consent page.
 * See docs/architecture/mcp.md → OAuth.
 */
export class McpOAuthProvider implements OAuthServerProvider {
  private readonly pending = new Map<string, PendingAuthorization>();
  private readonly codes = new Map<string, PendingAuthorization>();
  private readonly opts: McpOAuthProviderOptions;

  constructor(opts: McpOAuthProviderOptions) {
    this.opts = opts;
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    const store = this.opts.store;
    return {
      getClient: (clientId: string) => store.getClient(clientId),
      registerClient: client => store.registerClient(client),
    };
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    this.checkResource(params.resource);
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');

    const email = sessionEmail(res.req);
    if (!email) {
      res.status(200).type('html').send(renderSignInPage(this.opts.appUrl));
      return;
    }
    if (!resolveAdminRole(email, this.opts.accountStore)) {
      res.status(403).type('html').send(renderMessagePage('Admins only', 'The content-authoring tools are only available to admin accounts.'));
      return;
    }

    const pendingId = this.remember(this.pending, { clientId: client.client_id, params, email, expiresAt: Date.now() + PENDING_CONSENT_TTL_MS });
    res.status(200).type('html').send(renderConsentPage({
      pendingId,
      clientName: client.client_name?.trim() || 'An MCP client',
      redirectUri: params.redirectUri,
      accountLabel: this.opts.accountStore.findByEmail(email)?.username ?? email,
      consentPath: OAUTH_CONSENT_PATH,
    }));
  }

  /** POST target of the consent form. */
  handleConsent(req: Request, res: Response): void {
    res.setHeader('Cache-Control', 'no-store');
    const pendingId = typeof req.body?.pending === 'string' ? req.body.pending : '';
    const pending = this.take(this.pending, pendingId);
    if (!pending) {
      res.status(400).type('html').send(renderMessagePage('Request expired', 'This sign-in request has expired. Start connecting from your MCP client again.'));
      return;
    }

    const email = sessionEmail(req);
    if (email !== pending.email || !resolveAdminRole(email, this.opts.accountStore)) {
      res.status(403).type('html').send(renderMessagePage('Not allowed', 'Sign in with the admin account that started this request, then start again from your MCP client.'));
      return;
    }

    const redirect = new URL(pending.params.redirectUri);
    if (pending.params.state !== undefined) redirect.searchParams.set('state', pending.params.state);
    if (req.body?.decision !== 'approve') {
      redirect.searchParams.set('error', 'access_denied');
      redirect.searchParams.set('error_description', 'The admin denied the request.');
      res.redirect(302, redirect.href);
      return;
    }

    const code = this.remember(this.codes, { ...pending, expiresAt: Date.now() + AUTHORIZATION_CODE_TTL_MS });
    redirect.searchParams.set('code', code);
    res.redirect(302, redirect.href);
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const entry = this.codes.get(authorizationCode);
    if (!entry || entry.clientId !== client.client_id || entry.expiresAt <= Date.now()) {
      throw new InvalidGrantError('Invalid authorization code');
    }
    return entry.params.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const entry = this.take(this.codes, authorizationCode);
    if (!entry || entry.clientId !== client.client_id) throw new InvalidGrantError('Invalid authorization code');
    if (redirectUri !== undefined && redirectUri !== entry.params.redirectUri) throw new InvalidGrantError('redirect_uri does not match');
    this.checkResource(resource);
    if (!resolveAdminRole(entry.email, this.opts.accountStore)) throw new InvalidGrantError('Account is not an admin');

    return toOAuthTokens(await this.opts.store.createGrant(entry.email, client, entry.params.scopes ?? []));
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, _scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const grant = this.opts.store.findByRefreshToken(refreshToken);
    if (!grant || grant.clientId !== client.client_id || isExpiredAt(grant.refreshExpiresAt)) {
      throw new InvalidGrantError('Invalid refresh token');
    }
    this.checkResource(resource);
    if (!resolveAdminRole(grant.email, this.opts.accountStore)) throw new InvalidGrantError('Account is not an admin');

    const tokens = await this.opts.store.rotate(grant.id);
    if (!tokens) throw new InvalidGrantError('Invalid refresh token');
    return toOAuthTokens(tokens);
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const grant = this.opts.store.findByAccessToken(token);
    if (!grant || isExpiredAt(grant.accessExpiresAt)) throw new InvalidTokenError('Invalid or expired access token');
    return {
      token,
      clientId: grant.clientId,
      scopes: grant.scopes,
      expiresAt: Math.floor(Date.parse(grant.accessExpiresAt) / 1000),
      resource: this.opts.resourceUrl,
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    await this.opts.store.revokeByToken(request.token, client.client_id);
  }

  private checkResource(resource: URL | undefined): void {
    if (resource && !sameResource(resource, this.opts.resourceUrl)) {
      throw new InvalidTargetError(`Unknown resource. This server issues tokens for ${this.opts.resourceUrl.href}`);
    }
  }

  private remember(map: Map<string, PendingAuthorization>, entry: PendingAuthorization): string {
    const now = Date.now();
    for (const [key, value] of map) {
      if (value.expiresAt <= now) map.delete(key);
    }
    while (map.size >= MAX_PENDING) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
    const id = randomBytes(32).toString('hex');
    map.set(id, entry);
    return id;
  }

  /** Single use: an entry is gone once read, expired or not. */
  private take(map: Map<string, PendingAuthorization>, id: string): PendingAuthorization | null {
    const entry = map.get(id);
    if (!entry) return null;
    map.delete(id);
    return entry.expiresAt > Date.now() ? entry : null;
  }
}

function sessionEmail(req: Request): string | null {
  const email = req.session?.email;
  return email ? email.toLowerCase() : null;
}

function sameResource(a: URL, b: URL): boolean {
  const strip = (u: URL) => `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  return strip(a) === strip(b);
}

function toOAuthTokens({ grant, accessToken, refreshToken }: McpOAuthTokens): OAuthTokens {
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: Math.floor(OAUTH_ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    ...(grant.scopes.length > 0 ? { scope: grant.scopes.join(' ') } : {}),
  };
}
