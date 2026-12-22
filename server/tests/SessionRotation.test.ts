import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import session from 'express-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonSessionStore } from '../src/auth/JsonSessionStore.js';
import { SessionWatch } from '../src/auth/SessionWatch.js';
import type { WatchedSocket } from '../src/auth/SessionWatch.js';
import { REPLACED_ID_GRACE_MS, SESSION_ID_LIFETIME_MS, rotateSessions } from '../src/auth/sessionRotation.js';
import { sessionSecrets } from '../src/auth/sessionSecrets.js';

const MONTH_MS = 30 * 24 * 60 * 60_000;
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

let dir: string;
let store: JsonSessionStore;
let server: Server | undefined;
let base: string;
let clockAhead: number;
let finishSlow: () => void;

async function start(secret: string | string[] = 'one'): Promise<void> {
  if (server) await new Promise(resolve => server!.close(resolve));
  const app = express();
  app.use(session({ store, secret, resave: false, saveUninitialized: false, rolling: true, cookie: { maxAge: MONTH_MS } }));
  app.use(rotateSessions(store, () => Date.now() + clockAhead));
  app.post('/auth/login', (req, res) => {
    req.session.regenerate(() => {
      req.session.email = 'mira@x.test';
      req.session.username = 'mira';
      req.session.save(() => res.json({}));
    });
  });
  app.post('/auth/logout', (req, res) => { req.session.destroy(() => res.json({})); });
  app.get(['/auth/session', '/picture.png'], (req, res) => { res.json({ username: req.session.username ?? null }); });
  app.get('/slow.png', (_req, res) => { finishSlow = () => res.json({}); });
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

interface Answer {
  username: string | null;
  cookie: string | null;
}

async function call(path: string, cookie = '', method = 'GET'): Promise<Answer> {
  const res = await fetch(base + path, { method, headers: cookie ? { cookie } : {} });
  const { username } = await res.json() as { username?: string };
  await settle();
  return { username: username ?? null, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null };
}

const idOf = (cookie: string) => decodeURIComponent(cookie.split('=')[1]).slice(2).split('.')[0];
const signIn = async () => (await call('/auth/login', '', 'POST')).cookie!;
const stored = (id: string) => JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as Record<string, unknown> & { cookie: { expires: string } };
const change = (id: string, fields: object) => writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...stored(id), ...fields }));

/** Signed in, and a week later. */
async function dueSession(): Promise<string> {
  const cookie = await signIn();
  await call('/auth/session', cookie);
  clockAhead = SESSION_ID_LIFETIME_MS + 1;
  return cookie;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sessions-'));
  store = new JsonSessionStore(dir);
  clockAhead = 0;
  await start();
});

