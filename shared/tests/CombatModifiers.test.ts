import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPartyCombatState } from '../src/systems/CombatEngine';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import { fightKey, partyKey, runForecast, simulateToEnd } from '../src/systems/Forecast';
import type { DungeonForecastInput, RoomForecastInput } from '../src/systems/Forecast';
import { NO_CONDITIONS, fightModifiers } from '../src/systems/FightModifiers';
import type { FightModifiers, RoomEffect } from '../src/systems/FightModifiers';
import { fightConditions } from '../src/systems/WorldEventTypes';
import { createRng } from '../src/systems/combat/CombatRng';
import type { EncounterDefinition } from '../src/systems/EncounterTypes';
import { makeMonster, makePlayer, monsterDef } from './combatTestUtils';

afterEach(() => { vi.restoreAllMocks(); });

const FOE = { id: 'foe', name: 'Foe', hp: 1000, damage: 50 };
const hero = (opts = {}): PartyCombatantInit => makePlayer('Hero', 2, { hp: 1000, baseDamage: 100, ...opts });

function fight(modifiers: FightModifiers | undefined, seed = 1, player = hero()) {
  const state = createPartyCombatState([player], [makeMonster(4, FOE)], { rng: createRng(seed), modifiers });
  return { state, outcome: simulateToEnd(state, createRng(seed), 600_000) };
}

const withEffects = (...effects: RoomEffect[]): FightModifiers | undefined => fightModifiers(NO_CONDITIONS, effects);
const withEvents = (events: object): FightModifiers | undefined => fightModifiers({ key: 'x', events, utcHour: 0 });

describe('fights under modifiers', () => {
  it('leaves a fight without any exactly as it was', () => {
    const plain = createPartyCombatState([hero()], [makeMonster(4, FOE)], { rng: createRng(1) });
    const unmodified = createPartyCombatState([hero()], [makeMonster(4, FOE)], { rng: createRng(1), modifiers: undefined });
    expect(JSON.stringify(unmodified)).toBe(JSON.stringify(plain));
    expect(JSON.stringify(plain)).not.toContain('factors');
  });

  it('gives monsters the HP an event says, and players theirs', () => {
    const { state } = fight(withEvents({ monsterHpPercent: 50 }));
    expect(state.monsters[0].maxHp).toBe(1500);
    expect(state.players[0].maxHp).toBe(1000);
    const roomed = fight(withEffects({ target: { kind: 'party' }, hpPercent: 10 })).state;
    expect([roomed.players[0].maxHp, roomed.monsters[0].maxHp]).toEqual([1100, 1000]);
  });

  it('makes tougher monsters take longer, and weaker ones less', () => {
    const base = fight(undefined).outcome;
    const longer = fight(withEvents({ monsterHpPercent: 100 })).outcome;
    const shorter = fight(withEffects({ target: { kind: 'monsters' }, damageTakenPercent: 15 })).outcome;
    const faster = fight(withEffects({ target: { kind: 'party' }, speedPercent: 15 })).outcome;
    expect(longer.elapsedMs).toBeGreaterThan(base.elapsedMs * 1.7);
    expect(shorter.elapsedMs).toBeLessThan(base.elapsedMs);
    expect(faster.elapsedMs).toBeLessThan(base.elapsedMs);
  });

  it('scales what monsters hit for', () => {
    const lost = (modifiers: FightModifiers | undefined): number => {
      const { state } = fight(modifiers, 3, hero({ hp: 100_000 }));
      return state.players[0].maxHp - state.players[0].currentHp;
    };
    const base = lost(undefined);
    expect(base).toBeGreaterThan(0);
    expect(lost(withEvents({ monsterDamagePercent: 100 })) / base).toBeCloseTo(2, 1);
    expect(lost(withEffects({ target: { kind: 'party' }, damageTakenPercent: 15 })) / base).toBeCloseTo(1.15, 1);
    expect(lost(withEffects({ target: { kind: 'class', className: 'Mage' }, damageTakenPercent: 10 }))).toBe(base);
  });
});

