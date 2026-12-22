import type { ItemDefinition, MonsterDefinition, SkillDefinition } from '@idle-party-rpg/shared';

/** Complete entries for the cheat sheet. Everything in them is made up. */
export const MONSTER_EXAMPLE: MonsterDefinition = {
  id: 'example_frost_wolf',
  name: 'Example Frost Wolf',
  hp: 60,
  damage: 6,
  damageType: 'physical',
  xp: 12,
  goldMin: 1,
  goldMax: 4,
  level: 8,
  resistances: [
    { damageType: 'magical', flatReduction: 0, percentReduction: 10 },
    { damageType: 'cold', flatReduction: 0, percentReduction: 50 },
    { damageType: 'fire', flatReduction: 0, percentReduction: -30 },
  ],
  skills: [{ skillId: 'fireball', value: 5, cooldown: 6, damageType: 'cold' }],
};

export const ITEM_EXAMPLE: ItemDefinition = {
  id: 'example_furred_cloak',
  name: 'Example Furred Cloak',
  rarity: 'uncommon',
  equipSlot: 'back',
  magicReductionMin: 1,
  magicReductionMax: 2,
  coldResistPercent: 8,
  value: 20,
};

export const SKILL_EXAMPLE: SkillDefinition = {
  id: 'example_ice_lance',
  name: 'Example Ice Lance',
  description: 'A shard of ice for heavy damage.',
  className: 'Mage',
  type: 'active',
  unlockLevel: null,
  sortOrder: 90,
  activeEffects: [{ kind: 'high_damage_single', damagePercent: 1.5 }],
  charge: 8,
  recovery: 2,
  damageType: 'cold',
};
