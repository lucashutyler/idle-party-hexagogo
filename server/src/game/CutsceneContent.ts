import { CUTSCENE_TRIGGER_INFO, cutsceneArts, cutsceneCountProblem, cutsceneProblems, dungeonFloors } from '@idle-party-rpg/shared';
import type { CutsceneArt, CutsceneTargetType } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

/** What is wrong with a version's cutscenes, targets and portraits included. None of it can be fixed for the author. */
export function findCutsceneIssues(snapshot: ContentSnapshot): { id: string; message: string }[] {
  const scenes = snapshot.cutscenes ?? [];
  if (scenes.length === 0) return [];
  const ids = (list: readonly { id: string }[] | undefined) => new Set((list ?? []).map(entry => entry.id));
  const known: Record<CutsceneTargetType, ReadonlySet<string>> = {
    room: ids(snapshot.world.tiles),
    zone: ids(snapshot.zones),
    map: ids(snapshot.world.maps),
    npc: ids(snapshot.npcs),
    quest: ids(snapshot.quests),
    monster: ids(snapshot.monsters),
    dungeon: ids(snapshot.dungeons),
    item: ids(snapshot.items),
  };
  // keep-when-absent: an absent `henchmen` key means unknown, not empty.
  const portraits: Partial<Record<CutsceneArt['kind'], ReadonlySet<string>>> = {
    npc: known.npc, monster: known.monster, ...(snapshot.henchmen ? { henchman: ids(snapshot.henchmen) } : {}),
  };
  const floors = new Map((snapshot.dungeons ?? []).map(dungeon => [dungeon.id, dungeonFloors(dungeon).length]));

  const issues: { id: string; message: string }[] = [];
  for (const scene of scenes) {
    const add = (problem: string) => issues.push({ id: scene.id, message: `Cutscene '${scene.id}' ${problem}` });
    const shape = cutsceneProblems(scene);
    shape.forEach(add);
    if (shape.length > 0) continue;
    for (const trigger of scene.triggers) {
      const target = CUTSCENE_TRIGGER_INFO[trigger.kind].target;
      if (!target) continue;
      const id = (trigger as unknown as Record<string, string>)[target.field];
      if (!known[target.type].has(id)) add(`trigger ${trigger.kind} names unknown ${target.type} '${id}'.`);
      else if (trigger.kind === 'dungeon_floor' && trigger.floor > (floors.get(id) ?? 0)) {
        add(`trigger dungeon_floor names floor ${trigger.floor}, but dungeon '${id}' has ${floors.get(id)}.`);
      }
    }
    for (const art of cutsceneArts(scene)) {
      if (art.kind !== 'player' && portraits[art.kind]?.has(art.id) === false) add(`shows a picture of unknown ${art.kind} '${art.id}'.`);
    }
  }
  const tooMany = cutsceneCountProblem(scenes.length);
  if (tooMany) issues.push({ id: scenes[scenes.length - 1].id, message: tooMany });
  return issues;
}
