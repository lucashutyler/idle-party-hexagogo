import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ITEM_OUTCOMES, OUTCOME_ALL } from '@idle-party-rpg/shared';
import type { AnalyticsReport, FightResult, OutcomeFightRow, OutcomeItemRow, OutcomeReport, OutcomeXpCell } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { change, share, sortRows } from '../src/admin/analytics/charts';
import { wipeColor, wipeText } from '../src/admin/map/wipeLayer';
import { AnalyticsTab } from '../src/admin/tabs/AnalyticsTab';

const NONE: Record<FightResult, number> = { win: 0, wipe: 0, stall: 0, retreat: 0, run: 0 };
const fights = (id: string, results: Partial<Record<FightResult, number>>): OutcomeFightRow => {
  const all = { ...NONE, ...results };
  return { id, label: `<${id}>`, fights: Object.values(all).reduce((a, b) => a + b, 0), results: all };
};
const item = (id: string, over: Partial<Omit<OutcomeItemRow, 'counts'>> & { counts?: Partial<OutcomeItemRow['counts']> } = {}): OutcomeItemRow => ({
  id, label: id, rarity: 'common', slot: null, held: 0, worn: 0, ignored: false, ...over,
  counts: { ...Object.fromEntries(Object.keys(ITEM_OUTCOMES).map(k => [k, 0])), ...over.counts } as OutcomeItemRow['counts'],
});
const xpCell = (className: string, band: string, xpPerHour: number | null): OutcomeXpCell => ({
  className, band, party: OUTCOME_ALL, players: xpPerHour === null ? 1 : 5, fights: 10, wins: 9, ms: 3_600_000, xpPerHour,
  previous: { players: 5, fights: 5, wins: 5, ms: 1, xpPerHour: 100 }, daily: [null, xpPerHour],
});

const outcomes: OutcomeReport = {
  rangeDays: 30, from: '2026-12-20', to: '2026-12-21', recordedDays: 2, previousDays: 0, minPlayers: 3, minFights: 20,
  levelBands: ['1', '2-4'], classes: [{ id: 'Knight', label: 'Knight' }, { id: 'Mage', label: 'Mage' }],
  daily: [{ day: '2026-12-20', fights: 5, lost: 1, ms: 1000, levels: 0 }, { day: '2026-12-21', fights: 6, lost: 0, ms: 1000, levels: 2 }],
  fights: fights('fights', { win: 30, wipe: 10 }), previousFights: fights('fights', {}),
  totals: [{ id: 'level_up', label: 'Levels gained', count: 12, previous: 10 }],
  xp: [xpCell('Knight', OUTCOME_ALL, 150), xpCell('Mage', OUTCOME_ALL, null), xpCell('Knight', '2-4', 77)],
  xpSources: [{ className: 'Knight', label: 'Knight', fights: 3, quests: 1, dungeons: 0 }],
  zones: [fights('calm', { win: 99, wipe: 1 }), fights('deadly', { win: 10, wipe: 10 }), fights('rare', { wipe: 3 })],
  encounters: [], floors: [], rooms: [], parties: [],
  items: [item('ore', { counts: { dropped: 9 } }), item('helm', { slot: 'head', rarity: 'rare', ignored: true, counts: { dropped: 40, sold: 2 } })],
};

const rate = { days: 1, eligible: 4, returned: 1 };
const people: AnalyticsReport = {
  rangeDays: 30, from: 'a', to: 'b', trackingSince: '2026-12-01T00:00:00Z', includesStaff: false,
  totals: { visitors: 4, players: 4, newPeople: 4, newAccounts: 4, visits: 4, medianVisitMs: 1000 },
  daily: [{ day: '2026-12-21', visitors: 1, players: 1, newAccounts: 1, visits: 1, medianVisitMs: 1 }],
  funnel: [{ id: 'opened', label: 'Opened', count: 4, medianMs: 0, timed: 4 }, { id: 'level_3', label: 'Reached level 3', count: 2, medianMs: 3 * 86_400_000, timed: 2 }],
  milestones: [], milestoneBase: 4, quiet: { quietDays: 3, total: 0, lastViews: [], furthestSteps: [], levels: [] },
  views: [], unopenedViews: [], actions: [], devices: [], sources: [], levels: [], classes: [], classLevels: [],
  filter: {}, filterOptions: { classes: [{ id: 'Mage', label: 'Mage', count: 2 }], devices: [], sources: [{ id: '"><b>', label: '"><b>', count: 1 }], levels: [] },
  splits: [{ id: 'class', label: 'Class', rows: [{ id: 'Mage', label: 'Mage', players: 4, returns: [rate, rate, rate] }] }],
  breaks: { daysPerWeek: [], lengths: [], typicalDays: null, comebacks: [{ days: 7, away: 0, returned: 0 }] },
  tutorialQuestId: null, returnRates: [rate], cohorts: [],
};

