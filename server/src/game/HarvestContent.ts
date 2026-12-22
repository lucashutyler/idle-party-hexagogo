import { harvestLoot, harvestProblems, harvestSpotOf, isTileTraversable } from '@idle-party-rpg/shared';
import type { TileTypeDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

/** Names the tile type or room whose node gives the item, for a refusal to delete it. */
export function findHarvestOf(itemId: string, tileTypes: Iterable<TileTypeDefinition>, rooms: Iterable<WorldTileDefinition>): string | null {
  for (const type of tileTypes) if (harvestLoot(type).some(entry => entry.itemId === itemId)) return `tile type "${type.name}"`;
  for (const room of rooms) if (harvestLoot(room).some(entry => entry.itemId === itemId)) return `room "${room.name}" at (${room.col}, ${room.row})`;
  return null;
}

/** Notes on nodes nobody can reach and nodes that can give nothing. */
export function harvestInfo({ world, tileTypes = [] }: ContentSnapshot): string[] {
  const types = new Map(tileTypes.map(type => [type.id, type]));
  const owners = [
    ...tileTypes.map(type => ({ label: `Tile type '${type.id}'`, harvest: type.harvest, walkable: type.traversable })),
    ...world.tiles.filter(room => harvestSpotOf(room, undefined))
      .map(room => ({ label: `Room '${room.name}' (${room.id})`, harvest: room.harvest, walkable: isTileTraversable(room.type, types.get(room.type)) })),
  ];
  return owners.flatMap(({ label, harvest, walkable }) => {
    if (!harvest || harvest === 'none' || harvestProblems(harvest).length > 0) return [];
    const notes: string[] = [];
    if (!walkable) notes.push(`${label} has a harvest node but can't be walked into, so nobody can use it.`);
    if (!harvest.loot.some(entry => entry.chance === 1 && !entry.classRestriction?.length)) {
      notes.push(`${label} harvest node has nothing certain for every class, so a harvest can come up empty. Give one entry chance 1 and no classRestriction.`);
    }
    return notes;
  });
}
