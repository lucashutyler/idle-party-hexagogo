import { describe, expect, it } from 'vitest';
import { COMBAT_PACE, paceDropChance } from '../src/systems/CombatPace';
import { averageTries, effectiveDropChance, oddsWithin, triesForOdds } from '../src/systems/DropOdds';

describe('drop odds', () => {
  it('states the chance a kill really drops with, inside 0 to 1', () => {
    expect(effectiveDropChance(0.1)).toBe(paceDropChance(COMBAT_PACE, 0.1));
    expect(effectiveDropChance(0.1)).toBeGreaterThan(0.1);
    expect(effectiveDropChance(3)).toBe(1);
    expect(effectiveDropChance(-1)).toBe(0);
    expect(effectiveDropChance(NaN)).toBe(0);
  });

  it('gives the average, and the odds after a number of tries', () => {
    expect(averageTries(0.25)).toBe(4);
    expect(averageTries(0)).toBe(Infinity);
    expect(oddsWithin(0.5, 2)).toBeCloseTo(0.75);
    expect(oddsWithin(1e-6, 1)).toBeCloseTo(1e-6, 12);
    expect(oddsWithin(1, 1)).toBe(1);
    expect(oddsWithin(0, 100)).toBe(0);
    expect(oddsWithin(0.5, 0)).toBe(0);
  });

  it('finds the fewest tries that reach the odds', () => {
    expect(triesForOdds(0.5, 0.75)).toBe(2);
    expect(triesForOdds(0.5, 0.76)).toBe(3);
    for (const chance of [0.01, 0.07, 0.3]) {
      const tries = triesForOdds(chance, 0.9);
      expect(oddsWithin(chance, tries)).toBeGreaterThanOrEqual(0.9 - 1e-9);
      expect(oddsWithin(chance, tries - 1)).toBeLessThan(0.9);
    }
    expect(triesForOdds(0, 0.5)).toBe(Infinity);
    expect(triesForOdds(1, 0.9)).toBe(1);
  });
});
