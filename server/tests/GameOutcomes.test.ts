import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KILL_BEAT_MS, OUTCOME_ALL, RUN_AVAILABLE_MS, combatRealStepMs, resolveItemVariant, runeKey } from '@idle-party-rpg/shared';
import type { DungeonDefinition, ItemDefinition, MonsterDefinition, OutcomeReport, QuestDefinition } from '@idle-party-rpg/shared';
import type { AccountStore } from '../src/auth/AccountStore.js';
import { createOutcomeSources } from '../src/analytics/analyticsSources.js';
import { GameOutcomeRecorder, OUTCOME_RETENTION_DAYS } from '../src/analytics/GameOutcomeRecorder.js';
import type { OutcomeSources } from '../src/analytics/GameOutcomeRecorder.js';
import { JsonOutcomeStore } from '../src/analytics/OutcomeStore.js';
import type { OutcomeStore } from '../src/analytics/OutcomeStore.js';
import { MAX_TABLE_KEYS, OVERFLOW_KEY, fromDayData } from '../src/analytics/OutcomeTables.js';
import { DAY_MS, dayKey } from '../src/analytics/days.js';
import type { FightOutcome, GameOutcomeSink } from '../src/game/GameOutcomes.js';
import { MONSTERS, START, forecastWorld, joinAlice } from './forecastFixture.js';
import type { ForecastWorld, WorldOptions } from './forecastFixture.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const NOW = Date.UTC(2026, 11, 21, 12);
const HOUR = 3_600_000;
const TROOP = ['ann', 'bob', 'cat'];

let dir: string;
let now: number;

const sources = (over: Partial<OutcomeSources> = {}): OutcomeSources => ({
  isLeftOut: name => name.startsWith('staff'),
  labels: () => ({
    zone: id => (id === 'z' ? 'Zed Wilds' : undefined),
    encounter: () => undefined,
    dungeon: id => (id === 'den' ? 'Den' : undefined),
    room: () => undefined,
    item: id => ({ id, name: id === OVERFLOW_KEY ? 'x' : id, rarity: 'rare', value: 40, ...(id === 'helm' ? { equipSlot: 'head' } : {}) }) as ItemDefinition,
  }),
  holdings: () => new Map([['helm', { held: 4, worn: 1 }]]),
  goldHeld: () => ({ purses: 0, banks: 0, mail: 0, trades: 0, tips: 0 }),
  live: () => ({ characters: [], parties: [], skills: [] }),
  online: () => [],
  ...over,
});

async function recorder(store: OutcomeStore = new JsonOutcomeStore(dir), over: Partial<OutcomeSources> = {}): Promise<GameOutcomeRecorder> {
  const outcomes = new GameOutcomeRecorder(store, sources(over), () => now);
  await outcomes.load();
  return outcomes;
}

const fight = (names: string[], over: Partial<FightOutcome> = {}): FightOutcome => ({
  result: 'win', ms: 60_000, hires: 0,
  fighters: names.map(username => ({ username, className: 'Knight', level: 3 })),
  place: { tileId: 't1', zoneId: 'z', encounterId: 'ogres' },
  ...over,
});

