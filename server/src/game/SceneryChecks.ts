import { mapSceneryProblems } from '@idle-party-rpg/shared';
import type { MapSceneryDefinition } from '@idle-party-rpg/shared';
import { Breather } from './Breather.js';

/** Entries are replaced, never edited in place. An import still fixes them, so it checks them without this. */
const checked = new WeakMap<MapSceneryDefinition, readonly string[]>();

/** `mapSceneryProblems`, worked out once per entry. */
export function sceneryProblems(entry: MapSceneryDefinition): readonly string[] {
  if (typeof entry !== 'object' || entry === null) return mapSceneryProblems(entry);
  let problems = checked.get(entry);
  if (!problems) checked.set(entry, problems = mapSceneryProblems(entry));
  return problems;
}

/** Checks entries without holding up the server, so that `sceneryProblems` answers at once for them. */
export async function checkSceneryAhead(entries: Iterable<MapSceneryDefinition> = []): Promise<void> {
  const breather = new Breather();
  for (const entry of [...entries]) {
    sceneryProblems(entry);
    await breather.breathe();
  }
}
