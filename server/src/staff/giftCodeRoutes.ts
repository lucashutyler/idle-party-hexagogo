import { Router } from 'express';
import type { AccountStore } from '../auth/AccountStore.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { REDEEM_GIFT_CODE_BODY } from '../validation/bodySchemas.js';
import { checkBody } from '../validation/checkBody.js';
import type { GiftCodeService } from './GiftCodeService.js';
import { StaffRefusal } from './StaffPreviews.js';

const WINDOW_MS = 10 * 60_000;
export const TRIES_PER_ACCOUNT = 10;
export const TRIES_PER_IP = 30;

/** POST /api/gift-codes/redeem, for a signed-in player. Every try counts, so codes can't be guessed. */
export function createGiftCodeRoutes(codes: GiftCodeService, accountStore: AccountStore): Router {
  const router = Router();
  const accountTries = new SlidingWindowLimiter(TRIES_PER_ACCOUNT, WINDOW_MS);
  const ipTries = new SlidingWindowLimiter(TRIES_PER_IP, WINDOW_MS);
  setInterval(() => {
    accountTries.prune();
    ipTries.prune();
  }, WINDOW_MS).unref();

  router.post('/redeem', (req, res, next) => {
    const account = req.session?.username ? accountStore.findByUsername(req.session.username) : null;
    if (!account?.username) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    if (account.deactivated) {
      res.status(403).json({ error: 'Account suspended' });
      return;
    }
    if (!accountTries.tryTake(account.email) || !ipTries.tryTake(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'That was a lot of tries. Wait a few minutes, then try again.' });
      return;
    }
    res.locals.username = account.username;
    next();
  }, checkBody(REDEEM_GIFT_CODE_BODY, 'That code isn\'t valid.'), async (req, res) => {
    try {
      res.json(await codes.redeem(res.locals.username, req.body.code));
    } catch (err) {
      if (err instanceof StaffRefusal) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('[Gifts] A gift code could not be redeemed:', err);
      res.status(500).json({ error: 'That didn\'t go through. Try the same code again.' });
    }
  });

  return router;
}
