import express, { Router } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerWorldRoutes } from '../src/admin/worldRoutes.js';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { createAwayRoutes } from '../src/worlds/visitRoutes.js';
import { START, TwoWorlds } from './visitFixture.js';
import type { VisitWorld } from './visitFixture.js';

const MINUTE = 60_000;
const GUEST = 'Ada.east';

let two: TwoWorlds;
let server: Server;
let base: string;
let signedInAs: string | undefined;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  two = await new TwoWorlds().start();
  expect(await two.east.visits.trips.leave('Ada', 'west')).toBeNull();
  await two.settle();

  signedInAs = 'Ada';
  const staff = ({ visits, pm }: VisitWorld): Router => {
    const router = Router();
    registerWorldRoutes(router, { visits: () => visits, playerManager: () => pm });
    return router;
  };
  const accountStore = { findByEmail: (email: string) => ({ email, username: email, deactivated: two.east.suspended.has(email) }) } as unknown as AccountStore;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { session: { email: signedInAs, username: signedInAs } }); next(); });
  app.use('/east', staff(two.east));
  app.use('/west', staff(two.west));
  app.use('/api/worlds', createAwayRoutes({ visits: () => two.east.visits, accountStore }));
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function call(path: string, body?: object): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

/** Home ticks on while the other world is down. */
async function silence(minutes: number): Promise<void> {
  two.west.isDown = true;
  for (let i = 0; i < minutes; i++) {
    two.pass(MINUTE);
    await two.east.visits.tick();
    await two.settle();
  }
}

describe('the staff routes for guests', () => {
  it('send a guest home, and tell staff in their own words why not', async () => {
    two.west.losesCall = () => 'there';
    expect(await call('/west/worlds/guests/send-home', { name: GUEST })).toEqual({ status: 409, body: { error: 'Eastwatch isn\'t answering, so Ada.east is still here.' } });
    expect(two.west.visits.records.refused).toEqual([]);
    two.west.losesCall = () => undefined;
    expect(await call('/west/worlds/guests/send-home', { name: GUEST })).toEqual({ status: 200, body: { success: true } });
    await two.settle();
    expect(two.copies()).toEqual(['east']);
    expect(await call('/west/worlds/guests/send-home', { name: GUEST })).toEqual({ status: 409, body: { error: 'Ada.east isn\'t a guest here.' } });
  });

  it('refuse a guest for good, in any spelling, and say when they are still here', async () => {
    two.west.losesCall = () => 'there';
    const { status, body } = await call('/west/worlds/guests/send-home', { name: 'ada.EAST', refuse: true });
    expect({ status, success: body.success }).toEqual({ status: 200, success: true });
    expect(body.note).toMatch(/still here\. They are refused from now on/);
    expect((await call('/west/worlds')).body).toMatchObject({ refused: [GUEST], guests: [{ name: GUEST, state: 'here' }] });
    expect(await call('/west/worlds/guests/allow', { name: 'ADA.east' })).toMatchObject({ status: 200 });
    expect(two.west.visits.records.refused).toEqual([]);
  });

  it('refuse no name that can\'t be a guest\'s', async () => {
    for (const body of [{}, { name: 7 }, { name: '' }]) expect((await call('/west/worlds/guests/send-home', body)).status).toBe(400);
    expect((await call('/west/worlds/guests/send-home', { name: 'Cy', refuse: true })).status).toBe(409);
    expect(two.west.visits.records.refused).toEqual([]);
  });
});

describe('the staff routes for players away', () => {
  it('say so when the player isn\'t in another world', async () => {
    for (const path of ['/east/worlds/away/end', '/east/worlds/away/call-back']) {
      expect(await call(path, { name: 'Nobody' })).toEqual({ status: 409, body: { error: 'Nobody isn\'t in another world.' } });
    }
  });

  it('call a player back', async () => {
    expect((await call('/east/worlds/away/call-back', { name: 'Ada' })).status).toBe(200);
    await two.settle();
    expect(two.copies()).toEqual(['east']);
  });

  it('end a visit only once the other world is silent for long enough', async () => {
    expect((await call('/east/worlds/away/end', { name: 'Ada' })).body.error).toMatch(/may still answer/);
    await silence(12);
    expect((await call('/east/worlds')).body).toMatchObject({ away: [{ name: 'Ada', state: 'away', canEnd: true }] });
    expect(await call('/east/worlds/away/end', { name: 'Ada' })).toEqual({ status: 200, body: { success: true } });
    expect(two.east.gems('Ada')).toBe(START.gems);
  });
});

describe('the away routes for the player', () => {
  it('are only for a signed-in account that isn\'t suspended', async () => {
    signedInAs = undefined;
    for (const path of ['recall', 'abandon', 'continue']) expect((await call(`/api/worlds/${path}`, {})).status).toBe(401);
    signedInAs = 'Ada';
    two.east.suspended.add('Ada');
    expect((await call('/api/worlds/recall', {})).status).toBe(401);
    expect(two.copies()).toEqual(['west']);
  });

  it('bring the player back, out of a dungeon only when they insist', async () => {
    vi.spyOn(two.west.pm, 'isInDungeon').mockReturnValue(true);
    expect(await call('/api/worlds/recall', {})).toMatchObject({ status: 409, body: { error: expect.stringMatching(/in a dungeon in Westmarch/) } });
    await two.settle();
    expect(two.copies()).toEqual(['west']);
    expect((await call('/api/worlds/recall', { force: true })).status).toBe(200);
    await two.settle();
    expect(two.copies()).toEqual(['east']);
    expect((await call('/api/worlds/recall', {})).status).toBe(409);
  });

  it('let go of a silent world, after ten minutes', async () => {
    expect((await call('/api/worlds/abandon', {})).status).toBe(409);
    await silence(12);
    expect((await call('/api/worlds/away')).body).toMatchObject({ away: { canAbandon: true } });
    expect((await call('/api/worlds/abandon', {})).status).toBe(200);
    expect(two.east.pm.getSessionByUsername('Ada')).toBeDefined();
    expect((await call('/api/worlds/away')).body).toEqual({ away: null });
  });
});
