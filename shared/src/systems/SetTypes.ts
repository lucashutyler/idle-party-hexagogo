import type { EquipmentBonuses, ItemDefinition } from './ItemTypes.js';
import { isTimedSkill } from './SkillTypes.js';
import type { SkillDefinition } from './SkillTypes.js';
import { COMBAT_PACE } from './CombatPace.js';
import { baseItemId } from './ItemVariants.js';
import { ELEMENT_RESIST_FIELDS, elementResistTexts } from './Elements.js';
import type { ElementResistBonuses } from './Elements.js';
import { STATUS_RESIST_FIELDS, statusResistTexts } from './StatusResist.js';
import type { StatusResistBonuses } from './StatusResist.js';
import type { SetLook } from './SetLooks.js';

// --- Types ---

export interface SetBonuses extends StatusResistBonuses, ElementResistBonuses {
  /** Lower active skill cooldowns by X seconds. */
  cooldownReduction?: number;
  /** X% increased damage (applied after flat damage calc, stacks additively). */
  damagePercent?: number;
  /** X% damage resistance (applied before DR/MR, stacks additively). */
  damageResistancePercent?: number;
  /** Flat DR min bonus. */
  damageReductionMin?: number;
  /** Flat DR max bonus. */
  damageReductionMax?: number;
  /** Flat MR min bonus. */
  magicReductionMin?: number;
  /** Flat MR max bonus. */
  magicReductionMax?: number;
  /** Flat attack min bonus. */
  bonusAttackMin?: number;
  /** Flat attack max bonus. */
  bonusAttackMax?: number;
  /** Flat HP bonus. */
  flatHp?: number;
  /** Percent HP bonus (applied after flat HP, stacks additively). */
  percentHp?: number;
  /** Skill IDs this tier grants while active (availability only — the player still equips the skill into a slot). */
  grantedSkillIds?: string[];
}

/**
 * A single tier of set bonus, unlocked when the player has at least
 * `piecesRequired` set pieces equipped. The active tier replaces lower
 * tiers — bonuses do NOT stack across breakpoints within a single set.
 */
export interface SetBreakpoint {
  piecesRequired: number;
  bonuses: SetBonuses;
  /** Shown on the wearer's portrait. No part of a fight reads it. */
  look?: SetLook;
}

export interface SetDefinition {
  id: string;
  name: string;
  itemIds: string[];
  /**
   * Optional class restriction. If absent or empty, the set applies to all classes.
   * If present, only players of the listed classes activate the set bonus.
   */
  classRestriction?: string[];
  /**
   * Tiered bonuses. Each entry's `piecesRequired` should be 1..itemIds.length.
   * Sorted ascending by `piecesRequired`. The highest tier ≤ equipped count is active.
   */
  breakpoints: SetBreakpoint[];
}

// --- Pure helpers ---

/** Returns true if a set applies to the given class (or to any class if className is omitted). */
export function setAppliesToClass(set: SetDefinition, className?: string | null): boolean {
  if (!set.classRestriction || set.classRestriction.length === 0) return true;
  if (!className) return true;
  return set.classRestriction.includes(className);
}

/**
 * Returns the highest breakpoint whose `piecesRequired` ≤ equippedCount.
 * Returns null if no tier is unlocked (or the set has no breakpoints).
 */
export function getActiveBreakpoint(set: SetDefinition, equippedCount: number): SetBreakpoint | null {
  if (!set.breakpoints || set.breakpoints.length === 0) return null;
  let best: SetBreakpoint | null = null;
  for (const bp of set.breakpoints) {
    if (bp.piecesRequired <= equippedCount) {
      if (!best || bp.piecesRequired > best.piecesRequired) best = bp;
    }
  }
  return best;
}

/** Sort breakpoints ascending and clamp piecesRequired to [1, itemIds.length]. Pure. */
export function normalizeBreakpoints(breakpoints: SetBreakpoint[], itemCount: number): SetBreakpoint[] {
  const seen = new Set<number>();
  const result: SetBreakpoint[] = [];
  for (const bp of breakpoints) {
    const pieces = Math.max(1, Math.min(itemCount || 1, Math.floor(bp.piecesRequired)));
    if (seen.has(pieces)) continue;
    seen.add(pieces);
    result.push({ piecesRequired: pieces, bonuses: { ...bp.bonuses }, ...(bp.look != null && { look: { ...bp.look } }) });
  }
  result.sort((a, b) => a.piecesRequired - b.piecesRequired);
  return result;
}

