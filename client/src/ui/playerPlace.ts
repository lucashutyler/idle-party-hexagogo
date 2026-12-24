import type { PlayerPlace } from '@idle-party-rpg/shared';
import { t } from '../i18n';

/** "Old Mill, Hatchet Vale", "In a dungeon, Hatchet Vale", or that the viewer hasn't found the area. */
export function placeText(place: PlayerPlace): string {
  if (place.visitingWorld !== undefined) return t('worlds.bar', { world: place.visitingWorld });
  const spot = place.inDungeon ? `In ${place.dungeonName ?? 'a dungeon'}` : place.roomName;
  const parts = [spot, place.zoneName, place.mapName].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Somewhere you haven\'t found';
}
