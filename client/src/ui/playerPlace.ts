import type { PlayerPlace } from '@idle-party-rpg/shared';

/** "Old Mill, Hatchet Vale", "In a dungeon, Hatchet Vale", or that the viewer hasn't found the area. */
export function placeText(place: PlayerPlace): string {
  const spot = place.inDungeon ? `In ${place.dungeonName ?? 'a dungeon'}` : place.roomName;
  const parts = [spot, place.zoneName, place.mapName].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Somewhere you haven\'t found';
}
