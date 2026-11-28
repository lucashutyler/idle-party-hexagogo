import { ALL_CLASS_NAMES } from './CharacterStats.js';
import type { DamageType } from './CharacterStats.js';
import type { MonsterSkillEntry } from './MonsterTypes.js';
import { COMBAT_STEP_MS } from './CombatTiming.js';

// --- Types ---

export interface MonsterSkillDefinition {
  id: string;
  name: string;
  description: string;
  damageType?: DamageType;
  targeting: 'standard' | 'aoe_all' | 'lowest_hp_enemy' | 'lowest_hp_ally' | 'all_allies' | 'all_class' | 'self';
  targetClasses?: string[];
  /** `buff`: the entry's `value` is a percent added to the monster's outgoing damage per use. */
  effect: 'damage' | 'stun' | 'dot' | 'heal' | 'buff';
  /** DoT pulses (one per second). */
  dotDuration?: number;
  /** Default cooldown in seconds offered by the admin editor; the engine reads the entry's. */
  cooldown: number;
  /** Default telegraphed wind-up in seconds; an entry's `castTime` overrides it. */
  castTime?: number;
}

export const MONSTER_BUFF_MAX_STACKS = 5;
export const MONSTER_DAMAGE_BUFF_TYPE = 'damage_up';

// --- Monster Skill Catalog ---

export const MONSTER_SKILL_CATALOG: Record<string, MonsterSkillDefinition> = {
  fireball: {
    id: 'fireball',
    name: 'Fireball',
    description: 'Casts for 1.5 seconds, then deals magical damage to all enemies',
    damageType: 'magical',
    targeting: 'aoe_all',
    effect: 'damage',
    cooldown: 3,
    castTime: 1.5,
  },
  fear: {
    id: 'fear',
    name: 'Fear',
    description: 'Stuns all archers and mages for 1 second',
    targeting: 'all_class',
    targetClasses: ['Archer', 'Mage'],
    effect: 'stun',
    cooldown: 3,
    castTime: 1.0,
  },
  rot: {
    id: 'rot',
    name: 'Rot',
    description: 'Applies a stacking magical DoT to the target in front',
    damageType: 'magical',
    targeting: 'standard',
    effect: 'dot',
    dotDuration: 3,
    cooldown: 2,
    castTime: 0,
  },
  heal: {
    id: 'heal',
    name: 'Heal',
    description: 'Casts for 1 second, then heals the ally with the lowest HP (itself included)',
    targeting: 'lowest_hp_ally',
    effect: 'heal',
    cooldown: 2,
    castTime: 1.0,
  },
  assassinate: {
    id: 'assassinate',
    name: 'Assassinate',
    description: 'Takes aim at the weakest enemy for 1 second, then deals heavy physical damage to it',
    damageType: 'physical',
    targeting: 'lowest_hp_enemy',
    effect: 'damage',
    cooldown: 5,
    castTime: 1.0,
  },
  cleave: {
    id: 'cleave',
    name: 'Cleave',
    description: 'Winds up for 1.5 seconds, then deals physical damage to all enemies',
    damageType: 'physical',
    targeting: 'aoe_all',
    effect: 'damage',
    cooldown: 4,
    castTime: 1.5,
  },
  holy_nova: {
    id: 'holy_nova',
    name: 'Holy Nova',
    description: 'Casts for 1.5 seconds, then deals holy damage to all enemies',
    damageType: 'holy',
    targeting: 'aoe_all',
    effect: 'damage',
    cooldown: 4,
    castTime: 1.5,
  },
  arcane_bolt: {
    id: 'arcane_bolt',
    name: 'Arcane Bolt',
    description: 'Takes aim at the weakest enemy for 1 second, then deals magical damage to it',
    damageType: 'magical',
    targeting: 'lowest_hp_enemy',
    effect: 'damage',
    cooldown: 4,
    castTime: 1.0,
  },
  crush: {
    id: 'crush',
    name: 'Crush',
    description: 'Winds up for 1.5 seconds at the enemy in front, then deals heavy physical damage to it',
    damageType: 'physical',
    targeting: 'standard',
    effect: 'damage',
    cooldown: 5,
    castTime: 1.5,
  },
  bleed: {
    id: 'bleed',
    name: 'Bleed',
    description: 'Applies a stacking physical DoT to the target in front',
    damageType: 'physical',
    targeting: 'standard',
    effect: 'dot',
    dotDuration: 3,
    cooldown: 3,
    castTime: 0,
  },
  venom: {
    id: 'venom',
    name: 'Venom',
    description: 'Applies a long stacking magical DoT to the weakest enemy',
    damageType: 'magical',
    targeting: 'lowest_hp_enemy',
    effect: 'dot',
    dotDuration: 6,
    cooldown: 5,
    castTime: 0,
  },
  plague: {
    id: 'plague',
    name: 'Plague',
    description: 'Casts for 1 second, then applies a stacking magical DoT to all enemies',
    damageType: 'magical',
    targeting: 'aoe_all',
    effect: 'dot',
    dotDuration: 3,
    cooldown: 6,
    castTime: 1.0,
  },
  silence: {
    id: 'silence',
    name: 'Silence',
    description: 'Casts for 1 second, then stuns all priests and bards for 1 second',
    targeting: 'all_class',
    targetClasses: ['Priest', 'Bard'],
    effect: 'stun',
    cooldown: 4,
    castTime: 1.0,
  },
  shackle: {
    id: 'shackle',
    name: 'Shackle',
    description: 'Casts for 1 second, then stuns all knights for 1 second',
    targeting: 'all_class',
    targetClasses: ['Knight'],
    effect: 'stun',
    cooldown: 4,
    castTime: 1.0,
  },
  thunderclap: {
    id: 'thunderclap',
    name: 'Thunderclap',
    description: 'Winds up for 2 seconds, then stuns every enemy for 1 second',
    targeting: 'all_class',
    targetClasses: [...ALL_CLASS_NAMES],
    effect: 'stun',
    cooldown: 8,
    castTime: 2.0,
  },
  mass_heal: {
    id: 'mass_heal',
    name: 'Mass Heal',
    description: 'Casts for 1.5 seconds, then heals every wounded ally (itself included)',
    targeting: 'all_allies',
    effect: 'heal',
    cooldown: 6,
    castTime: 1.5,
  },
  frenzy: {
    id: 'frenzy',
    name: 'Frenzy',
    description: `Casts for 1 second, then raises its own damage by the value in percent for the rest of the fight (stacks up to ${MONSTER_BUFF_MAX_STACKS} times; buff-stripping skills remove it)`,
    targeting: 'self',
    effect: 'buff',
    cooldown: 6,
    castTime: 1.0,
  },
};

/** Effective wind-up of a monster's skill entry in milliseconds (entry override, else catalog default). */
export function getMonsterSkillCastTimeMs(entry: MonsterSkillEntry, def?: MonsterSkillDefinition): number {
  const seconds = entry.castTime ?? def?.castTime ?? MONSTER_SKILL_CATALOG[entry.skillId]?.castTime ?? 0;
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.ceil(Math.round(seconds * 1000) / COMBAT_STEP_MS) * COMBAT_STEP_MS;
}