const cell = (r: OutcomeReport, className = 'Knight', band = OUTCOME_ALL, party = OUTCOME_ALL) => r.xp.find(c => c.className === className && c.band === band && c.party === party);
const total = (r: OutcomeReport, id: string) => r.totals.find(t => t.id === id)!.count;
const item = (r: OutcomeReport, id: string) => r.items.find(i => i.id === id)?.counts;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'outcomes-'));
  now = NOW;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('GameOutcomeRecorder', () => {
  it('adds up Market lots and sales by full item key, without staff or a rune\'s room', async () => {
    const outcomes = await recorder();
    outcomes.marketListing('ann', 'helm~u2', 'listed', 3);
    outcomes.marketListing('ann', 'helm~u2', 'unsold', 1);
    outcomes.marketSale('bob', 'ann', 'helm~u2', 2, 500);
    outcomes.marketSale('staff_sam', 'ann', 'helm~u2', 2, 500);
    outcomes.marketSale('bob', 'staff_sam', 'helm~u2', 2, 500);
    outcomes.marketListing('staff_sam', 'helm', 'listed', 3);
    outcomes.marketSale('bob', 'ann', runeKey('rune', 'far-room')!, 1, 9);
    await outcomes.stop();
    const tables = await new JsonOutcomeStore(dir).loadDay(dayKey(NOW));
    expect(Object.fromEntries(tables!.market)).toEqual({ 'helm~u2': { listed: 3, unsold: 1, sales: 1, units: 2, gold: 500 }, rune: { sales: 1, units: 1, gold: 9 } });
  });

  it('reports Market prices by day, with gaps, and against the period before', async () => {
    const DAY = 24 * HOUR;
    now = NOW - 8 * DAY;
    const outcomes = await recorder();
    const sell = (gold: number, times: number, id = 'helm~u2'): void => { for (let i = 0; i < times; i++) outcomes.marketSale('bob', 'ann', id, 2, gold); };
    sell(100, 5);
    now = NOW - 2 * DAY;
    sell(200, 3);
    outcomes.event(['ann', 'bob'], 'gold_market_fees', 30);
    now = NOW;
    sell(301, 2);
    sell(900, 4, 'vest');
    outcomes.marketListing('ann', 'helm~u2', 'listed', 14);
    outcomes.marketListing('ann', 'helm~u2', 'unsold', 4);
    const { market } = await outcomes.report(7);
    expect(market.items).toEqual([
      expect.objectContaining({ id: 'vest', sales: 4, gold: 3600, average: null, previousAverage: null, daily: [] }),
      { id: 'helm~u2', label: 'helm~u2', rarity: 'rare', listed: 14, unsold: 4, sales: 5, units: 10, gold: 1202, average: 120.2, previousAverage: 50, value: 40, daily: [null, null, null, null, 100, null, 150.5] },
    ]);
    expect(market.daily.slice(-3)).toEqual([
      { day: '2026-12-19', sales: 3, gold: 600, fees: 30 }, { day: '2026-12-20', sales: 0, gold: 0, fees: 0 }, { day: '2026-12-21', sales: 6, gold: 4202, fees: 0 },
    ]);
    expect((await outcomes.report(30)).market.items.find(row => row.id === 'helm~u2')).toMatchObject({ sales: 10, average: 85.1, previousAverage: null });
  });

  it('names what is in the sockets and the enchant, so no two Market rows read the same', async () => {
    const table = Object.fromEntries([{ id: 'vest', name: 'Vest', equipSlot: 'chest' }, { id: 'gem', name: 'Ruby' }, { id: 'fire', name: 'Fire' }].map(def => [def.id, { rarity: 'rare', ...def } as ItemDefinition]));
    const item = (id: string) => resolveItemVariant(id, base => table[base]);
    const outcomes = await recorder(undefined, { labels: () => ({ ...sources().labels(), item }) });
    const keys = ['vest', 'vest~u2', 'vest~s_', 'vest~sgem,_', 'vest~efire', 'vest~u2~sgem~efire', 'vest~sgone', 'old~sgem'];
    for (const key of keys) outcomes.marketSale('bob', 'ann', key, 1, 10);
    const names = new Map((await outcomes.report(7)).market.items.map(row => [row.id, row.label]));
    expect(keys.map(key => names.get(key))).toEqual([
      'Vest', 'Vest +2', 'Vest (Sockets: empty)', 'Vest (Sockets: Ruby, empty)', 'Vest (Enchant: Fire)', 'Vest +2 (Sockets: Ruby; Enchant: Fire)', 'Vest (Sockets: gone)', 'old~sgem (removed)',
    ]);
  });

  it('counts what a guild was paid unless everyone in it is left out', async () => {
    const outcomes = await recorder();
    outcomes.guildEvent(['ann', 'staff_sam'], 'gold_guild_room_banks', 70);
    outcomes.guildEvent(['staff_sam', 'staff_sue'], 'gold_guild_room_banks', 9000);
    expect(total(await outcomes.report(7), 'gold_guild_room_banks')).toBe(70);
  });

  it('keeps Market sums over a restart, and gives no price for items counted together', async () => {
    const before = await recorder();
    for (let i = 0; i < 3; i++) before.marketSale('bob', 'ann', 'helm', 1, 10);
    await before.stop();
    const after = await recorder();
    for (let i = 0; i < 3; i++) after.marketSale('bob', 'ann', 'helm', 1, 20);
    for (let i = 0; i < 6; i++) after.marketSale('bob', 'ann', OVERFLOW_KEY, 1, 20);
    const { items } = (await after.report(7)).market;
    expect(items.map(row => [row.label, row.sales, row.average])).toEqual([['Everything else', 6, null], ['helm', 6, 15]]);
  });

  it('reads days saved before the Market was counted', async () => {
    const store = new JsonOutcomeStore(dir);
    vi.spyOn(store, 'days').mockResolvedValue([dayKey(NOW - 24 * HOUR)]);
    const load = store.loadDay.bind(store);
    vi.spyOn(store, 'loadDay').mockImplementation(async day => (day === dayKey(NOW) ? load(day) : fromDayData({ day, tables: { totals: { level_up: { n: 2 } } } })));
    const r = await (await recorder(store)).report(7);
    expect(total(r, 'level_up')).toBe(2);
    expect(r.market.items).toEqual([]);
    expect(r.market.daily.every(day => day.gold === 0)).toBe(true);
  });

  it('gives XP per hour of fighting by class, level and party', async () => {
    const outcomes = await recorder();
    for (const name of TROOP) {
      outcomes.fight(fight([name], { ms: HOUR / 2 }));
      outcomes.fight(fight([name], { ms: HOUR / 2, result: 'wipe' }));
      outcomes.fightXp({ username: name, className: 'Knight', level: 3 }, 1, 0, 500);
    }
    const r = await outcomes.report(7);
    expect(cell(r)).toMatchObject({ players: 3, fights: 6, wins: 3, ms: 3 * HOUR, xpPerHour: 500 });
    expect(cell(r, 'Knight', '2-4', 'solo')).toMatchObject({ xpPerHour: 500 });
    expect(cell(r, 'Knight', '5-9')).toBeUndefined();
    expect(cell(r, 'Knight', OUTCOME_ALL, 'party')).toBeUndefined();
    expect(cell(r)!.daily).toEqual([null, null, null, null, null, null, 500]);
    expect(r.xpSources.find(s => s.className === 'Knight')).toMatchObject({ fights: 1500, quests: 0 });
  });

  it('gives no rate for a couple of players', async () => {
    const outcomes = await recorder();
    outcomes.fight(fight(['ann', 'bob']));
    outcomes.fightXp({ username: 'ann', className: 'Knight', level: 3 }, 2, 0, 500);
    expect(cell(await outcomes.report(7))).toMatchObject({ players: 2, fights: 2, xpPerHour: null });
  });

  it('counts a party fight once per place, floor and make-up', async () => {
    const outcomes = await recorder();
    outcomes.fight(fight(['ann', 'bob'], { hires: 1 }));
    outcomes.fight(fight(['bob', 'ann'], { hires: 1, result: 'retreat' }));
    outcomes.fight(fight(['ann'], { result: 'stall', place: { dungeonId: 'den', floor: 2 } }));
    const r = await outcomes.report(7);
    expect(r.zones).toEqual([{ id: 'z', label: 'Zed Wilds', fights: 2, results: { win: 1, wipe: 0, stall: 0, retreat: 1, run: 0 } }]);
    expect(r.rooms[0]).toMatchObject({ id: 't1', label: 't1 (removed)', fights: 2 });
    expect(r.floors).toMatchObject([{ label: 'Den, floor 2', results: { stall: 1 } }]);
    expect(r.parties.filter(p => p.band === OUTCOME_ALL).map(p => [p.label, p.fights])).toEqual([['Knight + Knight + 1 hire', 2], ['Knight', 1]]);
    expect(r.fights).toMatchObject({ fights: 3 });
    expect(r.daily.at(-1)).toMatchObject({ day: '2026-12-21', fights: 3, lost: 1, ms: 180_000 });
  });

  it('counts a timed boss by its pack, not against the room or zone it stood in', async () => {
    const outcomes = await recorder();
    outcomes.fight(fight(['ann']));
    outcomes.fight(fight(['ann'], { result: 'wipe', place: { tileId: 't1', zoneId: 'z', encounterId: 'warden', boss: true } }));
    const r = await outcomes.report(7);
    expect([r.rooms, r.zones].map(rows => rows.map(row => [row.fights, row.results.wipe]))).toEqual([[[1, 0]], [[1, 0]]]);
    expect(r.encounters.map(e => e.fights)).toEqual([1, 1]);
    expect(r.fights).toMatchObject({ fights: 2 });
  });

  it('leaves staff out, and the fights they help with, but keeps their party members\' XP', async () => {
    const outcomes = await recorder();
    outcomes.fight(fight(['ann', 'staff_sam']));
    outcomes.fightXp({ username: 'staff_sam', className: 'Knight', level: 3 }, 2, 0, 900);
    outcomes.rewardXp('staff_sam', 'Knight', 'quest', 900);
    outcomes.item('staff_sam', 'helm', 'sold');
    outcomes.event(['ann', 'staff_sam'], 'dungeon_cleared');
    const r = await outcomes.report(7);
    expect(r.fights.fights).toBe(0);
    expect(r.parties).toEqual([]);
    expect(cell(r)).toMatchObject({ players: 1, fights: 1 });
    expect(r.xpSources.every(s => s.fights + s.quests === 0)).toBe(true);
    expect(r.items).toEqual([]);
    expect(total(r, 'dungeon_cleared')).toBe(1);
    outcomes.event(['staff_sam'], 'dungeon_cleared');
    expect(total(await outcomes.report(7), 'dungeon_cleared')).toBe(1);
  });

  it('flags gear many got and nobody wears, and counts every copy of an item together', async () => {
    const outcomes = await recorder();
    outcomes.item('ann', 'helm', 'dropped', 25);
    outcomes.item('ann', 'helm~u2', 'sold', 3);
    outcomes.item('ann', 'ore', 'dropped', 25);
    const r = await outcomes.report(7);
    expect(r.items.find(i => i.id === 'helm')).toMatchObject({ counts: { dropped: 25, sold: 3 }, held: 4, worn: 1, slot: 'head', ignored: true });
    expect(r.items.find(i => i.id === 'ore')).toMatchObject({ slot: null, ignored: false });
    outcomes.item('ann', 'helm', 'equipped', 2);
    expect((await outcomes.report(7)).items.find(i => i.id === 'helm')!.ignored).toBe(false);
  });

  it('survives a restart, and never counts more players than there were', async () => {
    const first = await recorder();
    for (const name of TROOP) first.fight(fight([name]));
    await first.stop();
    const second = await recorder();
    second.fight(fight(['ann']));
    expect(cell(await second.report(7))).toMatchObject({ players: 3, fights: 4 });
  });

  it('writes no username to disk', async () => {
    const outcomes = await recorder();
    outcomes.fight(fight(['zebedee']));
    outcomes.item('zebedee', 'helm', 'dropped');
    outcomes.event(['zebedee'], 'level_up');
    await outcomes.stop();
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(path.join(dir, 'outcomes-2026-12-21.json'), 'utf-8');
    expect(text).toContain('helm');
    expect(text).not.toContain('zebedee');
  });

  it('compares with the period before, one file per day, and deletes old days', async () => {
    const outcomes = await recorder();
    outcomes.event(['ann'], 'level_up', 4);
    now += 7 * DAY_MS;
    outcomes.event(['ann'], 'level_up', 6);
    await outcomes.tick();
    const r = await outcomes.report(7);
    expect(r).toMatchObject({ recordedDays: 1, previousDays: 1 });
    expect(r.totals.find(t => t.id === 'level_up')).toMatchObject({ count: 6, previous: 4 });
    expect(await readdir(dir)).toEqual(['outcomes-2026-12-21.json', 'outcomes-2026-12-28.json']);
    now = NOW + (OUTCOME_RETENTION_DAYS - 1) * DAY_MS;
    outcomes.event(['ann'], 'level_up');
    await outcomes.tick();
    expect(await readdir(dir)).toHaveLength(3);
    now += DAY_MS;
    outcomes.event(['ann'], 'level_up');
    await outcomes.tick();
    expect(await readdir(dir)).not.toContain('outcomes-2026-12-21.json');
  });

  it('keeps a finished day that could not be saved, and reports it meanwhile', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new JsonOutcomeStore(dir);
    const save = vi.spyOn(store, 'saveDay').mockRejectedValue(new Error('disk full'));
    const outcomes = await recorder(store);
    outcomes.event(['ann'], 'level_up', 4);
    await outcomes.tick();
    now += DAY_MS;
    outcomes.event(['ann'], 'level_up');
    await outcomes.tick();
    expect(total(await outcomes.report(7), 'level_up')).toBe(5);
    save.mockRestore();
    await outcomes.tick();
    expect(total(await (await recorder()).report(7), 'level_up')).toBe(5);
  });

  it('holds only so many keys a day and counts the rest together', async () => {
    const outcomes = await recorder();
    for (let i = 0; i < MAX_TABLE_KEYS + 50; i++) outcomes.item('ann', `i${i}`, 'dropped');
    const { items } = await outcomes.report(7);
    expect(items).toHaveLength(MAX_TABLE_KEYS + 1);
    expect(items.find(i => i.id === OVERFLOW_KEY)).toMatchObject({ label: 'Everything else', counts: { dropped: 50 } });
  });

  it('never throws, and logs a failure once', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const outcomes = await recorder(undefined, { isLeftOut: () => { throw new Error('boom'); } });
    expect(() => {
      outcomes.fight(fight(['ann']));
      outcomes.item('ann', 'helm', 'dropped');
      outcomes.event(['ann'], 'level_up');
    }).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('starts a damaged day again and drops values that are not counts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await writeFile(path.join(dir, 'outcomes-2026-12-21.json'), '{"day":');
    await writeFile(path.join(dir, 'outcomes-2026-12-20.json'), JSON.stringify({ day: 'x', tables: { totals: { level_up: { n: 'many' }, quest_done: { n: 2 } }, rooms: 7 } }));
    const outcomes = await recorder();
    outcomes.event(['ann'], 'level_up');
    const r = await outcomes.report(7);
    expect(total(r, 'level_up')).toBe(1);
    expect(total(r, 'quest_done')).toBe(2);
    expect((await readdir(dir)).some(name => name.includes('unreadable'))).toBe(true);
  });

  it('records nothing when its files cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new JsonOutcomeStore(dir);
    vi.spyOn(store, 'loadDay').mockRejectedValue(new Error('no access'));
    const save = vi.spyOn(store, 'saveDay');
    const outcomes = await recorder(store);
    outcomes.event(['ann'], 'level_up');
    await outcomes.stop();
    expect(save).not.toHaveBeenCalled();
  });
});

