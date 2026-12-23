import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArenaAdminStatus, ArenaDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { ArenasTab, arenaStatusHtml, readArenaForm } from '../src/admin/tabs/ArenasTab';

const FULL: ArenaDefinition = {
  id: 'pit', name: 'Pit & Pendulum', description: 'Fight.', icon: '🏟️', teamSize: 3, maxSameClass: 2, minLevel: 10, maxLevel: 50, roundMinutes: 60, rules: { suddenDeathSeconds: 45 }, closed: true,
  tournaments: [
    { id: 'cup', name: 'Cup', schedule: { kind: 'weekly', days: [0, 6], time: '18:00', durationMinutes: 90 }, maxTeams: 8, roundMinutes: 15, rewards: [{ toPlace: 1, cosmeticIds: ['early', 'gone'] }, { toPlace: 4, cosmeticIds: ['medal'] }] },
    { id: 'one', name: 'Once', schedule: { kind: 'once', startsAt: '2031-01-01T00:00:00.000Z', endsAt: '2031-01-02T00:00:00.000Z' }, maxTeams: 32, roundMinutes: 5 },
  ],
};
const PLAIN: ArenaDefinition = { id: 'cave', name: 'Cave', description: 'Dark.', teamSize: 5, roundMinutes: 30 };
const STATUS: ArenaAdminStatus = {
  arenas: [{ id: 'pit', name: '<b>Pit</b>', active: 4, proposed: 1, sittingOut: 2, nextRoundAt: Date.parse('2031-01-01'), matchesLeft: 0, tournaments: [{ name: 'Cup', state: 'over', entrants: 8, owed: 3 }] }],
};

function context(arenas: ArenaDefinition[], readOnly = false): AdminContext {
  return {
    getDisplayContent: () => ({
      arenas: Object.fromEntries(arenas.map(a => [a.id, a])),
      cosmetics: { early: { id: 'early', kind: 'title', name: 'the Early' }, medal: { id: 'medal', kind: 'badge', name: 'Medal' }, moss: { id: 'moss', kind: 'dye', name: 'Moss' } },
    }),
    isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
}

function open(arena: ArenaDefinition, ctx = context([arena])): void {
  new ArenasTab().openEntry(arena.id, ctx);
  // happy-dom picks the wrong option of a select parsed inside other elements.
  for (const option of document.querySelectorAll<HTMLOptionElement>('select option[selected]')) option.closest('select')!.value = option.value;
}
const click = (selector: string): void => document.querySelector<HTMLElement>(selector)!.click();

let requests: { url: string; method?: string; body?: unknown }[];

beforeEach(() => {
  requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, method: init?.method, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    return new Response(JSON.stringify(url.includes('status') ? STATUS : { arenas: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function page(ctx: AdminContext): Promise<HTMLElement> {
  const el = document.createElement('div');
  new ArenasTab().render(el, ctx);
  await vi.waitFor(() => expect(el.querySelector('#ar-status')!.textContent).not.toContain('Loading'));
  return el;
}

describe('ArenasTab', () => {
  it('lists arenas in words, and those on this server', async () => {
    const el = await page(context([FULL, PLAIN]));
    for (const text of ['Pit & Pendulum', '3 players', 'Levels 10 to 50', 'Closed', 'Any level', 'Every 30 min', '<b>Pit</b>', '4 teams signed up, 2 of them sitting out', '3 player(s) still wait']) {
      expect(el.textContent).toContain(text);
    }
    expect(el.querySelector('b')).toBeNull();
    expect(arenaStatusHtml({ arenas: [] })).toContain('no arena');
  });

  it('shows a damaged one instead of failing, and no buttons on a published version', async () => {
    const el = await page(context([{ id: 'bad', name: 'Bad' } as ArenaDefinition], true));
    expect(el.textContent).toContain('teamSize must be');
    expect(el.querySelectorAll('button')).toHaveLength(0);
  });

  it('gives back from the form what it opened with, a missing prize included', () => {
    for (const arena of [FULL, PLAIN]) {
      open(arena);
      expect(readArenaForm(document, arena.id)).toEqual(arena);
      document.body.innerHTML = '';
    }
  });

  it('keeps the schedules of two tournaments apart', () => {
    open(FULL);
    const [cup, once] = document.querySelectorAll<HTMLElement>('.ar-tournament');
    expect(cup.querySelector<HTMLElement>('#wef-weekly')!.hidden).toBe(false);
    expect(once.querySelector<HTMLElement>('#wef-weekly')!.hidden).toBe(true);
  });

  it('offers titles and badges only, and adds and removes tournaments and prizes', () => {
    open(PLAIN);
    click('#arf-add-tournament');
    click('.ar-add-reward');
    expect(document.querySelector('.ar-prize')!.textContent).not.toContain('Moss');
    for (let i = 0; i < 4; i++) click('.ar-add-reward');
    const [added] = readArenaForm(document, 'cave').tournaments!;
    expect(added.rewards).toHaveLength(3);
    expect(added.id).toBeTruthy();
    click('.ar-remove-reward');
    expect(readArenaForm(document, 'cave').tournaments![0].rewards).toHaveLength(2);
    click('.ar-remove-tournament');
    expect(readArenaForm(document, 'cave')).not.toHaveProperty('tournaments');
  });

  it('saves to the version shown, and says what is wrong instead', async () => {
    const told = vi.fn();
    vi.stubGlobal('alert', told);
    const ctx = context([PLAIN]);
    open(PLAIN, ctx);
    document.querySelector<HTMLInputElement>('#arf-size')!.value = '9';
    click('#arf-save');
    expect(told).toHaveBeenCalledWith(expect.stringContaining('teamSize'));
    expect(requests).toEqual([]);
    document.querySelector<HTMLInputElement>('#arf-size')!.value = '4';
    click('#arf-save');
    await vi.waitFor(() => expect(ctx.rerenderTab).toHaveBeenCalled());
    expect(requests).toEqual([{ url: '/api/admin/arenas/cave?versionId=v1', method: 'PUT', body: { ...PLAIN, teamSize: 4 } }]);
  });
});
