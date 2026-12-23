import { canAcceptQuest, isMainQuest, reputationGateProblem, reputationRefusal } from '@idle-party-rpg/shared';
import type { NpcDefinition, QuestChainNext, QuestChainView, QuestDefinition, ReputationContext } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

/** Finished steps named before an active quest; older ones are only counted. */
export const CHAIN_FINISHED_SHOWN = 4;
/** Quests listed as opened by what the player finished. */
export const CHAIN_NEXT_SHOWN = 6;

export interface QuestChainInput {
  catalog: Readonly<Record<string, QuestDefinition>>;
  /** Finished quests, first finished first. */
  completedIds: ReadonlySet<string>;
  activeIds: Iterable<string>;
  level: number;
  weeklyCompletions: Readonly<Record<string, string>>;
  now: Date;
  /** Everyone placed in a room who hands the quest out, with those rooms. */
  givers: ReadonlyMap<string, readonly QuestGiverRooms[]>;
  isRoomFound: (roomId: string) => boolean;
  reputation?: ReputationContext;
}

export interface QuestGiverRooms {
  npc: Pick<NpcDefinition, 'id' | 'name'>;
  roomIds: readonly string[];
}

type GiverContent = Pick<ContentStore, 'contentEpoch' | 'getQuestRevision' | 'getAllNpcs' | 'getWorld'>;

const giverRooms = new WeakMap<GiverContent, { key: string; givers: ReadonlyMap<string, readonly QuestGiverRooms[]> }>();

/** Who hands out each quest and where; rebuilt once per content change. */
export function questGiverRooms(content: GiverContent): ReadonlyMap<string, readonly QuestGiverRooms[]> {
  const key = `${content.contentEpoch}:${content.getQuestRevision()}`;
  const known = giverRooms.get(content);
  if (known?.key === key) return known.givers;

  const rooms = new Map<string, string[]>();
  for (const { id, npcId } of content.getWorld().tiles) {
    if (npcId) rooms.set(npcId, [...(rooms.get(npcId) ?? []), id]);
  }
  const givers = new Map<string, QuestGiverRooms[]>();
  for (const npc of Object.values(content.getAllNpcs())) {
    const roomIds = rooms.get(npc.id);
    if (!roomIds) continue;
    for (const questId of new Set(npc.questIds ?? [])) {
      givers.set(questId, [...(givers.get(questId) ?? []), { npc, roomIds }]);
    }
  }
  giverRooms.set(content, { key, givers });
  return givers;
}

/** Each active quest that follows a finished one or leads on to another. What comes later is never named. */
export function questChains(input: QuestChainInput): QuestChainView[] {
  const waitedOn = new Set(Object.values(input.catalog).flatMap(quest => quest.prerequisiteQuestIds ?? []));
  const chains: QuestChainView[] = [];
  for (const questId of input.activeIds) {
    if (!input.catalog[questId]) continue;
    const finished = finishedBefore(questId, input);
    const more = waitedOn.has(questId);
    if (finished.length === 0 && !more) continue;
    const earlier = Math.max(0, finished.length - CHAIN_FINISHED_SHOWN);
    chains.push({
      questId,
      finished: finished.slice(earlier).map(quest => ({ questId: quest.id, name: quest.name })),
      ...(earlier > 0 ? { earlier } : {}),
      ...(more ? { more } : {}),
    });
  }
  return chains;
}

/** Quests whose last missing step is done and that wait to be taken, latest finished step first. */
export function questsOpenedNext(input: QuestChainInput): QuestChainNext[] {
  const order = new Map([...input.completedIds].map((id, i) => [id, i]));
  const active = new Set(input.activeIds);
  const reputation = input.reputation ?? { standings: {}, factionOf: () => undefined };
  const found: { next: QuestChainNext; order: number }[] = [];
  for (const quest of Object.values(input.catalog)) {
    const prereqs = (quest.prerequisiteQuestIds ?? []).filter(id => order.has(id));
    if (prereqs.length === 0 || input.completedIds.has(quest.id)) continue;
    const givers = input.givers.get(quest.id);
    if (!givers) continue;
    const ctx = {
      playerLevel: Infinity,
      activeQuestIds: active,
      completedQuestIds: input.completedIds,
      weeklyCompletions: input.weeklyCompletions,
      now: input.now,
    };
    const { requiredReputation: gate, ...ungated } = quest;
    if (canAcceptQuest(ungated, ctx) !== null || (gate && reputationGateProblem(gate, reputation.factionOf))) continue;
    const refusal = reputationRefusal(gate, reputation);

    const afterId = prereqs.reduce((last, id) => (order.get(id)! > order.get(last)! ? id : last));
    const next: QuestChainNext = { questId: quest.id, afterId };
    if (isMainQuest(quest)) next.main = true;
    if (canAcceptQuest(ungated, { ...ctx, playerLevel: input.level }) !== null) {
      next.requiredLevel = quest.requiredLevel;
    } else if (refusal) {
      next.refusal = refusal;
    } else {
      for (const { npc, roomIds } of givers) {
        const roomId = roomIds.find(input.isRoomFound);
        if (roomId === undefined) continue;
        Object.assign(next, { name: quest.name, npcName: npc.name, roomId });
        break;
      }
    }
    // The id alone would let a page look the quest up.
    if (next.name === undefined) next.questId = `after:${afterId}:${found.length}`;
    found.push({ next, order: order.get(afterId)! });
  }
  return found.sort((a, b) => b.order - a.order).slice(0, CHAIN_NEXT_SHOWN).map(({ next }) => next);
}

/** Every finished quest `questId` came after, each behind the ones it waited on itself. */
function finishedBefore(questId: string, { catalog, completedIds }: QuestChainInput): QuestDefinition[] {
  const steps: QuestDefinition[] = [];
  const seen = new Set([questId]);
  const stack: { id: string; entered: boolean }[] = [{ id: questId, entered: false }];
  while (stack.length > 0) {
    const top = stack.pop()!;
    const quest = catalog[top.id];
    if (top.entered) {
      if (top.id !== questId) steps.push(quest);
      continue;
    }
    stack.push({ id: top.id, entered: true });
    for (const id of [...(quest.prerequisiteQuestIds ?? [])].reverse()) {
      if (seen.has(id) || !catalog[id] || !completedIds.has(id)) continue;
      seen.add(id);
      stack.push({ id, entered: false });
    }
  }
  return steps;
}
