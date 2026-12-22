import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAUGE_TIMING, KILL_BEAT_MS, combatRealStepMs, xpForNextLevel } from '@idle-party-rpg/shared';
import type { GameRules, MentoringRules, MonsterDefinition, PlayerListEntry } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { ROSTER_REFRESH_MS } from '../src/game/SharedRosters.js';
import { MONSTERS, createWs, forecastWorld, joinAlice } from './forecastFixture.js';
import type { WorldGrids } from '../src/game/WorldGrids.js';
import type { ForecastWorld } from './forecastFixture.js';

const RULES: MentoringRules = { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 20 };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setLevel(w: ForecastWorld, username: string, level: number): void {
  const { character } = w.pm.getSessionByUsername(username) as unknown as { character: { level: number; xp: number } };
  Object.assign(character, { level, xp: 0 });
}

/** Alice at level 30 and Bob, new, fighting one harmless monster. */
async function world(rules: GameRules = { mentoring: RULES }, gnat: Partial<MonsterDefinition> = {}): Promise<ForecastWorld> {
  const w = await forecastWorld({ defaultEncounter: 'gnats' });
  const monsters = { ...MONSTERS, gnat: { ...MONSTERS.gnat, hp: 40, xp: 100, level: 9, ...gnat } };
  Object.assign(w.content, {
    getMonster: (id: string) => monsters[id as keyof typeof monsters], getAllMonsters: () => monsters, getGameRules: () => rules,
  });
  w.contentState.contentEpoch++;
  await joinAlice(w, 'bob', 'Mage');
  setLevel(w, 'alice', 30);
  setLevel(w, 'bob', 4);
  return w;
}

const combat = (w: ForecastWorld) => w.entry().battleTimer.currentCombat!;

function newFight(w: ForecastWorld): void {
  const timer = w.entry().battleTimer;
  timer.restartBattle();
  for (let i = 0; i < 1000 && !timer.isLive; i++) vi.advanceTimersByTime(10);
}

const xpOf = (w: ForecastWorld, username: string) => w.pm.getSessionByUsername(username)!.toSaveData().character!;

function earned(w: ForecastWorld): number[] {
  const before = ['alice', 'bob'].map(name => xpOf(w, name));
  const step = combatRealStepMs(combat(w));
  for (let i = 0; i < 5000 && !combat(w).finished; i++) vi.advanceTimersByTime(step);
  expect(combat(w).result).toBe('victory');
  vi.advanceTimersByTime(KILL_BEAT_MS);
  return ['alice', 'bob'].map((name, i) => {
    const { level, xp } = xpOf(w, name);
    let gained = xp - before[i].xp;
    for (let passed = before[i].level; passed < level; passed++) gained += xpForNextLevel(passed);
    return gained;
  });
}

describe('pay', () => {
  it('raises both only while one offers to mentor, from the next fight', async () => {
    const w = await world();
    newFight(w);
    const plain = earned(w);
    newFight(w);
    expect(w.pm.setMentor('alice', true)).toBeNull();
    expect(earned(w)).toEqual(plain);
    newFight(w);
    expect(combat(w).players.map(p => p.mentor)).toEqual([true, undefined]);
    expect(earned(w)).toEqual(plain.map(xp => Math.ceil(xp * 1.2 - 1e-9)));
  });

  it('is the same without rules, down to the fight\'s roster', async () => {
    const w = await world({});
    (w.session as unknown as { offersMentoring: boolean }).offersMentoring = true;
    newFight(w);
    expect(combat(w).players.every(p => !('mentor' in p))).toBe(true);
    expect(w.session.getState([]).social.mentoring).toBeUndefined();
    const plain = earned(w);
    expect(plain.every(xp => xp > 0)).toBe(true);
    const off = await world({ mentoring: null });
    newFight(off);
    expect(earned(off)).toEqual(plain);
  });

  it('stays plain against monsters far above the new player', async () => {
    const [near, far] = [await world(undefined, { level: 9 }), await world(undefined, { level: 10 })];
    const [paidNear, paidFar] = [near, far].map(w => {
      w.pm.setMentor('alice', true);
      newFight(w);
      return earned(w);
    });
    const control = await world({}, { level: 10 });
    newFight(control);
    expect(paidFar).toEqual(earned(control));
    expect(paidNear).not.toEqual(paidFar);
  });

  it('is what the gauge shows', async () => {
    const w = await world();
    w.stub.fallback.verdict = {
      winPct: 100, ci: [98, 100], sims: 200,
      strata: [{ entryId: 'gnats', label: 'Gnats', winPct: 100, sharePct: 100, meanMs: 36_000 - GAUGE_TIMING.winPauseMs, packFactor: 1 }],
    };
    w.pm.partyBattles.setForecaster(w.svc);
    const shown = () => {
      newFight(w);
      w.session.getState([]);
      vi.advanceTimersByTime(50);
      return (w.session.getState([]).xpGauge as { perHour: number }).perHour;
    };
    const plain = shown();
    const key = w.pm.partyBattles.forecastKey(w.partyId);
    w.pm.setMentor('alice', true);
    const mentored = shown();
    expect(w.pm.partyBattles.forecastKey(w.partyId)).not.toBe(key);
    expect(mentored / plain).toBeGreaterThan(1.1);
    const [pay] = earned(w);
    expect(Math.abs(mentored - pay * 100) / (pay * 100)).toBeLessThan(0.06);
    expect(pay).toBeGreaterThan(0);
  });
});

