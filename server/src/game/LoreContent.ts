import { loreCountProblem, loreProblems, loreTargetOf } from '@idle-party-rpg/shared';
import type { LoreTriggerKind } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

/** What is wrong with a version's lore, trigger targets included. None of it can be fixed for the author. */
export function findLoreIssues(snapshot: ContentSnapshot): { id: string; message: string }[] {
  const pages = snapshot.lore ?? [];
  if (pages.length === 0) return [];
  const ids = (list: readonly { id: string }[] | undefined) => new Set((list ?? []).map(entry => entry.id));
  const known: Record<LoreTriggerKind, ReadonlySet<string>> = {
    room: ids(snapshot.world.tiles),
    monster: ids(snapshot.monsters),
    item: ids(snapshot.items),
    quest: ids(snapshot.quests),
    dungeon: ids(snapshot.dungeons),
  };

  const issues: { id: string; message: string }[] = [];
  for (const page of pages) {
    const add = (problem: string) => issues.push({ id: page.id, message: `Lore page '${page.id}' ${problem}` });
    const shape = loreProblems(page);
    shape.forEach(add);
    if (shape.length > 0) continue;
    for (const trigger of page.triggers) {
      const id = loreTargetOf(trigger);
      if (!known[trigger.kind].has(id)) add(`trigger names unknown ${trigger.kind} '${id}'.`);
    }
  }
  const tooMany = loreCountProblem(pages.length);
  if (tooMany) issues.push({ id: pages[pages.length - 1].id, message: tooMany });
  return issues;
}
