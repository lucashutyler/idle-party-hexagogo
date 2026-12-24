import {
  DAMAGE_TYPES, DUNGEON_RECORD_METRICS, ELEMENT_RESIST_FIELDS, MAX_ELEMENT_RESIST_PERCENT, MAX_GRID_SIDE, MONSTER_SKILL_CATALOG, MONSTER_TIERS, PARTY_GRID, distinctClassProblems,
  gridCells, isDamageType, isDungeonRecordMetric, isGridShape, isValidFloorFactor,
  roguelikeProblems,
} from '@idle-party-rpg/shared';
import type { DungeonDefinition, ElementResistBonuses, EncounterDefinition, HenchmanDefinition, ItemDefinition, MonsterDefinition, SetDefinition, ZoneDefinition } from '@idle-party-rpg/shared';

/** Range checks for level/tier/enrage, shared by the admin routes and validate_draft. */

export const WORLD_GATE_SHAPE_ERROR = 'worldGate must be true; leave it out for a room that is none.';

export const MONSTER_LEVEL_MIN = 1;
export const MONSTER_LEVEL_MAX = 200;
export const ENRAGE_LIMITS = {
  afterSeconds: { min: 0, max: 86_400 },
  stepSeconds: { min: 1, max: 3_600 },
  stepPercent: { min: 0, max: 1 },
  maxStacks: { min: 0, max: 1_000 },
} as const;

export function monsterScalingProblems(monster: MonsterDefinition): string[] {
  const problems: string[] = [];
  const label = `Monster '${monster.id}'`;
  if (monster.level !== undefined && !isIntegerInRange(monster.level, MONSTER_LEVEL_MIN, MONSTER_LEVEL_MAX)) {
    problems.push(`${label} level must be a whole number from ${MONSTER_LEVEL_MIN} to ${MONSTER_LEVEL_MAX}, or omitted for no level scaling (got ${String(monster.level)}).`);
  }
  if (monster.tier !== undefined && !(MONSTER_TIERS as readonly unknown[]).includes(monster.tier)) {
    problems.push(`${label} tier must be one of ${MONSTER_TIERS.join(', ')} (got ${String(monster.tier)}).`);
  }
  if (monster.enrage !== undefined) problems.push(...enrageProblems(monster.enrage, label));
  return problems;
}

const DAMAGE_TYPE_RULE = `must be one of ${DAMAGE_TYPES.join(', ')}`;

export function monsterDamageTypeProblems({ id, damageType, resistances, skills }: MonsterDefinition): string[] {
  const label = `Monster '${id}'`;
  const problems = damageType === undefined || isDamageType(damageType) ? [] : [`${label} damageType ${DAMAGE_TYPE_RULE} (got ${String(damageType)}).`];
  listOf(resistances).forEach((entry, index) => {
    if (!isDamageType(entry?.damageType)) problems.push(`${label} resistance ${index} damageType ${DAMAGE_TYPE_RULE} (got ${String(entry?.damageType)}).`);
  });
  listOf(skills).forEach((entry, index) => {
    if (entry?.damageType === undefined) return;
    if (!isDamageType(entry.damageType)) {
      problems.push(`${label} skill ${index} damageType ${DAMAGE_TYPE_RULE} (got ${String(entry.damageType)}).`);
      return;
    }
    const effect = MONSTER_SKILL_CATALOG[entry.skillId]?.effect;
    if (effect && effect !== 'damage' && effect !== 'dot') problems.push(`${label} skill ${index} damageType does nothing: '${entry.skillId}' deals no damage.`);
  });
  return problems;
}

export function henchmanDamageTypeProblems({ id, damageType }: HenchmanDefinition): string[] {
  return damageType === undefined || isDamageType(damageType) ? [] : [`Henchman '${id}' damageType ${DAMAGE_TYPE_RULE}, or omitted for physical (got ${String(damageType)}).`];
}

export function elementResistProblems(bonuses: ElementResistBonuses | null | undefined): string[] {
  return ELEMENT_RESIST_FIELDS
    .filter(field => bonuses?.[field] !== undefined && !isIntegerInRange(bonuses[field], 0, MAX_ELEMENT_RESIST_PERCENT))
    .map(field => `${field} must be a whole number from 0 to ${MAX_ELEMENT_RESIST_PERCENT}.`);
}

/** On the item itself and on what drinking it gives. */
export function itemElementResistProblems(item: ItemDefinition): string[] {
  return [
    ...elementResistProblems(item).map(problem => `Item '${item.id}' ${problem}`),
    ...elementResistProblems(item.elixir?.bonuses).map(problem => `Item '${item.id}' elixir ${problem}`),
  ];
}

export function setElementResistProblems(set: SetDefinition): string[] {
  return set.breakpoints.flatMap((bp, index) => elementResistProblems(bp.bonuses).map(problem => `Set '${set.id}' breakpoint ${index} ${problem}`));
}

export function zoneProblems(zone: ZoneDefinition): string[] {
  if (zone.starterZone === undefined || typeof zone.starterZone === 'boolean') return [];
  return [`Zone '${zone.id}' starterZone must be true or false, or omitted (got ${String(zone.starterZone)}).`];
}

