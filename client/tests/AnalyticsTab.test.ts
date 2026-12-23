import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ITEM_OUTCOMES, OUTCOME_ALL } from '@idle-party-rpg/shared';
import type { AnalyticsHours, AnalyticsPathCell, AnalyticsReport, FightResult, OutcomeFightRow, OutcomeItemRow, OutcomePriceRow, OutcomeReport, OutcomeSkillRow, OutcomeXpCell } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { change, line, netColumns, share, sortRows } from '../src/admin/analytics/charts';
import { hoursHtml, shiftHours } from '../src/admin/analytics/hoursView';
import { newPlayerPathHtml } from '../src/admin/analytics/newPlayerPath';
import { analyticsReportHtml } from '../src/admin/analytics/peopleView';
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
const skill = (id: string, over: Partial<OutcomeSkillRow> = {}): OutcomeSkillRow => ({
  id, label: id, className: 'Knight', type: 'passive', unlockLevel: 1, available: 0, equipped: 0, medianLevel: null, equips: 0, unequips: 0, ignored: false, ...over,
});
const price = (id: string, over: Partial<OutcomePriceRow>): OutcomePriceRow => ({
  id, label: id, rarity: 'common', listed: 0, unsold: 0, sales: 0, units: 0, gold: 0, average: null, previousAverage: null, value: null, daily: [], ...over,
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
  totals: [
    { id: 'level_up', label: 'Levels gained', count: 12, previous: 10 },
    { id: 'gold_fights', label: 'Gold from fights', count: 110, previous: 0 }, { id: 'gold_spent', label: 'Gold spent in shops', count: 60, previous: 0 }, { id: 'gold_refunds', label: 'Gold back', count: 5, previous: 0 },
  ],
  xp: [xpCell('Knight', OUTCOME_ALL, 150), xpCell('Mage', OUTCOME_ALL, null), xpCell('Knight', '2-4', 77)],
  xpSources: [{ className: 'Knight', label: 'Knight', fights: 3, quests: 1, dungeons: 0, bosses: 0 }],
  zones: [fights('calm', { win: 99, wipe: 1 }), fights('deadly', { win: 10, wipe: 10 }), fights('rare', { wipe: 3 })],
  encounters: [], floors: [], rooms: [], parties: [],
  items: [item('ore', { counts: { dropped: 9 } }), item('helm', { slot: 'head', rarity: 'rare', ignored: true, counts: { dropped: 40, sold: 2 } })],
  gold: {
    daily: [{ day: '2026-12-20', made: 100, spent: 10, refunded: 5 }, { day: '2026-12-21', made: 10, spent: 60, refunded: 0 }],
    purses: [
      { band: OUTCOME_ALL, players: 6, total: 1234, topShare: 0.5, percentiles: { p10: 1, p25: 2, median: 333, p75: 4, p90: 5 } },
      { band: '1', players: 1, total: 7, topShare: null, percentiles: null },
    ],
    held: { purses: 600, banks: 300, mail: 100, trades: 0, tips: 0 },
  },
  market: {
    daily: [{ day: '2026-12-20', sales: 0, gold: 0, fees: 0 }, { day: '2026-12-21', sales: 9, gold: 4321, fees: 216 }],
    items: [
      price('<vest>', { gold: 4000, sales: 6, units: 8, average: 500, previousAverage: 400, value: 90, listed: 12, unsold: 2, daily: [null, 500] }),
      price('ore', { gold: 321, sales: 5, units: 107, average: 3.04, daily: [null, 3.04] }),
      price('rare', { gold: 0, listed: 1 }),
    ],
  },
  skills: [skill('guard', { available: 10, equipped: 4 }), skill('<shout>', { className: 'Mage', available: 8, ignored: true }), skill('new', { available: 2, equipped: 2 })],
  groups: {
    characters: 6, partied: 3, parties: 4, averageSize: 1.5, sizes: [{ id: '1', label: 'Alone', count: 3 }], withHires: 1,
    hires: [{ id: '<Bo>', label: '<Bo>', count: 1 }], combos: [{ id: 'k', label: 'Knight + Mage', count: 1 }],
    daily: [{ day: '2026-12-20', players: 0, partied: 0, minutes: 0, partiedMinutes: 0, averageSize: null }, { day: '2026-12-21', players: 4, partied: 2, minutes: 100, partiedMinutes: 25, averageSize: 1.4 }],
  },
};

/** Monday 00:00 UTC, twice with two people; one of them new, once. */
const hours: AnalyticsHours = {
  samples: new Array<number>(168).fill(2),
  everyone: new Array<number>(168).fill(0).with(0, 4),
  newPeople: new Array<number>(168).fill(0).with(0, 1),
};

const rate = { days: 1, eligible: 4, returned: 1 };
const people: AnalyticsReport = {
  rangeDays: 30, from: 'a', to: 'b', trackingSince: '2026-12-01T00:00:00Z', includesStaff: false,
  totals: { visitors: 4, players: 4, newPeople: 4, newAccounts: 4, visits: 4, medianVisitMs: 1000 },
  daily: [{ day: '2026-12-21', visitors: 1, players: 1, newAccounts: 1, visits: 1, medianVisitMs: 1 }],
  funnel: [{ id: 'opened', label: 'Opened', count: 4, medianMs: 0, timed: 4 }, { id: 'level_3', label: 'Reached level 3', count: 2, medianMs: 3 * 86_400_000, timed: 2 }],
  firstSessions: [], milestones: [], milestoneBase: 4, quiet: { quietDays: 3, total: 0, lastViews: [], furthestSteps: [], levels: [], social: [{ id: 'partied', label: 'Partied with another player', players: 4, left: 1 }] },
  hours,
  views: [], unopenedViews: [], actions: [], devices: [], sources: [], levels: [], classes: [], classLevels: [],
  filter: {}, filterOptions: { classes: [{ id: 'Mage', label: 'Mage', count: 2 }], devices: [], sources: [{ id: '"><b>', label: '"><b>', count: 1 }], levels: [] },
  splits: [{ id: 'class', label: 'Class', rows: [{ id: 'Mage', label: 'Mage', players: 4, returns: [rate, rate, rate] }] }],
  breaks: { daysPerWeek: [], lengths: [], typicalDays: null, comebacks: [{ days: 7, away: 0, returned: 0 }] },
  tutorialQuestId: null, chosenTutorialQuestId: null, contentTutorialQuest: null, returnRates: [rate], cohorts: [],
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

describe('new players by invite', () => {
  const cell = (count: number, of: number, medianMs: number | null = null): AnalyticsPathCell => ({ count, of, medianMs });
  const rowsOf = (html: string): string[][] => {
    const root = document.createElement('div');
    root.innerHTML = html;
    return [...root.querySelectorAll('tr')].map(tr => [...tr.children].map(td => td.textContent!));
  };
  const path = (invited: number, report: Partial<AnalyticsReport> = {}): string => newPlayerPathHtml({
    rangeDays: 30,
    tutorialQuestId: 'q1',
    trackingSince: '2026-12-01T00:00:00Z',
    firstSessions: [
      { id: 'signed_in', label: 'Signed in', everyone: cell(40, 40, 60_000), invited: cell(invited, invited), others: cell(20, 20, 60_000) },
      { id: 'day_7', label: '<day 7>', everyone: cell(5, 10), invited: cell(0, 0), others: cell(5, 10) },
    ],
    ...report,
  });

  it('shows shares with their base, and tells a day not passed from an empty column', () => {
    const [head, first, day] = rowsOf(path(20));
    expect(head).toEqual(['Step', 'Everyone (40)', 'Friend\'s invite (20)', 'No invite (20)']);
    expect(first).toEqual(['Signed in', '100%40/401m 0s', '100%20/20', '100%20/201m 0s']);
    expect(day).toEqual(['<day 7>', '50%5/10', 'Too soon', '50%5/10']);
    expect(rowsOf(path(0))[2][2]).toBe('—');
  });

  it('warns of small numbers only for a column that has some', () => {
    expect(path(19)).toContain('Small numbers');
    expect(path(20)).not.toContain('Small numbers');
    expect(path(0)).not.toContain('Small numbers');
  });

  it('explains a missing tutorial step and a day 7 the range can\'t show', () => {
    expect(path(20)).not.toMatch(/Pick 30 days|Finishing the tutorial/);
    expect(path(20, { rangeDays: 7 })).toContain('Pick 30 days');
    expect(path(20, { tutorialQuestId: null })).toContain('Finishing the tutorial is left out');
  });

  it('asks for invited players only', async () => {
    choose('player-invited', 'yes');
    await settle();
    expect(calls.at(-1)!.url).toContain('invited=yes');
  });

  it('names the quest marked in content and says when the staff choice differs from it', () => {
    const contentTutorialQuest = { id: 'q1', name: '<Steps>' };
    const same = analyticsReportHtml({ ...people, tutorialQuestId: 'q1', contentTutorialQuest });
    expect(same).toContain('Use the quest marked in content (&lt;Steps&gt;)');
    expect(same).not.toContain('Friend invites don\'t follow this choice');
    const differs = analyticsReportHtml({ ...people, tutorialQuestId: 'q2', chosenTutorialQuestId: 'q2', contentTutorialQuest });
    expect(differs).toContain('Friend invites don\'t follow this choice');
    expect(differs).toContain('“&lt;Steps&gt;”');
    expect(differs).toContain('q2 (not in this version)');
  });
});

describe('gold, skills and parties', () => {
  it('shows gold made and spent, and no spread for too few characters', async () => {
    await show('gold');
    const text = container.textContent!;
    expect(text).toContain('+45');
    expect(text).toContain('-50');
    expect(text).toContain('333');
    expect([...container.querySelectorAll('tr')].find(row => row.firstElementChild?.textContent === '1')!.textContent).toContain('Too few');
  });

  it('says how much of the gold made costs take, and where all of it is', async () => {
    await show('gold');
    expect(container.textContent).toContain('Costs took 50% of the gold made');
    expect(container.textContent).not.toContain('In the period before:');
    expect(container.textContent).toContain('1,000 gold in all');
    expect(container.textContent).toContain('300 (30%)');
    expect(container.textContent).toContain('The purse of a suspended player is left out.');
  });

  it('names every table that takes the focus, each by its own name', async () => {
    for (const view of ['people', 'totals', 'xp', 'gold', 'skills', 'groups', 'prices']) {
      await show(view);
      const wraps = [...container.querySelectorAll('.admin-table-wrap[tabindex]')];
      const names = wraps.map(wrap => wrap.getAttribute('aria-label'));
      expect(wraps.length, view).toBeGreaterThan(0);
      expect(wraps.every(wrap => wrap.getAttribute('role') === 'region'), view).toBe(true);
      expect(names.every(Boolean) && new Set(names).size === names.length, view).toBe(true);
    }
  });

  it('gives no share for a skill few could equip, lists ignored ones and filters by class', async () => {
    await show('skills');
    const row = (name: string) => [...container.querySelectorAll('tr')].filter(tr => tr.firstElementChild?.textContent === name).at(-1)!.textContent;
    expect(row('guard')).toContain('40%');
    expect(row('new')).toContain('Too few');
    expect(container.innerHTML).toContain('&lt;shout&gt;');
    expect(names()[0]).toBe('<shout>');
    choose('skillClass', 'Mage');
    expect(names()).toEqual(['<shout>', '<shout>']);
  });

  it('shows who plays together, skipping days with nobody', async () => {
    await show('groups');
    expect(container.textContent).toContain('50% (3)');
    expect(container.innerHTML).toContain('&lt;Bo&gt;');
    expect(names()).toEqual(['2026-12-21']);
    expect(container.querySelector('tbody')!.textContent).toContain('25%');
  });

  it('shows how many left among those who joined others', () => {
    expect(container.textContent).toContain('25% (1)');
  });
});

describe('Market prices', () => {
  const cells = (name: string) => [...[...container.querySelectorAll('tr')].find(row => row.firstElementChild?.textContent === name)!.children].map(td => td.textContent);

  it('lists what sells, and gives no average for a few sales', async () => {
    await show('prices');
    expect(container.innerHTML).toContain('&lt;vest&gt;');
    expect(cells('<vest>')).toEqual(['<vest>', '500', '400', '+25%', '90', '6', '8', '4,000', '12', '2', '80%']);
    expect(cells('ore').slice(0, 5)).toEqual(['ore', '3', '—', '—', '—']);
    expect(cells('rare')[1]).toBe('Too few sales');
    control<HTMLButtonElement>('sort-prices-average').click();
    expect(cells('<vest>')[1]).toBe('500');
  });

  it('shows the price of the item picked, and only offers items with one', async () => {
    await show('prices');
    expect([...control<HTMLSelectElement>('priceItem').options].map(o => o.value)).toEqual(['<vest>', 'ore']);
    expect(container.querySelector('.analytics-line')!.innerHTML).toContain('2026-12-21: 500 gold');
    choose('priceItem', 'ore');
    expect(container.querySelector('.analytics-line')!.innerHTML).toContain('2026-12-21: 3 gold');
    expect(container.querySelector('.analytics-line')!.innerHTML).toContain('2026-12-20: no sales');
    expect(document.activeElement).toBe(control('priceItem'));
  });
});

describe('when people play', () => {
  const grid = (html: string): string[][] => {
    const root = document.createElement('div');
    root.innerHTML = html;
    return [...root.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent!));
  };

  it('moves the week to the reader\'s own hours, over the week\'s end too', () => {
    const week = Array.from({ length: 168 }, (_, i) => i);
    expect(shiftHours(week, 2)[2]).toBe(0);
    expect(shiftHours(week, -5)[163]).toBe(0);
    expect(grid(hoursHtml(hours, { hoursZone: 'utc', hoursWho: 'everyone' }, -5))[0][0]).toBe('2.0');
    expect(grid(hoursHtml(hours, { hoursZone: 'local', hoursWho: 'everyone' }, -5))[6][19]).toBe('2.0');
    expect(grid(hoursHtml(hours, { hoursZone: 'local', hoursWho: 'new' }, 1))[0][1]).toBe('0.5');
  });

  it('tells an hour not recorded from an empty one', () => {
    const cells = grid(hoursHtml({ ...hours, samples: hours.samples.with(5, 0) }, { hoursZone: 'utc', hoursWho: 'everyone' }, 0));
    expect([cells[0][5], cells[0][6]]).toEqual(['—', '0']);
  });

  it('changes from the page, without asking the server again', async () => {
    const asked = calls.length;
    choose('hoursWho', 'new');
    expect(container.querySelector('.analytics-heat')!.textContent).toContain('0.5');
    expect(calls).toHaveLength(asked);
    expect(document.activeElement).toBe(control('hoursWho'));
  });
});

describe('chart helpers', () => {
  it('draws days below zero under the line', () => {
    const root = document.createElement('div');
    root.innerHTML = netColumns([{ day: 'a', n: 30 }, { day: 'b', n: -10 }], d => d.n, String);
    const [up, down] = [...root.querySelectorAll<HTMLElement>('.analytics-column > span')].map(bar => [bar.style.height, bar.style.bottom]);
    expect([up, down]).toEqual([['75%', '25%'], ['25%', '0%']]);
  });

  it('breaks a line where there is no value', () => {
    const root = document.createElement('div');
    root.innerHTML = line([1, 2, null, 3, null, 5, 4].map((n, i) => ({ day: `d${i}`, n })), d => d.n, String, 'none');
    expect([...root.querySelectorAll('polyline')].map(l => l.getAttribute('points'))).toEqual(['0.5,95 1.5,72.5', '5.5,5 6.5,27.5']);
    expect(root.querySelectorAll('.analytics-point > span')).toHaveLength(5);
    expect(root.textContent).toContain('Highest: 5Lowest: 1');
  });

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
