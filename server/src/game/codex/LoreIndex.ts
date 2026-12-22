import { loreProblems, loreTargetOf } from '@idle-party-rpg/shared';
import type { LoreDefinition, LoreTrigger, LoreTriggerKind } from '@idle-party-rpg/shared';
import type { ContentStore } from '../ContentStore.js';

type LoreContent = Pick<ContentStore, 'contentEpoch' | 'getAllLore'>;

export interface LoreIndex {
  /** Every page that can be found. One that fails its checks, as in a hand-edited file, is left out. */
  readonly pages: ReadonlyMap<string, LoreDefinition>;
  /** The pages with a trigger on this thing, in content order. */
  pagesOn(kind: LoreTriggerKind, target: string): readonly LoreDefinition[];
}

/** What one player has done, as far as lore asks. */
export interface LoreFacts {
  foundRoom(roomId: string): boolean;
  metMonster(monsterId: string): boolean;
  kills(monsterId: string): number;
  heldItem(itemId: string): boolean;
  finishedQuest(questId: string): boolean;
  clearedDungeon(dungeonId: string): boolean;
}

const NO_PAGES: readonly LoreDefinition[] = [];
const indexes = new WeakMap<LoreContent, { epoch: number; index: LoreIndex }>();

/** Rebuilt once per content epoch. */
export function loreIndexOf(content: LoreContent): LoreIndex {
  const known = indexes.get(content);
  if (known && known.epoch === content.contentEpoch) return known.index;
  const index = buildIndex(content);
  indexes.set(content, { epoch: content.contentEpoch, index });
  return index;
}

export function hasEarnedLore(page: LoreDefinition, facts: LoreFacts): boolean {
  return page.triggers.some(trigger => isMet(trigger, facts));
}

function buildIndex(content: LoreContent): LoreIndex {
  const pages = new Map<string, LoreDefinition>();
  const byTarget = new Map<string, LoreDefinition[]>();
  const keyOf = (kind: LoreTriggerKind, target: string) => `${kind}:${target}`;
  for (const page of Object.values(content.getAllLore())) {
    if (loreProblems(page).length > 0) continue;
    pages.set(page.id, page);
    for (const trigger of page.triggers) {
      const key = keyOf(trigger.kind, loreTargetOf(trigger));
      byTarget.set(key, [...(byTarget.get(key) ?? []), page]);
    }
  }
  return { pages, pagesOn: (kind, target) => byTarget.get(keyOf(kind, target)) ?? NO_PAGES };
}

function isMet(trigger: LoreTrigger, facts: LoreFacts): boolean {
  switch (trigger.kind) {
    case 'room': return facts.foundRoom(trigger.roomId);
    case 'monster': return trigger.kills === undefined ? facts.metMonster(trigger.monsterId) : facts.kills(trigger.monsterId) >= trigger.kills;
    case 'item': return facts.heldItem(trigger.itemId);
    case 'quest': return facts.finishedQuest(trigger.questId);
    case 'dungeon': return facts.clearedDungeon(trigger.dungeonId);
  }
}
