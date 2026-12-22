import { mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANALYTICS_MAX_STRETCH_MS } from '@idle-party-rpg/shared';
import type { AnalyticsEvent } from '@idle-party-rpg/shared';
import { AnalyticsService, VISIT_RETENTION_DAYS } from '../src/analytics/AnalyticsService';
import type { AnalyticsAccount, PlayerFacts } from '../src/analytics/AnalyticsService';
import { JsonAnalyticsStore } from '../src/analytics/AnalyticsStore';
import { DAY_MS, dayKey, dayNumber, mondayOf } from '../src/analytics/days';

const START = Date.UTC(2026, 11, 1, 12);
const MINUTE = 60_000;
const FRESH: PlayerFacts = { level: 1, hasCharacter: true, hasKill: false, hasFinishedQuest: false, isPartied: false };

let dir: string;
let now: number;
let facts: Record<string, PlayerFacts>;
let accounts: AnalyticsAccount[];

async function service(): Promise<AnalyticsService> {
  const analytics = new AnalyticsService(
    new JsonAnalyticsStore(dir),
    { playerFacts: name => facts[name] ?? null, accounts: () => accounts, characters: () => [] },
    () => now,
  );
  await analytics.load();
  return analytics;
}

function send(analytics: AnalyticsService, device: string, events: AnalyticsEvent[], username?: string, extra: Record<string, unknown> = {}): boolean {
  return analytics.recordBatch(
    { visitId: 'visit-0001', device: 'phone', events, ...extra },
    { deviceToken: device, signedIn: !!username, ...(username ? { username } : {}) },
  );
}

