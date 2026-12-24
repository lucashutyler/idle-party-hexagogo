import { hasHomes, innOf, publicHarvestOf } from '@idle-party-rpg/shared';
import { stationTypeIds } from './craftStation';
import type { DungeonDefinition, NpcDefinition, ServerStateMessage, ShopSummary, TileTypeDefinition, WorldMapMeta, WorldTileDefinition } from '@idle-party-rpg/shared';

export const MAX_SEARCH_RESULTS = 30;
const UNNAMED_ROOM = 'Unnamed Room';

export interface MapSearchLookups {
  getTileByGuid(id: string): WorldTileDefinition | undefined;
  getMaps(): WorldMapMeta[];
  getNpc(id: string): NpcDefinition | undefined;
  getShop(id: string): ShopSummary | undefined;
  getDungeon(id: string): DungeonDefinition | undefined;
  getTileTypeDef(typeId: string): Pick<TileTypeDefinition, 'harvest' | 'guildHall'> & Partial<Pick<TileTypeDefinition, 'name'>> | undefined;
  isWalkableRoom(tile: WorldTileDefinition): boolean;
}

export interface MapSearchResult {
  roomId: string;
  name: string;
  /** Zone, and the map when it isn't the party's. */
  place: string;
  /** What the search matched inside the room. */
  contents: string[];
  partyHere: boolean;
  /** The party couldn't go in as it is now. */
  locked: boolean;
}

export interface MapSearchResults {
  shown: MapSearchResult[];
  total: number;
}

/**
 * Rooms this player has found whose name, zone or contents hold every word of `query`.
 * A locked room's contents stay behind its padlock, and an exit's destination is never searched.
 */
export function searchFoundRooms(
  query: string,
  state: Pick<ServerStateMessage, 'unlocked' | 'currentMapId' | 'party' | 'craftingCatalog'> | null,
  lookups: MapSearchLookups,
  isLocked: (room: WorldTileDefinition) => boolean,
): MapSearchResults {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!state || words.length === 0) return { shown: [], total: 0 };
  const mapNames = new Map(lookups.getMaps().map(m => [m.id, m.name || m.id]));
  const matches: { rank: number; onPartyMap: boolean; room: WorldTileDefinition; result: Omit<MapSearchResult, 'locked'> }[] = [];
  const stations = stationTypeIds(state);

  for (const id of new Set(state.unlocked ?? [])) {
    const room = lookups.getTileByGuid(id);
    if (!room || !lookups.isWalkableRoom(room)) continue;
    const name = normalize(room.name ?? '');
    const zoneName = room.zoneName ?? '';
    const zone = normalize(zoneName);
    const left = words.filter(word => !name.includes(word) && !zone.includes(word));
    const inside = contentNames(room, lookups, stations).filter(text => words.some(word => normalize(text).includes(word)));
    const contents = inside.length > 0 && !isLocked(room) ? inside : [];
    if (left.some(word => !contents.some(text => normalize(text).includes(word)))) continue;
    const onPartyMap = room.mapId === state.currentMapId;
    matches.push({
      rank: rankOf(words, name, contents),
      onPartyMap,
      room,
      result: {
        roomId: room.id,
        name: room.name || UNNAMED_ROOM,
        place: [zoneName, onPartyMap ? '' : mapNames.get(room.mapId) ?? ''].filter(Boolean).join(' · '),
        contents,
        partyHere: onPartyMap && room.col === state.party.col && room.row === state.party.row,
      },
    });
  }

  matches.sort((a, b) => a.rank - b.rank
    || Number(b.onPartyMap) - Number(a.onPartyMap)
    || a.result.name.localeCompare(b.result.name)
    || a.result.place.localeCompare(b.result.place));
  return { shown: matches.slice(0, MAX_SEARCH_RESULTS).map(m => ({ ...m.result, locked: isLocked(m.room) })), total: matches.length };
}

/** The room the party stands in, when this player has found it. */
export function foundRoomHere(
  state: Pick<ServerStateMessage, 'unlocked' | 'currentMapId' | 'party'> | null,
  lookups: Pick<MapSearchLookups, 'getTileByGuid' | 'isWalkableRoom'>,
  isLocked: (room: WorldTileDefinition) => boolean,
): MapSearchResult | null {
  for (const id of state?.unlocked ?? []) {
    const room = lookups.getTileByGuid(id);
    if (!room || room.mapId !== state!.currentMapId || room.col !== state!.party.col || room.row !== state!.party.row) continue;
    return lookups.isWalkableRoom(room)
      ? { roomId: room.id, name: room.name || UNNAMED_ROOM, place: room.zoneName ?? '', contents: [], partyHere: true, locked: isLocked(room) }
      : null;
  }
  return null;
}

function contentNames(room: WorldTileDefinition, lookups: MapSearchLookups, stations: ReadonlySet<string>): string[] {
  const type = lookups.getTileTypeDef(room.type);
  const inn = innOf(room);
  const names = [
    room.npcId ? lookups.getNpc(room.npcId)?.name : undefined,
    room.shopId ? lookups.getShop(room.shopId)?.name : undefined,
    room.dungeonId ? lookups.getDungeon(room.dungeonId)?.name : undefined,
    ...(inn ? ['Inn', inn.name] : []),
    room.worldGate ? 'World gate' : undefined,
    hasHomes(room, type) ? 'Homes' : undefined,
    room.waypoint ? 'Waypoint' : undefined,
    publicHarvestOf(room, type)?.name,
    stations.has(room.type) ? type?.name : undefined,
  ];
  return names.filter((name): name is string => !!name);
}

/** A room called what was typed, then rooms holding it, then rooms whose zone matches. */
function rankOf(words: readonly string[], name: string, contents: readonly string[]): number {
  if (words.every(word => name.includes(word))) return name.startsWith(words[0]) ? 0 : 1;
  return contents.length > 0 ? 2 : 3;
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
