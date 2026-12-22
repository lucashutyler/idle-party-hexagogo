import { describe, it, expect } from 'vitest';
import { xpForNextLevel } from '@idle-party-rpg/shared';
import type { QuestDefinition } from '@idle-party-rpg/shared';
import { findContentProblems } from '../src/game/ContentValidation.js';
import { mainStorySteps, type MainStoryInput } from '../src/game/QuestGuide.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { journal, recapContent, recapSession, room, setLevel } from './recapFixture.js';
import { fakeWorldMeta } from './testGrids.js';

function quest(id: string, name: string, extra: Partial<QuestDefinition> = {}): QuestDefinition {
  return { id, name, description: '', scope: 'party_shared', objectives: [{ kind: 'visit', tileId: 'start' }], rewards: [], ...extra };
}

const TO_THREE = xpForNextLevel(1) + xpForNextLevel(2);
const PAUSED_LINE = 'XP paused at level 3. Turn in "Off the Island" to level up again.';

const QUESTS: Record<string, QuestDefinition> = {
  leave: quest('leave', 'Progress: Off the Island', { levelCap: 3, rewards: [{ kind: 'xp', amount: 500 }] }),
  charter: quest('charter', 'Progress: The Charter', { levelCap: 10 }),
  errand: quest('errand', 'Run an Errand', { rewards: [{ kind: 'xp', amount: 400 }] }),
};

function world(quests: Record<string, QuestDefinition> = QUESTS) {
  const content = recapContent({
    tiles: [room('start', 0, 0, { name: 'Old Mill', npcId: 'elder' })],
    quests,
    npcs: { elder: { id: 'elder', name: 'Elder', emoji: '🧓', greeting: 'Hello', questIds: Object.keys(quests) } },
  });
  return recapSession(content);
}

type Session = ReturnType<typeof world>['session'];

function win(session: Session, hex: ReturnType<typeof world>['hex'], xp: number) {
  return session.handleVictory({ xp, gold: 0, items: [] }, hex('start'));
}

function turnIn(session: Session, questId: string): void {
  session.quests.accept(QUESTS[questId], { playerLevel: session.getLevel(), partySize: 1, currentTileId: 'start' });
  expect(session.handleTurnInQuest(questId)).toEqual({ success: true });
}

describe('level limit on fight XP', () => {
  it('stops at the limit, says so once, and tells the client which quest lifts it', () => {
    const { session, hex } = world();
    expect(session.getState([]).character?.levelLimit).toEqual({ level: 3, questId: 'leave', questName: 'Progress: Off the Island' });

    expect(win(session, hex, TO_THREE + 7000).xp).toBe(TO_THREE);
    expect(session.getLevel()).toBe(3);
    expect(session.getState([]).character).toMatchObject({ level: 3, xp: 0, levelLimit: { level: 3, questId: 'leave' } });
    expect(journal(session)).toContain(`+${TO_THREE} XP`);
    expect(journal(session, 'levelup')).toEqual(['Level up! Now level 2!', 'Level up! Now level 3!', PAUSED_LINE]);
  });

  it('gives no XP and logs no XP line while paused', () => {
    const { session, hex } = world();
    win(session, hex, TO_THREE);
    const before = journal(session).length;
    expect(win(session, hex, 9000).xp).toBe(0);
    expect(journal(session).slice(before)).toEqual(['Victory!']);
    expect(session.getState([]).character).toMatchObject({ level: 3, xp: 0 });
  });

  it('puts the pause in the away recap', () => {
    const { session, hex } = world();
    session.beginAway(0);
    win(session, hex, TO_THREE + 1);
    win(session, hex, 500);
    const ledger = session.getAwayLedger()!;
    expect(ledger.xp).toBe(TO_THREE);
    expect(ledger.moments.filter(m => m.kind === 'xp_paused').map(m => m.text)).toEqual([PAUSED_LINE]);
  });

  it('leaves a player who is already past a limit alone', () => {
    const { session, hex } = world();
    setLevel(session, 12);
    expect(session.getState([]).character?.levelLimit).toBeUndefined();
    expect(win(session, hex, 5000).xp).toBe(5000);
  });
});

