import express from 'express';
import type { RequestHandler } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';

let server: Server;

async function routes(extra: object): Promise<(path: string, body?: object) => Promise<number>> {
  const pass: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, versionStore: () => ({}), assetStore: {},
    contentStore: () => ({ getQuest: (id: string) => (id === 'q1' ? { id } : undefined) }),
    adminAuth: { requireAdmin: pass, requireSuperAdmin: pass, requireSession: pass },
    ...extra,
  } as unknown as Parameters<typeof createAdminRoutes>[0]));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (path, body) => (await fetch(`${base}${path}`, body && { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
}

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  vi.restoreAllMocks();
});

describe('analytics routes', () => {
  it('passes a known filter on and refuses an unknown one', async () => {
    const analytics = { report: vi.fn(async () => ({})) };
    const call = await routes({ analytics });
    expect(await call('/analytics?days=7&class=Mage&guild=no&invited=yes')).toBe(200);
    expect(analytics.report).toHaveBeenCalledWith(7, false, { className: 'Mage', guilded: false, invited: true });
    expect(await call('/analytics?class=Ninja')).toBe(400);
    expect(analytics.report).toHaveBeenCalledTimes(1);
  });

  it('serves game totals for a known range only', async () => {
    const outcomes = { report: vi.fn(async () => ({})) };
    const call = await routes({ outcomes });
    expect(await call('/analytics/outcomes')).toBe(200);
    expect(outcomes.report).toHaveBeenCalledWith(30);
    expect(await call('/analytics/outcomes?days=8')).toBe(400);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    outcomes.report.mockRejectedValue(new Error('disk'));
    expect(await call('/analytics/outcomes?days=7')).toBe(500);
  });

  it('says so when totals are not recorded', async () => {
    expect(await (await routes({}))('/analytics/outcomes')).toBe(503);
  });

  it('takes a live quest or none as the end of the tutorial', async () => {
    const analytics = { setTutorialQuest: vi.fn(() => true) };
    const call = await routes({ analytics });
    expect(await call('/analytics/tutorial-quest', {})).toBe(400);
    expect(await call('/analytics/tutorial-quest', { questId: 5 })).toBe(400);
    expect(await call('/analytics/tutorial-quest', { questId: 'gone' })).toBe(404);
    expect(analytics.setTutorialQuest).not.toHaveBeenCalled();
    expect(await call('/analytics/tutorial-quest', { questId: 'q1' })).toBe(200);
    expect(await call('/analytics/tutorial-quest', { questId: null })).toBe(200);
    expect(analytics.setTutorialQuest.mock.calls).toEqual([['q1'], [null]]);
    analytics.setTutorialQuest.mockReturnValue(false);
    expect(await call('/analytics/tutorial-quest', { questId: 'q1' })).toBe(503);
  });
});
