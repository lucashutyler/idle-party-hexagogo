import crypto from 'crypto';
import { ASSET_KIND_INFO, cutsceneArts, cutsceneTriggers, loreTriggers } from '@idle-party-rpg/shared';
import type { BossSchedule, CutsceneDefinition, LoreDefinition, QuestDefinition, WorldTileDefinition } from '@idle-party-rpg/shared';

/**
 * Carry live room GUIDs onto a snapshot about to be deployed, keyed on
 * (mapId, col, row) — a position-only key hands one GUID to two rooms —
 * and repoint the snapshot's transitions, visit objectives, cutscenes, lore and timed bosses at the new ids.
 * Returns the new id of every room whose id changed.
 * See docs/architecture/content.md.
 */
export function preserveTileGuids(
  liveTiles: readonly WorldTileDefinition[],
  snapshotTiles: WorldTileDefinition[],
  quests: QuestDefinition[] = [],
  cutscenes: CutsceneDefinition[] = [],
  lore: LoreDefinition[] = [],
  bossSchedules: BossSchedule[] = [],
): ReadonlyMap<string, string> {
  const key = (t: WorldTileDefinition) => `${t.mapId}:${t.col},${t.row}`;

  const liveGuidByPos = new Map<string, string>();
  for (const t of liveTiles) {
    if (t.id) liveGuidByPos.set(key(t), t.id);
  }

  const assignedIds = new Set<string>();
  const keptIds = new Set<string>();
  const renamed = new Map<string, string>();
  for (const tile of snapshotTiles) {
    const before = tile.id;
    const liveGuid = liveGuidByPos.get(key(tile));
    if (liveGuid && !assignedIds.has(liveGuid)) {
      tile.id = liveGuid;
    } else if (!tile.id || assignedIds.has(tile.id)) {
      tile.id = crypto.randomUUID();
    }
    assignedIds.add(tile.id);
    if (before === tile.id) keptIds.add(before);
    else if (before && !renamed.has(before)) renamed.set(before, tile.id);
  }

  // A duplicate id that one room kept unchanged still names that room.
  for (const id of keptIds) renamed.delete(id);
  if (renamed.size === 0) return renamed;

  const remap = (id: string) => renamed.get(id) ?? id;
  for (const tile of snapshotTiles) {
    for (const link of tile.transitions ?? []) link.tileId = remap(link.tileId);
  }
  for (const quest of quests) {
    for (const objective of quest.objectives) {
      if (objective.kind === 'visit') objective.tileId = remap(objective.tileId);
    }
  }
  for (const scene of cutscenes) {
    for (const trigger of cutsceneTriggers(scene)) {
      if (trigger.kind === 'enter_room') trigger.roomId = remap(trigger.roomId);
    }
    for (const art of cutsceneArts(scene)) {
      if (art.kind !== 'player' && ASSET_KIND_INFO[art.kind]?.overrideIdSource) art.id = remap(art.id);
    }
  }
  for (const trigger of lore.flatMap(loreTriggers)) {
    if (trigger.kind === 'room') trigger.roomId = remap(trigger.roomId);
  }
  for (const boss of bossSchedules) boss.tileId = remap(boss.tileId);
  return renamed;
}
