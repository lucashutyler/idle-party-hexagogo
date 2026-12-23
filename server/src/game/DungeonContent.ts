import { floorSources } from '@idle-party-rpg/shared';
import type { DungeonDefinition } from '@idle-party-rpg/shared';

/** Why an encounter can't be deleted while a dungeon's floor or band uses it, or null. */
export function dungeonNeedsEncounter(dungeons: Iterable<DungeonDefinition>, encounterId: string): string | null {
  for (const dungeon of dungeons) {
    if (floorSources(dungeon).some(floor => floor.encounterTable?.some(entry => entry.encounterId === encounterId))) {
      return `Cannot delete: encounter is used by the dungeon "${dungeon.name}".`;
    }
  }
  return null;
}
