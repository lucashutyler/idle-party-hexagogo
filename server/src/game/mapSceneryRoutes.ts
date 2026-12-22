import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import type { AssetStore } from './AssetStore.js';
import type { ContentStore } from './ContentStore.js';
import { mapSceneryView } from './MapSceneryView.js';

const REQUESTS_PER_MINUTE = 60;
const MINUTE_MS = 60_000;

export interface MapSceneryRouteOptions {
  requireAuth: RequestHandler;
  /** The game the caller plays or, for staff, is looking at. */
  sessionOf: (req: Request) => { isTileIdUnlocked(tileId: string): boolean } | undefined | null;
  contentStore: () => ContentStore;
  assetStore: AssetStore;
}

/** `GET /:mapId/scenery`: a map the player has not been to answers just like one that doesn't exist. */
export function createMapSceneryRoutes({ requireAuth, sessionOf, contentStore, assetStore }: MapSceneryRouteOptions): Router {
  const router = Router();
  const requests = new SlidingWindowLimiter(REQUESTS_PER_MINUTE, MINUTE_MS);
  setInterval(() => requests.prune(), MINUTE_MS).unref();

  router.get('/:mapId/scenery', requireAuth, (req, res, next) => {
    if (!requests.tryTake(req.session!.username!)) {
      res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
      return;
    }
    const session = sessionOf(req);
    const scenery = session ? mapSceneryView(contentStore(), req.params.mapId, id => session.isTileIdUnlocked(id)) : undefined;
    if (scenery === undefined) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const sheet = scenery?.sheet;
    if (!sheet) {
      res.json({ scenery });
      return;
    }
    const { art } = contentStore().getMapScenery(req.params.mapId)!.sheet!;
    assetStore.stat('map-sheet', art)
      .then(stored => res.json({ scenery: { ...scenery, sheet: { ...sheet, url: stored?.url ?? sheet.url } } }))
      .catch(next);
  });
  return router;
}
