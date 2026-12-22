import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { Router } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import { ADMIN_BODIES, ADMIN_ROUTES_WITHOUT_BODY, AUTH_BODIES } from '../src/validation/bodySchemas.js';
import { bodyParserErrors, catchRejections, checkBody, createBodyChecks, unexpectedErrors } from '../src/validation/checkBody.js';

let server: Server;
let base: string;

async function listen(app: express.Express): Promise<void> {
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const request = async (method: string, path: string, raw: string) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: raw });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  vi.restoreAllMocks();
});

describe('admin bodies', () => {
  const reached = vi.fn();

  beforeEach(async () => {
    reached.mockClear();
    const app = express();
    app.use(express.json());
    app.use(createBodyChecks(ADMIN_BODIES));
    app.use((_req, res) => { reached(); res.json({ ok: true }); });
    await listen(app);
  });

  const isList = (route: string) => route.endsWith('/bulk');
  const urlOf = (route: string) => {
    const [method, path] = route.split(' ');
    return [method, path.replace(/:\w+/g, 'some-id')] as const;
  };

  it.each(Object.keys(ADMIN_BODIES))('%s refuses the wrong kind of body', async (route) => {
    const [method, path] = urlOf(route);
    const wrong = isList(route) ? ['{}', '[null]', '["a"]', '[{"id":5}]'] : ['[]'];
    const poisoned = isList(route) ? ['[{"x":{"__proto__":{"a":1}}}]', '[{"x":1e999}]'] : ['{"x":{"__proto__":{"a":1}}}', '{"x":[1e999]}'];
    for (const raw of [...wrong, ...poisoned]) {
      const res = await request(method, path, raw);
      expect(res.status, raw).toBe(400);
      expect(res.body.error).toEqual(expect.any(String));
    }
    expect(reached).not.toHaveBeenCalled();
  });

  it.each(Object.keys(ADMIN_BODIES))('%s leaves missing and unknown fields to its handler', async (route) => {
    const [method, path] = urlOf(route);
    const raw = isList(route) ? '[{"id":"a","name":null,"newField":{"deep":[1,null]}}]' : '{"newField":{"deep":[1,null]}}';
    expect((await request(method, path, raw)).status).toBe(200);
  });

  it('refuses data nested without end', async () => {
    const raw = `{"x":${'['.repeat(200)}${']'.repeat(200)}}`;
    expect((await request('PUT', '/skills/a', raw)).status).toBe(400);
  });

  it('checks wrong lists inside a definition', async () => {
    expect((await request('PUT', '/dungeons/a', '{"floors":[null]}')).status).toBe(400);
    expect((await request('PUT', '/world/tile', '{"col":"1","row":2}')).status).toBe(400);
    expect(reached).not.toHaveBeenCalled();
  });
});

it('every admin route that changes something is listed', async () => {
  const allow = (_req: unknown, _res: unknown, next: () => void) => next();
  const router = createAdminRoutes({
    playerManager: () => ({}), contentStore: () => ({}), versionStore: () => ({}), staff: {}, deploySchedule: {},
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
  } as unknown as Parameters<typeof createAdminRoutes>[0]) as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
  const routes = router.stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).filter(method => method !== 'get').map(method => `${method.toUpperCase()} ${route.path}`) : []);
  expect(routes.length).toBeGreaterThan(40);
  const listed = new Set([...Object.keys(ADMIN_BODIES), ...ADMIN_ROUTES_WITHOUT_BODY]);
  expect(routes.filter(route => !listed.has(route))).toEqual([]);
  expect([...listed].filter(route => !routes.includes(route))).toEqual([]);
  await listen(express());
});

describe('request errors', () => {
  beforeEach(async () => {
    const app = express();
    app.use(express.json({ limit: '1kb' }));
    app.use(bodyParserErrors);
    const router = catchRejections(Router());
    router.post('/login', checkBody(AUTH_BODIES.login, 'Email is required'), (_req, res) => { res.json({ ok: true }); });
    router.post('/broken', async () => { throw new Error('secret detail'); });
    router.get('/broken', () => { throw new Error('secret detail'); });
    router.use(unexpectedErrors);
    app.use(router);
    await listen(app);
  });

  it('answers in JSON when the body can\'t be read', async () => {
    expect(await request('POST', '/login', '{oops')).toEqual({ status: 400, body: { error: 'The request is not valid JSON.' } });
    expect((await request('POST', '/login', JSON.stringify({ email: 'x'.repeat(2_000) }))).status).toBe(413);
  });

  it('gives the route\'s own wording and doesn\'t reach the handler', async () => {
    for (const raw of ['{}', '{"email":5}', '{"email":null}', JSON.stringify({ email: 'x'.repeat(501) })]) {
      expect(await request('POST', '/login', raw)).toEqual({ status: 400, body: { error: 'Email is required' } });
    }
    expect((await request('POST', '/login', '{"email":"a@b.test","extra":1}')).status).toBe(200);
  });

  it('answers a handler that throws, without the detail', async () => {
    const posted = await request('POST', '/broken', '{}');
    expect(posted.status).toBe(500);
    expect(JSON.stringify(posted.body)).not.toContain('secret');
    expect((await fetch(`${base}/broken`)).status).toBe(500);
  });
});