describe('who is left out', () => {
  it('is staff, dev bots and names with no account', () => {
    const accounts: Record<string, { email: string; role?: string }> = {
      ann: { email: 'ann@x.com' }, boss: { email: 'boss@x.com', role: 'admin' }, bot_001: { email: 'bot_001@dev.local' },
    };
    const store = {
      findByUsername: (name: string) => accounts[name] ?? null,
      findByEmail: (email: string) => Object.values(accounts).find(a => a.email === email) ?? null,
    } as unknown as AccountStore;
    const { isLeftOut } = createOutcomeSources(store, () => undefined, () => { throw new Error('unused'); });
    expect(['ann', 'boss', 'bot_001', 'ghost'].map(isLeftOut)).toEqual([false, true, true, true]);
  });
});

interface Heard {
  sink: GameOutcomeSink;
  fights: FightOutcome[];
  xp: number[];
  calls: string[];
}

function listen(): Heard {
  const heard: Heard = { fights: [], xp: [], calls: [], sink: undefined as unknown as GameOutcomeSink };
  heard.sink = {
    fight: f => { heard.fights.push({ ...f, fighters: f.fighters.map(({ username, className, level }) => ({ username, className, level })) }); },
    fightXp: (_fighter, _fighters, _hires, xp) => { heard.xp.push(xp); },
    rewardXp: (username, className, source, xp) => { heard.calls.push(`${source} xp ${username} ${className} ${xp}`); },
    item: (_username, itemId, outcome, count = 1) => { heard.calls.push(`${outcome} ${itemId} ${count}`); },
    skill: (username, skillId, change) => { heard.calls.push(`${change} ${skillId} ${username}`); },
    marketSale: () => {},
    marketListing: () => {},
    event: (usernames, event, count = 1) => { heard.calls.push(`${event} ${[...usernames].join('+')} ${count}`); },
  };
  return heard;
}

