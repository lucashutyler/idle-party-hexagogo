import { isTileTraversable } from './HexTile.js';
import type { TileTypeDefinition } from './HexTile.js';
import { innOf } from './Inn.js';
import type { WorldData, WorldTileDefinition } from './MapSchema.js';

type HallRoom = Pick<WorldTileDefinition, 'type' | 'mapId' | 'col' | 'row' | 'shopId' | 'npcId' | 'dungeonId' | 'waypoint' | 'inn' | 'homePlanIds' | 'harvest' | 'defendable'>;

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
  if (room.homePlanIds) refuse('have homes for players');
  if (room.harvest && room.harvest !== 'none') refuse('have a harvest node');
  if (room.defendable) refuse('be a guild room guilds fight over');
  if (room.mapId === world.defaultMapId && room.col === world.startTile.col && room.row === world.startTile.row) refuse('be where new players start');
  else if (world.maps.some(map => map.id === room.mapId && map.startTile.col === room.col && map.startTile.row === room.row)) refuse("be its map's start room");
  return problems;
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
