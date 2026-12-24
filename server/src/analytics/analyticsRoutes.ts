import { Router } from 'express';
import type { AccountStore } from '../auth/AccountStore.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import type { AnalyticsService } from './AnalyticsService.js';

const MINUTE_MS = 60_000;
const BATCHES_PER_IP = { limit: 600, windowMs: MINUTE_MS };
const NEW_PEOPLE_PER_IP = { limit: 60, windowMs: 10 * MINUTE_MS };
const CRAWLER = /bot|crawl|spider|slurp|preview|headless/i;

/** POST /api/analytics, open to signed-out visitors: the sign-in screen is where many people leave. */
export function createAnalyticsRoutes(analytics: AnalyticsService, accountStore: AccountStore): Router {
  const router = Router();
  const batches = new SlidingWindowLimiter(BATCHES_PER_IP.limit, BATCHES_PER_IP.windowMs);
  const newPeople = new SlidingWindowLimiter(NEW_PEOPLE_PER_IP.limit, NEW_PEOPLE_PER_IP.windowMs);
  setInterval(() => {
    batches.prune();
    newPeople.prune();
  }, 10 * MINUTE_MS).unref();

  router.post('/', (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (!batches.tryTake(ip)) {
      res.status(429).end();
      return;
    }
    // A browser that refuses cookies would count as a new person on every batch.
    const isGuest = !!req.session.username && !req.session.email;
    if (isGuest || res.locals.deviceTokenIsNew || CRAWLER.test(req.headers['user-agent'] ?? '')) {
      res.status(204).end();
      return;
    }
    const { email, username } = req.session;
    const account = email ? accountStore.findByEmail(email) : null;
    const accepted = analytics.recordBatch(req.body, {
      deviceToken: res.locals.deviceToken,
      signedIn: !!email,
      ...(username ? { username } : {}),
      ...(account ? { accountCreatedAt: Date.parse(account.createdAt) } : {}),
      allowNewPerson: () => newPeople.tryTake(ip),
    });
    res.status(accepted ? 204 : 400).end();
  });

  return router;
}
