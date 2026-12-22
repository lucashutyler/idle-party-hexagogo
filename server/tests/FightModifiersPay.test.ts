import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMBAT_PACE, GAUGE_TIMING, KILL_BEAT_MS, combatRealStepMs, createPartyCombatState, itemTableOf, partyKey, rewardFactor } from '@idle-party-rpg/shared';
import type { DungeonDefinition, ElixirBonuses, ForecastInput, MonsterDefinition, PartyCombatState, RoomEffect, RoomForecastInput, WorldEventDefinition } from '@idle-party-rpg/shared';
import { MONSTERS, START, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { ForecastWorld, WorldOptions } from './forecastFixture.js';

const REWARD = COMBAT_PACE.rewardMultiplier;
const HOUR = 3_600_000;
const NOW = Date.parse('2027-01-01T12:00:00Z');
const FOREST = { id: 'forest', name: 'Forest', icon: '', color: '#0f0', traversable: true };

const event = (modifiers: WorldEventDefinition['modifiers'], endsInMs = HOUR): WorldEventDefinition => ({
  id: 'moon', name: 'Blood Moon', description: 'Red.', modifiers,
  schedule: { kind: 'once', startsAt: new Date(NOW - HOUR).toISOString(), endsAt: new Date(NOW + endsInMs).toISOString() },
});

function author(w: ForecastWorld, change: { events?: WorldEventDefinition[]; effects?: RoomEffect[] }): void {
  if (change.events) Object.assign(w.content, { getAllWorldEvents: () => Object.fromEntries(change.events!.map(e => [e.id, e])) });
  if (change.effects) Object.assign(w.content, { getTileType: () => ({ ...FOREST, effects: change.effects }) });
  w.contentState.contentEpoch++;
}

function drink(w: ForecastWorld, username: string, bonuses: ElixirBonuses): void {
  const before = w.content.getItem;
  const getItem = ((id: string) => (id === `elixir_${username}` ? { id, name: id, rarity: 'common', elixir: { durationMinutes: 30, bonuses } } : before(id))) as typeof before;
  Object.assign(w.content, { getItem, itemTable: () => itemTableOf(getItem) });
  (w.pm.getSessionByUsername(username) as unknown as { activeElixir: object }).activeElixir = { itemId: `elixir_${username}`, expiresAtMs: Date.now() + HOUR };
}

async function world(opts: WorldOptions = {}, gnat: Partial<MonsterDefinition> = {}): Promise<ForecastWorld> {
  const w = await forecastWorld({ defaultEncounter: 'gnats', ...opts });
  const monsters = { ...MONSTERS, gnat: { ...MONSTERS.gnat, hp: 40, xp: 100, goldMin: 100, goldMax: 100, ...gnat } };
  Object.assign(w.content, {
    getMonster: (id: string) => monsters[id as keyof typeof monsters], getAllMonsters: () => monsters, getItem: (id: string) => ({ id, name: id, rarity: 'common' }),
  });
  w.contentState.contentEpoch++;
  return w;
}

const combat = (w: ForecastWorld): PartyCombatState => w.entry().battleTimer.currentCombat!;

function newFight(w: ForecastWorld): void {
  const timer = w.entry().battleTimer;
  timer.restartBattle();
  for (let i = 0; i < 1000 && !timer.isLive; i++) vi.advanceTimersByTime(10);
}

function finish(w: ForecastWorld): void {
  const step = combatRealStepMs(combat(w));
  for (let i = 0; i < 5000 && !combat(w).finished; i++) vi.advanceTimersByTime(step);
  expect(combat(w).result).toBe('victory');
  vi.advanceTimersByTime(KILL_BEAT_MS);
}

function held(w: ForecastWorld, username = 'alice') {
  const { xp, gold, inventory } = w.pm.getSessionByUsername(username)!.toSaveData().character!;
  return { xp, gold, gems: inventory.gem ?? 0 };
}

function earned(w: ForecastWorld, username = 'alice') {
  const before = held(w, username);
  finish(w);
  const after = held(w, username);
  return { xp: after.xp - before.xp, gold: after.gold - before.gold, gems: after.gems - before.gems };
}

function lastRoomInput(w: ForecastWorld): RoomForecastInput {
  return w.stub.jobs.filter(j => j.input.kind === 'room').at(-1)!.input as RoomForecastInput;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a world that authors nothing', () => {
  it('pays, keys and starts fights as before', async () => {
    const w = await world();
    newFight(w);
    expect(JSON.stringify(combat(w))).not.toContain('factors');
    expect(w.session.getCombatInfo().rewards).toBeUndefined();
    w.pm.partyBattles.setForecaster(w.svc);
    expect(w.pm.partyBattles.forecastKey(w.partyId)).toBe(partyKey([w.session.getCombatInfo()]));
    expect(w.session.getState([]).worldEvents).toBeUndefined();
    expect(earned(w)).toMatchObject({ xp: Math.ceil(100 * REWARD), gold: Math.ceil(100 * REWARD) });
  });
});

