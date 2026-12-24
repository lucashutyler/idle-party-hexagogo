import express, { Router } from 'express';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { SlidingWindowLimiter } from '../RateLimiter.js';
import { MAX_OUTWARD_BYTES } from './AwayTrips.js';
import { MAX_HOMEWARD_BYTES } from './GuestStays.js';
import { checkCall, isBodyOf, signReply } from './linkSigning.js';
import type { SignedCall } from './linkSigning.js';
import type { LinkMethod, WorldLink } from './WorldLinks.js';
import type { Visits } from './Visits.js';

const MINUTE_MS = 60_000;
export const UNSIGNED_CALLS_PER_IP = { limit: 60, windowMs: MINUTE_MS };
/** What surrounds the character in a call's body. */
const ENVELOPE_BYTES = 16 * 1024;

/**
 * Calls from linked worlds. Mount it before anything that reads bodies, sessions or cookies.
 * An answer is always 200 and signed; every other status means "no answer" to the caller. See docs/architecture/worlds.md → Calls.
 */
export function createLinkRoutes(visits: () => Visits, { self, linkOf }: { self: string; linkOf: (worldId: string) => WorldLink | undefined }): Router {
  const router = Router();
  const unsigned = new SlidingWindowLimiter(UNSIGNED_CALLS_PER_IP.limit, UNSIGNED_CALLS_PER_IP.windowMs);
  setInterval(() => unsigned.prune(), 10 * MINUTE_MS).unref();

  const checkSignature: RequestHandler = (req, res, next) => {
    const call = checkCall({ method: req.method, path: req.originalUrl }, req.headers, { self, secretOf: id => linkOf(id)?.secret });
    if (!call) {
      res.status(unsigned.tryTake(req.ip ?? 'unknown') ? 403 : 429).end();
      return;
    }
    res.locals.call = call;
    next();
  };

  const readBody = (limit: number): RequestHandler => express.raw({ type: () => true, limit });
  const small = readBody(MAX_OUTWARD_BYTES + ENVELOPE_BYTES);
  const large = readBody(MAX_HOMEWARD_BYTES + ENVELOPE_BYTES);

  router.use(checkSignature, (req, res, next) => (/\/(return|check-in)$/.test(req.path) ? large : small)(req, res, next), (req, res) => {
    answer(req, res).catch((err: unknown) => {
      console.error(`[Worlds] ${req.method} ${req.path} from ${(res.locals.call as SignedCall).sender} failed:`, err);
      if (!res.headersSent) res.status(503).end();
    });
  });
  router.use(unreadable);
  return router;

  async function answer(req: Request, res: Response): Promise<void> {
    const call = res.locals.call as SignedCall;
    const link = linkOf(call.sender)!;
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!isBodyOf(call, raw)) {
      res.status(403).end();
      return;
    }
    const body: unknown = raw.length > 0 ? JSON.parse(raw.toString('utf-8')) : undefined;
    const result = await visits().answer(link, req.method as LinkMethod, req.path, body);
    if (result === null || result === undefined) {
      res.status(503).end();
      return;
    }
    const text = Buffer.from(JSON.stringify(result));
    res.status(200).set({ ...signReply(call.signature, 200, text, link.secret), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(text);
  }
}

const unreadable: ErrorRequestHandler = (err, req, res, _next) => {
  console.warn(`[Worlds] ${req.method} ${req.path} could not be read:`, err instanceof Error ? err.message : err);
  if (!res.headersSent) res.status(400).end();
};
