import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPartyCombatState } from '../src/systems/CombatEngine';
import { activeSkill, makeMonster, makePlayer, ofKind, passiveSkill, pinRandom, runTo } from './combatTestUtils';
import { LEGACY_SEED_SKILLS } from './legacySeedSkills';

afterEach(() => { vi.restoreAllMocks(); });

const RUN_MS = 6000;

describe('random paths', () => {
  it('a crit lands only under its chance, hits harder and is marked', () => {
    const firstHit = (roll: number) => {
      pinRandom(roll);
      const sharp = passiveSkill({ id: 'sharp', passiveEffects: [{ kind: 'crit_chance', flatValue: 0.3 }] });
      const state = createPartyCombatState([makePlayer('A', 2, { damage: 100, skills: [sharp] })], [makeMonster(0, { hp: 100_000 })]);
      return ofKind(runTo(state, RUN_MS).events, 'damage').find(e => e.src?.side === 'player')!;
    };
    const crit = firstHit(0.29);
    const plain = firstHit(0.31);
    expect(crit.crit).toBe(true);
    expect(plain.crit).toBeFalsy();
    expect(crit.amount!).toBeGreaterThan(plain.amount!);
  });

  const spill = (roll: number) => {
    pinRandom(roll);
    const overflow = passiveSkill({ id: 'spill', name: 'Spill', passiveEffects: [{ kind: 'overflow' }] });
    const state = createPartyCombatState(
      [makePlayer('A', 2, { damage: 100, skills: [overflow] })],
      [makeMonster(0, { hp: 10 }), makeMonster(1, { hp: 100_000 }), makeMonster(2, { hp: 100_000 })],
    );
    return ofKind(runTo(state, RUN_MS).events, 'damage').find(e => e.skill === 'Spill');
  };

  it('overkill spills onto a random survivor', () => {
    const first = spill(0);
    const last = spill(0.99);
    expect(first?.amount).toBeGreaterThan(0);
    expect(last?.amount).toBeGreaterThan(0);
    expect(first!.dst).not.toEqual(last!.dst);
  });

  it('a random-target volley rolls a target for every shot', () => {
    let seed = 1;
    vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
    const volley = activeSkill({ id: 'volley', name: 'Volley', activeEffects: [{ kind: 'multi_hit_random', hitCount: 3, damagePercent: 0.5 }] });
    const monsters = [0, 1, 2].map(pos => makeMonster(pos as 0 | 1 | 2, { hp: 100_000 }));
    const state = createPartyCombatState([makePlayer('A', 2, { damage: 100, skills: [volley] })], monsters);
    const shots = ofKind(runTo(state, 30_000).events, 'damage').filter(e => e.skill === 'Volley');
    expect(new Set(shots.map(e => e.dst?.pos))).toEqual(new Set([0, 1, 2]));
    const volleys = [...new Set(shots.map(e => e.t))].map(t => shots.filter(e => e.t === t).map(e => e.dst?.pos));
    expect(volleys.every(v => v.length === 3)).toBe(true);
    expect(volleys.some(v => new Set(v).size > 1)).toBe(true);
  });

  it('a monster in chaos can hit any of its side', () => {
    const struck = (roll: number) => {
      pinRandom(roll);
      const chaos = { ...LEGACY_SEED_SKILLS.bard_chaos, warmup: 0 };
      const state = createPartyCombatState(
        [makePlayer('B', 2, { className: 'Bard', skills: [chaos] })],
        [makeMonster(0, { hp: 100_000 }), makeMonster(1, { hp: 100_000 })],
      );
      return ofKind(runTo(state, RUN_MS).events, 'damage').find(e => e.src?.side === 'monster' && e.dst?.side === 'monster');
    };
    expect(struck(0)?.dst?.pos).toBe(0);
    expect(struck(0.99)?.dst?.pos).toBe(1);
  });
});
