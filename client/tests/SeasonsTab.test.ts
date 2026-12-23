import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeasonAdminStatus, SeasonDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { SeasonsTab, readSeasonForm } from '../src/admin/tabs/SeasonsTab';

const QUARTERLY: SeasonDefinition = {
  id: 'q', name: 'Frost & Rime', description: 'Climb.', icon: '🍂', schedule: { kind: 'quarterly' },
  ladders: [
    { id: 'low', name: 'Low', board: { kind: 'player_xp', minLevel: 1, maxLevel: 20 }, rewards: [{ toRank: 1, cosmeticIds: ['early', 'medal'] }, { toRank: 5, cosmeticIds: ['gone'] }] },
    { id: 'guilds', name: 'Guilds', board: { kind: 'guild_xp' }, rewards: [] },
    { id: 'teams', name: 'Teams', board: { kind: 'arena', arenaId: 'pit' }, rewards: [] },
  ],
};
const ONCE: SeasonDefinition = {
  id: 'o', name: 'Once', description: 'Once.', schedule: { kind: 'once', startsAt: '2031-01-01T00:00:00.000Z', endsAt: '2031-02-01T00:00:00.000Z' },
  ladders: [{ id: 'clears', name: 'Clears', board: { kind: 'guild_clears' }, rewards: [] }],
};
const RUN = { startsAt: Date.parse('2027-01-01'), endsAt: Date.parse('2027-04-01') };
const STATUS: SeasonAdminStatus = {
  current: {
    ...RUN, occurrence: 'q@1', name: 'Frost', description: '',
    ladders: [{ id: 'low', name: 'Low', board: QUARTERLY.ladders[0].board, rewards: [], entrants: 1, rows: [{ rank: 1, name: '<b>Ada</b>', score: 1200 }] }],
  },
  past: [{ ...RUN, occurrence: 'p@1', name: 'Thaw', owed: 2, ladders: [{ id: 'low', name: 'Low', board: { kind: 'guild_xp' }, rows: [{ rank: 1, name: null, score: 5 }] }] }],
};

