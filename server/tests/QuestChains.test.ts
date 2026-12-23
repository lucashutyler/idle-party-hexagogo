import { describe, expect, it } from 'vitest';
import type { NpcDefinition, QuestDefinition } from '@idle-party-rpg/shared';
import { CHAIN_FINISHED_SHOWN, questChains, questsOpenedNext } from '../src/game/QuestChains.js';
import type { QuestChainInput } from '../src/game/QuestChains.js';
import { ROOM, VISIT_QUEST, setupTravel } from './routeTravelFixture.js';

function quest(id: string, after: string[] = [], over: Partial<QuestDefinition> = {}): QuestDefinition {
  return { id, name: `Name of ${id}`, description: '', scope: 'solo', objectives: [], rewards: [], prerequisiteQuestIds: after, ...over };
}

function input(quests: QuestDefinition[], completed: string[], active: string[] = [], over: Partial<QuestChainInput> = {}): QuestChainInput {
  return {
    catalog: Object.fromEntries(quests.map(q => [q.id, q])),
    completedIds: new Set(completed),
    activeIds: active,
    level: 5,
    weeklyCompletions: {},
    now: new Date('2026-06-10T12:00:00Z'),
    givers: new Map(quests.map(q => [q.id, [{ npc: { id: `npc-${q.id}`, name: `Giver of ${q.id}` }, roomIds: [`room-${q.id}`] }]])),
    isRoomFound: () => true,
    ...over,
  };
}

describe('questChains', () => {
  it('lists the finished steps in order and only says that more follows', () => {
    const quests = [quest('a'), quest('b', ['a']), quest('c', ['b']), quest('secret', ['c'])];
    const chains = questChains(input(quests, ['a', 'b'], ['c']));
    expect(chains).toEqual([{ questId: 'c', finished: [{ questId: 'a', name: 'Name of a' }, { questId: 'b', name: 'Name of b' }], more: true }]);
    expect(JSON.stringify(chains)).not.toContain('secret');
  });

  it('leaves out a quest on its own and one no longer in the game', () => {
    expect(questChains(input([quest('a')], [], ['a', 'gone']))).toEqual([]);
  });

  it('counts the steps before the last few', () => {
    const ids = Array.from({ length: CHAIN_FINISHED_SHOWN + 3 }, (_, i) => `s${i}`);
    const quests = [...ids, 'now'].map((id, i, all) => quest(id, i > 0 ? [all[i - 1]] : []));
    const [chain] = questChains(input(quests, ids, ['now']));
    expect(chain.earlier).toBe(3);
    expect(chain.finished.map(step => step.questId)).toEqual(ids.slice(3));
    expect(chain).not.toHaveProperty('more');
  });

  it('puts every branch before what it leads to, and survives a loop', () => {
    const quests = [quest('root', ['end']), quest('l', ['root']), quest('r', ['root']), quest('end', ['l', 'r'])];
    const [chain] = questChains(input(quests, ['r', 'root', 'l'], ['end']));
    expect(chain.finished.map(step => step.questId)).toEqual(['root', 'l', 'r']);
  });
});

describe('questsOpenedNext', () => {
  it('names a quest whose giver stands in a found room', () => {
    expect(questsOpenedNext(input([quest('a'), quest('b', ['a'])], ['a']))).toEqual([
      { questId: 'b', afterId: 'a', name: 'Name of b', npcName: 'Giver of b', roomId: 'room-b' },
    ]);
  });

  it('gives away neither the quest nor the giver while no such room is found', () => {
    const next = questsOpenedNext(input([quest('a'), quest('b', ['a'])], ['a'], [], { isRoomFound: () => false }));
    expect(next).toHaveLength(1);
    expect(next[0].afterId).toBe('a');
    expect(JSON.stringify(next)).not.toMatch(/Name of b|Giver|npc-b|room-b|"b"/);
  });

  it('says only the level of one the player is too low for', () => {
    const next = questsOpenedNext(input([quest('a'), quest('b', ['a'], { requiredLevel: 9 })], ['a']));
    expect(next).toMatchObject([{ afterId: 'a', requiredLevel: 9 }]);
    expect(JSON.stringify(next)).not.toContain('Name of b');
  });

  it('says only the standing of one the player lacks it for, and drops one nobody can get', () => {
    const owls = { id: 'owls', name: 'Owls', description: '', min: 0, max: 9, killFloor: 0, killCap: 9, tiers: [{ name: 'New', at: 0 }, { name: 'High', at: 5 }] };
    const next = (standing: number, over: Partial<QuestDefinition> = {}, known = true) => questsOpenedNext(input(
      [quest('a'), quest('b', ['a'], { requiredReputation: { factionId: 'owls', tier: 1 }, ...over })], ['a'], [],
      { reputation: { standings: { owls: standing }, factionOf: () => (known ? owls : undefined) } },
    ));
    expect(next(4)).toEqual([{ questId: 'after:a:0', afterId: 'a', refusal: 'Needs High with Owls.' }]);
    expect(next(5)).toMatchObject([{ questId: 'b', name: 'Name of b' }]);
    expect(next(4, { requiredLevel: 9 })).toEqual([{ questId: 'after:a:0', afterId: 'a', requiredLevel: 9 }]);
    expect(next(4, {}, false)).toEqual([]);
  });

  it('leaves out what is taken, done, still blocked, started from nothing or given by nobody', () => {
    const quests = [quest('a'), quest('taken', ['a']), quest('done', ['a']), quest('blocked', ['a', 'open']), quest('open'), quest('orphan', ['a'])];
    const full = input(quests, ['a', 'done'], ['taken']);
    const givers = new Map(full.givers);
    givers.delete('orphan');
    expect(questsOpenedNext({ ...full, givers })).toEqual([]);
  });

  it('puts what the latest finished quest opened first', () => {
    const quests = [quest('a'), quest('b'), quest('after-a', ['a']), quest('after-b', ['b'])];
    expect(questsOpenedNext(input(quests, ['a', 'b'])).map(n => n.questId)).toEqual(['after-b', 'after-a']);
  });
});

describe('the quest guide in the state push', () => {
  it('names the next quest once its giver\'s room is found, without waiting for another quest change', async () => {
    const npc: NpcDefinition = { id: 'n', name: 'Olma', emoji: 'O', questIds: ['later'] } as NpcDefinition;
    const t = await setupTravel(['ann'], { quests: [quest('later', [VISIT_QUEST.id])], npcs: [{ npc, rooms: ['b2'] }] });
    const { ann } = t.sessions;
    const quests = (ann as unknown as { quests: { completed: { questId: string; completedAt: string }[]; revision?: number } }).quests;
    quests.completed.push({ questId: VISIT_QUEST.id, completedAt: '2026-06-10T12:00:00Z' });
    expect(JSON.stringify(ann.getState([]).questGuide?.next)).not.toMatch(/Olma|Name of later/);
    expect(ann.getState([]).questGuide?.next).toHaveLength(1);
    t.reveal('ann', 'b2');
    expect(ann.getState([]).questGuide?.next).toEqual([
      { questId: 'later', afterId: VISIT_QUEST.id, name: 'Name of later', npcName: 'Olma', roomId: ROOM.b2 },
    ]);
  });
});