describe('pay', () => {
  it('raises XP and coins by an event, for everyone', async () => {
    const w = await world();
    author(w, { events: [event({ xpPercent: 50, goldPercent: 20 })] });
    newFight(w);
    expect(earned(w)).toMatchObject({ xp: Math.ceil(100 * REWARD * 1.5), gold: Math.ceil(100 * REWARD * 1.2) });
  });

  it('pays a whole share of coins without a stray extra one', async () => {
    const w = await world({}, { goldMin: 50, goldMax: 50 });
    author(w, { events: [event({ goldPercent: 10 })] });
    newFight(w);
    expect(50 * REWARD * 1.1).toBeGreaterThan(99);
    expect(earned(w).gold).toBe(99);
  });

  it('raises them by a booster for its drinker alone', async () => {
    const w = await world();
    await joinAlice(w, 'bob', 'Mage');
    drink(w, 'alice', { xpPercent: 25, goldPercent: 25 });
    newFight(w);
    const bobBefore = held(w, 'bob');
    const alice = earned(w);
    const bob = held(w, 'bob');
    expect(alice.xp).toBe(Math.ceil(100 * REWARD * 0.91 * 1.25 - 1e-9));
    expect(bob.xp - bobBefore.xp).toBe(Math.ceil(100 * REWARD * 0.91));
    expect(alice.gold).toBe(Math.ceil((100 * REWARD / 2) * 1.25));
    expect(bob.gold - bobBefore.gold).toBe(Math.ceil(100 * REWARD / 2));
  });

  it('never passes 1.75 times, whatever content says', async () => {
    const w = await world();
    author(w, { events: [event({ xpPercent: 50, goldPercent: 50 }), { ...event({ xpPercent: 50, goldPercent: 50 }), id: 'two' }] });
    drink(w, 'alice', { xpPercent: 5000, goldPercent: 5000 });
    newFight(w);
    expect(earned(w)).toMatchObject({ xp: Math.ceil(100 * REWARD * 1.75 - 1e-9), gold: Math.ceil(100 * REWARD * 1.75) });
  });

  it('rolls drops once for the party, at the best booster\'s odds', async () => {
    const chance = 0.4 / REWARD;
    const w = await world({}, { drops: [{ itemId: 'gem', chance }] });
    await joinAlice(w, 'bob', 'Mage');
    const gems = (): number => {
      newFight(w);
      vi.spyOn(Math, 'random').mockReturnValue(0.45);
      const before = held(w).gems + held(w, 'bob').gems;
      finish(w);
      vi.mocked(Math.random).mockRestore();
      return held(w).gems + held(w, 'bob').gems - before;
    };
    expect(gems()).toBe(0);
    drink(w, 'alice', { dropPercent: 5 });
    drink(w, 'bob', { dropPercent: 25 });
    expect(gems()).toBe(1);
  });

  it('pays a fight by what ran when it began', async () => {
    const w = await world({}, { hp: 60 });
    author(w, { events: [event({ xpPercent: 50, monsterHpPercent: 100 }, 5000)] });
    newFight(w);
    const startedUnder = w.pm.worldEvents.active().length;
    expect(earned(w).xp).toBe(Math.ceil(100 * REWARD * 1.5));
    expect([startedUnder, w.pm.worldEvents.active().length]).toEqual([1, 0]);
    newFight(w);
    expect(combat(w).monsters[0].maxHp).toBe(60);
  });

  it('counts in dungeons for events, not for the entrance room\'s effects', async () => {
    const def: DungeonDefinition = {
      id: 'den', name: 'Den',
      floors: [1, 2].map(floorNumber => ({ floorNumber, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] })),
    };
    const w = await world({ dungeon: { def, at: `${START.col},${START.row}` } });
    author(w, { events: [event({ xpPercent: 50, monsterHpPercent: 50 })], effects: [{ target: { kind: 'monsters' }, hpPercent: 15 }] });
    newFight(w);
    expect(combat(w).monsters[0].maxHp).toBe(Math.round(40 * 1.5 * 1.15));
    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den')).toMatchObject({ success: true });
    for (let i = 0; i < 2000 && !(w.entry().dungeonRun && w.entry().battleTimer.isLive); i++) vi.advanceTimersByTime(10);
    expect(combat(w).monsters[0].maxHp).toBe(60);
    expect(earned(w).xp).toBe(Math.ceil(100 * REWARD * 1.5));
  });
});

