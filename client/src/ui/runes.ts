import type { ItemDefinition } from '@idle-party-rpg/shared';
import type { WorldCache } from '../network/WorldCache';

type Rooms = Pick<WorldCache, 'getTileByGuid' | 'contentGeneration'>;
export type ItemNamer = (defs: Record<string, ItemDefinition>, found: readonly string[]) => Record<string, ItemDefinition>;

const named = new WeakMap<ItemDefinition, { plainName: string; place: string }>();

/** What this player may read about the room a rune leads to: its name only once they have found it. */
export function runePlace(roomId: string, found: ReadonlySet<string>, rooms: Rooms): string {
  const room = rooms.getTileByGuid(roomId);
  if (!room) return rooms.contentGeneration > 0 ? 'a room that is gone' : 'a room';
  return found.has(roomId) ? room.name || 'Unnamed Room' : "a room you haven't found";
}

/** Adds each teleport rune's room to its name, for this player's eyes. The server only ever sends the plain name. */
export function createItemNamer(rooms: Rooms): ItemNamer {
  return (defs, found) => {
    const runes = Object.entries(defs).filter(([, def]) => def.variant?.destinationTileId);
    if (runes.length === 0) return defs;
    const foundIds = new Set(found);
    const changed: Record<string, ItemDefinition> = {};
    for (const [key, def] of runes) {
      const before = named.get(def);
      const plainName = before?.plainName ?? def.name;
      const place = runePlace(def.variant!.destinationTileId!, foundIds, rooms);
      if (before?.place === place) continue;
      changed[key] = { ...def, name: `${plainName}: ${place}` };
      named.set(changed[key], { plainName, place });
    }
    return Object.keys(changed).length > 0 ? { ...defs, ...changed } : defs;
  };
}

/** The room a rune leads to, as named for this player; undefined for any other item. */
export function runeDestination(def: ItemDefinition): string | undefined {
  return named.get(def)?.place;
}

/** The name under an item square, where two runes with long names would otherwise read the same. */
export function itemCellName(def: ItemDefinition): string {
  const place = runeDestination(def);
  return place ? `To ${place}` : def.name;
}
