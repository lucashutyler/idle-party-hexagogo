import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerView } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { closeAllModals } from '../src/admin/components/Modal';
import { viewLogHtml } from '../src/admin/components/PlayerViews';
import { AccountsTab } from '../src/admin/tabs/AccountsTab';
import { GameClient } from '../src/network/GameClient';
import { ViewBanner, lockPageForViewing, viewAddress, viewIdFromAddress } from '../src/ui/viewOnly';

const { setItem, removeItem, clear } = Storage.prototype;

afterEach(() => {
  Object.assign(Storage.prototype, { setItem, removeItem, clear });
  closeAllModals();
  document.body.innerHTML = '';
  delete document.documentElement.dataset.viewOnly;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the page that shows a player\'s game', () => {
  it('reads its view from the address it was given', () => {
    expect(viewIdFromAddress(viewAddress('a b&c').slice(1))).toBe('a b&c');
    expect(viewIdFromAddress('')).toBeNull();
    expect(viewIdFromAddress('?view=')).toBeNull();
  });

  it('can load things but not change the admin\'s own account or browser', async () => {
    const load = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', load);
    localStorage.setItem('kept', '1');
    lockPageForViewing();
    await fetch('/api/world');
    expect(load).toHaveBeenCalledTimes(1);
    await expect(fetch('/auth/logout', { method: 'POST' })).rejects.toThrow('only for looking');
    await expect(fetch(new Request('http://x.test/a', { method: 'DELETE' }))).rejects.toThrow('only for looking');
    expect(load).toHaveBeenCalledTimes(1);
    expect(navigator.sendBeacon('/api/activity')).toBe(false);
    // happy-dom keeps its own bound copies; a browser looks these up on the prototype.
    Storage.prototype.setItem.call(localStorage, 'new', '1');
    Storage.prototype.removeItem.call(localStorage, 'kept');
    expect(localStorage.getItem('new')).toBeNull();
    expect(localStorage.getItem('kept')).toBe('1');
  });

  it('asks for the view, says who it shows, and stops for good when it ends', () => {
    vi.useFakeTimers();
    const sockets: { url: string; onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: (e: { code: number; reason: string }) => void; readyState: number; send(): void; close(): void }[] = [];
    vi.stubGlobal('WebSocket', Object.assign(function (this: object, url: string) {
      sockets.push(Object.assign(this, { url, readyState: 1, send() {}, close() {} }));
    }, { OPEN: 1, CONNECTING: 0 }));
    const client = new GameClient('v1');
    const banner = new ViewBanner(client);
    client.onViewEnded(reason => banner.end(reason));
    void client.connect();
    expect(new URL(sockets[0].url).searchParams.get('watch')).toBe('v1');
    sockets[0].onopen?.();
    sockets[0].onmessage?.({ data: JSON.stringify({ type: 'state', username: '<b>Anna', serverVersion: '1' }) });
    const text = () => document.querySelector('.view-banner-text')!.textContent;
    expect(text()).toBe('Viewing as <b>Anna. Read only.');
    sockets[0].onclose?.({ code: 4010, reason: 'This view has run out.' });
    expect(text()).toBe('This view has run out.');
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('connects a player to their own game', () => {
    const urls: string[] = [];
    vi.stubGlobal('WebSocket', function (this: object, url: string) { urls.push(url); });
    void new GameClient().connect();
    expect(new URL(urls[0]).searchParams.has('watch')).toBe(false);
  });
});

describe('View as player in the Accounts tab', () => {
  const account = { email: 'ann@x', username: 'ann', className: 'Knight', level: 2, createdAt: '2026-12-01T00:00:00Z', lastActiveAt: null, sessionHistory: [] };
  const show = async (isSuperAdmin: boolean) => {
    const container = document.createElement('div');
    document.body.append(container);
    const ctx = { accounts: [account], me: { email: 'me@x', isSuperAdmin }, rerenderTab: () => {} } as unknown as AdminContext;
    new AccountsTab().render(container, ctx);
    container.querySelector<HTMLElement>('.account-detail-link')!.click();
    return container;
  };

  it('logs the view, then opens it in a new tab', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return { ok: true, status: 200, json: async () => (url.endsWith('/views') ? { view: { id: 'v1' } } : { groups: [], duplicates: {} }) };
    }));
    const tab = { location: { assign: vi.fn() }, close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => tab));
    await show(true);
    document.querySelector<HTMLElement>('#account-view-btn')!.click();
    await vi.waitFor(() => expect(tab.location.assign).toHaveBeenCalledWith('/?view=v1'));
    expect(calls.find(([url]) => url.endsWith('/views'))![1]!.body).toBe('{"username":"ann"}');
  });

  it('is offered to super admins only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ groups: [], duplicates: {} }) })));
    const container = await show(false);
    expect(document.querySelector('#account-view-btn')).toBeNull();
    expect(container.querySelector('#view-log-btn')).toBeNull();
  });

  it('lists views, escaped', () => {
    const views: PlayerView[] = [{ id: '1', by: '<i>', username: 'ann', startedAt: 1, open: true }, { id: '2', by: 'b', username: 'c', startedAt: 1 }];
    const html = viewLogHtml(views);
    expect(html).toContain('&lt;i&gt;');
    expect(html).toContain('Open now');
    expect(html).toContain('Not recorded');
    expect(viewLogHtml([])).toContain('Nobody');
  });
});