async function world(gnat: Partial<MonsterDefinition>, opts: WorldOptions = {}): Promise<ForecastWorld> {
  const w = await forecastWorld({ defaultEncounter: 'gnats', ...opts });
  const monsters = { ...MONSTERS, gnat: { ...MONSTERS.gnat, xp: 100, goldMin: 40, goldMax: 90, ...gnat } };
  Object.assign(w.content, {
    getMonster: (id: string) => monsters[id as keyof typeof monsters],
    getAllMonsters: () => monsters,
    getItem: (id: string) => ({ id, name: id, rarity: 'common' }),
  });
  return w;
}

function playFight(w: ForecastWorld): void {
  const timer = w.entry().battleTimer;
  timer.restartBattle();
  if (!timer.isLive) vi.advanceTimersByTime(timer.regroupRemainingMs);
  const step = combatRealStepMs(timer.currentCombat!);
  for (let i = 0; i < 1000 && !timer.currentCombat!.finished; i++) vi.advanceTimersByTime(step);
  vi.advanceTimersByTime(KILL_BEAT_MS);
}

function seedRandom(): void {
  let state = 7;
  vi.spyOn(Math, 'random').mockImplementation(() => (state = (state * 16807) % 2147483647) / 2147483647);
}

describe('what the game reports', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('hears a won party fight with its place, fighters and kept XP', async () => {
    const w = await world({ drops: [{ itemId: 'fang', chance: 1 }] });
    await joinAlice(w, 'bob', 'Mage');
    const heard = listen();
    w.pm.setOutcomeSink(heard.sink);
    playFight(w);
    expect(heard.fights).toHaveLength(1);
    expect(heard.fights[0]).toMatchObject({ result: 'win', hires: 0, place: { tileId: `t-${START.col}-${START.row}`, zoneId: 'z', encounterId: 'gnats' } });
    expect(heard.fights[0].ms).toBeGreaterThan(0);
    expect(heard.fights[0].fighters.map(f => f.className).sort()).toEqual(['Knight', 'Mage']);
    const kept = ['alice', 'bob'].map(name => w.pm.getSessionByUsername(name)!.toSaveData().character!.xp);
    expect(heard.xp).toEqual(kept);
    expect(heard.calls.filter(call => call.startsWith('dropped'))).toEqual(['dropped fang 1']);
  });

  it('changes nothing about XP, gold and loot, whether it listens, fails to load or is absent', async () => {
    const play = async (attach: (w: ForecastWorld) => Promise<void> | void) => {
      vi.clearAllTimers();
      vi.setSystemTime(NOW);
      seedRandom();
      const w = await world({ damage: 3, drops: [{ itemId: 'fang', chance: 0.5 }, { itemId: 'claw', chance: 0.3 }] });
      await attach(w);
      for (let i = 0; i < 12; i++) playFight(w);
      const { xp, level, gold, inventory } = w.session.toSaveData().character!;
      vi.mocked(Math.random).mockRestore();
      return { xp, level, gold, inventory };
    };
    const without = await play(() => {});
    expect(without.gold).toBeGreaterThan(0);
    expect(await play(async w => { w.pm.setOutcomeSink(await recorder()); })).toEqual(without);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await play(async w => { w.pm.setOutcomeSink(await recorder(undefined, { isLeftOut: () => { throw new Error('boom'); } })); })).toEqual(without);
  });

  it('tells a wipe from a stall', async () => {
    const w = await world({ damage: 1e9, hp: 1e9 });
    const heard = listen();
    w.pm.setOutcomeSink(heard.sink);
    playFight(w);
    expect(heard.fights.map(f => f.result)).toEqual(['wipe']);

    const calm = await world({ damage: 0, hp: 1e9 });
    calm.pm.setOutcomeSink(heard.sink);
    calm.entry().battleTimer.restartBattle();
    const combat = calm.entry().battleTimer.currentCombat!;
    combat.monsters.forEach(m => { m.maxHp = m.currentHp = 1e12; });
    combat.players.forEach(p => { p.baseDamage = 0; });
    calm.entry().battleTimer.isFighting(0);
    combat.finished = true;
    (calm.pm.partyBattles as unknown as { handleBattleEnd(id: string, result: string): void }).handleBattleEnd(calm.partyId, 'defeat');
    expect(heard.fights.map(f => f.result)).toEqual(['wipe', 'stall']);
    expect(heard.xp).toEqual([]);
  });

  it('hears a run and an auto-retreat, once each', async () => {
    const w = await world({ hp: 1e9 });
    const heard = listen();
    w.pm.setOutcomeSink(heard.sink);
    w.entry().battleTimer.restartBattle();
    expect(w.pm.partyBattles.escapeBattle(w.partyId)).toBe(false);
    vi.advanceTimersByTime(RUN_AVAILABLE_MS + 500);
    expect(w.pm.partyBattles.escapeBattle(w.partyId)).toBe(true);
    const timer = w.entry().battleTimer;
    timer.restartBattle();
    vi.advanceTimersByTime(RUN_AVAILABLE_MS + 500);
    expect(timer.retreat(timer.battleId, 'away')).toBe(true);
    expect(heard.fights.map(f => f.result)).toEqual(['run', 'retreat']);
    expect(heard.fights.every(f => f.ms >= RUN_AVAILABLE_MS)).toBe(true);
  });

  it('counts a dungeon run by floor, with its rewards', async () => {
    const floor = (floorNumber: number) => ({ floorNumber, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] });
    const def: DungeonDefinition = { id: 'den', name: 'Den', firstClearXp: 20, firstClearGold: 30, firstClearRewards: [{ itemId: 'crown', chance: 1, quantity: 1 }] as DungeonDefinition['firstClearRewards'], floors: [floor(1), floor(2)] };
    const w = await world({}, { dungeon: { def, at: `${START.col},${START.row}` } });
    const heard = listen();
    w.pm.setOutcomeSink(heard.sink);
    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den').success).toBe(true);
    playFight(w);
    playFight(w);
    expect(heard.fights.map(f => f.place)).toEqual([{ dungeonId: 'den', floor: 1 }, { dungeonId: 'den', floor: 2 }]);
    expect(heard.calls).toEqual(expect.arrayContaining(['dungeon_entered alice 1', 'dungeon_cleared alice 1', 'gold_dungeons alice 30', 'dungeon xp alice Knight 20', 'reward crown 1']));
  });
});