export function dungeonFactorProblems(dungeon: DungeonDefinition): string[] {
  const problems: string[] = [];
  dungeon.floors.forEach((floor, floorIndex) => {
    for (const key of ['xpFactor', 'coinFactor'] as const) {
      const value = floor[key];
      if (value !== undefined && !isValidFloorFactor(value)) {
        problems.push(`Dungeon '${dungeon.id}' floor ${floorIndex} (floorNumber ${floor.floorNumber}) ${key} must be a number from 0 to 1, or omitted to pay in full (got ${String(value)}).`);
      }
    }
  });
  return problems;
}

export function dungeonEntryProblems(dungeon: DungeonDefinition): string[] {
  return distinctClassProblems(dungeon.entryRequirements).map(problem => `Dungeon '${dungeon.id}' ${problem}`);
}

const GRID_RULE = `gridShape must be {cols, rows}, each a whole number from 1 to ${MAX_GRID_SIDE}`;

/** Refuses a new floor shape that can't be fought on. A stored one plays as 3x3, which `findContentAdvice` points out. */
export function dungeonGridProblems(dungeon: DungeonDefinition): string[] {
  return dungeon.floors.flatMap((floor, index) => (isGridShape(floor.gridShape)
    ? []
    : [`Dungeon '${dungeon.id}' floor ${index} (floorNumber ${floor.floorNumber}) ${GRID_RULE}.`]));
}

export function dungeonRoguelikeProblems(dungeon: DungeonDefinition): string[] {
  return roguelikeProblems(dungeon).map(problem => `Dungeon '${dungeon.id}' ${problem}`);
}

export function dungeonRecordProblems({ id, records }: DungeonDefinition): string[] {
  if (records === undefined || (Array.isArray(records) && records.every(isDungeonRecordMetric))) return [];
  return [`Dungeon '${id}' records must be a list of ${DUNGEON_RECORD_METRICS.join(', ')}, or omitted to keep them all.`];
}

/** Placements on an encounter's own grid must fit it. Without one, nothing here is checked. */
export function encounterGridProblems({ id, type, gridShape, placements }: EncounterDefinition): string[] {
  if (gridShape === undefined) return [];
  if (!isGridShape(gridShape)) return [`Encounter '${id}' ${GRID_RULE}, or omitted for 3x3.`];
  if (type !== 'explicit') return [`Encounter '${id}' is random, so it can't have a gridShape: its monsters take the grid of the dungeon floor, or 3x3.`];
  const cells = gridCells(gridShape);
  const taken = new Set<number>();
  return (placements ?? []).flatMap(({ gridPosition: pos }, index) => {
    if (!isIntegerInRange(pos, 0, cells - 1)) return [`Encounter '${id}' placement ${index} gridPosition must be a whole number from 0 to ${cells - 1} on this grid (got ${String(pos)}).`];
    if (taken.has(pos)) return [`Encounter '${id}' placement ${index} shares gridPosition ${pos} with another monster.`];
    taken.add(pos);
    return [];
  });
}

export const MAX_POOL_COUNT = 99;

/** Monster counts no fight can use. The game trims them to fit; `findContentAdvice` points them out. */
export function encounterCountProblems({ id, type, gridShape, placements, monsterPool, roomMax }: EncounterDefinition): string[] {
  const label = `Encounter '${id}'`;
  const most = gridCells(PARTY_GRID);
  if (type === 'explicit') {
    const placed = placements?.length ?? 0;
    return gridShape === undefined && placed > most ? [`${label} places ${placed} monsters, but its grid holds ${most}.`] : [];
  }
  const problems = (monsterPool ?? []).flatMap((entry, index) => (['min', 'max'] as const)
    .filter(key => !isIntegerInRange(entry[key], 0, MAX_POOL_COUNT))
    .map(key => `${label} monster pool entry ${index} (${entry.monsterId}) ${key} must be a whole number from 0 to ${MAX_POOL_COUNT} (got ${String(entry[key])}).`));
  if (roomMax != null && !isIntegerInRange(roomMax, 1, most)) {
    problems.push(`${label} roomMax must be a whole number from 1 to ${most}, or omitted for ${most} (got ${String(roomMax)}).`);
  }
  return problems;
}

function enrageProblems(enrage: unknown, label: string): string[] {
  if (typeof enrage !== 'object' || enrage === null || Array.isArray(enrage)) {
    return [`${label} enrage must be an object {afterSeconds, stepSeconds?, stepPercent?, maxStacks?}.`];
  }
  const problems: string[] = [];
  const fields = enrage as Record<string, unknown>;
  for (const key of Object.keys(ENRAGE_LIMITS) as (keyof typeof ENRAGE_LIMITS)[]) {
    const value = fields[key];
    if (value === undefined && key !== 'afterSeconds') continue;
    const { min, max } = ENRAGE_LIMITS[key];
    const ok = key === 'maxStacks' ? isIntegerInRange(value, min, max) : isNumberInRange(value, min, max);
    if (!ok) {
      const unit = key === 'stepPercent' ? ' (a fraction: 0.1 = +10 % damage per stack)' : key === 'maxStacks' ? '' : ' seconds';
      problems.push(`${label} enrage.${key} must be ${key === 'maxStacks' ? 'a whole number' : 'a number'} from ${min} to ${max}${unit} (got ${String(value)}).`);
    }
  }
  return problems;
}

function listOf<T>(value: readonly T[] | null | undefined): readonly (T | null | undefined)[] {
  return Array.isArray(value) ? value : [];
}

function isNumberInRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isIntegerInRange(value: unknown, min: number, max: number): boolean {
  return isNumberInRange(value, min, max) && Number.isInteger(value);
}
