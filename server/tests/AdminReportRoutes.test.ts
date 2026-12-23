import express from 'express';
import type { RequestHandler } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminRoutes } from '../src/admin/adminRoutes.js';
import { ReportService } from '../src/moderation/ReportService.js';

describe('report routes', () => {
  const lanterns = { info: { id: 'g1', name: 'Lanterns', motd: 'Mean words' } };
  const pm = {
    chatRefusalsOf: (name: string) => (name === 'Oskar' ? { spam: 4, tooFast: 1, lastAt: 9 } : null),
    guilds: { guildOfReport: (g: { id?: string }) => (g.id === 'g1' ? lanterns : undefined), currentText: () => ({ name: 'Lanterns', motd: 'Mean words' }) },
    clearGuildText: vi.fn((_guild: unknown, _field: string, text: string) => text === 'Mean words'),
    guildEvents: { removable: (_guild: unknown, reported?: unknown[]) => reported ?? [] },
    removeGuildEvent: vi.fn((_guild: unknown, id: string) => id === 'e1'),
    banPlayer: vi.fn(async () => {}), sendStaffWarning: vi.fn(), getSessionByUsername: (name: string) => (['Gone', 'Ann', 'Away', 'Banned'].includes(name.split('.')[0]) ? undefined : {}), away: { has: (name: string) => ['Away', 'Banned'].includes(name) } };
  const accountStore = { findByUsername: (name: string) => (name === 'Gone' || name.includes('.') ? undefined : { email: `${name}@x.test`, deactivated: name === 'Banned' }), setDeactivated: vi.fn(async () => {}) };
  let reports: ReportService;
  let server: Server;
  let base: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    reports = new ReportService({ load: async () => [], save: async () => {} });
    const allow: RequestHandler = (_req, _res, next) => next();
    const signIn: RequestHandler = (req, _res, next) => { Object.assign(req, { adminPrincipal: { label: 'boss' } }); next(); };
    const app = express();
    app.use(express.json());
    app.use(createAdminRoutes({
      playerManager: () => pm, accountStore, reports, contentStore: () => ({}), versionStore: () => ({}), assetStore: {},
      adminAuth: { requireAdmin: signIn, requireSuperAdmin: allow, requireSession: allow },
    } as unknown as Parameters<typeof createAdminRoutes>[0]));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
    vi.restoreAllMocks();
  });

  const report = async (target = 'Oskar') => {
    await reports.submit({ reporter: 'Testy', target, reason: 'spam', details: '', history: [] });
    return reports.list().at(-1)!.id;
  };
  const resolve = async (id: string, body: object) =>
    (await fetch(`${base}/reports/${id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;

  it('clears the reported guild\'s text only while it still says what staff saw', async () => {
    const about = async (guild?: { id: string; name: string }) => {
      await reports.submit({ reporter: 'Testy', target: guild?.id ?? 'Nobody', reason: 'spam', details: '', history: [], guild });
      return reports.list().at(-1)!.id;
    };
    const clear = async (id: string, body: object) =>
      (await fetch(`${base}/reports/${id}/clear-guild-text`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
    const id = await about({ id: 'g1', name: 'Lanterns' });
    const gone = await about({ id: 'g9', name: 'Ravens' });
    const listed = await (await fetch(`${base}/reports`)).json() as { guildsNow: Record<string, unknown> };
    expect(listed.guildsNow).toEqual({ [id]: { name: 'Lanterns', motd: 'Mean words' } });
    expect(await clear(id, { field: 'name', text: 'Lanterns' })).toBe(400);
    expect(await clear(id, { field: 'motd' })).toBe(400);
    expect(await clear(gone, { field: 'motd', text: 'Mean words' })).toBe(404);
    expect(await clear(await about(), { field: 'motd', text: 'Mean words' })).toBe(404);
    expect(pm.clearGuildText).not.toHaveBeenCalled();
    expect(await clear(id, { field: 'motd', text: 'Older words' })).toBe(409);
    expect(await clear(id, { field: 'motd', text: 'Mean words' })).toBe(200);
  });

  it('lists the reported guild\'s events and removes one', async () => {
    const about = async (id: string) => {
      await reports.submit({ reporter: 'Testy', target: id, reason: 'spam', details: '', history: [], guild: { id, name: id, events: [{ id: 'e1', title: 'Mean words' }] } });
      return reports.list().at(-1)!.id;
    };
    const remove = async (id: string, body: object) =>
      (await fetch(`${base}/reports/${id}/remove-guild-event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
    const id = await about('g1');
    const gone = await about('g9');
    const listed = await (await fetch(`${base}/reports`)).json() as { guildsNow: Record<string, unknown> };
    expect(listed.guildsNow[id]).toMatchObject({ events: [{ id: 'e1', title: 'Mean words' }] });
    expect(await remove(id, {})).toBe(400);
    expect(await remove(gone, { eventId: 'e1' })).toBe(404);
    expect(pm.removeGuildEvent).not.toHaveBeenCalled();
    expect(await remove(id, { eventId: 'e2' })).toBe(404);
    expect(await remove(id, { eventId: 'e1' })).toBe(200);
    expect(pm.removeGuildEvent).toHaveBeenLastCalledWith(lanterns, 'e1', [{ id: 'e1', title: 'Mean words' }]);
  });

  it('shows staff how much of an open report\'s target\'s chat was refused', async () => {
    const id = await report();
    await report('Mira');
    const listed = async () => (await (await fetch(`${base}/reports`)).json() as { chatRefusals: Record<string, unknown> }).chatRefusals;
    expect(await listed()).toEqual({ [id]: { spam: 4, tooFast: 1, lastAt: 9 } });
    await resolve(id, { outcome: 'dismissed' });
    expect(await listed()).toEqual({});
  });

  it('sends a warning, once', async () => {
    const id = await report();
    expect(await resolve(id, { outcome: 'warned', note: '  ' })).toBe(400);
    expect(await resolve(id, { outcome: 'warned', note: ' Stop it ' })).toBe(200);
    expect(await resolve(id, { outcome: 'warned', note: 'Again' })).toBe(404);
    expect(pm.sendStaffWarning.mock.calls).toEqual([['Oskar', 'Stop it']]);
    expect(reports.list()[0].resolution).toMatchObject({ outcome: 'warned', by: 'boss' });
    expect(pm.banPlayer).not.toHaveBeenCalled();
  });

  it('warns a player who is in another world, but not a suspended one', async () => {
    expect(await resolve(await report('Away'), { outcome: 'warned', note: 'Stop it' })).toBe(200);
    expect(pm.sendStaffWarning.mock.calls).toEqual([['Away', 'Stop it']]);
    expect(await resolve(await report('Banned'), { outcome: 'warned', note: 'Stop it' })).toBe(409);
  });

  it('says what to do about a guest, who has no account to suspend', async () => {
    const id = await report('Ann.east');
    const decide = async (body: object) => {
      const res = await fetch(`${base}/reports/${id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, error: (await res.json() as { error: string }).error };
    };
    expect(await decide({ outcome: 'suspended' })).toEqual({ status: 409, error: expect.stringMatching(/Send them home and refuse them/) });
    expect(await decide({ outcome: 'warned', note: 'x' })).toEqual({ status: 409, error: expect.stringMatching(/aren't visiting any more/) });
    expect(reports.openCount).toBe(1);
  });

  it('suspends the account, and only when asked to', async () => {
    expect(await resolve(await report('Mira'), { outcome: 'dismissed', note: 'fine' })).toBe(200);
    expect(accountStore.setDeactivated).not.toHaveBeenCalled();
    expect(await resolve(await report(), { outcome: 'suspended' })).toBe(200);
    expect(accountStore.setDeactivated).toHaveBeenCalledWith('Oskar@x.test', true);
    expect(pm.banPlayer).toHaveBeenCalledWith('Oskar');
  });

  it('says so and warns nobody when the decision can\'t be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await report();
    vi.spyOn(reports, 'resolve').mockRejectedValueOnce(new Error('disk full'));
    expect(await resolve(id, { outcome: 'warned', note: 'x' })).toBe(500);
    expect(pm.sendStaffWarning).not.toHaveBeenCalled();
    accountStore.setDeactivated.mockRejectedValueOnce(new Error('disk full'));
    expect(await resolve(id, { outcome: 'suspended' })).toBe(500);
    expect(reports.openCount).toBe(1);
    expect(await resolve(id, { outcome: 'suspended' })).toBe(200);
  });

  it('leaves the report open when it can\'t act', async () => {
    const id = await report('Gone');
    expect(await resolve(id, { outcome: 'warned', note: 'x' })).toBe(409);
    expect(await resolve(id, { outcome: 'suspended' })).toBe(404);
    expect(await resolve(id, { outcome: 'banned' })).toBe(400);
    expect(await resolve(id, { outcome: 'dismissed', note: 'x'.repeat(501) })).toBe(400);
    expect(reports.openCount).toBe(1);
  });
});
