import { asDeployed } from './ContentDiff.js';
import type { ContentStore } from './ContentStore.js';
import { checkSceneryAhead } from './SceneryChecks.js';
import type { ContentSnapshot, VersionStore } from './VersionStore.js';

/** A version as checks should see it: one saved without cutscenes, lore, themes, cosmetics, seasons, arenas, factions, home plans, emotes, timed bosses, game rules, map scenery or tile types still answers for the live ones it keeps. */
export async function loadForChecks(versions: VersionStore, versionId: string, live: ContentStore): Promise<ContentSnapshot> {
  const snapshot = await versions.loadSnapshot(versionId);
  const kept = asDeployed(snapshot, live.toSnapshot());
  const filled = {
    ...snapshot,
    cutscenes: snapshot.cutscenes ?? kept.cutscenes,
    lore: snapshot.lore ?? kept.lore,
    themes: snapshot.themes ?? kept.themes,
    cosmetics: snapshot.cosmetics ?? kept.cosmetics,
    seasons: snapshot.seasons ?? kept.seasons,
    arenas: snapshot.arenas ?? kept.arenas,
    factions: snapshot.factions ?? kept.factions,
    homePlans: snapshot.homePlans ?? kept.homePlans,
    emotes: snapshot.emotes ?? kept.emotes,
    bossSchedules: snapshot.bossSchedules ?? kept.bossSchedules,
    gameRules: kept.gameRules,
    mapScenery: snapshot.mapScenery ?? kept.mapScenery,
    tileTypes: kept.tileTypes,
  };
  await checkSceneryAhead(filled.mapScenery);
  return filled;
}