/**
 * Detect set conflicts: an item must not belong to two sets that share at least one class.
 * Unrestricted sets count as "all classes".
 *
 * Returns a list of human-readable conflict descriptions; empty array means valid.
 *
 * Use this when adding/updating a set in the admin: pass the candidate set plus the
 * existing-set list (the candidate's existing entry is matched by id and excluded).
 */
export function findSetConflicts(
  candidate: SetDefinition,
  existingSets: SetDefinition[],
): string[] {
  const errors: string[] = [];
  const candidateClasses = candidate.classRestriction && candidate.classRestriction.length > 0
    ? new Set(candidate.classRestriction)
    : null; // null = unrestricted (all classes)

  for (const other of existingSets) {
    if (other.id === candidate.id) continue;
    const otherClasses = other.classRestriction && other.classRestriction.length > 0
      ? new Set(other.classRestriction)
      : null;

    // Compute class overlap. If either side is unrestricted, overlap is "any class
    // the other side covers" — which is non-empty unless the other side is also empty.
    let overlap: string[] | 'all';
    if (candidateClasses === null && otherClasses === null) {
      overlap = 'all';
    } else if (candidateClasses === null) {
      overlap = [...(otherClasses as Set<string>)];
    } else if (otherClasses === null) {
      overlap = [...candidateClasses];
    } else {
      overlap = [...candidateClasses].filter(c => otherClasses.has(c));
    }
    if (overlap !== 'all' && overlap.length === 0) continue;

    // Find shared items
    const otherItemIds = new Set(other.itemIds);
    const sharedItems = candidate.itemIds.filter(id => otherItemIds.has(id));
    if (sharedItems.length === 0) continue;

    const overlapDesc = overlap === 'all' ? 'all classes' : overlap.join(', ');
    errors.push(
      `Item${sharedItems.length > 1 ? 's' : ''} [${sharedItems.join(', ')}] also belong to set "${other.name}" for ${overlapDesc}. An item cannot be in two sets for the same class.`,
    );
  }
  return errors;
}

/** The sets this class can activate that it wears pieces of, with how many. Enhanced copies count as their base item. */
export function wornSets(
  equipment: Record<string, string | null>,
  sets: Record<string, SetDefinition>,
  className?: string | null,
): { set: SetDefinition; count: number }[] {
  const worn = new Set(Object.values(equipment).flatMap(itemId => (itemId ? [baseItemId(itemId)] : [])));
  return Object.values(sets)
    .filter(set => setAppliesToClass(set, className))
    .map(set => ({ set, count: set.itemIds.filter(id => worn.has(id)).length }))
    .filter(({ count }) => count > 0);
}

// --- Set bonus computation ---

/**
 * Compute aggregated set bonuses across every set the player's class can activate.
 *
 * Each set contributes its highest unlocked breakpoint (one tier per set, no stacking
 * between tiers within the same set). Bonuses across DIFFERENT sets stack additively.
 *
 * If `className` is provided, sets restricted to other classes are skipped. If omitted,
 * every set is considered applicable (legacy / admin preview behavior).
 */
export function computeActiveSetBonuses(
  equipment: Record<string, string | null>,
  sets: Record<string, SetDefinition>,
  className?: string | null,
): { activeSetIds: string[]; bonuses: SetBonuses } {
  const activeSetIds: string[] = [];
  const combined: Required<Omit<SetBonuses, keyof ElementResistBonuses>> & ElementResistBonuses = {
    cooldownReduction: 0,
    damagePercent: 0,
    damageResistancePercent: 0,
    damageReductionMin: 0,
    damageReductionMax: 0,
    magicReductionMin: 0,
    magicReductionMax: 0,
    bonusAttackMin: 0,
    bonusAttackMax: 0,
    flatHp: 0,
    percentHp: 0,
    stunResistPercent: 0,
    dotResistPercent: 0,
    grantedSkillIds: [],
  };

  for (const { set, count } of wornSets(equipment, sets, className)) {
    const bp = getActiveBreakpoint(set, count);
    if (!bp) continue;

    activeSetIds.push(set.id);
    const b = bp.bonuses;
    combined.cooldownReduction += b.cooldownReduction ?? 0;
    combined.damagePercent += b.damagePercent ?? 0;
    combined.damageResistancePercent += b.damageResistancePercent ?? 0;
    combined.damageReductionMin += b.damageReductionMin ?? 0;
    combined.damageReductionMax += b.damageReductionMax ?? 0;
    combined.magicReductionMin += b.magicReductionMin ?? 0;
    combined.magicReductionMax += b.magicReductionMax ?? 0;
    combined.bonusAttackMin += b.bonusAttackMin ?? 0;
    combined.bonusAttackMax += b.bonusAttackMax ?? 0;
    combined.flatHp += b.flatHp ?? 0;
    combined.percentHp += b.percentHp ?? 0;
    for (const field of STATUS_RESIST_FIELDS) combined[field] += b[field] ?? 0;
    for (const field of ELEMENT_RESIST_FIELDS) {
      const resist = b[field] ?? 0;
      if (resist > 0) combined[field] = (combined[field] ?? 0) + resist;
    }
    if (b.grantedSkillIds) {
      for (const skillId of b.grantedSkillIds) {
        if (!combined.grantedSkillIds.includes(skillId)) combined.grantedSkillIds.push(skillId);
      }
    }
  }

  return { activeSetIds, bonuses: combined };
}