afterEach(async () => {
  await new Promise(resolve => server!.close(resolve));
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('session secrets', () => {
  it('reads today\'s setting exactly as before', () => {
    expect(sessionSecrets({})).toBe('dev-secret');
    expect(sessionSecrets({ SESSION_SECRET: 'a, b ' })).toBe('a, b ');
    expect(sessionSecrets({ SESSION_SECRET: 'a', SESSION_SECRET_PREVIOUS: ' ' })).toBe('a');
  });

  it('signs with the current one and still accepts the older ones', () => {
    expect(sessionSecrets({ SESSION_SECRET: 'new', SESSION_SECRET_PREVIOUS: 'old, older' })).toEqual(['new', 'old, older', 'old', 'older']);
  });

  it('keeps players signed in while the secret is replaced, and re-signs their cookie', async () => {
    const old = await signIn();
    await start(sessionSecrets({ SESSION_SECRET: 'two', SESSION_SECRET_PREVIOUS: 'one' }));
    const answer = await call('/auth/session', old);
    expect(answer.username).toBe('mira');
    await start('two');
    expect((await call('/auth/session', answer.cookie!)).username).toBe('mira');
    expect((await call('/auth/session', old)).username).toBeNull();
  });
});

describe('session rotation', () => {
  it('leaves a session from before rotation signed in under the same id, and starts its week', async () => {
    const cookie = await signIn();
    expect(stored(idOf(cookie)).sidIssuedAt).toBeUndefined();
    clockAhead = 10 * SESSION_ID_LIFETIME_MS;
    const answer = await call('/auth/session', cookie);
    expect(answer.username).toBe('mira');
    expect(idOf(answer.cookie!)).toBe(idOf(cookie));
    expect(stored(idOf(cookie)).sidIssuedAt).toEqual(expect.any(Number));
  });

  it('gives a new id after a week, and not before', async () => {
    const cookie = await signIn();
    await call('/auth/session', cookie);
    clockAhead = SESSION_ID_LIFETIME_MS - 60_000;
    expect(idOf((await call('/auth/session', cookie)).cookie!)).toBe(idOf(cookie));
    clockAhead = SESSION_ID_LIFETIME_MS + 1;
    const answer = await call('/auth/session', cookie);
    expect(answer.username).toBe('mira');
    expect(idOf(answer.cookie!)).not.toBe(idOf(cookie));
    expect((await call('/auth/session', answer.cookie!)).username).toBe('mira');
  });

  it('does not rotate on a picture', async () => {
    const cookie = await dueSession();
    expect(idOf((await call('/picture.png', cookie)).cookie!)).toBe(idOf(cookie));
  });

  it('keeps every tab signed in when they all ask at once, and agrees on one id', async () => {
    const cookie = await dueSession();
    const answers = await Promise.all(Array.from({ length: 12 }, () => call('/auth/session', cookie)));
    expect(answers.map(a => a.username)).toEqual(Array(12).fill('mira'));
    expect(new Set(answers.map(a => idOf(a.cookie!))).size).toBe(1);
    expect(idOf(answers[0].cookie!)).not.toBe(idOf(cookie));
    expect(readdirSync(dir).filter(name => name.endsWith('.json'))).toHaveLength(2);
  });

  it('keeps the old id working when the answer with the new one was lost', async () => {
    const cookie = await dueSession();
    const lost = await call('/auth/session', cookie);
    const before = stored(idOf(cookie)).cookie.expires;
    const again = await call('/auth/session', cookie);
    expect(again.username).toBe('mira');
    expect(idOf(again.cookie!)).toBe(idOf(lost.cookie!));
    expect(stored(idOf(cookie)).cookie.expires).toBe(before);
  });

  it('ends the old id a week after the browser first sends the new one', async () => {
    const cookie = await dueSession();
    const { cookie: next } = await call('/auth/session', cookie);
    await call('/auth/session', next!);
    const endsIn = new Date(stored(idOf(cookie)).cookie.expires).getTime() - Date.now();
    expect(endsIn).toBeGreaterThan(REPLACED_ID_GRACE_MS - 60_000);
    expect(endsIn).toBeLessThanOrEqual(REPLACED_ID_GRACE_MS);
    expect((await call('/auth/session', cookie)).username).toBe('mira');
    change(idOf(cookie), { cookie: { ...stored(idOf(cookie)).cookie, expires: new Date(Date.now() - 1).toISOString() } });
    expect((await call('/auth/session', cookie)).username).toBeNull();
    expect((await call('/auth/session', next!)).username).toBe('mira');
  });

  it('does not hand the old id back from a slow request that began before the change', async () => {
    const cookie = await dueSession();
    const slow = call('/slow.png', cookie);
    await vi.waitFor(() => expect(finishSlow).toBeTypeOf('function'));
    const { cookie: next } = await call('/auth/session', cookie);
    await call('/auth/session', next!);
    finishSlow();
    expect((await slow).cookie).toBeNull();
    expect((await call('/auth/session', next!)).username).toBe('mira');
  });

  it('signs out both ids, for good', async () => {
    const cookie = await dueSession();
    const { cookie: next } = await call('/auth/session', cookie);
    await call('/auth/logout', cookie, 'POST');
    expect((await call('/auth/session', next!)).username).toBeNull();
    expect((await call('/auth/session', cookie)).username).toBeNull();
  });

  it('does not bring a signed-out session back from a request that was under way', async () => {
    const cookie = await signIn();
    const late = await new Promise<session.SessionData>(resolve => store.get(idOf(cookie), (_err, data) => resolve(data!)));
    await call('/auth/logout', cookie, 'POST');
    await new Promise<void>(resolve => store.set(idOf(cookie), late as Parameters<JsonSessionStore['set']>[1], () => resolve()));
    expect((await call('/auth/session', cookie)).username).toBeNull();
  });

  it('keeps the session when the new id can\'t be stored', async () => {
    const cookie = await dueSession();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'rotate').mockRejectedValue(new Error('disk full'));
    const answer = await call('/auth/session', cookie);
    expect(answer.username).toBe('mira');
    expect(idOf(answer.cookie!)).toBe(idOf(cookie));
  });
});

describe('SessionWatch', () => {
  let closed: number[];
  let suspended: Set<string>;
  let watch: SessionWatch;
  const socket: WatchedSocket = { close: code => closed.push(code) };

  beforeEach(() => {
    closed = [];
    suspended = new Set();
    watch = new SessionWatch(store, username => suspended.has(username));
  });

  const watchCookie = (cookie: string, expiresAt = Date.now() + MONTH_MS) =>
    watch.watch(socket, { username: 'mira', sessionId: idOf(cookie), expiresAt });

  it('closes a socket at once when its session is signed out, through a rotation too', async () => {
    const cookie = await dueSession();
    watchCookie(cookie);
    const { cookie: next } = await call('/auth/session', cookie);
    expect(closed).toEqual([]);
    await watch.check();
    await call('/auth/logout', next!, 'POST');
    expect(closed).toEqual([4003]);
  });

  it('leaves other sessions of the player open', async () => {
    watchCookie(await signIn());
    await call('/auth/logout', await signIn(), 'POST');
    await watch.check();
    await watch.check();
    expect(closed).toEqual([]);
  });

  it('closes when the session is gone, on the second look', async () => {
    const cookie = await signIn();
    watchCookie(cookie);
    rmSync(join(dir, `${idOf(cookie)}.json`));
    await watch.check();
    expect(closed).toEqual([]);
    await watch.check();
    expect(closed).toEqual([4003]);
  });

  it('never closes for a session that ran out, can\'t be read, or whose folder is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cookie = await signIn();
    const file = join(dir, `${idOf(cookie)}.json`);
    watchCookie(cookie);
    writeFileSync(file, '{half a fi');
    for (let i = 0; i < 3; i++) await watch.check();
    rmSync(dir, { recursive: true });
    for (let i = 0; i < 3; i++) await watch.check();
    expect(closed).toEqual([]);

    dir = mkdtempSync(join(tmpdir(), 'sessions-'));
    const other = new SessionWatch(new JsonSessionStore(dir), () => false);
    other.watch(socket, { username: 'mira', sessionId: 'ran-out', expiresAt: Date.now() - 1 });
    for (let i = 0; i < 3; i++) await other.check();
    expect(closed).toEqual([]);
  });

  it('closes a suspended account\'s socket as suspended', async () => {
    watchCookie(await signIn());
    suspended.add('mira');
    await watch.check();
    expect(closed).toEqual([4001]);
  });

  it('forgets closed sockets', async () => {
    const cookie = await signIn();
    watchCookie(cookie);
    watch.forget(socket);
    await call('/auth/logout', cookie, 'POST');
    expect(closed).toEqual([]);
  });
});