describe('level limit on reward XP', () => {
  it('keeps the reward of the quest that lifts the limit, then holds at the next one', () => {
    const { session, hex } = world();
    win(session, hex, TO_THREE);
    turnIn(session, 'leave');
    expect(journal(session)).toContain('+500 XP (quest reward)');
    expect(session.getState([]).character).toMatchObject({ level: 3, xp: 500, levelLimit: { level: 10, questId: 'charter' } });
  });

  it('says so when another quest reward is lost to the pause', () => {
    const { session, hex } = world();
    win(session, hex, TO_THREE);
    turnIn(session, 'errand');
    expect(journal(session)).toContain('Quest reward XP lost: XP is paused');
    expect(journal(session)).not.toContain('+400 XP (quest reward)');
    expect(session.getState([]).character).toMatchObject({ level: 3, xp: 0 });
  });

  it('reports what a dungeon reward let the player keep', () => {
    const { session, hex } = world();
    expect(session.grantRewardXp(1000, 'First-clear bonus')).toBe(1000);
    expect(journal(session)).toContain('First-clear bonus: +1000 XP!');
    win(session, hex, TO_THREE);
    expect(session.grantRewardXp(1000, 'First-clear bonus')).toBe(0);
    expect(journal(session)).toContain('First-clear bonus: no XP while XP is paused');
  });

  it('holds nobody once every limit quest is turned in', () => {
    const { session } = world();
    turnIn(session, 'leave');
    turnIn(session, 'charter');
    expect(session.getState([]).character?.levelLimit).toBeUndefined();
  });
});

describe('level limit in the quest guide', () => {
  const NOW = new Date('2026-10-09T12:00:00Z');
  const main = (id: string, over: Partial<QuestDefinition> = {}) => quest(id, `Progress: ${id}`, over);

  function input(quests: QuestDefinition[], over: Partial<MainStoryInput> = {}): MainStoryInput {
    const catalog = Object.fromEntries(quests.map(q => [q.id, q]));
    return {
      catalog,
      completedIds: new Set(),
      activeIds: new Set(),
      level: 1,
      weeklyCompletions: {},
      now: NOW,
      givers: new Map(quests.map(q => [q.id, { npcIds: [`npc-${q.id}`], mapIds: new Set(['map-home']) }])),
      currentMapId: 'map-home',
      ...over,
    };
  }

  it('leads the upcoming steps with the limit quest and keeps it past the step cap', () => {
    const quests = [main('a'), main('b'), main('c'), main('d'), main('z-limit', { levelCap: 3 })];
    const steps = mainStorySteps(input(quests, { limitQuestId: 'z-limit' }));
    expect(steps.map(s => s.questId)).toEqual(['z-limit', 'a', 'b', 'c']);
    expect(steps[0]).toMatchObject({ levelCap: 3, liftsLimit: true });
    expect(steps[1].liftsLimit).toBeUndefined();
  });

  it('marks the quests the limit quest waits on', () => {
    const quests = [
      main('first'),
      main('second', { prerequisiteQuestIds: ['first'] }),
      main('z-limit', { levelCap: 3, prerequisiteQuestIds: ['second'] }),
      main('other'),
    ];
    const steps = mainStorySteps(input(quests, { limitQuestId: 'z-limit' }));
    expect(steps.map(s => [s.questId, s.liftsLimit ?? false])).toEqual([['first', true], ['other', false]]);
    const later = mainStorySteps(input(quests, { limitQuestId: 'z-limit', completedIds: new Set(['first']), activeIds: new Set(['other']) }));
    expect(later.map(s => [s.questId, s.status, s.liftsLimit ?? false])).toEqual([['other', 'active', false], ['second', 'available', true]]);
  });

  it('drops the limit tag once the player is past it', () => {
    const quests = [main('z-limit', { levelCap: 3 })];
    expect(mainStorySteps(input(quests, { level: 4 }))[0].levelCap).toBeUndefined();
  });
});