/**
 * Compute the union of skill IDs granted by equipped items and by active set
 * breakpoints (highest unlocked tier per set, class restriction respected via
 * computeActiveSetBonuses). Grants gate skill AVAILABILITY only — they are
 * never written into `unlockedSkills`.
 */
export function computeGrantedSkillIds(
  equipment: Record<string, string | null>,
  items: Record<string, ItemDefinition>,
  sets: Record<string, SetDefinition>,
  className?: string | null,
): string[] {
  const granted = new Set<string>();

  // Item grants — a 2H weapon occupies two slots with the same id; the Set dedupes it.
  for (const itemId of Object.values(equipment)) {
    if (!itemId) continue;
    const def = items[itemId];
    if (!def?.grantedSkillIds) continue;
    for (const skillId of def.grantedSkillIds) granted.add(skillId);
  }

  // Set grants — reuse the tier logic in computeActiveSetBonuses.
  const { bonuses } = computeActiveSetBonuses(equipment, sets, className);
  for (const skillId of bonuses.grantedSkillIds ?? []) granted.add(skillId);

  return [...granted];
}

/**
 * Merge set flat bonuses into equipment bonuses.
 * Returns a new EquipmentBonuses with set bonuses added. Resistances stay the gear's own:
 * combat adds the set's share itself.
 */
export function mergeSetBonusesIntoEquip(
  equipBonuses: EquipmentBonuses,
  setBonuses: SetBonuses,
): EquipmentBonuses {
  return {
    ...equipBonuses,
    bonusAttackMin: equipBonuses.bonusAttackMin + (setBonuses.bonusAttackMin ?? 0),
    bonusAttackMax: equipBonuses.bonusAttackMax + (setBonuses.bonusAttackMax ?? 0),
    damageReductionMin: equipBonuses.damageReductionMin + (setBonuses.damageReductionMin ?? 0),
    damageReductionMax: equipBonuses.damageReductionMax + (setBonuses.damageReductionMax ?? 0),
    magicReductionMin: equipBonuses.magicReductionMin + (setBonuses.magicReductionMin ?? 0),
    magicReductionMax: equipBonuses.magicReductionMax + (setBonuses.magicReductionMax ?? 0),
  };
}

/**
 * Get set info for a specific item (for UI display).
 *
 * If `className` is provided, returns the (single) set applicable to that class
 * containing the item — there can only be one because of the per-class-uniqueness rule.
 * If omitted, returns the first matching set (legacy fallback).
 *
 * Returns null if the item does not belong to any applicable set.
 */
export function getSetInfoForItem(
  itemId: string,
  sets: Record<string, SetDefinition>,
  ownedItemIds?: Set<string>,
  equippedItemIds?: Set<string>,
  className?: string | null,
): { set: SetDefinition; ownedCount: number; equippedCount: number } | null {
  const matches = getSetsForItem(itemId, sets, className);
  if (matches.length === 0) return null;
  const set = matches[0];
  const owned = baseIds(ownedItemIds);
  const equipped = baseIds(equippedItemIds);
  let ownedCount = 0;
  let equippedCount = 0;
  for (const id of set.itemIds) {
    if (owned.has(id) || equipped.has(id)) ownedCount++;
    if (equipped.has(id)) equippedCount++;
  }
  return { set, ownedCount, equippedCount };
}

/** Return every set containing the item, optionally filtered to applicable-to-className. */
export function getSetsForItem(
  itemId: string,
  sets: Record<string, SetDefinition>,
  className?: string | null,
): SetDefinition[] {
  const baseId = baseItemId(itemId);
  const result: SetDefinition[] = [];
  for (const set of Object.values(sets)) {
    if (!set.itemIds.includes(baseId)) continue;
    if (className !== undefined && !setAppliesToClass(set, className)) continue;
    result.push(set);
  }
  return result;
}

/** The sets `className` can activate that have a piece among `itemKeys`, keyed by set id. Enhanced copies count. */
export function getSetsWithPieces(
  itemKeys: Set<string>,
  sets: Record<string, SetDefinition>,
  className: string | null,
): Record<string, SetDefinition> {
  const held = baseIds(itemKeys);
  return Object.fromEntries(Object.entries(sets)
    .filter(([, set]) => setAppliesToClass(set, className) && set.itemIds.some(id => held.has(id))));
}