const view = (name: string): AnalyticsEvent => ({ kind: 'view', view: name }) as AnalyticsEvent;
const count = (rows: { id: string; count: number }[], id: string): number | undefined => rows.find(row => row.id === id)?.count;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'analytics-'));
  now = START;
  facts = {};
  accounts = [];
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe('AnalyticsService', () => {
  it('counts where new people stop', async () => {
    const analytics = await service();
    send(analytics, 'a', [view('login')]);
    send(analytics, 'b', [view('login'), view('login:code')]);
    facts.cara = { ...FRESH, level: 3 };
    send(analytics, 'c', [view('login')]);
    send(analytics, 'c', [view('combat')], 'cara');

    const { funnel, totals } = await analytics.report(7, false);
    expect(totals.visitors).toBe(3);
    expect(count(funnel, 'opened')).toBe(3);
    expect(count(funnel, 'asked_sign_in')).toBe(2);
    expect(count(funnel, 'class_chosen')).toBe(1);
    // Level 2 implies the kill the recording missed.
    expect(count(funnel, 'first_kill')).toBe(1);
    expect(count(funnel, 'level_5')).toBe(0);
  });

  it('joins what a browser did before signing in to its account, and later signed-out visits too', async () => {
    const analytics = await service();
    send(analytics, 'a', [view('login')]);
    send(analytics, 'a', [view('username')], 'ann');
    send(analytics, 'a', [view('login')]);
    send(analytics, 'b', [view('map')], 'ann');
    const { totals, views } = await analytics.report(7, false);
    expect(totals.visitors).toBe(1);
    expect(views.find(v => v.view === 'login')).toMatchObject({ people: 1, opens: 2 });
  });

  it('keeps two accounts that share a browser apart', async () => {
    const analytics = await service();
    send(analytics, 'a', [view('map')], 'ann');
    send(analytics, 'a', [view('map')], 'bob');
    expect((await analytics.report(7, false)).totals).toMatchObject({ visitors: 2, visits: 2 });
  });

  it('never counts an account made before recording began as new', async () => {
    const analytics = await service();
    analytics.recordBatch(
      { visitId: 'visit-0001', device: 'desktop', events: [view('map')] },
      { deviceToken: 'a', signedIn: true, username: 'old', accountCreatedAt: START - 40 * DAY_MS },
    );
    expect((await analytics.report(90, false)).totals).toMatchObject({ visitors: 1, newPeople: 0 });
  });

  it('leaves admins out unless asked', async () => {
    const analytics = await service();
    accounts = [{ username: 'boss', createdAt: START, isStaff: true }];
    send(analytics, 'a', [view('map')], 'boss');
    expect((await analytics.report(7, false)).totals).toMatchObject({ visitors: 0, visits: 0, newAccounts: 0 });
    expect((await analytics.report(7, true)).totals).toMatchObject({ visitors: 1, visits: 1, newAccounts: 1 });
  });

  it('records opens, capped time, exits and actions per visit', async () => {
    const analytics = await service();
    facts.ann = FRESH;
    send(analytics, 'a', [view('map'), { kind: 'time', view: 'map', ms: 9e9 }, view('shop'), { kind: 'view', view: 'map', back: true }], 'ann');
    analytics.noteAction('ann', 'shop_buy');
    analytics.noteAction('ann', 'request_state');
    analytics.noteAction('ann', '__proto__');
    analytics.noteAction('stranger', 'move');
    const report = await analytics.report(7, false);
    expect(report.views.find(v => v.view === 'map')).toMatchObject({ opens: 1, exits: 1, medianMs: ANALYTICS_MAX_STRETCH_MS });
    expect(report.actions).toEqual([{ id: 'shop_buy', label: 'Buy from a shop', count: 1, people: 1 }]);
    expect(count(report.milestones, 'shopped')).toBe(1);
  });

  it('refuses malformed batches and drops unknown views', async () => {
    const analytics = await service();
    expect(analytics.recordBatch(null, { deviceToken: 'a', signedIn: false })).toBe(false);
    expect(send(analytics, 'a', [], undefined, { visitId: '../x' })).toBe(false);
    expect(send(analytics, 'a', [], undefined, { device: 'fridge' })).toBe(false);
    expect(send(analytics, 'a', [view('constructor'), view('nope')])).toBe(true);
    expect((await analytics.report(7, false)).views).toEqual([]);
  });

  it('does not record a new browser over the limit', async () => {
    const analytics = await service();
    analytics.recordBatch({ visitId: 'visit-0001', device: 'phone', events: [view('login')] }, { deviceToken: 'a', signedIn: false, allowNewPerson: () => false });
    expect((await analytics.report(7, false)).totals.visitors).toBe(0);
  });

  it('starts a new visit after a gap, and survives a restart without losing or doubling visits', async () => {
    const first = await service();
    send(first, 'a', [view('login')]);
    now += 31 * MINUTE;
    await first.tick();
    send(first, 'a', [view('login')]);
    expect((await first.report(7, false)).totals.visits).toBe(2);
    await first.stop();

    const second = await service();
    expect((await second.report(7, false)).totals).toMatchObject({ visits: 2, visitors: 1 });
  });

  it('reports return rates only for players whose day has passed, and who went quiet', async () => {
    const analytics = await service();
    facts.ann = FRESH;
    facts.bob = { ...FRESH, level: 6 };
    send(analytics, 'a', [view('map')], 'ann');
    send(analytics, 'b', [view('combat')], 'bob');
    now += 2 * DAY_MS;
    send(analytics, 'a', [view('map')], 'ann');
    now += 3 * DAY_MS;
    const report = await analytics.report(7, false);
    expect(report.returnRates.find(r => r.days === 1)).toEqual({ days: 1, eligible: 2, returned: 1 });
    expect(report.returnRates.find(r => r.days === 7)).toEqual({ days: 7, eligible: 0, returned: 0 });
    expect(report.quiet.total).toBe(1);
    expect(report.quiet.lastViews).toEqual([{ id: 'combat', label: 'Battle', count: 1 }]);
    expect(count(report.quiet.levels, '5-9')).toBe(1);
    for (const [i, row] of report.classLevels.entries()) {
      expect(row.levels.map(band => band.id)).toEqual(report.levels.map(band => band.id));
      expect(row.levels.reduce((n, band) => n + band.count, 0), row.id).toBe(report.classes.find(c => c.id === report.classLevels[i].id)!.count);
    }
  });

  it('forgets signed-out browsers and raw visits after the retention period, but keeps accounts', async () => {
    const analytics = await service();
    send(analytics, 'a', [view('login')]);
    send(analytics, 'b', [view('map')], 'bob');
    now += 31 * MINUTE;
    await analytics.tick();
    now += (VISIT_RETENTION_DAYS + 1) * DAY_MS;
    await analytics.tick();
    expect((await readdir(dir)).filter(name => name.startsWith('visits-'))).toEqual([]);
    const state = await new JsonAnalyticsStore(dir).loadState();
    expect(Object.keys(state!.people)).toEqual(['u:bob']);
  });

  it('starts fresh from a damaged file and keeps a copy of it', async () => {
    await writeFile(path.join(dir, 'state.json'), '{"people":');
    const analytics = await service();
    send(analytics, 'a', [view('login')]);
    await analytics.stop();
    const names = await readdir(dir);
    expect(names).toContain('state.json');
    expect(names.some(name => name.includes('unreadable'))).toBe(true);
  });
});

describe('analytics days', () => {
  it('finds the Monday of a week', () => {
    expect(dayKey(mondayOf(dayNumber(Date.UTC(2026, 11, 21))) * DAY_MS)).toBe('2026-12-21');
    expect(dayKey(mondayOf(dayNumber(Date.UTC(2026, 11, 27))) * DAY_MS)).toBe('2026-12-21');
  });
});