function context(seasons: SeasonDefinition[], { readOnly = false, isSuperAdmin = true, arenaName = '' } = {}): AdminContext {
  return {
    me: { isSuperAdmin },
    getDisplayContent: () => ({
      seasons: Object.fromEntries(seasons.map(s => [s.id, s])),
      arenas: { cave: { id: 'cave', name: 'Cave' }, ...(arenaName ? { pit: { id: 'pit', name: arenaName } } : {}) },
      cosmetics: { early: { id: 'early', kind: 'title', name: 'the Early' }, medal: { id: 'medal', kind: 'badge', name: 'Medal' }, moss: { id: 'moss', kind: 'dye', name: 'Moss' } },
    }),
    isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
}

function open(season: SeasonDefinition): void {
  new SeasonsTab().openEntry(season.id, context([season]));
  // happy-dom picks the wrong option of a select parsed inside other elements.
  for (const option of document.querySelectorAll<HTMLOptionElement>('select option[selected]')) option.closest('select')!.value = option.value;
  document.querySelector('#sef-kind')!.dispatchEvent(new Event('change', { bubbles: true }));
}
const click = (selector: string): void => document.querySelector<HTMLElement>(selector)!.click();

let requests: { url: string; body?: unknown }[];
let status: SeasonAdminStatus;

beforeEach(() => {
  requests = [];
  status = STATUS;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return new Response(JSON.stringify(url.endsWith('/end') ? { status: { past: [] } } : status), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function page(ctx: AdminContext): Promise<HTMLElement> {
  const el = document.createElement('div');
  new SeasonsTab().render(el, ctx);
  await vi.waitFor(() => expect(el.querySelector('#se-status')!.textContent).not.toContain('Loading'));
  return el;
}

describe('SeasonsTab', () => {
  it('lists seasons in words, and the one on this server', async () => {
    const el = await page(context([QUARTERLY, ONCE]));
    for (const text of ['Frost & Rime', 'Every quarter: until', 'Low (Player XP, levels 1 to 20)', 'Once: from', '2031', '<b>Ada</b>: 1,200', '2 player(s) still wait', 'A former player: 5']) {
      expect(el.textContent).toContain(text);
    }
    expect(el.querySelector('b')).toBeNull();
  });

  it('names the arena of a ladder, or gives its id once it has gone', async () => {
    status = { past: [{ ...RUN, occurrence: 'p@1', name: 'Thaw', ladders: [{ id: 't', name: 'Old teams', board: { kind: 'arena', arenaId: 'pit' }, rows: [] }] }] };
    const named = await page(context([QUARTERLY], { arenaName: 'The Pit' }));
    for (const text of ['Teams (Arena rating, The Pit)', 'Old teams (Arena rating, The Pit)']) expect(named.textContent).toContain(text);
    expect((await page(context([QUARTERLY]))).textContent).toContain('Teams (Arena rating, pit)');
  });

  it('shows a damaged one instead of failing', async () => {
    status = { past: [] };
    const el = await page(context([{ id: 'bad', name: 'Bad' } as SeasonDefinition]));
    expect(el.textContent).toContain('schedule must be');
    expect(el.textContent).toContain('No season is running.');
  });

  it('has no edit buttons on a published version, and ends seasons only for super admins', async () => {
    const plain = await page(context([QUARTERLY], { readOnly: true, isSuperAdmin: false }));
    expect(plain.querySelectorAll('button')).toHaveLength(0);
    const confirmed = vi.fn(() => false);
    vi.stubGlobal('confirm', confirmed);
    const el = await page(context([QUARTERLY], { readOnly: true }));
    const button = el.querySelector<HTMLElement>('.se-end[data-award="false"]')!;
    button.click();
    expect(requests.some(({ url }) => url.endsWith('/end'))).toBe(false);
    confirmed.mockReturnValue(true);
    button.click();
    await vi.waitFor(() => expect(el.textContent).toContain('No season is running.'));
    expect(requests.at(-1)).toEqual({ url: '/api/admin/season-status/end', body: { occurrence: 'q@1', award: false } });
  });

  it('gives back from the form what it opened with, a missing prize included', () => {
    const toTheSecond = { ...ONCE, schedule: { ...ONCE.schedule, startsAt: '2031-01-01T00:00:30.000Z' } } as SeasonDefinition;
    for (const season of [QUARTERLY, ONCE, toTheSecond]) {
      open(season);
      expect(readSeasonForm(document, season.id)).toEqual(season);
      document.body.innerHTML = '';
    }
  });

  it('offers titles and badges only, and adds and removes ladders and prizes', () => {
    open(QUARTERLY);
    expect([...document.querySelectorAll<HTMLOptionElement>('.se-prize')][0].textContent).not.toContain('Moss');
    click('.se-remove-reward');
    click('.se-remove-reward');
    click('.se-add-reward');
    click('#sef-add-ladder');
    const { ladders } = readSeasonForm(document, 'q');
    expect(ladders.map(l => l.rewards.length)).toEqual([1, 0, 0, 0]);
    expect(new Set(ladders.map(l => l.id)).size).toBe(4);
    click('.se-remove-ladder');
    expect(readSeasonForm(document, 'q').ladders).toHaveLength(3);
  });

  it('hides fields the choice doesn\'t use, and shows the times on the reader\'s clock', () => {
    open(ONCE);
    expect(document.querySelector<HTMLElement>('#sef-once')!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.se-levels')!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('.se-arena-field')!.hidden).toBe(true);
    expect(document.querySelector('.se-arena')!.textContent).toContain('Cave');
    expect(document.querySelector('#sef-times')!.textContent).toContain(new Date('2031-01-01T00:00:00Z').toLocaleString());
  });
});
