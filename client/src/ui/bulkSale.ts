import { getEquippedItemIds, getUnequippedCount, itemSellValue } from '@idle-party-rpg/shared';
import type { ItemDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import type { ConfirmDialogOptions } from './ConfirmDialog';
import { RARITY_COLORS, RARITY_ORDER } from './ItemIcon';

export interface SaleLine {
  itemId: string;
  quantity: number;
  def: ItemDefinition;
  gold: number;
  /** Why the player may not want to sell this, e.g. "Epic" or "Enhanced · In a loadout". */
  warning: string | null;
}

export function itemWarning(itemId: string, def: ItemDefinition, loadoutItems: ReadonlySet<string>, worn: ReadonlySet<string>): string | null {
  const reasons: string[] = [];
  if (RARITY_ORDER[def.rarity] <= RARITY_ORDER.rare) reasons.push(def.rarity[0].toUpperCase() + def.rarity.slice(1));
  if (def.variant) reasons.push('Enhanced');
  if (loadoutItems.has(itemId) && !worn.has(itemId)) reasons.push('In a loadout');
  return reasons.length > 0 ? reasons.join(' · ') : null;
}

/** The whole stack of every id in `itemIds` that can still be sold, the ones worth a second look first. */
export function saleLines(state: ServerStateMessage, itemIds: Iterable<string>): SaleLine[] {
  const char = state.character;
  if (!char) return [];
  const loadoutItems = new Set((char.loadouts ?? []).flatMap(l => Object.values(l.equipment)));
  const worn = getEquippedItemIds(char.equipment);
  const lines: SaleLine[] = [];
  for (const itemId of itemIds) {
    const def = state.itemDefinitions?.[itemId];
    const quantity = getUnequippedCount(itemId, char.inventory);
    if (!def || quantity < 1 || char.questKeptItemIds?.includes(itemId)) continue;
    lines.push({ itemId, quantity, def, gold: itemSellValue(def) * quantity, warning: itemWarning(itemId, def, loadoutItems, worn) });
  }
  const rank = (line: SaleLine) => (line.warning ? RARITY_ORDER[line.def.rarity] : 100);
  return lines.sort((a, b) => rank(a) - rank(b));
}

export function saleTotal(lines: readonly SaleLine[]): number {
  return lines.reduce((sum, line) => sum + line.gold, 0);
}

export function saleCount(lines: readonly SaleLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

export function saleConfirm(lines: readonly SaleLine[]): ConfirmDialogOptions {
  const count = saleCount(lines);
  const warned = lines.filter(line => line.warning).length;
  return {
    title: `Sell ${count === 1 ? '1 item' : `${count.toLocaleString()} items`} for ${saleTotal(lines).toLocaleString()} gold?`,
    list: lines.map(line => ({
      text: `${line.def.name} ×${line.quantity}`,
      detail: `${line.gold.toLocaleString()}g`,
      color: RARITY_COLORS[line.def.rarity] ?? RARITY_COLORS.common,
      warning: line.warning ?? undefined,
    })),
    note: warned > 0
      ? { text: `${warned === lines.length ? (warned === 1 ? 'This is' : 'All of these are') : `${warned} of these ${warned === 1 ? 'is' : 'are'}`} rare or better, enhanced, or in a loadout. You can't get sold items back.`, danger: true }
      : { text: "You can't get sold items back." },
    confirmLabel: 'Sell',
    danger: warned > 0,
  };
}
