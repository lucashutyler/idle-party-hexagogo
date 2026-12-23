import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsReport, LiveOverview } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { OVERVIEW_REFRESH_MS, OverviewTab } from '../src/admin/tabs/OverviewTab';

const overview = { onlinePlayers: 3, totalAccounts: 5, totalSessions: 5, totalConnections: 4, uptime: 3700, openReports: 2, sharedDevicesToReview: 6, themesWaiting: 8, places: { taken: 640, characters: 700, cap: 1000 as number | null, full: false } };
const live: LiveOverview = {
  battles: 7, parties: 9, activities: [{ id: 'fighting', label: 'Fighting', online: 2, offline: 5 }],
  zones: [{ id: 'z', label: '<Zed>', online: 1, offline: 2 }], rooms: [], occupiedRooms: 0, memoryMb: 321, worstDelayMs: null,
};

const counted = { count: 3, of: 4, medianMs: null };
const report = {
  trackingSince: '2026-12-01T00:00:00Z',
  firstSessions: [{ id: 'signed_in', label: 'Signed in', everyone: counted, invited: { ...counted, of: 0 }, others: counted }],
} as unknown as AnalyticsReport;
const isReport = (url: string): boolean => url.includes('/analytics');

const openAnalytics = vi.fn();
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
    return { ok, status: ok ? 200 : 500, json: async () => (ok ? isReport(url) ? report : (url.endsWith('/live') ? live : overview) : { error: 'no' }) };
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  tab = new OverviewTab();
  tab.render(container, { overview: null, openAnalytics } as unknown as AdminContext);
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
    expect([...container.querySelectorAll('.admin-stats > *')].map(stat => stat.textContent!.replace(/\s+/g, ''))).toContainEqual(expect.stringMatching(/^(8Themeswaiting|Themeswaiting8)$/));
    expect(container.innerHTML).toContain('&lt;Zed&gt;');
  });

  it.each([
    [640, 1000, '640 / 1,000', false], [899, 1000, '899 / 1,000', false], [900, 1000, '900 / 1,000', true],
    [1003, 1000, '1,003 / 1,000 Full', true], [5000, null, '5,000 / no limit', false],
  ])('shows %i players of %s, amber from 90%%', async (taken, cap, shown, amber) => {
    Object.assign(overview.places, { taken, cap, full: cap !== null && taken >= cap });
    await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS);
    const players = [...container.querySelectorAll('.admin-stat')].find(stat => stat.querySelector('.admin-stat-label')!.textContent === 'Players')!;
    expect(players.querySelector('.admin-stat-value')!.textContent).toBe(shown);
    expect(!!players.querySelector('.admin-stat-warn')).toBe(amber);
  });

  it('shows new players once per opening or range, not on the timer', async () => {
    const reports = () => asked.filter(isReport);
    expect(reports()).toEqual(['/api/admin/analytics?days=7']);
    expect(container.querySelector('[data-new-players]')!.textContent).toContain('75%3/4');
    await vi.advanceTimersByTimeAsync(OVERVIEW_REFRESH_MS * 2);
    expect(reports()).toHaveLength(1);
    const month = container.querySelector<HTMLButtonElement>('[data-range="30"]')!;
    month.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(reports().at(-1)).toBe('/api/admin/analytics?days=30');
    expect(month.getAttribute('aria-pressed')).toBe('true');
    container.querySelector<HTMLButtonElement>('[data-open-analytics]')!.click();
    expect(openAnalytics).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="status"][data-new-players-status]')!.textContent).toBe('Showing the last 30 days');
    expect(container.querySelector('[data-new-players]')!.closest('[aria-live]')).toBeNull();
    expect([...month.closest('[role="group"]')!.children].every(button => button.matches('[data-range]'))).toBe(true);
    ok = false;
    month.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(container.querySelector('[data-new-players]')!.textContent).toContain('could not be loaded');
    expect(container.querySelector('[data-new-players-status]')!.textContent).toBe('Not loaded');
  });

  it('asks again on a timer, but not while hidden or closed', async () => {
    asked = asked.filter(url => !isReport(url));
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
