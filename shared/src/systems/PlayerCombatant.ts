import type { ClassName, DamageType } from './CharacterStats.js';
import { CLASS_DEFINITIONS, calculateBaseDamage, calculateMaxHp } from './CharacterStats.js';
import type { PartyCombatantInit } from './CombatEngine.js';
import { addBonuses, combatPotionsFor } from './ConsumableTypes.js';
import type { ItemDefinition } from './ItemTypes.js';
import { computeEquipmentBonuses } from './ItemTypes.js';
import { masteryRanks } from './Mastery.js';
import type { MonsterTier } from './MonsterTypes.js';
import type { SetBonuses, SetDefinition } from './SetTypes.js';
import { computeActiveSetBonuses, mergeSetBonusesIntoEquip } from './SetTypes.js';
import type { SkillDefinition, SkillId } from './SkillTypes.js';
import { findAttackSkill } from './SkillTypes.js';
import type { PartyGridPosition } from './SocialTypes.js';

/** What a character brings to a fight. */
export interface PlayerCombatSource {
  username: string;
  className: ClassName;
  level: number;
  equipment: Record<string, string | null>;
  equippedSkills: readonly (SkillId | null)[];
  actionOrder?: readonly SkillId[];
  gridPosition: PartyGridPosition;
  /** An elixir still running. */
  elixirItemId?: string;
  monsterKills?: Record<string, number>;
  potionBelt?: (string | null)[];
  inventory?: Record<string, number>;
}

export interface PlayerCombatContent {
  /** Must resolve variant keys (upgrades, gems, enchants) as well as plain ids. */
  items: Record<string, ItemDefinition>;
  sets: Record<string, SetDefinition>;
  skills: Record<SkillId, SkillDefinition>;
  tierOf: (monsterId: string) => MonsterTier | undefined;
}

export interface PlayerBaseStats {
  maxHp: number;
  baseDamage: number;
  playerDamageType: DamageType;
  /** Set bonuses plus the elixir's. */
  setBonuses: SetBonuses;
}

export function playerBaseStats(
  { className, level, equipment, elixirItemId }: Pick<PlayerCombatSource, 'className' | 'level' | 'equipment' | 'elixirItemId'>,
  { items, sets }: Pick<PlayerCombatContent, 'items' | 'sets'>,
): PlayerBaseStats {
  const worn = computeActiveSetBonuses(equipment, sets, className).bonuses;
  const elixir = elixirItemId ? items[elixirItemId]?.elixir : undefined;
  const setBonuses = elixir ? addBonuses(worn, elixir.bonuses) : worn;
  return {
    maxHp: Math.max(1, Math.floor((calculateMaxHp(level, className) + (setBonuses.flatHp ?? 0)) * (1 + (setBonuses.percentHp ?? 0) / 100))),
    baseDamage: calculateBaseDamage(level, className),
    playerDamageType: CLASS_DEFINITIONS[className].damageType,
    setBonuses,
  };
}

/** The one place a character's level, gear, sets, skills and consumables become combat stats. */
export function buildPlayerCombatant(source: PlayerCombatSource, content: PlayerCombatContent): PartyCombatantInit {
  const { className, level } = source;
  const stats = playerBaseStats(source, content);

  const info: PartyCombatantInit = {
    username: source.username,
    ...stats,
    equipBonuses: mergeSetBonusesIntoEquip(computeEquipmentBonuses(source.equipment, content.items, level), stats.setBonuses),
    gridPosition: source.gridPosition,
    className,
    level,
    equippedSkills: source.equippedSkills.map(id => (id ? content.skills[id] ?? null : null)),
  };
  const attack = findAttackSkill(className, content.skills);
  if (attack) info.attack = attack;
  if (source.actionOrder?.length) info.actionOrder = [...source.actionOrder];
  const mastery = masteryRanks(source.monsterKills ?? {}, content.tierOf);
  if (Object.keys(mastery).length > 0) info.mastery = mastery;
  const potions = combatPotionsFor(source.potionBelt ?? [], source.inventory ?? {}, id => content.items[id]);
  if (potions.length > 0) info.potions = potions;
  return info;
}