describe('forecasts, auto-retreat and the gauge', () => {
  const changes = { events: [event({ monsterHpPercent: 50, monsterDamagePercent: 30, xpPercent: 40 })], effects: [{ target: { kind: 'party' as const }, damagePercent: 10, speedPercent: -10 }] };

  it('simulate the very fight the server starts', async () => {
    const w = await world();
    author(w, changes);
    w.pm.partyBattles.setForecaster(w.svc);
    newFight(w);
    w.session.getState([]);
    vi.advanceTimersByTime(50);
    const real = combat(w);
    const input = lastRoomInput(w);
    const simulated = createPartyCombatState(input.players, [{ ...real.monsters[0], ...MONSTERS.gnat, maxHp: 40, currentHp: 40 } as never], { pace: input.pace, modifiers: input.modifiers });
    expect(simulated.players[0].factors).toEqual(real.players[0].factors);
    expect(simulated.players[0].factors).toMatchObject({ speed: 0.9 });
    expect(simulated.monsters[0].factors).toEqual(real.monsters[0].factors);
    expect(simulated.monsters[0].maxHp).toBe(real.monsters[0].maxHp);
  });

  it('take a new key when an event starts or ends, so no old answer is used', async () => {
    const w = await world();
    w.pm.partyBattles.setForecaster(w.svc);
    const key = () => w.pm.partyBattles.forecastKey(w.partyId);
    const plain = key();
    author(w, { events: [event({ monsterHpPercent: 50 }, 5000)] });
    expect(key()).not.toBe(plain);
    vi.setSystemTime(NOW + 6000);
    expect(key()).toBe(plain);
  });

  it('take a new key at a room effect\'s hour', async () => {
    const w = await world();
    w.pm.partyBattles.setForecaster(w.svc);
    Object.assign(w.content, { hasTimedRoomEffects: () => true });
    author(w, { effects: [{ target: { kind: 'monsters' }, hpPercent: 10, window: { fromHour: 13, toHour: 14 } }] });
    newFight(w);
    const before = w.pm.partyBattles.forecastKey(w.partyId);
    expect(combat(w).monsters[0].maxHp).toBe(40);
    vi.setSystemTime(NOW + HOUR);
    expect(w.pm.partyBattles.forecastKey(w.partyId)).not.toBe(before);
    newFight(w);
    expect(combat(w).monsters[0].maxHp).toBe(44);
  });

  it('reads the gauge at what a won fight pays', async () => {
    const w = await world();
    author(w, { events: [event({ xpPercent: 50 })] });
    drink(w, 'alice', { xpPercent: 20 });
    // 100 won fights an hour.
    w.stub.fallback.verdict = {
      winPct: 100, ci: [98, 100], sims: 200,
      strata: [{ entryId: 'gnats', label: 'Gnats', winPct: 100, sharePct: 100, meanMs: 36_000 - GAUGE_TIMING.winPauseMs, packFactor: 1 }],
    };
    w.pm.partyBattles.setForecaster(w.svc);
    newFight(w);
    w.session.getState([]);
    vi.advanceTimersByTime(50);
    const gauge = w.session.getState([]).xpGauge as { xpPerHour?: number } & Record<string, unknown>;
    const pay = earned(w).xp;
    expect(pay).toBe(Math.ceil(100 * REWARD * 1.7 - 1e-9));
    expect(JSON.stringify(gauge)).toContain(String(Math.round(pay * 100 / 10 ** (Math.floor(Math.log10(pay * 100)) - 1)) * 10 ** (Math.floor(Math.log10(pay * 100)) - 1)));
  });

  it('gives a dungeon forecast the event but no room effect', async () => {
    const def: DungeonDefinition = { id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] }] };
    const w = await world({ dungeon: { def, at: `${START.col},${START.row}` } });
    author(w, changes);
    w.pm.partyBattles.setForecaster(w.svc);
    const plan = (w.pm.partyBattles as unknown as { dungeonRequest(e: unknown, s: unknown, id: string): { build(): { input: ForecastInput } } }).dungeonRequest(w.entry(), w.session, 'den');
    expect((plan.build().input as { modifiers?: object }).modifiers).toEqual({ monsterHpPercent: 50, monsterDamagePercent: 30 });
  });

  it('makes auto-retreat ask about the modified fight', async () => {
    const w = await world();
    author(w, changes);
    w.pm.partyBattles.setAutoRetreatPolicy(() => ({ belowPct: 50, setBy: 'alice' }));
    w.pm.partyBattles.setForecaster(w.svc);
    newFight(w);
    vi.advanceTimersByTime(50);
    const here = w.stub.jobs.filter(j => j.key.endsWith(`room:${tileId(START.col, START.row)}`));
    expect(here.length).toBeGreaterThan(0);
    for (const job of here) expect((job.input as RoomForecastInput).modifiers).toMatchObject({ monsterHpPercent: 50, monsterDamagePercent: 30, effects: changes.effects });
  });
});

it('adds the factor up the same way for pay and gauge', () => expect(rewardFactor('xpPercent', { xpPercent: 50 }, { xpPercent: 20 })).toBe(1.7));
