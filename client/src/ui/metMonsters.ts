import { codexTableKey } from '@idle-party-rpg/shared';
import type { ServerCodexMessage, WorldTileDefinition } from '@idle-party-rpg/shared';

export const MONSTERS_ICON = '⚔️';
export const MONSTERS_UNKNOWN_TEXT = 'Monsters unknown';

export type MonsterRoom = Pick<WorldTileDefinition, 'id' | 'zone' | 'encounterTable'>;

let indexed: { codex: ServerCodexMessage; byTable: Map<string, string[]> } | null = null;

/** Names of the monsters this player has met where the room's fights are rolled; null until the Codex has arrived, and for a guild hall with none, since training is never recorded. */
export function metMonsterNames(room: MonsterRoom, codex: ServerCodexMessage | null, isGuildHall = false): string[] | null {
  if (!codex) return null;
  if (indexed?.codex !== codex) {
    const names = new Map(codex.monsters.map(m => [m.id, m.name]));
    const byTable = new Map(codex.tables.map(table => [
      table.key,
      table.monsters.map(id => names.get(id)).filter((name): name is string => !!name),
    ]));
    indexed = { codex, byTable };
  }
  const names = indexed.byTable.get(codexTableKey(room)) ?? [];
  return isGuildHall && names.length === 0 ? null : names;
}

/** "Rat, Bat, Wolf +2 more". The count covers met monsters only: how many are still unmet stays secret. */
export function metMonstersText(names: readonly string[], max: number): string {
  if (names.length === 0) return MONSTERS_UNKNOWN_TEXT;
  const more = names.length - max;
  return names.slice(0, max).join(', ') + (more > 0 ? ` +${more} more` : '');
}
