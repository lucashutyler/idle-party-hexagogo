// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsBatch } from '@idle-party-rpg/shared';

type Tracker = typeof import('../src/network/ActivityTracker');
type Stack = typeof import('../src/ui/ModalStack');

let tracker: Tracker;
let stack: Stack;
let sent: AnalyticsBatch[];

const events = (): AnalyticsBatch['events'] => sent.flatMap(batch => batch.events);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  sent = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as AnalyticsBatch);
    return Promise.resolve(new Response(null, { status: 204 }));
  }));
  stack = await import('../src/ui/ModalStack');
  tracker = await import('../src/network/ActivityTracker');
});

afterEach(() => {
  stack.setStackListener(null);
  vi.clearAllTimers();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('ActivityTracker', () => {
  it('sends the screen, its sub-view and the time spent', async () => {
    tracker.startActivityTracking(false);
    tracker.noteScreen('items', 'gear');
    await vi.advanceTimersByTimeAsync(5000);
    tracker.noteSubView('items', 'skills');
    tracker.noteSubView('social', 'guild');
    await vi.advanceTimersByTimeAsync(3000);
    expect(events()).toEqual([
      { kind: 'view', view: 'items:gear' },
      { kind: 'time', view: 'items:gear', ms: 5000 },
      { kind: 'view', view: 'items:skills' },
    ]);
    expect(new Set(sent.map(batch => batch.visitId)).size).toBe(1);
  });

  it('records a window over a screen, and does not recount the screen it uncovers', async () => {
    tracker.startActivityTracking(false);
    tracker.noteScreen('map');
    const el = document.body.appendChild(document.createElement('div'));
    stack.bringToFront(el, () => {}, { view: 'shop' });
    await vi.advanceTimersByTimeAsync(1000);
    stack.release(el);
    await vi.advanceTimersByTimeAsync(3000);
    expect(events().filter(event => event.kind === 'view')).toEqual([
      { kind: 'view', view: 'map' },
      { kind: 'view', view: 'shop' },
      { kind: 'view', view: 'map', back: true },
    ]);
  });

  it('sends nothing when the browser asks not to be tracked', async () => {
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
    tracker.startActivityTracking(false);
    tracker.noteScreen('map');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent).toEqual([]);
    delete (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl;
  });

  it('says a visitor came by an invite link, without the code', async () => {
    history.replaceState(null, '', '/?invite=secret-code');
    const { captureInviteCode } = await import('../src/network/pendingInvite');
    tracker.startActivityTracking(captureInviteCode());
    tracker.noteScreen('login');
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent[0].source).toBe('friend-invite');
    expect(JSON.stringify(sent)).not.toContain('secret-code');
  });

  it('keeps events a failed send could not deliver', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    tracker.startActivityTracking(false);
    tracker.noteScreen('map');
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent).toEqual([]);
    tracker.noteScreen('combat');
    await vi.advanceTimersByTimeAsync(3000);
    expect(events()[0]).toEqual({ kind: 'view', view: 'map' });
  });
});
