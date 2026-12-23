import { innOf, isTileTraversable } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { isGuildHall } from './GuildHalls.js';

const innRooms = new WeakMap<ContentStore, { epoch: number; ids: ReadonlySet<string> }>();

/** Every walkable inn room, rebuilt once per content change. */
export function innRoomIds(content: ContentStore): ReadonlySet<string> {
  const known = innRooms.get(content);
  if (known && known.epoch === content.contentEpoch) return known.ids;
  const ids = new Set(content.getWorld().tiles.filter(room => innOf(room) && !isGuildHall(content, room) && isTileTraversable(room.type, content.getTileType(room.type))).map(room => room.id));
  innRooms.set(content, { epoch: content.contentEpoch, ids });
  return ids;
}
