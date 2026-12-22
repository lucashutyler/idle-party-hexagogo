import { randomBytes } from 'crypto';
import type { Request, RequestHandler, Response } from 'express';
import type { SessionData } from 'express-session';
import type { JsonSessionStore } from './JsonSessionStore.js';

const DAY_MS = 24 * 60 * 60_000;
export const SESSION_ID_LIFETIME_MS = 7 * DAY_MS;
/** How long a replaced id still works once the browser has sent the new one. */
export const REPLACED_ID_GRACE_MS = 7 * DAY_MS;

const ROTATING_PATH = /^\/(auth|api)(\/|$)/;

/**
 * Gives each signed-in session a new id every week. Mount it right after the session middleware.
 * See docs/architecture/auth.md → Session rotation.
 */
export function rotateSessions(store: JsonSessionStore, now: () => number = () => Date.now()): RequestHandler {
  const step = async (req: Request): Promise<void> => {
    const { session } = req;
    if (!session?.email) return;

    if (session.currentId) {
      switchTo(req, session.currentId, plainCopy(session));
      return;
    }
    if (session.rotatedFrom) {
      await store.retire(session.rotatedFrom, REPLACED_ID_GRACE_MS);
      delete session.rotatedFrom;
    }
    if (!ROTATING_PATH.test(req.path)) return;
    if (session.sidIssuedAt === undefined) {
      session.sidIssuedAt = now();
      return;
    }
    if (now() - session.sidIssuedAt < SESSION_ID_LIFETIME_MS) return;

    const oldId = req.sessionID;
    const newId = randomBytes(24).toString('base64url');
    const data: SessionData = { ...plainCopy(session), sidIssuedAt: now(), rotatedFrom: oldId };
    const currentId = await store.rotate(oldId, newId, data);
    if (currentId) switchTo(req, currentId, data);
  };

  return (req, res, next) => {
    keepNewerCookie(req, res);
    step(req)
      .catch(err => console.error('[Auth] A session id could not be replaced; the old one stays:', err))
      .then(() => next(), next);
  };

  /** A slow request that began under an id replaced since must not put that id back in the browser. */
  function keepNewerCookie(req: Request, res: Response): void {
    const writeHead = res.writeHead;
    res.writeHead = function (this: Response, ...args: unknown[]) {
      // express-session neither sends a cookie nor saves without an id.
      if (req.sessionID && store.hasEnded(req.sessionID)) (req as { sessionID?: string }).sessionID = undefined;
      return Reflect.apply(writeHead, this, args) as Response;
    } as typeof res.writeHead;
  }

  function switchTo(req: Request, id: string, data: SessionData): void {
    const { currentId: _currentId, ...stored } = data;
    req.sessionID = id;
    // Sets req.session. express-session then saves it and sends the new cookie, because the id changed.
    store.createSession(req, stored as Parameters<typeof store.createSession>[1]);
  }
}

function plainCopy(session: SessionData): SessionData {
  return JSON.parse(JSON.stringify(session)) as SessionData;
}