function baseIds(keys: Set<string> | undefined): Set<string> {
  return new Set([...(keys ?? [])].map(baseItemId));
}

/** Format a set's display name with the class suffix when class-restricted. */
export function getSetDisplayName(set: SetDefinition): string {
  if (!set.classRestriction || set.classRestriction.length === 0) return set.name;
  return `${set.name} (${set.classRestriction.join(', ')})`;
}

/** A catalog with no charge or recovery runs on cooldowns, where a point of reduction is one action sooner, not a fixed time. */
function cooldownReductionText(reduction: number, skills: Record<string, SkillDefinition> | undefined): string {
  if (skills && !Object.values(skills).some(isTimedSkill)) return `-${reduction} action${reduction === 1 ? '' : 's'} Active CD`;
  return `-${Math.round(reduction * COMBAT_PACE.clock * 10) / 10}s skill charge`;
}

export const NO_SET_BONUS = 'No bonus';

/**
 * Get a human-readable description of set bonuses.
 * Pass a `skills` record to render 'Grants skill: <name>' parts for
 * `grantedSkillIds` (falls back to the raw id when the skill is unknown).
 */
export function getSetBonusText(bonuses: SetBonuses, skills?: Record<string, SkillDefinition>): string {
  const parts: string[] = [];
  if (bonuses.cooldownReduction) parts.push(cooldownReductionText(bonuses.cooldownReduction, skills));
  if (bonuses.damagePercent) parts.push(`+${bonuses.damagePercent}% Damage`);
  if (bonuses.damageResistancePercent) parts.push(`${bonuses.damageResistancePercent}% Damage Resistance`);
  if (bonuses.damageReductionMin || bonuses.damageReductionMax) {
    parts.push(`+${bonuses.damageReductionMin ?? 0}-${bonuses.damageReductionMax ?? 0} DR`);
  }
  if (bonuses.magicReductionMin || bonuses.magicReductionMax) {
    parts.push(`+${bonuses.magicReductionMin ?? 0}-${bonuses.magicReductionMax ?? 0} MR`);
  }
  if (bonuses.bonusAttackMin || bonuses.bonusAttackMax) {
    parts.push(`+${bonuses.bonusAttackMin ?? 0}-${bonuses.bonusAttackMax ?? 0} Attack`);
  }
  if (bonuses.flatHp) parts.push(`+${bonuses.flatHp} HP`);
  if (bonuses.percentHp) parts.push(`+${bonuses.percentHp}% HP`);
  parts.push(...elementResistTexts(bonuses), ...statusResistTexts(bonuses));
  if (bonuses.grantedSkillIds) {
    for (const skillId of bonuses.grantedSkillIds) {
      parts.push(`Grants skill: ${skills?.[skillId]?.name ?? skillId}`);
    }
  }
  return parts.join(', ') || NO_SET_BONUS;
}

/**
 * Migrate a legacy set shape (`{ bonuses: SetBonuses }`) to the new shape
 * (`{ breakpoints: [...] }`). Returns the migrated set (or the original if already new-shape).
 *
 * Legacy sets get a single breakpoint at `piecesRequired = itemIds.length`, preserving
 * the prior "all pieces required" behavior.
 */
export function migrateLegacySet(set: SetDefinition | (Omit<SetDefinition, 'breakpoints'> & { bonuses?: SetBonuses; breakpoints?: SetBreakpoint[] })): SetDefinition {
  const raw = set as { id: string; name: string; itemIds: string[]; classRestriction?: string[]; bonuses?: SetBonuses; breakpoints?: SetBreakpoint[] };

  if (raw.breakpoints && raw.breakpoints.length > 0) {
    const itemCount = raw.itemIds.length;
    return {
      id: raw.id,
      name: raw.name,
      itemIds: [...raw.itemIds],
      classRestriction: raw.classRestriction ? [...raw.classRestriction] : undefined,
      breakpoints: normalizeBreakpoints(raw.breakpoints, itemCount),
    };
  }

  const itemCount = raw.itemIds.length;
  const breakpoints: SetBreakpoint[] = raw.bonuses && itemCount > 0
    ? [{ piecesRequired: itemCount, bonuses: { ...raw.bonuses } }]
    : [];

  return {
    id: raw.id,
    name: raw.name,
    itemIds: [...raw.itemIds],
    classRestriction: raw.classRestriction ? [...raw.classRestriction] : undefined,
    breakpoints,
  };
}
