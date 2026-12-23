import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminContext } from '../src/admin/AdminContext';
import type { ContentData } from '../src/admin/types';
import { closeAllModals } from '../src/admin/components/Modal';
import { VersionsTab } from '../src/admin/tabs/VersionsTab';
import { changeListHtml, changeSummaryHtml } from '../src/admin/versions/changes';
import { checksHtml } from '../src/admin/versions/checks';
import { deployedText, openReview, scheduleWarningHtml } from '../src/admin/versions/review';
import { formatCountdown, openSchedule, scheduleHtml, toLocalInput } from '../src/admin/versions/schedule';
import type { ContentChecks, ScheduledDeploy, SectionDiff } from '../src/admin/versions/versionApi';

const NOW = Date.UTC(2026, 0, 10, 12);
const deploy = (extra: Partial<ScheduledDeploy> = {}): ScheduledDeploy => ({
  id: 's1', versionId: 'v2', versionName: 'Winter <b>', runAt: new Date(NOW + 90 * 60_000).toISOString(), createdAt: new Date(NOW).toISOString(),
  by: 'Ann <i>', liveVersionName: 'Autumn', status: 'scheduled', ...extra,
});
const DIFF: SectionDiff[] = [{
  type: 'monsters', label: 'Monsters', added: 0, removed: 0, changed: 1,
  entries: [{ id: 'rat', name: 'Rat <b>', change: 'changed', fields: [{ field: 'hp', before: '5', after: '<img>' }, { field: 'xp', after: '3' }] }],
}];
const CHECKS = {
  labels: { monsters: 'Monsters', rooms: 'Rooms', items: 'Items' },
  problems: [
    { type: 'monsters', id: 'rat', message: 'drops missing <x>', fixable: true },
    { type: 'rooms', id: 'r1', message: 'locked by a missing item', fixable: false },
  ],
  advice: [{ rule: 'unused', type: 'items', title: 'Nothing gives these', ids: ['scrap'] }],
} as unknown as ContentChecks;

let replies: Record<string, { status?: number; body: unknown }>;
let calls: string[];
let ctx: AdminContext;
const settle = () => vi.advanceTimersByTimeAsync(0);
const body = () => document.body.textContent!.replace(/\s+/g, ' ');
const button = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`)!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  calls = [];
  replies = {
    'GET /diff?against=live': { body: { sections: DIFF } },
    'GET /problems': { body: CHECKS },
    'GET /deploy-schedule': { body: { deploys: [] } },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${url.replace('/api/admin', '').replace(/^\/versions\/v\d/, '')}`;
    calls.push(call);
    const { status = 200, body: data } = replies[call] ?? { body: {} };
    return { ok: status < 400, status, json: async () => data };
  }));
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('alert', vi.fn());
  const versions = [
    { id: 'v1', name: 'Autumn', status: 'published', isActive: true, createdAt: new Date(NOW).toISOString() },
    { id: 'v2', name: 'Winter', status: 'published', isActive: false, createdAt: new Date(NOW).toISOString() },
    { id: 'v3', name: 'Spring', status: 'draft', isActive: false, createdAt: new Date(NOW).toISOString() },
  ];
  ctx = {
    versions, activeVersionId: 'v1', selectedVersionId: 'v3', versionContent: null,
    getDisplayContent: () => null, isReadOnly: () => false, versionQueryParam: () => '',
    refreshVersions: vi.fn(async () => {}), refreshStatusBar: vi.fn(), rerenderTab: vi.fn(), selectVersion: vi.fn(async () => {}), openEntry: vi.fn(async () => {}),
  } as unknown as AdminContext;
});

