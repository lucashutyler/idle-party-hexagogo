import { guildHallRoomProblems, homePlanKindProblems, isGuildHallType } from '@idle-party-rpg/shared';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { bossInRoom } from './BossContent.js';
import type { ContentStore } from './ContentStore.js';

/** Validation keeps shops, NPCs, dungeons and the like out of halls; an edit made straight to the live game can still put one there. */
export function isGuildHall(content: Pick<ContentStore, 'getTileType'>, room: Pick<WorldTileDefinition, 'type'> | undefined): boolean {
  return room !== undefined && isGuildHallType(content.getTileType(room.type));
}

const NAMED_ROOMS = 5;

/** Why this room of the live world can't become a guild hall: a timed boss rises in it. */
export function hallBossProblems(content: Pick<ContentStore, 'getAllBossSchedules'>, roomId: string | undefined): string[] {
  const boss = roomId === undefined ? undefined : bossInRoom(Object.values(content.getAllBossSchedules()), roomId);
  return boss ? [`can't be a guild hall while the timed boss "${boss.name}" rises in it. Move or delete it first.`] : [];
}

/** Why this type can't become a guild hall, or stop being one, in the live world as it stands: what its rooms hold. */
export function hallTypeRoomProblems(content: Pick<ContentStore, 'getWorld' | 'getHomePlan' | 'getAllBossSchedules'>, tileTypeId: string, isHall = true): string[] {
  const world = content.getWorld();
  const found = world.tiles.filter(room => room.type === tileTypeId)
    .flatMap(room => [...(isHall ? [...guildHallRoomProblems(room, world), ...hallBossProblems(content, room.id)] : []), ...homePlanKindProblems(room, isHall, id => content.getHomePlan(id))].map(problem => `Room '${room.name}' ${problem}`));
  const more = found.length - NAMED_ROOMS;
  return more > 0 ? [...found.slice(0, NAMED_ROOMS), `And ${more} more like this.`] : found;
}