let container: HTMLElement;
let tab: AnalyticsTab;
let calls: { url: string; body?: unknown }[];
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const control = <T extends HTMLElement>(name: string): T => container.querySelector<T>(`[data-control="${name}"]`)!;
const show = async (view: string) => {
  container.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)!.click();
  await settle();
};
const choose = (name: string, value: string) => {
  const select = control<HTMLSelectElement>(name);
  select.focus();
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};
const names = () => [...container.querySelectorAll('.analytics-body tbody tr td:first-child')].map(td => td.textContent);

beforeEach(async () => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return { ok: true, status: 200, json: async () => (url.includes('/outcomes') ? outcomes : people) };
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  tab = new AnalyticsTab();
  tab.render(container, { getDisplayContent: () => ({ quests: { q1: { id: 'q1', name: 'First <steps>' } } }) } as unknown as AdminContext);
  await settle();
});
afterEach(() => {
  tab.cleanup();
  container.remove();
  vi.unstubAllGlobals();
});

describe('AnalyticsTab', () => {
  it('shows the time to each step, and asks again when players are filtered', async () => {
    expect(container.textContent).toContain('3.0 days');
    expect(container.innerHTML).not.toContain('"><b>"><b>');
    choose('player-class', 'Mage');
    choose('player-source', '"><b>');
    await settle();
    expect(new URL(calls.at(-1)!.url, 'http://x').searchParams.get('class')).toBe('Mage');
    expect(new URL(calls.at(-1)!.url, 'http://x').searchParams.get('source')).toBe('"><b>');
  });

  it('saves the tutorial quest and reloads', async () => {
    choose('tutorial-quest', 'q1');
    await settle();
    await settle();
    expect(calls.at(-2)).toEqual({ url: '/api/admin/analytics/tutorial-quest', body: { questId: 'q1' } });
    expect(calls.at(-1)!.url).toContain('/api/admin/analytics?');
  });

  it('gives no XP rate for too few players, and keeps the focus on a changed filter', async () => {
    await show('xp');
    const mage = [...container.querySelectorAll('tr')].find(row => row.firstElementChild?.textContent === 'Mage')!;
    expect(mage.textContent).toContain('Too few players');
    expect(container.textContent).toContain('+50%');
    choose('xpBand', '2-4');
    expect(container.textContent).toContain('77 XP per hour'.split(' ')[0]);
    expect(document.activeElement).toBe(control('xpBand'));
  });

  it('ranks places by share lost, escapes names and leaves out thin samples', async () => {
    await show('fights');
    expect(names()).toEqual(['<deadly>', '<calm>']);
    expect(container.textContent).toContain('1 more had fewer than 20 fights and is left out.');
    control<HTMLButtonElement>('sort-zones-rate').click();
    expect(names()).toEqual(['<calm>', '<deadly>']);
  });

  it('sorts and filters items', async () => {
    await show('items');
    expect(names()).toEqual(['helm ignored', 'ore']);
    control<HTMLButtonElement>('sort-items-label').click();
    expect(names()).toEqual(['helm ignored', 'ore']);
    control<HTMLButtonElement>('sort-items-label').click();
    expect(names()).toEqual(['ore', 'helm ignored']);
    choose('slot', 'none');
    expect(names()).toEqual(['ore']);
    choose('rarity', 'rare');
    expect(container.textContent).toContain('No items match');
  });

  it('shows the totals against the period before', async () => {
    await show('totals');
    expect(container.textContent).toContain('+20%');
    expect(container.querySelector<HTMLElement>('[data-staff]')!.style.display).toBe('none');
  });
});

describe('chart helpers', () => {
  it('sorts nulls last either way', () => {
    const columns = [{ key: 'n', label: 'N', value: (row: { n: number | null }) => row.n }];
    const rows = [{ n: null }, { n: 1 }, { n: 2 }];
    expect(sortRows(rows, columns, { key: 'n', down: true }).map(r => r.n)).toEqual([2, 1, null]);
    expect(sortRows(rows, columns, { key: 'n', down: false }).map(r => r.n)).toEqual([1, 2, null]);
  });

  it('shows small shares with a decimal, and no change without a base', () => {
    expect([share(1, 200), share(1, 2), share(0, 0), share(0, 5)]).toEqual(['0.5%', '50%', '—', '0%']);
    expect([change(5, 0), change(null, 5), change(5, 10)]).toEqual(['—', '—', '-50%']);
  });

  it('colours a room only when enough fights happened there', () => {
    expect(wipeColor(fights('a', { wipe: 5 }))).toBe(wipeColor(undefined));
    expect(wipeColor(fights('a', { win: 10, wipe: 10 }))).not.toBe(wipeColor(fights('b', { win: 40 })));
    expect(wipeText(fights('a', { win: 2, wipe: 1, retreat: 1 }))).toBe('4 fights: 25% lost, 25% auto-retreated');
  });
});
