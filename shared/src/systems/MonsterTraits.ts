import type { DamageType } from './CharacterStats.js';
import { DAMAGE_TYPES, ELEMENTS, isElement, resistanceFor } from './Elements.js';
import type { Element } from './Elements.js';
import type { MonsterDefinition } from './MonsterTypes.js';
import { monsterResistFactor } from './combat/CombatPassives.js';

/** What players are told of a monster's damage and defences; an empty list is left out. */
export interface MonsterTraits {
  /** Elements among its attacks and skills. */
  deals?: Element[];
  weakTo?: DamageType[];
  resists?: DamageType[];
  /** Elements it takes in full although it resists, or is weak to, magical damage. */
  unaffectedBy?: Element[];
}

const NOTICEABLE_SHARE = 0.005;

/** Undefined when there is nothing to tell. An element that only follows the magical entry is not listed. */
export function monsterTraits(monster: Pick<MonsterDefinition, 'damageType' | 'skills' | 'resistances' | 'level' | 'passive'>): MonsterTraits | undefined {
  const { passive } = monster;
  const resistances = monster.resistances ?? [];
  const skills = monster.skills ?? [];
  const level = monster.level ?? 1;
  const dealt = passive ? [] : [monster.damageType, ...skills.map(skill => skill.damageType)];
  const taken = (type: DamageType): number => monsterResistFactor(resistances, type, level) - 1;
  const own = DAMAGE_TYPES.filter(type => resistanceFor(resistances, type)?.damageType === type);
  const lists = {
    deals: ELEMENTS.filter(element => dealt.includes(element)),
    weakTo: own.filter(type => taken(type) >= NOTICEABLE_SHARE),
    resists: own.filter(type => taken(type) <= -NOTICEABLE_SHARE),
    unaffectedBy: Math.abs(taken('magical')) < NOTICEABLE_SHARE ? [] : own.filter(isElement).filter(type => Math.abs(taken(type)) < NOTICEABLE_SHARE),
  };
  const told = Object.entries(lists).filter(([, types]) => types.length > 0);
  return told.length > 0 ? Object.fromEntries(told) : undefined;
}
