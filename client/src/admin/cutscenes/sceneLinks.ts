import { CUTSCENE_TRIGGER_INFO, dungeonFloors } from '@idle-party-rpg/shared';
import type { CutsceneArt, CutsceneArtKind, CutsceneDefinition, CutsceneTargetType, CutsceneTrigger } from '@idle-party-rpg/shared';
import type { ContentData } from '../types';

export interface LinkTarget {
  id: string;
  label: string;
  /** The map a room is on. */
  group?: string;
}

type Named = { id: string; name: string };

const byLabel = (a: LinkTarget, b: LinkTarget): number => (a.group ?? '').localeCompare(b.group ?? '') || a.label.localeCompare(b.label);

/** Everything of a kind that the version on screen has, by the names authors know. */
export function linkTargets(content: ContentData, type: CutsceneTargetType | 'henchman'): LinkTarget[] {
  const named = (entries: Record<string, Named> | undefined): LinkTarget[] => Object.values(entries ?? {}).map(({ id, name }) => ({ id, label: name }));
  const list = (): LinkTarget[] => {
    switch (type) {
      case 'room': {
        const maps = new Map(content.world.maps.map(map => [map.id, map.name]));
        return content.world.tiles.map(t => ({ id: t.id, label: `${t.name} (${t.col}, ${t.row})`, group: maps.get(t.mapId) ?? t.mapId }));
      }
      case 'zone': return Object.values(content.zones ?? {}).map(zone => ({ id: zone.id, label: zone.displayName }));
      case 'map': return content.world.maps.map(map => ({ id: map.id, label: map.name }));
      case 'npc': return named(content.npcs);
      case 'quest': return named(content.quests);
      case 'monster': return named(content.monsters);
      case 'dungeon': return named(content.dungeons);
      case 'item': return named(content.items);
      case 'henchman': return named(content.henchmen);
    }
  };
  return list().sort(byLabel);
}

/** The id a trigger names, or '' while none is chosen. */
export function triggerTargetId(trigger: CutsceneTrigger): string {
  const field = CUTSCENE_TRIGGER_INFO[trigger.kind]?.target?.field;
  return field ? String((trigger as unknown as Record<string, unknown>)[field] ?? '') : '';
}

export function targetEntry(content: ContentData, type: CutsceneTargetType, id: string): LinkTarget | undefined {
  switch (type) {
    case 'room': {
      const room = content.world.tiles.find(tile => tile.id === id);
      return room && { id, label: room.name };
    }
    case 'map': {
      const map = content.world.maps.find(entry => entry.id === id);
      return map && { id, label: map.name };
    }
    case 'zone': return content.zones?.[id] && { id, label: content.zones[id].displayName };
    default: {
      const entry = ({ npc: content.npcs, quest: content.quests, monster: content.monsters, dungeon: content.dungeons, item: content.items }[type] as Record<string, Named> | undefined)?.[id];
      return entry && { id, label: entry.name };
    }
  }
}

/** "Enters a zone: Old Harbor" */
export function triggerText(content: ContentData, trigger: CutsceneTrigger): string {
  const info = CUTSCENE_TRIGGER_INFO[trigger.kind];
  if (!info) return `Unknown trigger ${String(trigger.kind)}`;
  if (trigger.kind === 'class_chosen') return trigger.className ? `${info.label}: ${trigger.className}` : info.label;
  if (trigger.kind === 'reach_level') return `${info.label}: ${trigger.level}`;
  const name = targetEntry(content, info.target!.type, triggerTargetId(trigger))?.label ?? 'missing';
  return trigger.kind === 'dungeon_floor' ? `${info.label}: ${name}, floor ${trigger.floor}` : `${info.label}: ${name}`;
}

export interface MissingLink {
  part: 'trigger' | 'cast' | 'step';
  index: number;
  message: string;
}

const PORTRAIT_LISTS: Partial<Record<CutsceneArtKind, (content: ContentData) => Record<string, unknown> | undefined>> = {
  npc: content => content.npcs,
  monster: content => content.monsters,
  henchman: content => content.henchmen,
};

/** What a scene names that the version doesn't have. The server refuses to publish it: see `findCutsceneIssues`. */
export function missingLinks(content: ContentData, scene: CutsceneDefinition): MissingLink[] {
  const missing: MissingLink[] = [];
  scene.triggers.forEach((trigger, index) => {
    const type = CUTSCENE_TRIGGER_INFO[trigger.kind]?.target?.type;
    const id = triggerTargetId(trigger);
    if (!type || !id) return;
    if (!targetEntry(content, type, id)) missing.push({ part: 'trigger', index, message: `This ${type} is not in this version.` });
    else if (trigger.kind === 'dungeon_floor') {
      const floors = dungeonFloors(content.dungeons[id]).length;
      if (trigger.floor > floors) missing.push({ part: 'trigger', index, message: `The dungeon's last floor is ${floors}.` });
    }
  });
  const checkArt = (part: 'cast' | 'step', index: number, art: CutsceneArt): void => {
    if (art.kind === 'player' || !art.id) return;
    const list = PORTRAIT_LISTS[art.kind]?.(content);
    if (list && !Object.prototype.hasOwnProperty.call(list, art.id)) missing.push({ part, index, message: `Its picture is of a ${art.kind} that is not in this version.` });
  };
  scene.cast.forEach((actor, index) => checkArt('cast', index, actor.portrait));
  scene.steps.forEach((step, index) => {
    if (step.kind === 'backdrop') step.layers.forEach(layer => checkArt('step', index, layer.art));
  });
  return missing;
}
