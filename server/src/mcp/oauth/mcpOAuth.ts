import express, { Router } from 'express';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import type { AccountStore } from '../../auth/AccountStore.js';
import type { McpOAuthStore } from '../../auth/McpOAuthStore.js';
import { McpOAuthProvider, OAUTH_CONSENT_PATH } from './McpOAuthProvider.js';

export interface McpOAuthOptions {
  store: McpOAuthStore;
  accountStore: AccountStore;
  /** Public origin the server is reached at; the issuer. */
  publicUrl: string;
  appUrl: string;
}

export interface McpOAuth {
  /** Mount at the app root: serves /.well-known/*, /authorize, /token, /register, /revoke and the consent form. */
  router: Router;
  /** Goes in the WWW-Authenticate header of a 401 from /mcp so clients can discover OAuth. */
  resourceMetadataUrl: string;
  provider: McpOAuthProvider;
}

/**
 * The public origin OAuth endpoints are advertised at. `MCP_PUBLIC_URL` wins; production falls
 * back to `APP_URL` (client and server share one origin there); dev to the server's own port.
 */
export function resolveMcpPublicUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.MCP_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  if (env.NODE_ENV === 'production' && env.APP_URL?.trim()) return env.APP_URL.trim().replace(/\/+$/, '');
  return `http://localhost:${env.PORT ?? 3001}`;
}

/** Returns null (and logs why) when the public URL can't be an OAuth issuer, e.g. plain http off localhost. */
export function createMcpOAuth(opts: McpOAuthOptions): McpOAuth | null {
  try {
    const issuerUrl = new URL(opts.publicUrl);
    const resourceUrl = new URL('/mcp', issuerUrl);
    const provider = new McpOAuthProvider({ store: opts.store, accountStore: opts.accountStore, appUrl: opts.appUrl, resourceUrl });

    const router = Router();
    router.use(mcpAuthRouter({
      provider,
      issuerUrl,
      resourceServerUrl: resourceUrl,
      resourceName: 'Idle Party RPG content authoring',
    }));
    router.post(OAUTH_CONSENT_PATH, express.urlencoded({ extended: false }), (req, res) => provider.handleConsent(req, res));

    return { router, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resourceUrl), provider };
  } catch (err) {
    console.error(`[McpOAuth] OAuth disabled — "${opts.publicUrl}" can't be an issuer (set MCP_PUBLIC_URL to the https origin):`, err);
    return null;
  }
}
