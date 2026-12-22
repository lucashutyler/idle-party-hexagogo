import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ITEM_OUTCOMES, OUTCOME_ALL } from '@idle-party-rpg/shared';
import type { AnalyticsRange, FightResult, OutcomeReport } from '@idle-party-rpg/shared';
import { BALANCE_CACHE_MS, BALANCE_CALLS, BalanceStats } from '../src/mcp/BalanceStats.js';
import type { BalanceQuery } from '../src/mcp/BalanceStats.js';
import { getBalanceStats } from '../src/mcp/tools/balanceTools.js';

const fights = (id: string, win: number, wipe: number) => ({
  id, label: `The ${id}`, fights: win + wipe, results: { win, wipe, stall: 0, retreat: 0, run: 0 } as Record<FightResult, number>,
});
const xp = (className: string, band: string, xpPerHour: number | null) => ({
  className, band, party: OUTCOME_ALL, players: 4, fights: 10, wins: 5, ms: 1, xpPerHour, previous: { players: 0, fights: 0, wins: 0, ms: 0, xpPerHour: null }, daily: [],
});
const skill = (id: string, className: string, available: number, equipped: number) =>
  ({ id, label: id, className, type: 'passive', unlockLevel: 1, available, equipped, medianLevel: 4, equips: 0, unequips: 0, ignored: false });
const item = (id: string, dropped: number) =>
  ({ id, label: id, rarity: 'common', slot: null, held: 1, worn: 0, ignored: false, counts: { ...Object.fromEntries(Object.keys(ITEM_OUTCOMES).map(k => [k, 0])), dropped } });

const report = {
  rangeDays: 30, from: 'a', to: 'b', recordedDays: 3, levelBands: ['1', '2-4'], classes: [], daily: [],
  totals: [{ id: 'gold_fights', label: 'Gold from fights', count: 9, previous: 1 }, { id: 'level_up', label: 'Levels', count: 5, previous: 0 }],
  xp: [xp('Knight', OUTCOME_ALL, 100), xp('Mage', OUTCOME_ALL, null), xp('Mage', '2-4', 70)],
  zones: [fights('calm', 30, 0), fights('deadly', 10, 15), fights('thin', 0, 3)],
  rooms: [fights('r1', 20, 5), fights('r2', 20, 0)], encounters: [], floors: [],
  parties: [{ ...fights('Knight,Mage+1', 20, 0), band: OUTCOME_ALL }, { ...fights('Knight+0', 20, 0), band: OUTCOME_ALL }],
  items: [item('ore', 40), item('gem', 2)],
  skills: [skill('guard', 'Knight', 9, 3), skill('bolt', 'Mage', 2, 2)],
  gold: { daily: [], purses: [
    { band: OUTCOME_ALL, players: 9, total: 90, topShare: 0.5, percentiles: { p10: 1, p25: 2, median: 3, p75: 4, p90: 5 } },
    { band: '1', players: 1, total: 7, topShare: null, percentiles: null },
  ] },
  groups: { characters: 9, partied: 3, parties: 7, averageSize: 1.28571, sizes: [], withHires: 1, hires: [{ id: 'Bo', label: 'Bo', count: 1 }], combos: [{ id: 'k', label: 'Knight + Mage', count: 3 }], daily: [] },
} as unknown as OutcomeReport;

let now: number;
let load: ReturnType<typeof vi.fn<(days: AnalyticsRange) => Promise<OutcomeReport>>>;
let stats: BalanceStats;
const ask = async (query: BalanceQuery = {}, caller = 'boss'): Promise<any> => stats.query(caller, query);

beforeEach(() => {
  now = 0;
  load = vi.fn(async () => report);
  stats = new BalanceStats({ report: load, zoneOfRoom: id => (id === 'r1' ? 'deadly' : 'calm') }, () => now);
});

describe('BalanceStats', () => {
  it('drops thin samples and says how many', async () => {
    const all = await ask();
    expect(all.places.zones).toMatchObject({ tooFew: 1, notShown: 0, rows: [{ id: 'deadly', fights: 25, lostShare: 0.6 }, { id: 'calm', lostShare: 0 }] });
    expect(all.xp.map((row: { className: string }) => row.className)).toEqual(['Knight']);
    expect(all.items).toMatchObject({ tooFew: 1, rows: [{ id: 'ore' }] });
    expect(all.skills).toMatchObject({ tooFew: 1, rows: [{ id: 'guard', equippedShare: 0.333, medianLevel: null }] });
    expect(all.gold.held).toHaveLength(1);
    expect(all.gold.reasons.map((row: { id: string }) => row.id)).toEqual(['gold_fights']);
    expect(all.groups).toMatchObject({ partiedShare: 0.333, hires: [], combos: [{ name: 'Knight + Mage', parties: 3 }] });
  });

  it('narrows by class, level, zone, section and row count', async () => {
    expect(await ask({ sections: ['xp'], className: 'Mage', levels: '2-4' })).toMatchObject({ xp: [{ className: 'Mage', xpPerHour: 70 }] });
    expect(await ask({ sections: ['xp'] })).not.toHaveProperty('gold');
    const { places } = await ask({ zone: 'deadly' });
    expect(places.rooms.rows.map((row: { id: string }) => row.id)).toEqual(['r1']);
    expect(places).not.toHaveProperty('encounters');
    expect((await ask({ sections: ['parties'], className: 'Mage' })).parties.rows.map((row: { id: string }) => row.id)).toEqual(['Knight,Mage+1']);
    expect((await ask({ sections: ['places'], limit: 1 })).places.zones).toMatchObject({ notShown: 1, rows: [{ id: 'deadly' }] });
  });

  it('refuses filters that match nothing', async () => {
    expect((await ask({ levels: '7' })).error).toContain('2-4');
    expect((await ask({ zone: 'nowhere' })).error).toContain('nowhere');
    expect((await ask({ days: 8 as AnalyticsRange })).error).toContain('days');
  });

  it('limits calls for each admin, and reads the report at most once a minute', async () => {
    for (let i = 0; i < BALANCE_CALLS.limit; i++) expect(await ask()).not.toHaveProperty('error');
    expect((await ask()).error).toMatch(/Too many/);
    expect(await ask({}, 'other')).not.toHaveProperty('error');
    expect(load).toHaveBeenCalledTimes(1);
    now = BALANCE_CACHE_MS + 1;
    expect(await ask()).not.toHaveProperty('error');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks again after a failed read', async () => {
    load.mockRejectedValueOnce(new Error('disk'));
    expect(await getBalanceStats({ balance: stats, callerLabel: 'boss' }, {})).toEqual({ error: 'disk' });
    expect(await ask()).not.toHaveProperty('error');
  });

  it('says so when nothing is recorded', async () => {
    expect(await getBalanceStats({ callerLabel: 'boss' }, {})).toHaveProperty('error');
  });
});
