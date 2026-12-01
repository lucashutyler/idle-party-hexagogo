import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { AdminAuth } from '../admin/adminMiddleware.js';
import { readBearerToken } from '../admin/adminMiddleware.js';

declare global {
  namespace Express {
    interface Request {
      mcpCallerLabel?: string;
    }
  }
}

/**
 * Bearer-token auth for the MCP endpoint, sharing the admin API's token machinery: the presented
 * token is resolved to its owner and the owner's admin role is checked on every request. A token
 * whose owner has lost admin access is inert without ever being deleted.
 *
 * Unlike the admin API, MCP accepts *only* a bearer token (an API token or an OAuth access token) —
 * a browser session is never enough, since anyone signed in as an admin would otherwise reach the
 * content-authoring tools from a cross-site request. With `resourceMetadataUrl`, a 401 carries the
 * RFC 9728 WWW-Authenticate challenge that starts an MCP client's OAuth flow.
 */
export function createMcpAuthMiddleware(adminAuth: AdminAuth, resourceMetadataUrl?: string): RequestHandler {
  const challenge = (error?: string): string => {
    const parts = [
      error ? `error="${error}"` : null,
      resourceMetadataUrl ? `resource_metadata="${resourceMetadataUrl}"` : null,
    ].filter(Boolean);
    return parts.length > 0 ? `Bearer ${parts.join(', ')}` : 'Bearer';
  };

  return (req: Request, res: Response, next: NextFunction) => {
    if (!readBearerToken(req)) {
      res.set('WWW-Authenticate', challenge());
      res.status(401).json({ error: 'Missing bearer token. Sign in with OAuth or generate an API token in the World Manager.' });
      return;
    }

    const result = adminAuth.resolvePrincipal(req);
    if (!result.ok) {
      if (result.status === 401) res.set('WWW-Authenticate', challenge('invalid_token'));
      res.status(result.status).json({ error: result.error });
      return;
    }

    req.mcpCallerLabel = result.principal.label;
    next();
  };
}
