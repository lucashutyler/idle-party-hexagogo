/** Share of a stun's length, or of the damage from poisons and bleeds, that gear, sets and elixirs together may take off. */
export const MAX_STATUS_RESIST_PERCENT = 40;

export interface StatusResistBonuses {
  /** Whole percent off how long a stun lasts, silences included. */
  stunResistPercent?: number;
  /** Whole percent off damage over time: poisons, bleeds and curses. */
  dotResistPercent?: number;
}

export type StatusResistField = keyof StatusResistBonuses;

export const STATUS_RESIST_FIELDS: StatusResistField[] = ['stunResistPercent', 'dotResistPercent'];

export const STATUS_RESIST_LABELS: Record<StatusResistField, string> = {
  stunResistPercent: 'Stun resistance',
  dotResistPercent: 'Poison and bleed resistance',
};

/** What the sources add up to, never below 0 or past the cap. */
export function statusResistPercent(field: StatusResistField, ...sources: (StatusResistBonuses | undefined)[]): number {
  let total = 0;
  for (const source of sources) {
    const value = source?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) total += value;
  }
  return Math.min(MAX_STATUS_RESIST_PERCENT, Math.max(0, total));
}

/** The multiplier a resistance leaves, e.g. 0.75 for 25%. */
export function statusResistFactor(field: StatusResistField, ...sources: (StatusResistBonuses | undefined)[]): number {
  return 1 - statusResistPercent(field, ...sources) / 100;
}

/** Player-facing parts, e.g. "+10% Stun resistance". */
export function statusResistTexts(bonuses: StatusResistBonuses): string[] {
  return STATUS_RESIST_FIELDS
    .filter(field => (bonuses[field] ?? 0) > 0)
    .map(field => `+${bonuses[field]}% ${STATUS_RESIST_LABELS[field]}`);
}