describe('the offer', () => {
  it('is refused below the level and while mentoring is off, and always withdrawn', async () => {
    const w = await world();
    expect(w.pm.setMentor('bob', true)).toBe('You can mentor from level 30.');
    expect(w.pm.setMentor('bob', false)).toBeNull();
    expect(w.pm.setMentor('alice', true)).toBeNull();
    Object.assign(w.content, { getGameRules: () => ({}) });
    expect(w.session.isMentor()).toBe(false);
    expect(w.pm.setMentor('alice', true)).toBe('There is no mentoring in this world.');
    expect(w.pm.setMentor('alice', false)).toBeNull();
    expect(w.session.toSaveData()).not.toHaveProperty('mentor', true);
  });

  it('shows in the player list and the player\'s own state', async () => {
    const w = await world();
    const badges = () => (w.pm as unknown as { listedPlayers(): PlayerListEntry[] }).listedPlayers().filter(p => p.mentor).map(p => p.username);
    expect(badges()).toEqual([]);
    w.pm.setMentor('alice', true);
    expect(badges()).toEqual(['alice']);
    expect(w.pm.getSocialState('alice').mentoring).toEqual({ on: true, minLevel: 30, newcomerMaxLevel: 10, xpPercent: 20 });
    expect(w.pm.getSocialState('bob').mentoring).toMatchObject({ on: false });
    setLevel(w, 'alice', 1);
    expect(badges()).toEqual([]);
    expect(w.pm.getSocialState('alice').mentoring).toMatchObject({ on: true });
  });

  it('reaches the player and their party at once, even just after another push', async () => {
    const w = await world();
    const sockets = await Promise.all(['alice', 'bob'].map(async username => {
      const ws = createWs();
      await w.pm.login(ws as never, username);
      return ws;
    }));
    const lastBadge = () => sockets.map(ws => {
      const states = ws.send.mock.calls.map(([payload]) => JSON.parse(String(payload))).filter(m => m.type === 'state');
      const roster = states.at(-1).rosters?.allPlayers;
      return (roster?.whole ?? roster?.upserts ?? []).find((p: PlayerListEntry) => p.username === 'alice')?.mentor ?? null;
    });
    vi.advanceTimersByTime(ROSTER_REFRESH_MS);
    w.pm.sendStateToPlayer('bob');
    vi.advanceTimersByTime(ROSTER_REFRESH_MS / 2);
    w.pm.setMentor('alice', true);
    expect(lastBadge()).toEqual([true, true]);
    w.pm.setMentor('alice', false);
    const off = sockets.map(ws => JSON.parse(String(ws.send.mock.calls.at(-1)![0])).rosters.allPlayers);
    expect(off.every(roster => roster && !JSON.stringify(roster).includes('"mentor":true'))).toBe(true);
  });

  it('is saved, and an older or odd save means no', async () => {
    const w = await world();
    expect(w.session.toSaveData().mentor).toBeUndefined();
    w.pm.setMentor('alice', true);
    const save = JSON.parse(JSON.stringify(w.session.toSaveData()));
    expect(save.mentor).toBe(true);
    const { grids } = w.pm as unknown as { grids: WorldGrids };
    const restored = (data: object) => PlayerSession.fromSaveData(data as never, grids, w.content as never).isMentor();
    expect(restored(save)).toBe(true);
    expect(restored({ ...save, mentor: undefined })).toBe(false);
    expect(restored({ ...save, mentor: 'yes' })).toBe(false);
  });
});
