import { LORE_TRIGGER_INFO, loreTargetOf, loreTriggers } from '@idle-party-rpg/shared';
import type { LoreDefinition, LoreTrigger } from '@idle-party-rpg/shared';
import { targetEntry } from '../cutscenes/sceneLinks';
import type { ContentData } from '../types';

/** "Meets or defeats a monster: Bell Eel, 25 times" */
export function loreTriggerText(content: ContentData, trigger: LoreTrigger): string {
  const info = LORE_TRIGGER_INFO[trigger.kind];
  if (!info) return `Unknown trigger ${String(trigger.kind)}`;
  const name = targetEntry(content, trigger.kind, loreTargetOf(trigger))?.label ?? 'missing';
  const kills = trigger.kind === 'monster' && trigger.kills !== undefined ? `, ${trigger.kills} defeated` : '';
  return `${info.label}: ${name}${kills}`;
}

/** Triggers that name something the version doesn't have. The server refuses to publish it: see `findLoreIssues`. */
export function missingLoreLinks(content: ContentData, page: LoreDefinition): { index: number; message: string }[] {
  return loreTriggers(page).flatMap((trigger, index) => {
    const id = LORE_TRIGGER_INFO[trigger.kind] && loreTargetOf(trigger);
    return id && !targetEntry(content, trigger.kind, id) ? [{ index, message: `This ${trigger.kind} is not in this version.` }] : [];
  });
}
