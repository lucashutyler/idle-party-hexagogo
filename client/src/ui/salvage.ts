import { getEquippedItemIds, maxSalvageCount, salvageTable } from '@idle-party-rpg/shared';
import type { ItemDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import { itemWarning } from './bulkSale';
import type { ConfirmDialogOptions, ConfirmListItem } from './ConfirmDialog';
import { RARITY_COLORS } from './ItemIcon';

type Defs = Record<string, ItemDefinition>;

export function canSalvage(def: ItemDefinition, defs: Defs): boolean {
  return salvageTable(def, id => defs[id]).length > 0;
}

/** The most copies that can be salvaged at once; 0 when the materials might not fit. */
export function salvageLimit(itemId: string, inventory: Record<string, number>, defs: Defs): number {
  return maxSalvageCount(itemId, inventory, id => defs[id]);
}

/** What `count` copies can give, for the confirm window. */
export function salvageYield(def: ItemDefinition, count: number, defs: Defs): ConfirmListItem[] {
  const rows: ConfirmListItem[] = salvageTable(def, id => defs[id]).map(entry => {
    const chance = entry.chance ?? 1;
    const most = entry.quantity * count;
    const material = defs[entry.itemId];
    return {
      text: `${material?.name ?? entry.itemId} ×${most}`,
      color: RARITY_COLORS[material?.rarity ?? 'common'],
      ...(chance < 1 ? { detail: `${count > 1 ? 'at most, ' : ''}${Math.max(1, Math.round(chance * 100))}% chance${count > 1 ? ' each' : ''}` } : {}),
    };
  });
  for (const gem of def.variant?.sockets ?? []) {
    if (gem) rows.push({ text: `${defs[gem]?.name ?? 'Gem'} ×${count}`, detail: 'gem back', color: RARITY_COLORS[defs[gem]?.rarity ?? 'common'] });
  }
  return rows;
}

export function salvageConfirm(state: ServerStateMessage, itemId: string, count: number): ConfirmDialogOptions | null {
  const defs = state.itemDefinitions ?? {};
  const def = defs[itemId];
  const char = state.character;
  if (!def || !char) return null;
  const loadoutItems = new Set((char.loadouts ?? []).flatMap(l => Object.values(l.equipment).filter((id): id is string => !!id)));
  const warning = itemWarning(itemId, def, loadoutItems, getEquippedItemIds(char.equipment));
  const lost = [
    ...((def.variant?.upgrade ?? 0) > 0 ? ['upgrades'] : []),
    ...(def.variant?.enchantId ? ['enchant'] : []),
  ];
  const lostText = lost.length > 0 ? ` Its ${lost.join(' and ')} will be lost.` : '';
  return {
    title: `Salvage ${def.name}${count > 1 ? ` ×${count}` : ''}?`,
    body: 'You get:',
    list: salvageYield(def, count, defs),
    note: { text: `${warning ? `${warning}. ` : ''}You can't get salvaged items back.${lostText}`, danger: !!warning },
    confirmLabel: 'Salvage',
    danger: true,
  };
}
