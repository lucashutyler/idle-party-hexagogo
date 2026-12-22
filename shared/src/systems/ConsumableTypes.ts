import { boosterRewards, describeRewards } from './FightModifiers.js';
import type { RewardPercents } from './FightModifiers.js';
import type { ItemDefinition } from './ItemTypes.js';
import type { SetBonuses } from './SetTypes.js';
import { ELEMENT_RESIST_FIELDS, elementResistTexts } from './Elements.js';
import { STATUS_RESIST_FIELDS, statusResistTexts } from './StatusResist.js';

/** A combat potion, worn on the potion belt and drunk on its own in a fight. See docs/architecture/combat.md → Potions. */
export type PotionEffect =
  | { kind: 'heal'; amount: number; belowHpPercent?: number }
  | { kind: 'cure' }
  | { kind: 'revive'; hpPercent: number };

export type PotionKind = PotionEffect['kind'];

/** The reward percents make an elixir a booster. They stay out of the set bonuses, so `addBonuses` leaves them behind. */
export type ElixirBonuses = Omit<SetBonuses, 'grantedSkillIds'> & RewardPercents;

/** An elixir: drunk outside combat for a buff lasting a number of real minutes. */
export interface ElixirEffect {
  durationMinutes: number;
  bonuses: ElixirBonuses;
}

export interface ActiveElixir {
  itemId: string;
  expiresAtMs: number;
}

/** A belted potion as a fight sees it: how many it may drink this fight. */
export interface CombatPotion {
  itemId: string;
  name: string;
  effect: PotionEffect;
  uses: number;
}

export const POTION_BELT_SLOTS = 1;
/** Potions one player may drink in a single fight, across the whole belt. */
export const POTION_USES_PER_FIGHT = 2;
/** Real seconds after drinking before that player can drink any potion again. */
export const POTION_COOLDOWN_SECONDS = 60;
export const DEFAULT_POTION_HEAL_BELOW_PERCENT = 40;
export const MAX_ELIXIR_MINUTES = 24 * 60;

export const POTION_KIND_LABELS: Record<PotionKind, string> = {
  heal: 'Healing potion',
  cure: 'Cure potion',
  revive: 'Revive potion',
};

export const ELIXIR_BONUS_FIELDS: Exclude<keyof ElixirBonuses, keyof RewardPercents>[] = [
  'damagePercent', 'damageResistancePercent', 'cooldownReduction',
  'bonusAttackMin', 'bonusAttackMax', 'damageReductionMin', 'damageReductionMax',
  'magicReductionMin', 'magicReductionMax', 'flatHp', 'percentHp',
  ...STATUS_RESIST_FIELDS, ...ELEMENT_RESIST_FIELDS,
];

export function emptyPotionBelt(): (string | null)[] {
  return Array.from({ length: POTION_BELT_SLOTS }, () => null);
}

/** A belt of exactly POTION_BELT_SLOTS entries, from saved data of any length. */
export function normalizePotionBelt(saved: unknown): (string | null)[] {
  const belt = emptyPotionBelt();
  if (!Array.isArray(saved)) return belt;
  for (let i = 0; i < belt.length; i++) {
    const id = saved[i];
    belt[i] = typeof id === 'string' && id.length > 0 ? id : null;
  }
  return belt;
}

export function isElixirActive(elixir: ActiveElixir | null | undefined, now: number): elixir is ActiveElixir {
  return !!elixir && elixir.expiresAtMs > now;
}

/** `a` plus `b`, field by field. */
export function addBonuses(a: SetBonuses, b: ElixirBonuses): SetBonuses {
  const out: SetBonuses = { ...a };
  for (const field of ELIXIR_BONUS_FIELDS) {
    const add = b[field];
    if (typeof add === 'number' && add !== 0) out[field] = (out[field] ?? 0) + add;
  }
  return out;
}

/** Player-facing text for an elixir's buff, e.g. "+5% damage, +2 armor". */
export function describeElixirBonuses(bonuses: ElixirBonuses): string {
  const parts: string[] = [];
  if (bonuses.damagePercent) parts.push(`+${bonuses.damagePercent}% damage`);
  if (bonuses.damageResistancePercent) parts.push(`+${bonuses.damageResistancePercent}% damage resistance`);
  if (bonuses.cooldownReduction) parts.push(`-${bonuses.cooldownReduction}s skill cooldowns`);
  if (bonuses.bonusAttackMax) parts.push(`+${bonuses.bonusAttackMin ?? 0}-${bonuses.bonusAttackMax} Attack`);
  if (bonuses.damageReductionMax) parts.push(`Blocks ${bonuses.damageReductionMin ?? 0}-${bonuses.damageReductionMax} more damage`);
  if (bonuses.magicReductionMax) parts.push(`Blocks ${bonuses.magicReductionMin ?? 0}-${bonuses.magicReductionMax} more magic damage`);
  if (bonuses.flatHp) parts.push(`+${bonuses.flatHp} HP`);
  if (bonuses.percentHp) parts.push(`+${bonuses.percentHp}% HP`);
  parts.push(...elementResistTexts(bonuses), ...statusResistTexts(bonuses));
  const rewards = describeRewards(boosterRewards(bonuses));
  if (rewards) parts.push(rewards);
  return parts.join(', ') || 'No effect';
}

export function withArticle(name: string): string {
  return /^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`;
}

export function describePotion(effect: PotionEffect): string {
  switch (effect.kind) {
    case 'heal':
      return `Heals ${effect.amount} HP when you drop below ${effect.belowHpPercent ?? DEFAULT_POTION_HEAL_BELOW_PERCENT}% HP`;
    case 'cure':
      return 'Removes your poisons, bleeds and curses';
    case 'revive':
      return `Brings you back at ${effect.hpPercent}% HP when you fall (once per fight per party)`;
  }
}

/** The belted potions a fight can use: one entry per belt slot that holds a potion you still carry. */
export function combatPotionsFor(
  belt: (string | null)[],
  inventory: Record<string, number>,
  lookup: (id: string) => ItemDefinition | undefined,
): CombatPotion[] {
  const potions: CombatPotion[] = [];
  for (const itemId of belt) {
    if (!itemId) continue;
    const def = lookup(itemId);
    const owned = inventory[itemId] ?? 0;
    if (!def?.potion || owned <= 0) continue;
    potions.push({ itemId, name: def.name, effect: def.potion, uses: Math.min(POTION_USES_PER_FIGHT, owned) });
  }
  return potions;
}
