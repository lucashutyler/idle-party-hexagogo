import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_PATH, httpTransport } from '../src/worlds/linkClient.js';
import { UNSIGNED_CALLS_PER_IP, createLinkRoutes } from '../src/worlds/linkRoutes.js';
import type { Visits } from '../src/worlds/Visits.js';
import type { LinkRequest, WorldLink } from '../src/worlds/WorldLinks.js';

const SECRET = 'x'.repeat(40);
const ID = '11111111-2222-3333-4444-555555555555';
const east: WorldLink = { id: 'east', name: 'Eastwatch', url: 'https://east.test', secret: SECRET };

describe('calls from linked worlds', () => {
  let server: Server;
  let base: string;
  let west: WorldLink;
  const answer = vi.fn();
  const afterwards = vi.fn();

  beforeEach(async () => {
    for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
    answer.mockReset().mockResolvedValue({ state: 'here' });
    afterwards.mockReset();
    const app = express();
    app.use(LINK_PATH, createLinkRoutes(() => ({ answer }) as unknown as Visits, { self: 'west', linkOf: id => (id === 'east' ? east : undefined) }));
    app.use((_req, res) => { afterwards(); res.json({}); });
    server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    west = { id: 'west', name: 'Westmarch', url: base, secret: SECRET };
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise((resolve) => { server.close(resolve); });
  });

  const call = (request: LinkRequest, link = west, sender = 'east') => httpTransport(sender)(link, request);

  it('hands a signed call on and signs the answer', async () => {
    expect(await call({ method: 'POST', path: `/visits/${ID}/recall`, body: { force: true } })).toEqual({ state: 'here' });
    expect(answer).toHaveBeenCalledWith(east, 'POST', `/visits/${ID}/recall`, { force: true });
    expect(await call({ method: 'DELETE', path: `/visits/${ID}` })).toEqual({ state: 'here' });
    expect(answer).toHaveBeenLastCalledWith(east, 'DELETE', `/visits/${ID}`, undefined);
    expect(afterwards).not.toHaveBeenCalled();
  });

  it('reads no call that isn\'t signed with the link\'s secret', async () => {
    expect(await call({ method: 'GET', path: '/status' }, { ...west, secret: 'y'.repeat(40) })).toBeNull();
    expect(await call({ method: 'GET', path: '/status' }, west, 'north')).toBeNull();
    expect(await call({ method: 'GET', path: '/status' }, { ...west, id: 'south' })).toBeNull();
    const bare = await fetch(`${base}${LINK_PATH}/visits/${ID}`, { method: 'PUT', body: '{}' });
    expect([bare.status, await bare.text()]).toEqual([403, '']);
    expect(answer).not.toHaveBeenCalled();
  });

  it('stops answering an address that keeps sending unsigned calls, but not the linked world there', async () => {
    for (let i = 0; i < UNSIGNED_CALLS_PER_IP.limit; i++) await fetch(`${base}${LINK_PATH}/status`);
    expect((await fetch(`${base}${LINK_PATH}/status`)).status).toBe(429);
    expect(await call({ method: 'GET', path: '/status' })).toEqual({ state: 'here' });
  });

  it('gives no answer when there is none, when it fails and when a body is too large', async () => {
    answer.mockResolvedValueOnce(null);
    expect(await call({ method: 'GET', path: '/status' })).toBeNull();
    answer.mockRejectedValueOnce(new Error('disk full'));
    expect(await call({ method: 'GET', path: '/status' })).toBeNull();
    const body = { traveller: 'z'.repeat(700 * 1024) };
    expect(await call({ method: 'PUT', path: `/visits/${ID}`, body }).catch(() => null)).toBeNull();
    expect(answer).toHaveBeenCalledTimes(2);
    expect(await call({ method: 'POST', path: `/visits/${ID}/return`, body })).toEqual({ state: 'here' });
  });

  it('takes a proxy\'s answer for no answer', async () => {
    const proxy = express();
    proxy.use((_req, res) => { res.status(200).json({ state: 'here' }); });
    const listening = await new Promise<Server>((resolve) => { const s = proxy.listen(0, '127.0.0.1', () => resolve(s)); });
    expect(await call({ method: 'GET', path: '/status' }, { ...west, url: `http://127.0.0.1:${(listening.address() as AddressInfo).port}` })).toBeNull();
    await new Promise((resolve) => { listening.close(resolve); });
  });
});
