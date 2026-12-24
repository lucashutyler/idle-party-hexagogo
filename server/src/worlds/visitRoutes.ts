import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { isGuestName } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { AUTH_BODIES } from '../validation/bodySchemas.js';
import { catchRejections, checkBody } from '../validation/checkBody.js';
import type { Visits } from './Visits.js';

const TEN_MINUTES_MS = 10 * 60_000;
export const PASSES_PER_IP = { limit: 60, windowMs: TEN_MINUTES_MS };
export const AWAY_ACTIONS_PER_PLAYER = { limit: 30, windowMs: TEN_MINUTES_MS };
/** The away screen asks every 5 seconds, in each open tab. */
export const AWAY_LOOKS_PER_PLAYER = { limit: 600, windowMs: TEN_MINUTES_MS };
const GUEST_SESSION_MS = 7 * 24 * 60 * 60_000;

export const PASS_GONE = 'This link ran out.';
const TOO_MANY = 'That was a lot of tries. Wait a few minutes, then try again.';

/** Ends a guest's sign-in once their visit is over. Mount it right after the session middleware. */
export function endStaleVisits(visits: () => Visits | undefined): RequestHandler {
  return (req, _res, next) => {
    const { username, visitId } = req.session;
    if (!username || !isGuestName(username) || visits()?.isGuestOf(username, visitId, { playing: false })) {
      next();
      return;
    }
    req.session.regenerate((err) => {
      if (err) console.error('[Worlds] A finished visit could not be signed out:', err);
      next(err);
    });
  };
}

/** Under /auth: a guest's way in, with the pass from the address. */
export function createVisitSignIn(visits: () => Visits): Router {
  const router = Router();
  const tries = limiter(PASSES_PER_IP);

  router.post('/visit', checkBody(AUTH_BODIES.visit, 'pass is required'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!tries.tryTake(req.ip ?? 'unknown')) {
      res.status(429).json({ error: TOO_MANY });
      return;
    }
    const { passes } = visits().guests;
    const { pass, enter } = req.body as { pass: string; enter: boolean };
    const visit = enter ? passes.take(pass) : passes.peek(pass);
    if (!visit || !visits().isGuestOf(visit.username, visit.visitId, { playing: true })) {
      res.status(410).json({ error: PASS_GONE });
      return;
    }
    const answer = { username: visit.username, ...visits().homeOf(visit.username), worldName: visits().worldName };
    if (!enter) {
      res.json(answer);
      return;
    }
    req.session.regenerate((err) => {
      if (err) {
        fail(res, err);
        return;
      }
      req.session.username = visit.username;
      req.session.visitId = visit.visitId;
      req.session.cookie.maxAge = GUEST_SESSION_MS;
      req.session.save((saveErr) => {
        if (saveErr) fail(res, saveErr);
        else res.json(answer);
      });
    });
  });
  return router;
}

/** Under /api/worlds, for an account whose character is in another world. */
export function createAwayRoutes({ visits, accountStore }: { visits: () => Visits; accountStore: AccountStore }): Router {
  const router = catchRejections(Router());
  const looks = limiter(AWAY_LOOKS_PER_PLAYER);
  const actions = limiter(AWAY_ACTIONS_PER_PLAYER);

  const signedIn = (limit: SlidingWindowLimiter): RequestHandler => (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const account = req.session.email ? accountStore.findByEmail(req.session.email) : null;
    if (!account?.username || account.deactivated) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    if (!limit.tryTake(account.username)) {
      res.status(429).json({ error: TOO_MANY });
      return;
    }
    res.locals.username = account.username;
    next();
  };
  const answerRefusal = (res: Response, refusal: string | null): void => {
    if (refusal === null) res.json({ success: true });
    else res.status(409).json({ error: refusal });
  };
  const nameOf = (res: Response): string => res.locals.username as string;

  router.get('/away', signedIn(looks), (_req, res) => {
    res.json({ away: visits().trips.status(nameOf(res)) });
  });
  router.post('/continue', signedIn(actions), async (_req, res) => {
    const answer = await visits().trips.continueVisit(nameOf(res));
    if ('url' in answer) res.json(answer);
    else res.status(409).json({ error: answer.refusal });
  });
  router.post('/recall', signedIn(actions), checkBody(AUTH_BODIES.recall), async (req: Request, res) => {
    answerRefusal(res, await visits().trips.recall(nameOf(res), { force: req.body?.force === true }));
  });
  router.post('/abandon', signedIn(actions), async (_req, res) => {
    answerRefusal(res, await visits().trips.abandon(nameOf(res)));
  });
  return router;
}

function limiter({ limit, windowMs }: { limit: number; windowMs: number }): SlidingWindowLimiter {
  const made = new SlidingWindowLimiter(limit, windowMs);
  setInterval(() => made.prune(), windowMs).unref();
  return made;
}

function fail(res: Response, err: unknown): void {
  console.error('[Worlds] A guest could not be signed in:', err);
  res.status(500).json({ error: 'Session error' });
}
