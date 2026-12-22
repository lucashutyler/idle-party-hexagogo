import { readFileSync } from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIGEST_EVENT_KEY, PUSH_EVENT_PARAM, PUSH_ID_PARAM } from '@idle-party-rpg/shared';
import { PushTargets } from '../src/network/PushTargets';

describe('PushTargets', () => {
  let toPage: (data: unknown) => void;

  beforeEach(() => {
    vi.stubGlobal('navigator', { serviceWorker: { addEventListener: (_type: string, listener: (e: { data: unknown }) => void) => { toPage = data => listener({ data }); } } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });

  const open = (query: string) => {
    history.replaceState(null, '', `/${query}`);
    const targets = new PushTargets();
    targets.start();
    return targets;
  };

  it('keeps the address\'s notification until the game is ready, once, and tidies the address', () => {
    const targets = open('?notif=a1&event=dm_received&utm_source=x');
    expect(window.location.search).toBe('?utm_source=x');
    const listener = vi.fn();
    targets.onTarget(listener);
    expect(listener.mock.calls).toEqual([[{ id: 'a1', eventKey: 'dm_received' }]]);
    const next = vi.fn();
    targets.onTarget(next);
    expect(next).not.toHaveBeenCalled();
  });

  it('ignores an address that names nothing it knows', () => {
    const targets = open('?notif=a1&event=%2F%2Fevil.test');
    expect(window.location.search).toBe('');
    const listener = vi.fn();
    targets.onTarget(listener);
    expect(listener).not.toHaveBeenCalled();
  });

  it('follows a tap while the game is open, and ignores other messages', () => {
    const listener = vi.fn();
    open('').onTarget(listener);
    toPage({ type: 'open_notification', id: 'a1', eventKey: DIGEST_EVENT_KEY });
    toPage({ type: 'open_notification', id: 'a1', eventKey: 'nope' });
    toPage({ id: 'a1', eventKey: 'dm_received' });
    toPage(null);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('sw.js', () => {
  type Handler = (event: Record<string, unknown>) => void;
  const ORIGIN = 'https://game.example.test';

  function worker(windows: { url: string; focus: () => unknown; postMessage: (data: unknown) => void }[] = []) {
    const handlers: Record<string, Handler> = {};
    const openWindow = vi.fn();
    const showNotification = vi.fn();
    const self = {
      addEventListener: (type: string, handler: Handler) => { handlers[type] = handler; },
      clients: { matchAll: async () => windows, openWindow },
      registration: { showNotification },
      location: { origin: ORIGIN },
    };
    const source = readFileSync(path.resolve(import.meta.dirname, '../public/sw.js'), 'utf-8');
    new Function('self', 'caches', 'fetch', source)(self, {}, vi.fn(async () => new Response('')));
    const fire = async (type: string, event: Record<string, unknown>) => {
      let done: unknown;
      handlers[type]({ waitUntil: (work: unknown) => { done = work; }, ...event });
      await done;
    };
    const tap = (data: unknown) => fire('notificationclick', { notification: { close: () => {}, data } });
    return { fire, tap, handlers, openWindow, showNotification };
  }
  const page = (url: string) => ({ url, focus: vi.fn(), postMessage: vi.fn() });

  it('opens the game with the names the page reads', async () => {
    const { tap, openWindow } = worker();
    await tap({ id: 'a1', eventKey: 'dm_received' });
    const query = new URL(openWindow.mock.calls[0][0], ORIGIN).searchParams;
    expect([query.get(PUSH_ID_PARAM), query.get(PUSH_EVENT_PARAM)]).toEqual(['a1', 'dm_received']);
    await tap(null);
    expect(openWindow).toHaveBeenLastCalledWith('/');
  });

  it('tells an open game, not the World Manager', async () => {
    const admin = page(`${ORIGIN}/admin`);
    const game = page(`${ORIGIN}/`);
    const { tap, openWindow } = worker([admin, game]);
    await tap({ id: 'a1', eventKey: 'dm_received' });
    expect(game.postMessage).toHaveBeenCalledWith({ type: 'open_notification', id: 'a1', eventKey: 'dm_received' });
    expect(game.focus).toHaveBeenCalled();
    expect(admin.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('keeps the id and event of a push for the tap', async () => {
    const { fire, showNotification } = worker();
    await fire('push', { data: { json: () => ({ title: 'T', body: 'B', id: 'a1', eventKey: 'dm_received' }) } });
    expect(showNotification).toHaveBeenCalledWith('T', expect.objectContaining({ body: 'B', data: { id: 'a1', eventKey: 'dm_received' } }));
  });

  it('leaves server pages alone', () => {
    const { handlers } = worker();
    const respondWith = vi.fn();
    handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}/api/email/unsubscribe?t=x` }, respondWith });
    expect(respondWith).not.toHaveBeenCalled();
  });
});
