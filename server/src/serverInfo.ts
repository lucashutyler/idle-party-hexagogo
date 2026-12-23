import type express from 'express';
import { GAME_VERSION } from '@idle-party-rpg/shared';
import type { ServerInfo } from '@idle-party-rpg/shared';
import { isStaging, serverRole } from './serverRole.js';

export function serverInfo(): ServerInfo {
  return {
    role: serverRole(),
    name: process.env.SERVER_NAME?.trim() ?? '',
    gameVersion: GAME_VERSION,
  };
}

/** Mount before every other route, so search engines are told to stay away on all of them. */
export function mountServerInfo(app: express.Express, { isFull }: { isFull: () => boolean }): void {
  if (isStaging()) {
    app.use((_req, res, next) => {
      res.setHeader('X-Robots-Tag', 'noindex');
      next();
    });
  }
  app.get('/api/server-info', (_req, res) => {
    res.json({ ...serverInfo(), ...(isFull() ? { worldFull: true } : {}) } satisfies ServerInfo);
  });
}

export function logServerRole(): void {
  const asked = process.env.SERVER_ROLE?.trim();
  if (asked && asked !== 'live' && asked !== 'staging') {
    console.warn(`[Startup] SERVER_ROLE "${asked}" is not live or staging — running as live`);
  }
  if (isStaging()) console.log('[Startup] Test server (SERVER_ROLE=staging)');
}
