import { COMBAT_PACE, paceDropChance } from './CombatPace.js';

/** The chance a monster really drops an item with, given the chance its definition states. */
export function effectiveDropChance(authoredChance: number): number {
  const chance = Number.isFinite(authoredChance) ? Math.min(1, Math.max(0, authoredChance)) : 0;
  return paceDropChance(COMBAT_PACE, chance);
}

/** Average tries for the first success, or Infinity when it can't happen. */
export function averageTries(chance: number): number {
  return chance > 0 ? 1 / Math.min(1, chance) : Infinity;
}

/** The chance of at least one success in `tries` tries. */
export function oddsWithin(chance: number, tries: number): number {
  if (!(chance > 0) || !(tries > 0)) return 0;
  if (chance >= 1) return 1;
  return -Math.expm1(tries * Math.log1p(-chance));
}

/** The fewest tries that give at least `odds` of one success, or Infinity when none do. */
export function triesForOdds(chance: number, odds: number): number {
  if (!(chance > 0) || odds >= 1 && chance < 1) return Infinity;
  if (chance >= 1) return 1;
  return Math.max(1, Math.ceil(Math.log1p(-odds) / Math.log1p(-chance) - 1e-9));
}
