import type { ItemDefinition } from '@idle-party-rpg/shared';

/** An item saved in an older format, brought up to date as a copy; an up-to-date one comes back as it is. */
export function migrateItem(item: ItemDefinition): ItemDefinition {
  const { twoHanded, dodgeChance, ...rest } = item as ItemDefinition & { twoHanded?: boolean; dodgeChance?: number };
  const classRestriction: unknown = item.classRestriction;
  if (!twoHanded && dodgeChance == null && typeof classRestriction !== 'string' && item.value != null) return item;
  return {
    ...rest,
    ...(twoHanded && item.equipSlot === 'mainhand' ? { equipSlot: 'twohanded' as const } : {}),
    ...(typeof classRestriction === 'string' ? { classRestriction: [classRestriction] as ItemDefinition['classRestriction'] } : {}),
    value: item.value ?? 1,
  };
}