afterEach(() => {
  closeAllModals();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('version changes', () => {
  it('counts and lists what changed, escaped', () => {
    expect(changeSummaryHtml(DIFF)).toContain('1 changed');
    expect(changeSummaryHtml([])).toContain('Nothing differs');
    const html = changeListHtml(DIFF);
    expect(html).toContain('Rat &lt;b&gt;');
    expect(html).toContain('&lt;img&gt;');
    expect(html).not.toContain('<img>');
    expect(html).toContain('not set');
  });

  it('cuts a long list and says how much more there is', () => {
    const entries = Array.from({ length: 130 }, (_, i) => ({ id: `m${i}`, name: `m${i}`, change: 'added' as const }));
    expect(changeListHtml([{ ...DIFF[0], entries }])).toContain('And 30 more.');
  });
});

describe('version checks', () => {
  it('offers to remove only links that can be, and only in a draft', () => {
    const html = checksHtml(CHECKS, null, true);
    expect(html).toContain('missing &lt;x&gt;');
    expect(html.match(/version-check-fix/g)).toHaveLength(1);
    expect(html).toContain('Remove all 1 broken link<');
    const frozen = checksHtml(CHECKS, null, false);
    expect(frozen).not.toContain('version-check-fix');
    expect(frozen).not.toContain('version-fix-all');
  });

  it('names a room by its name and place', () => {
    const content = { world: { tiles: [{ id: 'r1', name: 'Gate', col: 2, row: 3 }], maps: [] } } as unknown as ContentData;
    expect(checksHtml(CHECKS, content, true)).toContain('Gate (2, 3)');
  });

  it('names a section of the game rules, and a guild perk', () => {
    const content = { gameRules: { guildLevels: { perks: [{ id: 'p1', name: 'Shelves' }] } } } as unknown as ContentData;
    const checks = { labels: {}, problems: [], advice: [{ rule: 'r', type: 'gameRules', title: 'T', ids: ['soloHelp', 'p1', 'gone'] }] } as unknown as ContentChecks;
    const names = [...checksHtml(checks, content, true).matchAll(/data-id="[^"]*">([^<]*)</g)].map(match => match[1]);
    expect(names).toEqual(['Solo help', 'Shelves', 'Game rules']);
  });
});

describe('publish and deploy windows', () => {
  it('opens the checks when a publish is refused, and a problem opens its entry', async () => {
    replies['POST /publish'] = { status: 400, body: { error: 'Two problems <u>' } };
    openReview(ctx, 'v3', 'publish');
    await settle();
    expect(body()).toContain('Monsters: 1 changed');
    button('version-review-go').click();
    await settle();
    expect(body()).toContain('Two problems <u>');
    expect(body()).toContain('Must fix before publishing (2)');
    expect(ctx.refreshVersions).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('.version-check-link')!.click();
    expect(ctx.openEntry).toHaveBeenCalledWith('monsters', 'rat', 'v3');
  });

  it('keeps the window open with the reason when a deploy is refused', async () => {
    replies['POST /deploy'] = { status: 409, body: { error: 'Not now' } };
    openReview(ctx, 'v2', 'deploy');
    button('version-review-go').click();
    await settle();
    expect(body()).toContain('Not now');
    expect(button('version-review-go').disabled).toBe(false);
  });

  it('lists what a deploy left broken', async () => {
    const said = vi.fn();
    vi.stubGlobal('alert', said);
    replies['POST /deploy'] = { body: { success: true, relocated: 1, warnings: Array.from({ length: 12 }, (_, i) => `Scene ${i} names nobody.`) } };
    openReview(ctx, 'v2', 'deploy');
    button('version-review-go').click();
    await settle();
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0][0]).toMatch(/^Deployed\. 1 party was moved[^]*now broken:\n- Scene 0 names nobody\.[^]*- Scene 9 names nobody\.\nAnd 2 more\.$/);
    expect(deployedText({ relocated: 0, warnings: [] })).toBe('Deployed. 0 parties were moved to the starting room.');
    expect(deployedText({ relocated: 0, warnings: [], backup: { id: 'b', name: 'Live before "Two"' } })).toContain('kept in the version "Live before "Two""');
  });

  it('warns about a deploy already waiting', () => {
    expect(scheduleWarningHtml(undefined, 'v2')).toBe('');
    expect(scheduleWarningHtml(deploy(), 'v2')).toContain("that one won't run");
    expect(scheduleWarningHtml(deploy(), 'v9')).toContain('Winter &lt;b&gt;');
    expect(scheduleWarningHtml(deploy(), 'v9')).toContain('will be refused');
  });
});

describe('scheduled deploys', () => {
  it.each([[0, 'any moment now'], [30_000, 'in under a minute'], [90 * 60_000, 'in 1h 30m'], [50 * 3_600_000, 'in 2d 2h']])('counts down %i ms', (ms, expected) => {
    expect(formatCountdown(ms)).toBe(expected);
  });

  it('gives the picker a time it reads back as the same moment', () => {
    expect(Date.parse(toLocalInput(NOW))).toBe(NOW);
  });

  it('says who set it, when it runs, and that a changed live version will stop it', () => {
    const html = scheduleHtml([deploy({ liveChanged: true })], NOW);
    expect(html).toContain('Ann &lt;i&gt;');
    expect(html).toContain('in 1h 30m');
    expect(html).toContain('will be refused');
    expect(html).toContain('data-cancel="s1"');
    expect(scheduleHtml([deploy({ status: 'running' })], NOW)).not.toContain('data-cancel');
  });

  it('points at a finished one that left something broken', () => {
    const html = scheduleHtml([deploy({ status: 'done', note: 'Now broken in the live game: x.' })], NOW);
    expect(html).toContain('the last one needs a look');
    expect(html).toContain('Now broken in the live game: x.');
    expect(scheduleHtml([deploy({ status: 'done' })], NOW)).not.toContain('needs a look');
  });

  it('shows why the last one did not run', () => {
    const html = scheduleHtml([deploy({ status: 'refused', note: 'The live version changed.' })], NOW);
    expect(html).toContain('the last one refused');
    expect(html).toContain('The live version changed.');
  });

  it('sends the picked moment, refuses a past one, and shows a refusal', async () => {
    replies['POST /schedule'] = { status: 409, body: { error: 'One is already waiting' } };
    openSchedule(ctx, 'v2');
    const input = document.querySelector<HTMLInputElement>('#version-schedule-at')!;
    input.value = toLocalInput(NOW - 3_600_000);
    input.dispatchEvent(new Event('input'));
    expect(button('version-schedule-go').disabled).toBe(true);
    input.value = toLocalInput(NOW + 3_600_000);
    input.dispatchEvent(new Event('input'));
    button('version-schedule-go').click();
    await settle();
    const sent = vi.mocked(fetch).mock.lastCall![1]!;
    expect(JSON.parse(String(sent.body))).toEqual({ runAt: new Date(NOW + 3_600_000).toISOString() });
    expect(body()).toContain('One is already waiting');
  });

  it('refreshes the versions once a waiting deploy has run, and stops asking after leaving', async () => {
    replies['GET /deploy-schedule'] = { body: { deploys: [deploy()] } };
    const container = document.body.appendChild(document.createElement('div'));
    const tab = new VersionsTab();
    tab.render(container, ctx);
    await settle();
    expect(body()).toContain('in 1h 30m');
    expect([...container.querySelectorAll('[data-action="schedule"]')].map(b => (b as HTMLElement).dataset.id)).toEqual(['v2']);

    replies['GET /deploy-schedule'] = { body: { deploys: [deploy({ status: 'done' })] } };
    await vi.advanceTimersByTimeAsync(15_000);
    expect(ctx.refreshVersions).toHaveBeenCalledTimes(1);
    tab.cleanup();
    const asked = calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(asked);
  });

  it('cancels only after a yes', async () => {
    replies['GET /deploy-schedule'] = { body: { deploys: [deploy()] } };
    const container = document.body.appendChild(document.createElement('div'));
    const tab = new VersionsTab();
    tab.render(container, ctx);
    await settle();
    vi.mocked(confirm).mockReturnValueOnce(false);
    container.querySelector<HTMLButtonElement>('[data-cancel]')!.click();
    await settle();
    expect(calls).not.toContain('DELETE /deploy-schedule/s1');
    container.querySelector<HTMLButtonElement>('[data-cancel]')!.click();
    await settle();
    expect(calls).toContain('DELETE /deploy-schedule/s1');
    tab.cleanup();
  });
});
