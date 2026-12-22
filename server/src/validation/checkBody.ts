import { Router } from 'express';
import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import type { z } from 'zod';
import { RefusalLog } from '../RefusalLog.js';
import { describeIssue } from '../ws/clientMessageSchemas.js';

const MAX_DEPTH = 60;
const refusals = new RefusalLog('REST malformed');

/** Refuses a request whose body doesn't fit, before its handler runs. `message` replaces the detail in the answer. */
export function checkBody(schema: z.ZodType, message?: string): RequestHandler {
  return (req, res, next) => {
    const problem = bodyProblem(schema, req.body);
    if (!problem) {
      next();
      return;
    }
    refusals.note(senderOf(req), `${req.method} ${req.baseUrl}${req.path}: ${problem}`);
    res.status(400).json({ error: message ?? problem });
  };
}

function bodyProblem(schema: z.ZodType, body: unknown): string | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) return describeIssue(parsed.error);
  return valueProblem(body, 0);
}

/** What no body may hold, however deep: JSON reads 1e999 as Infinity, and a `__proto__` key can end up on a real object. */
function valueProblem(value: unknown, depth: number): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : 'A number is too large.';
  if (typeof value !== 'object' || value === null) return null;
  if (depth >= MAX_DEPTH) return 'The data is nested too deeply.';
  for (const key of Object.keys(value)) {
    if (key === '__proto__') return '"__proto__" is not allowed as a name.';
    const problem = valueProblem((value as Record<string, unknown>)[key], depth + 1);
    if (problem) return problem;
  }
  return null;
}

function senderOf(req: Request): string {
  return req.adminPrincipal?.label ?? req.session?.username ?? req.ip ?? 'unknown';
}

/** Body checks for a whole router, keyed `METHOD /path`. Mount it before the routes it guards. */
export function createBodyChecks(schemas: Readonly<Record<string, z.ZodType>>): Router {
  const router = Router();
  for (const [route, schema] of Object.entries(schemas)) {
    const [method, path] = route.split(' ');
    router[method.toLowerCase() as 'post' | 'put' | 'delete'](path, checkBody(schema));
  }
  return router;
}

/** Express 4 leaves a rejected async handler unhandled, which ends the process. This sends it to the error handler instead. */
export function catchRejections(router: Router): Router {
  for (const verb of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const register = router[verb].bind(router) as (path: string, ...handlers: RequestHandler[]) => Router;
    const wrapped = (path: string, ...handlers: RequestHandler[]) => register(path, ...handlers.map(forwardRejection));
    (router as unknown as Record<string, unknown>)[verb] = wrapped;
  }
  return router;
}

function forwardRejection(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    const result: unknown = handler(req, res, next);
    if (result instanceof Promise) result.catch(next);
  };
}

export const unexpectedErrors: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  console.error(`[REST] ${req.method} ${req.baseUrl}${req.path} failed:`, err);
  res.status(500).json({ error: 'That didn\'t work. The details are in the server log.' });
};

/** Mount right after `express.json()`. */
export const bodyParserErrors: ErrorRequestHandler = (err, req, res, next) => {
  const { type } = err as { type?: unknown };
  if (type !== 'entity.parse.failed' && type !== 'entity.too.large') {
    next(err);
    return;
  }
  refusals.note(senderOf(req), `${req.method} ${req.path}: ${type}`);
  if (type === 'entity.too.large') res.status(413).json({ error: 'That is too much data for one request.' });
  else res.status(400).json({ error: 'The request is not valid JSON.' });
};
