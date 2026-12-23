import { getEquippedItemIds, getSetsWithPieces, parseItemKey } from '@idle-party-rpg/shared';
import type { ItemDefinition, SetDefinition } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

type Definitions = Record<string, ItemDefinition>;

/** Adds what an item popup names: the copy itself, its base, gems and enchant, and what it salvages into. */
export function addItemWithParts(defs: Definitions, key: string, lookup: (id: string) => ItemDefinition | undefined): void {
  const add = (id: string | null): void => {
    const def = id && !defs[id] ? lookup(id) : undefined;
    if (id && def) defs[id] = def;
  };
  add(key);
  const parts = parseItemKey(key);
  if (parts) [parts.baseId, ...parts.sockets, parts.enchantId].forEach(add);
  for (const entry of defs[key]?.salvage ?? []) add(entry.itemId);
}

/** Every definition another player's profile needs, so the viewer never depends on what they own themselves. */
export function profileDefinitions(
  content: Pick<ContentStore, 'getItem' | 'getAllSets'>,
  equipment: Record<string, string | null>,
  className: string,
): { itemDefinitions: Definitions; setDefinitions: Record<string, SetDefinition> } {
  const itemDefinitions: Definitions = {};
  const lookup = (id: string) => content.getItem(id);
  const worn = getEquippedItemIds(equipment);
  for (const key of worn) addItemWithParts(itemDefinitions, key, lookup);
  const setDefinitions = getSetsWithPieces(worn, content.getAllSets(), className);
  for (const set of Object.values(setDefinitions)) {
    for (const itemId of set.itemIds) addItemWithParts(itemDefinitions, itemId, lookup);
  }
  return { itemDefinitions, setDefinitions };
}
