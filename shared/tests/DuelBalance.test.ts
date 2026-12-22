import { describe, expect, it } from 'vitest';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import { ALL_CLASS_NAMES } from '../src/systems/CharacterStats';
import { DEFAULT_DUEL_RULES } from '../src/systems/combat/Duel';
import type { DuelRules } from '../src/systems/combat/Duel';
import { createRng } from '../src/systems/combat/CombatRng';
import { duelResult, randomClasses, seedTeam } from './duelTestUtils';

type Teams = (seed: number) => [PartyCombatantInit[], PartyCombatantInit[]];

/** Side A's share of the wins, a tie counting half. */
function winShare(fights: number, teams: Teams, rules: Partial<DuelRules> = {}): number {
  let wins = 0;
  for (let seed = 0; seed < fights; seed++) {
    const { winner } = duelResult(...teams(seed), seed * 7 + 1, rules);
    wins += winner === 'a' ? 1 : winner === null ? 0.5 : 0;
  }
  return wins / fights;
}

const mirrored: Teams = seed => {
  const classes = randomClasses(createRng(seed + 5000));
  return [seedTeam('a', classes, 30, createRng(seed)), seedTeam('b', classes, 30, createRng(seed))];
};

const mixed: Teams = seed => {
  const rng = createRng(seed);
  return [seedTeam('a', ALL_CLASS_NAMES, 30, rng), seedTeam('b', ALL_CLASS_NAMES, 30, rng)];
};

const LONG = 120_000;

describe('duel fairness', () => {
  it('favours neither side in 2,000 mirrored fights', () => {
    const share = winShare(2000, mirrored, { headStartSeconds: 0 });
    expect(share).toBeGreaterThan(0.47);
    expect(share).toBeLessThan(0.53);
  }, LONG);

  it('gives a team the same odds from either side', () => {
    const swapped: Teams = seed => { const [a, b] = mixed(seed); return [b, a]; };
    const rules = { headStartSeconds: 0 };
    expect(Math.abs(winShare(500, mixed, rules) - (1 - winShare(500, swapped, rules)))).toBeLessThan(0.06);
  }, LONG);

  it('makes the default head start worth a little', () => {
    const share = (winShare(800, mirrored) + winShare(800, mixed)) / 2;
    expect(share).toBeGreaterThan(0.51);
    expect(share).toBeLessThan(0.61);
  }, LONG);
});

describe('duel balance', () => {
  it.each(ALL_CLASS_NAMES)('lets a mixed team beat five of one class more often than not: %s', className => {
    const share = winShare(200, seed => {
      const rng = createRng(seed);
      return [seedTeam('a', ALL_CLASS_NAMES, 50, rng), seedTeam('b', Array(5).fill(className), 50, rng)];
    }, { headStartSeconds: 0 });
    expect(share).toBeGreaterThan(0.6);
  }, LONG);

  it('ends heal-heavy fights before the time limit', () => {
    const priests = Array(5).fill('Priest');
    for (let seed = 0; seed < 30; seed++) {
      const result = duelResult(seedTeam('a', priests, 50, createRng(seed)), seedTeam('b', priests, 50, createRng(seed)), seed);
      expect(result.reason).toBe('wipe');
      expect(result.durationMs).toBeLessThan(DEFAULT_DUEL_RULES.timeLimitSeconds * 1000);
    }
  }, LONG);
});
