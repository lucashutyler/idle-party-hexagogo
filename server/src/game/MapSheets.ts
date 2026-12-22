import type { AssetKind } from '@idle-party-rpg/shared';
import { AssetValidationError } from './AssetStore.js';
import type { AssetStore } from './AssetStore.js';
import type { ContentStore } from './ContentStore.js';
import type { VersionStore } from './VersionStore.js';

export const FORCE_SHEET_HINT = 'Go ahead even if a live map is using this map-sheet. Players see the change at once.';

/** Throws when this would change or remove a sheet players are looking at. Every way to write or delete artwork calls it first. */
export async function assertSheetNotLive(contentStore: () => ContentStore, assets: AssetStore, kind: AssetKind, id: string, force = false): Promise<void> {
  if (kind !== 'map-sheet' || force) return;
  const content = contentStore();
  const user = Object.values(content.getAllMapScenery()).find(scenery => scenery.sheet?.art === id);
  if (!user || !(await assets.has(kind, id))) return;
  const map = content.getMaps().find(m => m.id === user.id)?.name ?? user.id;
  throw new AssetValidationError(
    `Map sheet "${id}" is in use on the live map "${map}". Upload the new picture under another id and point a draft at it, or pass force to go ahead.`,
  );
}

/** Sheets that a draft or published version names. */
export async function sheetsInVersions(versions: VersionStore): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const { id } of versions.getAll()) {
    // A version that can't be read can't be deployed either.
    const snapshot = await versions.loadSnapshot(id).catch(() => null);
    for (const { sheet } of snapshot?.mapScenery ?? []) if (sheet) ids.add(sheet.art);
  }
  return ids;
}