describe('level limit content checks', () => {
  function problems(quests: Partial<QuestDefinition>[], npcQuestIds: string[] = ['q'], npcPlaced = true, about = 'levelCap'): string[] {
    return findContentProblems({
      monsters: [],
      items: [],
      zones: [{ id: 'wood', displayName: 'Wood', levelRange: [1, 2], encounterTable: [] }],
      encounters: [],
      skills: [],
      dungeons: [],
      npcs: [{ id: 'elder', name: 'Elder', emoji: '', greeting: '', questIds: npcQuestIds }],
      quests: quests.map(q => ({ name: 'Progress: Q', description: '', scope: 'party_shared', objectives: [], rewards: [], ...q })),
      world: {
        tiles: [{ id: 'well', mapId: 'main', col: 0, row: 0, type: 'plains', zone: 'wood', name: 'Well', ...(npcPlaced ? { npcId: 'elder' } : {}) }],
        startTile: { col: 0, row: 0 },
        ...fakeWorldMeta(),
      },
    } as unknown as ContentSnapshot).filter(p => p.includes(about));
  }

  it('accepts a one-time main quest that a placed NPC offers', () => {
    expect(problems([{ id: 'q', levelCap: 3 }])).toEqual([]);
    expect(problems([{ id: 'q', levelCap: 3, requiredLevel: 3 }])).toEqual([]);
  });

  it('wants a whole number of 2 or more', () => {
    for (const levelCap of [1, 0, 2.5, -4]) {
      expect(problems([{ id: 'q', levelCap }])).toEqual(["Quest 'q' levelCap must be a whole number of 2 or more."]);
    }
  });

  it('refuses a weekly, a side quest and a quest nobody in a room offers', () => {
    expect(problems([{ id: 'q', levelCap: 3, repeat: 'weekly' }])).toEqual(["Quest 'q' has a levelCap, so it must be a one-time quest."]);
    expect(problems([{ id: 'q', levelCap: 3, name: 'Side Job' }])).toEqual([
      "Quest 'q' has a levelCap, so its name must start with 'Progress:': players are pointed to it as a main-story quest.",
    ]);
    expect(problems([{ id: 'q', levelCap: 3 }], [])).toEqual(["Quest 'q' has a levelCap but no NPC standing in a room offers it."]);
    expect(problems([{ id: 'q', levelCap: 3 }], ['q'], false)).toEqual(["Quest 'q' has a levelCap but no NPC standing in a room offers it."]);
  });

  it('lets one placed one-time quest end the tutorial', () => {
    const about = (quests: Partial<QuestDefinition>[], ids = ['q', 'r'], placed = true) => problems(quests, ids, placed, 'endsTutorial');
    expect(about([{ id: 'q', endsTutorial: true }, { id: 'r' }])).toEqual([]);
    expect(about([{ id: 'q', endsTutorial: false as unknown as true }])).toEqual(["Quest 'q' endsTutorial must be true, or left out."]);
    expect(about([{ id: 'q', endsTutorial: true, repeat: 'daily' }])).toEqual(["Quest 'q' has endsTutorial, so it must be a one-time quest."]);
    expect(about([{ id: 'q', endsTutorial: true }], ['q'], false)).toEqual(["Quest 'q' has endsTutorial but no NPC standing in a room offers it."]);
    expect(about([{ id: 'q', endsTutorial: true }, { id: 'r', endsTutorial: true }])).toEqual([
      "Quest 'r' has endsTutorial, but so does quest 'q': only one quest can end the tutorial.",
    ]);
  });

  it('refuses a quest a stopped player could never finish', () => {
    expect(problems([{ id: 'q', levelCap: 3, requiredLevel: 4 }])).toEqual([
      "Quest 'q' has levelCap 3 but requires level 4: a player stopped at 3 could never finish it.",
    ]);
    expect(problems([
      { id: 'q', levelCap: 3, prerequisiteQuestIds: ['mid'] },
      { id: 'mid', prerequisiteQuestIds: ['deep'] },
      { id: 'deep', requiredLevel: 5 },
    ], ['q', 'mid', 'deep'])).toEqual([
      "Quest 'q' has levelCap 3 but needs quest 'deep', which requires level 5: a player stopped at 3 could never finish it.",
    ]);
  });
});
