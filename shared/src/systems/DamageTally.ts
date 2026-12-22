import type { CombatEvent, CombatRef } from './CombatEvents.js';

/** Damage by whoever `noteDamage` was told to count, as the combat log shows it: overkill included, absorbed hits not. */
export interface DamageTally {
  dealt: Map<string, number>;
  taken: Map<string, number>;
}

export function emptyDamageTally(): DamageTally {
  return { dealt: new Map(), taken: new Map() };
}

/** `nameOf` says who to credit for a unit; undefined leaves it out. */
export function noteDamage(tally: DamageTally, events: readonly CombatEvent[], nameOf: (ref: CombatRef) => string | undefined): void {
  for (const { kind, src, dst, amount } of events) {
    if (kind !== 'damage' || !amount || amount <= 0) continue;
    add(tally.dealt, src && nameOf(src), amount);
    add(tally.taken, dst && nameOf(dst), amount);
  }
}

export function sumDamageTallies(tallies: readonly DamageTally[]): DamageTally {
  const sum = emptyDamageTally();
  for (const { dealt, taken } of tallies) {
    for (const [name, amount] of dealt) add(sum.dealt, name, amount);
    for (const [name, amount] of taken) add(sum.taken, name, amount);
  }
  return sum;
}

function add(totals: Map<string, number>, name: string | undefined, amount: number): void {
  if (name !== undefined) totals.set(name, (totals.get(name) ?? 0) + amount);
}
