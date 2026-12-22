import { mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANALYTICS_MAX_STRETCH_MS, NO_TRACKING_PARAM } from '@idle-party-rpg/shared';
import type { AnalyticsEvent } from '@idle-party-rpg/shared';
import { AnalyticsService, VISIT_RETENTION_DAYS } from '../src/analytics/AnalyticsService';
import type { AnalyticsAccount, PlayerFacts } from '../src/analytics/AnalyticsService';
import { JsonAnalyticsStore } from '../src/analytics/AnalyticsStore';
import { parsePlayerFilter } from '../src/analytics/playerFilter';
import { DAY_MS, dayKey, dayNumber, mondayOf } from '../src/analytics/days';

const START = Date.UTC(2026, 11, 1, 12);
const MINUTE = 60_000;
const FRESH: PlayerFacts = { level: 1, hasCharacter: true, hasKill: false, hasFinishedQuest: false, isPartied: false, className: 'Knight', guildJoinedAt: null };

let dir: string;
let now: number;
let facts: Record<string, PlayerFacts>;
let accounts: AnalyticsAccount[];
let questTimes: Record<string, number>;
let marked: { id: string; name: string } | null;

async function service(): Promise<AnalyticsService> {
  const analytics = new AnalyticsService(
    new JsonAnalyticsStore(dir),
    { playerFacts: name => facts[name] ?? null, questFinishedAt: (name, questId) => questTimes[`${name}:${questId}`] ?? null, contentTutorialQuest: () => marked, accounts: () => accounts, characters: () => [] },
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
  questTimes = {};
  marked = null;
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
    accounts = [{ username: 'boss', createdAt: START, isStaff: true, invited: false }];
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

  describe('a connection from a browser that asks not to be tracked', () => {
    const optedOut = `/?partialStateV2=1&${NO_TRACKING_PARAM}=1`;
    const recorded = (analytics: AnalyticsService) => analytics['state'].people['u:ann'];

    it('records no step, level or class of an account seen before', async () => {
      const analytics = await service();
      facts.ann = FRESH;
      send(analytics, 'a', [view('map')], 'ann');
      const { untracked: _none, ...before } = structuredClone(recorded(analytics));
      now += MINUTE;

      const connection = analytics.connect('ann', optedOut);
      facts.ann = { ...FRESH, level: 10, className: 'Mage', hasKill: true, isPartied: true, guildJoinedAt: now };
      questTimes['ann:q'] = now;
      connection.action('craft_queue');
      connection.closed();
      await analytics.tick();
      analytics.setTutorialQuest('q');
      expect(recorded(analytics)).toEqual({ ...before, untracked: true });
      expect((await analytics.report(7, false)).actions).toEqual([]);
    });

    it('stays unread at a restart, until a visit from a browser that allows it', async () => {
      const analytics = await service();
      send(analytics, 'a', [view('map')], 'ann');
      analytics.connect('ann', optedOut);
      await analytics.stop();
      facts.ann = { ...FRESH, level: 3 };

      const restarted = await service();
      restarted.start();
      await restarted.stop();
      expect(recorded(restarted)).toMatchObject({ untracked: true });
      expect(recorded(restarted).className).toBeUndefined();
      send(restarted, 'a', [view('map')], 'ann');
      expect(recorded(restarted)).toMatchObject({ level: 3, className: 'Knight' });
      expect(recorded(restarted).untracked).toBeUndefined();
    });

    it('stops the reading again when the player goes on in the browser that asks', async () => {
      const analytics = await service();
      facts.ann = FRESH;
      send(analytics, 'a', [view('map')], 'ann');
      const connection = analytics.connect('ann', optedOut);
      send(analytics, 'phone', [view('map')], 'ann');
      expect(recorded(analytics).untracked).toBeUndefined();
      connection.action('move');
      facts.ann = { ...FRESH, level: 5 };
      await analytics.tick();
      expect(recorded(analytics)).toMatchObject({ level: FRESH.level, untracked: true });
      expect(recorded(analytics).steps.moved).toBeUndefined();
    });

    it('adds nobody, and leaves other connections recorded', async () => {
      const analytics = await service();
      analytics.connect('stranger', optedOut).action('move');
      expect(analytics['state'].people).toEqual({});
      facts.ann = FRESH;
      send(analytics, 'a', [view('map')], 'ann');
      const connection = analytics.connect('ann', '/?partialStateV2=1');
      facts.ann = { ...FRESH, level: 2 };
      connection.action('craft_queue');
      connection.closed();
      expect(recorded(analytics)).toMatchObject({ level: 2, steps: { crafted: now, level_2: now } });
    });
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

describe('new-player steps', () => {
  const step = (rows: { id: string }[], id: string) => rows.find(row => row.id === id);

  it('gives the median time to each step and how many people it comes from', async () => {
    const analytics = await service();
    for (const [name, minutes] of [['ann', 10], ['bob', 30], ['cat', 20]] as const) {
      now = START;
      facts[name] = FRESH;
      send(analytics, name, [view('map')], name);
      now = START + minutes * MINUTE;
      facts[name] = { ...FRESH, level: 3 };
      analytics.samplePlayer(name);
    }
    send(analytics, 'd', [view('login')]);
    const { funnel } = await analytics.report(7, false);
    expect(step(funnel, 'level_3')).toMatchObject({ count: 3, medianMs: 20 * MINUTE, timed: 3 });
    expect(step(funnel, 'level_5')).toMatchObject({ count: 0, medianMs: null, timed: 0 });
  });

  it('counts each person once an hour, in UTC hours of the week', async () => {
    const analytics = await service();
    accounts = [{ username: 'old', createdAt: START - 90 * DAY_MS, isStaff: false, invited: false }];
    send(analytics, 'a', [view('login')]);
    send(analytics, 'b', [view('login')]);
    now += 50 * MINUTE;
    send(analytics, 'a', [view('login:code')]);
    now += 20 * MINUTE;
    send(analytics, 'a', [view('login')]);
    const { hours } = await analytics.report(7, false);
    const tuesdayNoon = 24 + 12;
    expect(hours.everyone.slice(tuesdayNoon - 1, tuesdayNoon + 3)).toEqual([0, 2, 1, 0]);
    expect(hours.newPeople).toEqual(hours.everyone);
    expect(hours.samples.slice(tuesdayNoon - 1, tuesdayNoon + 3)).toEqual([0, 1, 1, 0]);
    now += 7 * DAY_MS;
    expect((await analytics.report(30, false)).hours.samples.slice(tuesdayNoon - 1, tuesdayNoon + 3)).toEqual([1, 2, 2, 1]);
  });

  it('compares who left by whether they joined others', async () => {
    const analytics = await service();
    for (const [name, isPartied] of [['ann', true], ['bob', false], ['cat', false]] as const) {
      facts[name] = { ...FRESH, isPartied, guildJoinedAt: name === 'ann' ? START : null };
      send(analytics, name, [view('map')], name);
      analytics.samplePlayer(name);
    }
    now += 5 * DAY_MS;
    send(analytics, 'cat', [view('map')], 'cat');
    expect((await analytics.report(7, false)).quiet.social.map(row => [row.id, row.players, row.left])).toEqual([
      ['partied', 1, 1], ['never_partied', 2, 1], ['guilded', 1, 1], ['never_guilded', 2, 1],
    ]);
  });

  it('does not date a step for someone already past it when recording it began', async () => {
    const person = { firstSeen: START, lastSeen: START, username: 'old', days: [dayNumber(START)], steps: { class_chosen: START, level_2: START }, level: 4, device: 'phone' };
    await writeFile(path.join(dir, 'state.json'), JSON.stringify({ trackingSince: START, people: { 'u:old': person }, aliases: {}, openVisits: {} }));
    const analytics = await service();
    facts.old = { ...FRESH, level: 4 };
    now += 3 * DAY_MS;
    analytics.samplePlayer('old');
    const report = await analytics.report(7, false);
    expect(step(report.funnel, 'level_3')).toMatchObject({ count: 1, medianMs: null, timed: 0 });
    expect(report.splits.find(s => s.id === 'class')!.rows).toMatchObject([{ id: 'Knight', players: 1 }]);
  });

  it('knows the class and guild of tracked players who left before those were recorded', async () => {
    const left = { firstSeen: START, lastSeen: START, days: [dayNumber(START)], steps: { class_chosen: START }, level: 2, device: 'phone' };
    const people = { 'u:gone': { ...left, username: 'gone' }, 'u:back': { ...left, username: 'back' }, 'd:browser': left };
    await writeFile(path.join(dir, 'state.json'), JSON.stringify({ trackingSince: START, people, aliases: {}, openVisits: {} }));
    facts = { gone: { ...FRESH, guildJoinedAt: START + MINUTE }, back: FRESH, untracked: FRESH };
    const analytics = await service();
    analytics.start();
    now += 3 * DAY_MS;
    send(analytics, 'b', [view('map')], 'back');
    await analytics.stop();
    const report = await (await service()).report(7, false);
    const rows = (id: string) => report.splits.find(s => s.id === id)!.rows.map(row => [row.id, row.players, row.returns[0].returned]);
    expect(rows('class')).toEqual([['Knight', 2, 1], ['unknown', 1, 0]]);
    expect(rows('guilded')).toEqual([['first_day', 1, 0], ['never', 2, 1]]);
    expect(report.totals.players).toBe(3);
  });

  it('dates the tutorial by the chosen quest, for tracked people only, and follows a new choice', async () => {
    const analytics = await service();
    facts.ann = FRESH;
    send(analytics, 'a', [view('map')], 'ann');
    questTimes = { 'ann:q1': START + 5 * MINUTE, 'stranger:q1': START, 'ann:q2': START + 9 * MINUTE };
    expect(step((await analytics.report(7, false)).milestones, 'tutorial_done')).toBeUndefined();

    analytics.setTutorialQuest('q1');
    expect(step((await analytics.report(7, false)).milestones, 'tutorial_done')).toMatchObject({ count: 1, medianMs: 5 * MINUTE });
    analytics.setTutorialQuest('q2');
    await analytics.stop();

    const again = await service();
    const report = await again.report(7, false);
    expect(report.tutorialQuestId).toBe('q2');
    expect(step(report.milestones, 'tutorial_done')).toMatchObject({ medianMs: 9 * MINUTE });
    again.setTutorialQuest(null);
    expect(step((await again.report(7, false)).milestones, 'tutorial_done')).toBeUndefined();
  });
});

describe('the quest that ends the tutorial', () => {
  const stepOf = async (analytics: AnalyticsService) => (await analytics.report(7, false)).milestones.find(row => row.id === 'tutorial_done');

  it('is the one marked in content unless staff chose another, and follows a deploy', async () => {
    const analytics = await service();
    facts.ann = FRESH;
    questTimes = { 'ann:q1': START + 5 * MINUTE, 'ann:q2': START + 9 * MINUTE, 'ann:q3': START + 7 * MINUTE };
    marked = { id: 'q1', name: 'One' };
    send(analytics, 'a', [view('map')], 'ann');
    expect(await stepOf(analytics)).toMatchObject({ count: 1, medianMs: 5 * MINUTE });

    marked = { id: 'q2', name: 'Two' };
    analytics.start();
    await analytics.stop();
    expect(analytics['state'].people['u:ann'].steps.tutorial_done).toBe(START + 9 * MINUTE);

    analytics.setTutorialQuest('q3');
    expect(await stepOf(analytics)).toMatchObject({ medianMs: 7 * MINUTE });
    expect(await analytics.report(7, false)).toMatchObject({ tutorialQuestId: 'q3', chosenTutorialQuestId: 'q3', contentTutorialQuest: marked });
    analytics.setTutorialQuest(null);
    expect(await stepOf(analytics)).toMatchObject({ medianMs: 9 * MINUTE });
    marked = null;
    expect(await stepOf(analytics)).toBeUndefined();
  });

  it('dates people who stay away when the boot that first sees the mark is interrupted', async () => {
    const person = { firstSeen: START, lastSeen: START, username: 'ann', days: [dayNumber(START)], steps: { class_chosen: START }, level: 1, device: 'phone' };
    await writeFile(path.join(dir, 'state.json'), JSON.stringify({ trackingSince: START, people: { 'u:ann': person }, aliases: {}, openVisits: {} }));
    marked = { id: 'q1', name: 'One' };
    await (await service()).stop();
    questTimes = { 'ann:q1': START + 5 * MINUTE };
    const analytics = await service();
    analytics.start();
    await analytics.stop();
    expect(await stepOf(analytics)).toMatchObject({ count: 1, medianMs: 5 * MINUTE });
  });

  it('keeps the dates of a state file from before the marked quest counted', async () => {
    const person = { firstSeen: START, lastSeen: START, username: 'ann', days: [dayNumber(START)], steps: { class_chosen: START, tutorial_done: START + MINUTE }, level: 1, device: 'phone' };
    await writeFile(path.join(dir, 'state.json'), JSON.stringify({ trackingSince: START, people: { 'u:ann': person }, aliases: {}, openVisits: {}, tutorialQuestId: 'q1' }));
    marked = { id: 'q2', name: 'Two' };
    const analytics = await service();
    expect(await stepOf(analytics)).toMatchObject({ count: 1, medianMs: MINUTE });
  });
});

describe('new players by invite', () => {
  const account = (username: string, over: Partial<AnalyticsAccount> = {}): AnalyticsAccount => ({ username, createdAt: START, isStaff: false, invited: false, ...over });

  it('puts invited players beside the others, each step by the same rule as the funnel', async () => {
    const analytics = await service();
    accounts = [account('ann', { invited: true }), account('bob'), account('old', { invited: true, createdAt: START - 40 * DAY_MS }), account('boss', { invited: true, isStaff: true }), account('optedout', { invited: true })];
    facts = { ann: { ...FRESH, level: 1 }, bob: FRESH, old: FRESH, boss: FRESH };
    send(analytics, 'visitor', [view('login')]);
    analytics.recordBatch({ visitId: 'visit-0001', device: 'phone', events: [view('username')] }, { deviceToken: 'unnamed', signedIn: true });
    for (const name of ['ann', 'bob', 'boss']) send(analytics, name, [view('map')], name);
    analytics.recordBatch({ visitId: 'visit-0001', device: 'phone', events: [view('map')] }, { deviceToken: 'old', signedIn: true, username: 'old', accountCreatedAt: START - 40 * DAY_MS });
    now += 10 * MINUTE;
    facts.ann = { ...FRESH, level: 3, isPartied: true };
    analytics.samplePlayer('ann');

    const { firstSessions, funnel } = await analytics.report(7, false);
    const counts = (id: string) => {
      const row = firstSessions.find(r => r.id === id)!;
      return [row.everyone, row.invited, row.others].map(cell => `${cell.count}/${cell.of}`);
    };
    expect(firstSessions.map(row => row.id)).toEqual(['signed_in', 'class_chosen', 'first_kill', 'level_2', 'level_3', 'level_5', 'quest_done', 'partied', 'day_2', 'day_7']);
    expect(counts('signed_in')).toEqual(['3/3', '1/1', '1/1']);
    expect(counts('class_chosen')).toEqual(['2/3', '1/1', '1/1']);
    expect(counts('first_kill')).toEqual(['1/3', '1/1', '0/1']);
    expect(counts('partied')).toEqual(['1/3', '1/1', '0/1']);
    expect(counts('day_2')).toEqual(['0/0', '0/0', '0/0']);
    expect(firstSessions.find(row => row.id === 'level_3')!.invited.medianMs).toBe(10 * MINUTE);
    for (const id of ['signed_in', 'first_kill', 'level_3']) expect(firstSessions.find(row => row.id === id)!.everyone.count, id).toBe(count(funnel, id));

    marked = { id: 'q', name: 'Q' };
    expect((await analytics.report(7, false)).firstSessions.map(row => row.id).slice(2, 5)).toEqual(['first_kill', 'tutorial_done', 'level_2']);
  });

  it('counts a return only once that day has passed', async () => {
    const analytics = await service();
    accounts = [account('ann', { invited: true }), account('bob')];
    facts = { ann: FRESH, bob: FRESH };
    for (const name of ['ann', 'bob']) send(analytics, name, [view('map')], name);
    const returns = async () => (await analytics.report(30, false)).firstSessions.filter(row => row.id.startsWith('day_')).map(({ invited, others }) => [invited.count, invited.of, others.count, others.of]);
    now = START + DAY_MS;
    send(analytics, 'ann', [view('map')], 'ann');
    expect(await returns()).toEqual([[0, 0, 0, 0], [0, 0, 0, 0]]);
    now = START + 2 * DAY_MS;
    expect(await returns()).toEqual([[1, 1, 0, 1], [0, 0, 0, 0]]);
    now = START + 6 * DAY_MS;
    send(analytics, 'bob', [view('map')], 'bob');
    now = START + 7 * DAY_MS;
    expect(await returns()).toEqual([[1, 1, 1, 1], [0, 1, 1, 1]]);
  });

  it('splits and filters who comes back by invite, for players here before the split existed', async () => {
    const analytics = await service();
    facts = { ann: FRESH, bob: FRESH };
    for (const name of ['ann', 'bob']) send(analytics, name, [view('map')], name);
    accounts = [account('ann', { invited: true }), account('bob')];
    const { splits } = await analytics.report(7, false);
    expect(splits.find(split => split.id === 'invited')!.rows.map(row => [row.label, row.players])).toEqual([['Yes', 1], ['No', 1]]);
    for (const invited of [true, false]) {
      expect((await analytics.report(7, false, { invited })).splits.find(split => split.id === 'invited')!.rows).toMatchObject([{ id: invited ? 'yes' : 'no', players: 1 }]);
    }
  });

  it('names an invite link as where people came from, signed in or not', async () => {
    const analytics = await service();
    send(analytics, 'a', [view('login')], undefined, { source: 'friend-invite' });
    expect((await analytics.report(7, false)).sources).toEqual([{ id: 'friend-invite', label: 'A friend\'s invite link', count: 1 }]);
  });

  it('never says a player who already had an account came by the invite link they opened later', async () => {
    const analytics = await service();
    send(analytics, 'a', [view('map')], 'ann');
    send(analytics, 'c', [view('login')], undefined, { source: 'news.example' });
    send(analytics, 'c', [view('map')], 'bob');
    now += 5 * DAY_MS;
    for (const [device, username, accountCreatedAt] of [['b', 'ann', START], ['d', 'bob', START], ['e', 'untracked', START], ['f', 'new', now + MINUTE]] as const) {
      const batch = { visitId: 'visit-0002', device: 'phone', events: [view('login')], source: 'friend-invite' };
      analytics.recordBatch(batch, { deviceToken: device, signedIn: false });
      analytics.recordBatch(batch, { deviceToken: device, signedIn: true, username, accountCreatedAt });
    }
    expect(Object.values(analytics['state'].people).map(person => [person.username, person.source])).toEqual(expect.arrayContaining([
      ['ann', undefined], ['bob', 'news.example'], ['untracked', undefined], ['new', 'friend-invite'],
    ]));
  });
});

describe('who comes back', () => {
  async function played(days: Record<string, number[]>): Promise<AnalyticsService> {
    const analytics = await service();
    const last = Math.max(...Object.values(days).flat());
    for (let day = 0; day <= last; day++) {
      now = START + day * DAY_MS;
      for (const [name, on] of Object.entries(days)) if (on.includes(day)) send(analytics, name, [view('map')], name);
    }
    return analytics;
  }

  it('splits return rates and narrows them with a filter', async () => {
    facts = {
      ann: { ...FRESH, className: 'Mage', isPartied: true, guildJoinedAt: START + 3 * DAY_MS },
      bob: FRESH,
      cat: { ...FRESH, level: 6 },
    };
    const analytics = await played({ ann: [0, 3], bob: [0], cat: [0, 1] });
    now = START + 5 * DAY_MS;
    const report = await analytics.report(7, false);
    const rows = (id: string) => Object.fromEntries(report.splits.find(s => s.id === id)!.rows.map(row => [row.id, [row.players, row.returns[0].returned]]));
    expect(rows('class')).toEqual({ Knight: [2, 1], Mage: [1, 1] });
    expect(rows('partied')).toEqual({ first_day: [1, 1], never: [2, 1] });
    expect(rows('guilded')).toEqual({ later: [1, 1], never: [2, 1] });
    expect(rows('level')).toEqual({ 1: [2, 1], '5-9': [1, 1] });

    const knights = await analytics.report(7, false, { className: 'Knight', guilded: false, levels: '1' });
    expect(knights.returnRates[0]).toEqual({ days: 1, eligible: 1, returned: 0 });
    expect(knights.cohorts).toMatchObject([{ size: 1 }]);
    expect(knights.filterOptions.classes.map(c => c.count)).toEqual([2, 1]);
    expect(knights.totals.players).toBe(3);
  });

  it('measures breaks in whole days off, and never calls today one', async () => {
    facts = { ann: FRESH, bob: FRESH };
    const analytics = await played({ ann: [0, 1, 9, 10], bob: [0, 2] });
    now = START + 11 * DAY_MS;
    const { breaks } = await analytics.report(30, false);
    expect(breaks.lengths.map(b => b.count)).toEqual([1, 0, 1, 0, 0]);
    expect(breaks.typicalDays).toBe(4);
    expect(breaks.comebacks).toEqual([
      { days: 3, away: 2, returned: 1 }, { days: 7, away: 2, returned: 1 }, { days: 14, away: 0, returned: 0 }, { days: 30, away: 0, returned: 0 },
    ]);
    expect(breaks.daysPerWeek.map(b => b.count)).toEqual([0, 2, 0, 0, 0]);
  });

  it('refuses a filter it does not know', () => {
    expect(parsePlayerFilter({ class: 'Mage', levels: '5-9', device: 'phone', partied: 'yes', guild: 'no', invited: 'yes', source: 'direct', days: '7' }))
      .toEqual({ className: 'Mage', levels: '5-9', device: 'phone', partied: true, guilded: false, invited: true, source: 'direct' });
    expect(parsePlayerFilter({ class: '' })).toEqual({});
    for (const bad of [{ class: 'Ninja' }, { levels: '3' }, { partied: 'constructor' }, { invited: 'maybe' }, { source: ['a'] }, { source: 'x'.repeat(61) }]) expect(parsePlayerFilter(bad)).toBeNull();
  });
});

describe('analytics days', () => {
  it('finds the Monday of a week', () => {
    expect(dayKey(mondayOf(dayNumber(Date.UTC(2026, 11, 21))) * DAY_MS)).toBe('2026-12-21');
    expect(dayKey(mondayOf(dayNumber(Date.UTC(2026, 11, 27))) * DAY_MS)).toBe('2026-12-21');
  });
});