describe('forecasts under modifiers', () => {
  const encounters: Record<string, EncounterDefinition> = { foes: { id: 'foes', name: 'Foes', type: 'explicit', placements: [{ monsterId: 'foe', gridPosition: 4 }] } };
  const monsters = { foe: monsterDef(FOE) };
  const room = (modifiers: FightModifiers | undefined, player: PartyCombatantInit): RoomForecastInput =>
    ({ kind: 'room', players: [player], table: [{ encounterId: 'foes', weight: 1 }], monsters, encounters, modifiers });
  const forecast = (modifiers: FightModifiers | undefined, player: PartyCombatantInit) => runForecast(room(modifiers, player), { key: 'k' });

  /** The share of real fights won, played one by one the way the server starts them. */
  function played(modifiers: FightModifiers | undefined, player: PartyCombatantInit): { winPct: number; meanMs: number } {
    const runs = Array.from({ length: 300 }, (_, seed) => fight(modifiers, seed + 1000, player).outcome);
    const wins = runs.filter(run => run.result === 'victory');
    return { winPct: (100 * wins.length) / runs.length, meanMs: wins.reduce((sum, run) => sum + run.elapsedMs, 0) / Math.max(1, wins.length) };
  }

  it.each<[string, FightModifiers | undefined]>([
    ['nothing', undefined],
    ['a world event', withEvents({ monsterHpPercent: 60, monsterDamagePercent: 40 })],
    ['room effects', withEffects({ target: { kind: 'monsters' }, damagePercent: -15 }, { target: { kind: 'party' }, damagePercent: 15 })],
    ['both', fightModifiers({ key: 'x', events: { monsterHpPercent: 20 }, utcHour: 0 }, [{ target: { kind: 'party' }, damageTakenPercent: 10 }])],
  ])('match the fights played under %s', (_label, modifiers) => {
    for (const hp of [350, 550, 800]) {
      const player = hero({ hp });
      const result = forecast(modifiers, player);
      const real = played(modifiers, player);
      expect(Math.abs(result.winPct - real.winPct)).toBeLessThanOrEqual(12);
      if (real.winPct > 90) expect(Math.abs(result.strata![0].meanMs! / real.meanMs - 1)).toBeLessThan(0.1);
    }
  });

  it('move with an event strong enough to turn the fight', () => {
    const player = hero({ hp: 700 });
    expect(forecast(undefined, player).winPct).toBeGreaterThan(90);
    expect(forecast(withEvents({ monsterHpPercent: 100, monsterDamagePercent: 100 }), player).winPct).toBeLessThan(10);
  });

  it('carry events onto every dungeon floor', () => {
    const input = (modifiers?: FightModifiers): DungeonForecastInput => ({
      kind: 'dungeon', players: [hero({ hp: 700 })], monsters, encounters, modifiers,
      dungeon: { id: 'd', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'foes', weight: 1 }] }] },
    });
    expect(runForecast(input(), { key: 'k' }).winPct).toBeGreaterThan(90);
    expect(runForecast(input(withEvents({ monsterHpPercent: 100, monsterDamagePercent: 100 })), { key: 'k' }).winPct).toBeLessThan(10);
  });
});

describe('forecast keys', () => {
  it('stay what they were in a world without events, effects or boosters', () => {
    expect(fightKey([hero()], NO_CONDITIONS)).toBe(partyKey([hero()]));
    expect(fightKey([hero()], fightConditions([], Date.now(), false))).toBe(partyKey([hero()]));
  });

  it('change with the conditions and with a booster', () => {
    const base = fightKey([hero()], NO_CONDITIONS);
    expect(fightKey([hero()], { key: 'xpPercent25', events: { xpPercent: 25 }, utcHour: 0 })).not.toBe(base);
    expect(fightKey([{ ...hero(), rewards: { xpPercent: 25 } }], NO_CONDITIONS)).not.toBe(base);
  });
});