describe('what a session reports', () => {
  const def = (id: string, extra: Partial<ItemDefinition> = {}): ItemDefinition => ({ id, name: id, rarity: 'common', value: 3, ...extra });
  const items = Object.fromEntries([
    def('pebble'), def('key'), def('cap', { equipSlot: 'head' }), def('helm', { equipSlot: 'head' }),
    def('scrap', { salvage: [{ itemId: 'pebble', quantity: 1 }] }),
  ].map(d => [d.id, d]));
  const quests: Record<string, QuestDefinition> = {
    q: { id: 'q', name: 'Q', description: '', scope: 'solo', objectives: [{ kind: 'collect', itemId: 'key', count: 1 }], rewards: [{ kind: 'xp', amount: 1 }] },
  };

  async function knight(inventory: Record<string, number>) {
    const session = await enterAsKnight(itemRulesManager(itemRulesContent({ items, quests }), ['hero']), 'hero', inventory);
    const heard = listen();
    session.outcomes = heard.sink;
    return { session, calls: heard.calls };
  }

  it('counts items only once the game accepted the action', async () => {
    const { session, calls } = await knight({ pebble: 5, cap: 2, helm: 1, scrap: 2, key: 1 });
    expect(session.handleSellItems('pebble', 99)).not.toBeNull();
    expect(session.handleSellItems('key', 1)).not.toBeNull();
    expect(session.handleSellMany([{ itemId: 'pebble', quantity: 1 }, { itemId: 'pebble', quantity: 1 }])).not.toBeNull();
    expect(session.handleDestroyItems('pebble', 0)).not.toBeNull();
    expect(session.handleEquipItem('pebble')).toBe(false);
    expect(session.handleShopBuy('pebble')).not.toBeNull();
    expect(session.handleSalvageItems('pebble', 1)).not.toBeNull();
    expect(calls).toEqual([]);

    expect(session.handleSellItems('pebble', 2)).toBeNull();
    expect(session.handleSellMany([{ itemId: 'pebble', quantity: 1 }])).toBeNull();
    expect(session.handleDestroyItems('pebble', 99)).toBeNull();
    expect(session.handleEquipItem('cap')).toBe(true);
    expect(session.handleEquipItemForceDestroy('helm')).toBeNull();
    expect(session.handleSalvageItems('scrap', 2)).toBeNull();
    expect(calls).toEqual([
      'gold_sold hero 6', 'sold pebble 2', 'sold pebble 1', 'gold_sold hero 3', 'destroyed pebble 2',
      'equipped cap 1', 'destroyed cap 1', 'equipped helm 1', 'salvaged scrap 2',
    ]);
  });

  it('counts only what a loadout newly puts on', async () => {
    const { session, calls } = await knight({ cap: 1, helm: 1 });
    session.handleEquipItem('cap');
    expect(session.handleSaveLoadout('A')).toBeNull();
    const id = session.getState([]).character!.loadouts![0].id;
    calls.length = 0;
    session.handleApplyLoadout(id);
    expect(calls).toEqual([]);
    session.handleEquipItem('helm');
    session.handleApplyLoadout(id);
    expect(calls).toEqual(['equipped helm 1', 'equipped cap 1']);
  });
});

it('names its files by UTC day', () => {
  expect(dayKey(Date.UTC(2026, 11, 21, 23, 59))).toBe('2026-12-21');
});
