import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveOverview } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { OVERVIEW_REFRESH_MS, OverviewTab } from '../src/admin/tabs/OverviewTab';

const overview = { onlinePlayers: 3, totalAccounts: 5, totalSessions: 5, totalConnections: 4, uptime: 3700, openReports: 2, sharedDevicesToReview: 6 };
const live: LiveOverview = {
  battles: 7, parties: 9, activities: [{ id: 'fighting', label: 'Fighting', online: 2, offline: 5 }],
  zones: [{ id: 'z', label: '<Zed>', online: 1, offline: 2 }], rooms: [], occupiedRooms: 0, memoryMb: 321, worstDelayMs: null,
};

let tab: OverviewTab;
let container: HTMLElement;
let ok: boolean;
let asked: string[];
let hidden: boolean;

beforeEach(async () => {
  vi.useFakeTimers();
  ok = true;
  hidden = false;
  asked = [];
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    return { ok, status: ok ? 200 : 500, json: async () => (ok ? (url.endsWith('/live') ? live : overview) : { error: 'no' }) };
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  tab = new OverviewTab();
  tab.render(container, { overview: null } as unknown as AdminContext);
  await vi.advanceTimersByTimeAsync(0);
});
afterEach(() => {
  tab.cleanup();
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OverviewTab', () => {
  it('shows live numbers with names escaped', () => {
    expect(container.textContent).toContain('321 MB');
    expect(container.textContent).toContain('1h 1m');
    expect(container.innerHTML).toContain('&lt;Zed&gt;');
  });

  it('asks again on a timer, but not while hidden or closed', async () => {
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
    expect(asked).toHaveLength(4);
    hidden = true;
    await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS * 3);
    expect(asked).toHaveLength(4);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(6);
    tab.cleanup();
    await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS * 3);
    expect(asked).toHaveLength(6);
  });

  it('keeps the last numbers and says so when an update fails', async () => {
    ok = false;
    await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
    expect(container.textContent).toContain('Could not update');
    expect(container.textContent).toContain('321 MB');
  });
});
