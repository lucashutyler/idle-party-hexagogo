import type { DamageType } from './CharacterStats.js';
import { MAX_PERCENT_RESIST } from './CombatScaling.js';
import type { Resistance } from './MonsterTypes.js';

export const ELEMENTS = ['fire', 'cold', 'nature', 'dark'] as const;

/** A kind of magical damage. See docs/architecture/combat.md, Damage types. */
export type Element = typeof ELEMENTS[number];

export const DAMAGE_TYPES = ['physical', 'magical', 'holy', ...ELEMENTS] as const;

/** Share of one element's damage that gear, sets and elixirs together may take off. */
export const MAX_ELEMENT_RESIST_PERCENT = 40;

/** More than this much of one resistance on a single item is unusual enough to point out. */
export const HIGH_ITEM_ELEMENT_RESIST_PERCENT = 15;

export interface ElementResistBonuses {
  /** Whole percent off fire damage taken. */
  fireResistPercent?: number;
  /** Whole percent off cold damage taken. */
  coldResistPercent?: number;
  /** Whole percent off nature damage taken. */
  natureResistPercent?: number;
  /** Whole percent off dark damage taken. */
  darkResistPercent?: number;
}

export type ElementResistField = keyof ElementResistBonuses;

export const ELEMENT_RESIST_FIELDS: ElementResistField[] = ['fireResistPercent', 'coldResistPercent', 'natureResistPercent', 'darkResistPercent'];

export const ELEMENT_LABELS: Record<Element, string> = { fire: 'Fire', cold: 'Cold', nature: 'Nature', dark: 'Dark' };

export const ELEMENT_RESIST_LABELS: Record<ElementResistField, string> = {
  fireResistPercent: 'Fire resistance',
  coldResistPercent: 'Cold resistance',
  natureResistPercent: 'Nature resistance',
  darkResistPercent: 'Dark resistance',
};

export function isElement(value: unknown): value is Element {
  return (ELEMENTS as readonly unknown[]).includes(value);
}

export function isDamageType(value: unknown): value is DamageType {
  return (DAMAGE_TYPES as readonly unknown[]).includes(value);
}

/** What a type counts as wherever its element doesn't matter: every element is magical. */
export function damageFamily(type: DamageType): 'physical' | 'magical' | 'holy' {
  return isElement(type) ? 'magical' : type;
}

/** A player's resistance in percent, over every source, as far as it counts. */
export function elementResistPercent(field: ElementResistField, ...sources: (ElementResistBonuses | undefined)[]): number {
  let total = 0;
  for (const source of sources) {
    const value = source?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) total += value;
  }
  return Math.min(MAX_ELEMENT_RESIST_PERCENT, Math.max(0, total));
}

/** The multiplier a player's resistances leave on a hit: 1 for the types that aren't elements. */
export function elementResistFactor(type: DamageType, ...sources: (ElementResistBonuses | undefined)[]): number {
  return isElement(type) ? 1 - elementResistPercent(`${type}ResistPercent`, ...sources) / 100 : 1;
}

/** Player-facing parts, e.g. "+10% Fire resistance". */
export function elementResistTexts(bonuses: ElementResistBonuses): string[] {
  return ELEMENT_RESIST_FIELDS
    .filter(field => (bonuses[field] ?? 0) > 0)
    .map(field => `+${bonuses[field]}% ${ELEMENT_RESIST_LABELS[field]}`);
}

/** The monster's resistance that meets a type: its own entry, else, for an element, the magical one. */
export function resistanceFor(resistances: readonly Resistance[], type: DamageType): Resistance | undefined {
  return resistances.find(r => r.damageType === type)
    ?? (isElement(type) ? resistances.find(r => r.damageType === 'magical') : undefined);
}

export interface ResistanceCell {
  type: DamageType;
  /** Percent of the damage taken off, as far as it counts in a fight; negative takes more. */
  percent: number;
  /** Flat rating, whose worth depends on the attacker's level. */
  flat: number;
  /** The magical entry applies because the element has none of its own. */
  fromMagical: boolean;
}

export interface ResistanceRow {
  monsterId: string;
  cells: ResistanceCell[];
}

/** How each monster stands to every damage type, in `DAMAGE_TYPES` order. */
export function resistanceMatrix(monsters: Iterable<{ id: string; resistances?: readonly Resistance[] | null }>): ResistanceRow[] {
  return Array.from(monsters, ({ id, resistances }) => ({
    monsterId: id,
    cells: DAMAGE_TYPES.map(type => {
      const entry = resistanceFor(resistances ?? [], type);
      return {
        type,
        percent: finitePercent(entry?.percentReduction),
        flat: Math.max(0, entry && Number.isFinite(entry.flatReduction) ? entry.flatReduction : 0),
        fromMagical: !!entry && entry.damageType !== type,
      };
    }),
  }));
}

/** e.g. "takes 50% more", "takes 25% less"; empty when the percent changes nothing. */
export function resistanceText(percent: number): string {
  const value = finitePercent(percent);
  if (value === 0) return '';
  return `takes ${Math.abs(value)}% ${value < 0 ? 'more' : 'less'}`;
}

function finitePercent(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.min(MAX_PERCENT_RESIST * 100, Math.max(-100, value)) : 0;
}
