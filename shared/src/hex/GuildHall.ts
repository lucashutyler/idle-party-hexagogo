import { isTileTraversable } from './HexTile.js';
import type { TileTypeDefinition } from './HexTile.js';
import { innOf } from './Inn.js';
import type { WorldData, WorldTileDefinition } from './MapSchema.js';
import type { HomePlanDefinition } from '../systems/HomeTypes.js';

type HallRoom = Pick<WorldTileDefinition, 'type' | 'mapId' | 'col' | 'row' | 'shopId' | 'npcId' | 'dungeonId' | 'waypoint' | 'inn' | 'worldGate' | 'harvest' | 'defendable'>;

/** Whether rooms of this type are guild halls, which each guild gets a copy of its own of. See docs/architecture/social.md → Guild halls. */
export function isGuildHallType(tileType: Pick<TileTypeDefinition, 'guildHall'> | undefined): boolean {
  return tileType?.guildHall === true;
}

/** What a guild hall may not hold: it would be shared by every guild, or serve one guild in private. */
export function guildHallRoomProblems(room: HallRoom, world: Pick<WorldData, 'defaultMapId' | 'startTile' | 'maps'>): string[] {
  const problems: string[] = [];
  const refuse = (what: string) => problems.push(`is a guild hall, so it can't ${what}.`);
  if (room.shopId) refuse('have a shop');
  if (room.npcId) refuse('have an NPC');
  if (room.dungeonId) refuse('be a dungeon entrance');
  if (room.waypoint) refuse('be a waypoint');
  if (innOf(room)) refuse('be an inn');
  if (room.worldGate) refuse('be a world gate');
  if (room.harvest && room.harvest !== 'none') refuse('have a harvest node');
  if (room.defendable) refuse('be a guild room guilds fight over');
  if (room.mapId === world.defaultMapId && room.col === world.startTile.col && room.row === world.startTile.row) refuse('be where new players start');
  else if (world.maps.some(map => map.id === room.mapId && map.startTile.col === room.col && map.startTile.row === room.row)) refuse("be its map's start room");
  return problems;
}

/** Whether players can live here. In a guild hall the plans are floors for the hall. */
export function hasHomes(room: Pick<WorldTileDefinition, 'homePlanIds'> | undefined, type: Pick<TileTypeDefinition, 'guildHall'> | undefined): boolean {
  return !!room?.homePlanIds?.length && !isGuildHallType(type);
}

/** The plans a room names that are for the other kind of room: homes in a guild hall, or a hall's floor elsewhere. Ones that can't be found are left alone. */
export function homePlanKindProblems(
  { homePlanIds }: Pick<WorldTileDefinition, 'homePlanIds'>, isHall: boolean, planOf: (id: string) => Pick<HomePlanDefinition, 'kind'> | undefined,
): string[] {
  if (!Array.isArray(homePlanIds)) return [];
  return homePlanIds.flatMap(id => {
    const kind = planOf(id)?.kind;
    if (isHall && kind === 'player') return [`is a guild hall, so it can't have home plan '${id}', which is a home for players.`];
    return !isHall && kind === 'guild' ? [`is no guild hall, so it can't have home plan '${id}', which is a floor for a guild hall.`] : [];
  });
}

export function guildHallTypeProblems(tileType: TileTypeDefinition): string[] {
  if (tileType.guildHall === undefined) return [];
  if (tileType.guildHall !== true) return ['guildHall must be true, or left out.'];
  const problems: string[] = [];
  if (tileType.id === 'town') problems.push("is where players make their town, so it can't be a guild hall.");
  if (!isTileTraversable(tileType.id, tileType)) problems.push("is a guild hall but can't be walked into.");
  if (tileType.harvest) problems.push("is a guild hall, so it can't have a harvest node.");
  return problems;
}
