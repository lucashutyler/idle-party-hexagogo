import { cutsceneProblems } from '@idle-party-rpg/shared';
import type { CutsceneDefinition, CutsceneTrigger, CutsceneTriggerKind } from '@idle-party-rpg/shared';
import type { ContentStore } from '../ContentStore.js';

type CutsceneContent = Pick<ContentStore, 'contentEpoch' | 'getAllCutscenes'>;

export type SceneMap = ReadonlyMap<string, CutsceneDefinition>;

export interface CutsceneIndex {
  /** Every scene that can play. One that fails its checks, as in a hand-edited file, is left out. */
  readonly scenes: SceneMap;
  /** Trigger kind -> target -> the scenes that play then, in content order. */
  readonly moments: ReadonlyMap<CutsceneTriggerKind, ReadonlyMap<string, readonly CutsceneDefinition[]>>;
}

/** The target of `class_chosen` scenes for every class. */
export const ANY_CLASS = '';

const indexes = new WeakMap<CutsceneContent, { epoch: number; index: CutsceneIndex }>();

/** Rebuilt once per content epoch. */
export function cutsceneIndexOf(content: CutsceneContent): CutsceneIndex {
  const known = indexes.get(content);
  if (known && known.epoch === content.contentEpoch) return known.index;
  const index = buildIndex(content);
  indexes.set(content, { epoch: content.contentEpoch, index });
  return index;
}

export function dungeonFloorTarget(dungeonId: string, floor: number): string {
  return `${floor}:${dungeonId}`;
}

function buildIndex(content: CutsceneContent): CutsceneIndex {
  const scenes = new Map<string, CutsceneDefinition>();
  const moments = new Map<CutsceneTriggerKind, Map<string, CutsceneDefinition[]>>();
  for (const scene of Object.values(content.getAllCutscenes())) {
    if (cutsceneProblems(scene).length > 0) continue;
    scenes.set(scene.id, scene);
    for (const trigger of scene.triggers) {
      const targets = moments.get(trigger.kind) ?? new Map<string, CutsceneDefinition[]>();
      moments.set(trigger.kind, targets);
      const target = targetOf(trigger);
      const list = targets.get(target) ?? [];
      targets.set(target, list);
      if (!list.includes(scene)) list.push(scene);
    }
  }
  return { scenes, moments };
}

function targetOf(trigger: CutsceneTrigger): string {
  switch (trigger.kind) {
    case 'class_chosen': return trigger.className ?? ANY_CLASS;
    case 'enter_room': return trigger.roomId;
    case 'enter_zone': return trigger.zoneId;
    case 'enter_map': return trigger.mapId;
    case 'npc_talk': return trigger.npcId;
    case 'quest_accepted':
    case 'quest_ready':
    case 'quest_turned_in': return trigger.questId;
    case 'meet_monster':
    case 'kill_monster': return trigger.monsterId;
    case 'dungeon_floor': return dungeonFloorTarget(trigger.dungeonId, trigger.floor);
    case 'dungeon_cleared': return trigger.dungeonId;
    case 'reach_level': return String(trigger.level);
    case 'get_item': return trigger.itemId;
  }
}
