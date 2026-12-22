import { afterEach, describe, expect, it, vi } from 'vitest';
import { startSessionRefresh, stopSessionRefresh } from '../src/network/sessionRefresh';

const HOUR_MS = 60 * 60_000;

afterEach(() => {
  stopSessionRefresh();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('session refresh', () => {
  it('asks for the session twice a day, once however often it is started, and survives being offline', async () => {
    vi.useFakeTimers();
    const fetched = vi.fn(async () => { throw new Error('offline'); });
    vi.stubGlobal('fetch', fetched);
    startSessionRefresh();
    startSessionRefresh();
    await vi.advanceTimersByTimeAsync(11 * HOUR_MS);
    expect(fetched).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(14 * HOUR_MS);
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});
