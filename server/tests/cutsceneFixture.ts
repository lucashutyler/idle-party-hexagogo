import type { CutsceneDefinition, CutsceneTrigger } from '@idle-party-rpg/shared';
import type { ContentStore } from '../src/game/ContentStore.js';

export const HOUR = 60 * 60_000;

/** An invented scene that passes every check. */
export function scene(id: string, triggers: CutsceneTrigger[], extra: Partial<CutsceneDefinition> = {}): CutsceneDefinition {
  return { id, name: `The ${id} scene`, triggers, cast: [], steps: [{ id: 's1', kind: 'say', text: 'Once upon a test.' }], ...extra };
}

/** Makes these the scenes of a fake content store, as a deploy would. */
export function deployScenes(content: ContentStore, bump: () => void, ...scenes: CutsceneDefinition[]): void {
  Object.assign(content, { getAllCutscenes: () => Object.fromEntries(scenes.map(entry => [entry.id, entry])) });
  bump();
}
