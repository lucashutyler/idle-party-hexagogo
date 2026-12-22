import type { ItemStack } from './CraftingTypes.js';
import { MAX_STACK } from './ItemTypes.js';
import type { ItemDefinition } from './ItemTypes.js';
import { baseItemId } from './ItemVariants.js';

/** One material a salvaged copy can give. */
export interface SalvageEntry {
  itemId: string;
  quantity: number;
  /** 0 to 1, rolled once per copy. Absent always gives it. */
  chance?: number;
}

export type SalvagePlan =
  | { ok: true; table: SalvageEntry[]; returned: ItemStack[] }
  | { ok: false; reason: 'not_salvageable' }
  | { ok: false; reason: 'no_room'; itemId: string };

type Lookup = (id: string) => ItemDefinition | undefined;

/** The entries of `def`'s table that can pay out. Empty when the item can't be salvaged. */
export function salvageTable(def: ItemDefinition | undefined, lookup: Lookup): SalvageEntry[] {
  if (!def?.salvage) return [];
  return def.salvage.filter(entry =>
    Number.isInteger(entry.quantity) && entry.quantity > 0
    && (entry.chance ?? 1) > 0
    && entry.itemId !== baseItemId(def.id)
    && !!lookup(entry.itemId));
}

/** The gems set in `count` copies, which salvaging hands back whole. */
function gemsBack(def: ItemDefinition, count: number): ItemStack[] {
  return mergeStacks((def.variant?.sockets ?? [])
    .filter((gem): gem is string => !!gem)
    .map(itemId => ({ itemId, quantity: count })));
}

function mergeStacks(stacks: readonly ItemStack[]): ItemStack[] {
  const totals = new Map<string, number>();
  for (const { itemId, quantity } of stacks) totals.set(itemId, (totals.get(itemId) ?? 0) + quantity);
  return [...totals].map(([itemId, quantity]) => ({ itemId, quantity }));
}

/** Refuses unless the most `count` copies could give fits in the bags once they are gone. */
export function planSalvage(
  itemId: string,
  count: number,
  inventory: Record<string, number>,
  lookup: Lookup,
): SalvagePlan {
  const def = lookup(itemId);
  const table = salvageTable(def, lookup);
  if (!def || table.length === 0) return { ok: false, reason: 'not_salvageable' };
  const returned = gemsBack(def, count);
  const most = mergeStacks([...table.map(e => ({ itemId: e.itemId, quantity: e.quantity * count })), ...returned]);
  for (const stack of most) {
    const held = (inventory[stack.itemId] ?? 0) - (stack.itemId === itemId ? count : 0);
    if (held + stack.quantity > MAX_STACK) return { ok: false, reason: 'no_room', itemId: stack.itemId };
  }
  return { ok: true, table, returned };
}

/** The most copies, up to `owned`, whose materials are sure to fit; 0 when not even one does. */
export function maxSalvageCount(itemId: string, inventory: Record<string, number>, lookup: Lookup): number {
  for (let count = Math.min(MAX_STACK, inventory[itemId] ?? 0); count > 0; count--) {
    if (planSalvage(itemId, count, inventory, lookup).ok) return count;
  }
  return 0;
}

/** What `count` copies give: every entry rolled once per copy, plus the gems that come back. */
export function rollSalvage(
  table: readonly SalvageEntry[],
  returned: readonly ItemStack[],
  count: number,
  rng: () => number = Math.random,
): ItemStack[] {
  const given: ItemStack[] = [];
  for (const entry of table) {
    const chance = entry.chance ?? 1;
    let hits = 0;
    for (let i = 0; i < count; i++) {
      if (chance >= 1 || rng() < chance) hits++;
    }
    if (hits > 0) given.push({ itemId: entry.itemId, quantity: hits * entry.quantity });
  }
  return mergeStacks([...given, ...returned]);
}

/** Player-facing lines for one copy, e.g. "2 Iron Scrap" or "1 Ruby Dust (25% chance)". */
export function describeSalvage(def: ItemDefinition, lookup: Lookup): string[] {
  return salvageTable(def, lookup).map(entry => {
    const chance = entry.chance ?? 1;
    const odds = chance < 1 ? ` (${Math.max(1, Math.round(chance * 100))}% chance)` : '';
    return `${entry.quantity} ${lookup(entry.itemId)?.name ?? entry.itemId}${odds}`;
  });
}
