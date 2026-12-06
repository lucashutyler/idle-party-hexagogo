import { describe, it, expect } from 'vitest';
import {
  acceptableQuestIds,
  canAcceptQuest,
  currentStage,
  isMainQuest,
  isObjectiveOpen,
  killCounts,
  MAIN_QUEST_PREFIX,
  nextObjectiveIndex,
  nextWeeklyReopening,
  objectiveStage,
  partyRuleMet,
  questStageCount,
  questTitle,
  SOLO_QUEST_IN_PARTY_REASON,
  WEEKLY_COOLDOWN_MS,
  type QuestAcceptContext,
  type QuestDefinition,
  type QuestKill,
} from '../src/systems/QuestTypes';

function quest(id: string, extra: Partial<QuestDefinition> = {}): QuestDefinition {
  return { id, name: id, description: '', scope: 'party_shared', objectives: [], rewards: [], ...extra };
}

function ctx(extra: Partial<QuestAcceptContext> = {}): QuestAcceptContext {
  return {
    playerLevel: 5,
    activeQuestIds: new Set(),
    completedQuestIds: new Set(),
    weeklyCompletions: {},
    now: new Date('2026-10-09T12:00:00Z'),
    ...extra,
  };
}

describe('canAcceptQuest', () => {
  it('accepts a quest with no gates', () => {
    expect(canAcceptQuest(quest('q'), ctx())).toBeNull();
  });

  it('refuses an active, under-levelled, prerequisite-locked or completed quest', () => {
    expect(canAcceptQuest(quest('q'), ctx({ activeQuestIds: new Set(['q']) }))).toBe('Already accepted.');
    expect(canAcceptQuest(quest('q', { requiredLevel: 6 }), ctx())).toBe('Requires level 6.');
    expect(canAcceptQuest(quest('q', { prerequisiteQuestIds: ['p'] }), ctx())).toBe('Prerequisite quest not completed.');
    expect(canAcceptQuest(quest('q'), ctx({ completedQuestIds: new Set(['q']) }))).toBe('Already completed.');
  });

  it('refuses a weekly quest for seven days after it was turned in', () => {
    const weekly = quest('w', { repeat: 'weekly' });
    expect(canAcceptQuest(weekly, ctx({ weeklyCompletions: { w: '2026-10-03T12:00:00Z' } }))).toBe('Available again next week.');
    expect(canAcceptQuest(weekly, ctx({ weeklyCompletions: { w: '2026-10-02T12:00:00Z' } }))).toBeNull();
  });

  it('refuses a solo quest only when the party has more than one player', () => {
    const solo = quest('s', { scope: 'solo' });
    expect(canAcceptQuest(solo, ctx({ partySize: 2 }))).toBe(SOLO_QUEST_IN_PARTY_REASON);
    expect(canAcceptQuest(solo, ctx({ partySize: 1 }))).toBeNull();
    expect(canAcceptQuest(solo, ctx())).toBeNull();
    expect(canAcceptQuest(quest('p'), ctx({ partySize: 3 }))).toBeNull();
  });

  it('reports every other gate before the solo-scope one', () => {
    const solo = quest('s', { scope: 'solo', requiredLevel: 9 });
    expect(canAcceptQuest(solo, ctx({ partySize: 2 }))).toBe('Requires level 9.');
  });
});

describe('acceptableQuestIds', () => {
  const quests: Record<string, QuestDefinition> = {
    open: quest('open'),
    locked: quest('locked', { prerequisiteQuestIds: ['open'] }),
    high: quest('high', { requiredLevel: 20 }),
    solo: quest('solo', { scope: 'solo' }),
  };

  it('keeps acceptable ids, skips unknown ones, and dedupes and sorts', () => {
    expect(acceptableQuestIds(['solo', 'open', 'missing', 'open', 'high', 'locked'], quests, ctx())).toEqual(['open', 'solo']);
  });

  it('unlocks a follow-up once its prerequisite is completed', () => {
    const result = acceptableQuestIds(Object.keys(quests), quests, ctx({ completedQuestIds: new Set(['open']) }));
    expect(result).toEqual(['locked', 'solo']);
  });
});

describe('nextWeeklyReopening', () => {
  const now = Date.parse('2026-10-09T12:00:00Z');

  it('is the soonest cooldown still running', () => {
    const weekly = { a: '2026-10-05T12:00:00Z', b: '2026-10-08T12:00:00Z', done: '2026-09-01T00:00:00Z' };
    expect(nextWeeklyReopening(weekly, now)).toBe(Date.parse('2026-10-05T12:00:00Z') + WEEKLY_COOLDOWN_MS);
  });

  it('is Infinity when nothing is cooling down', () => {
    expect(nextWeeklyReopening({}, now)).toBe(Infinity);
    expect(nextWeeklyReopening({ old: '2026-09-01T00:00:00Z', bad: 'not a date' }, now)).toBe(Infinity);
  });

  it('matches when canAcceptQuest starts offering the quest again', () => {
    const weekly = { w: '2026-10-05T12:00:00Z' };
    const reopensAt = nextWeeklyReopening(weekly, now);
    const w = quest('w', { repeat: 'weekly' });
    expect(canAcceptQuest(w, ctx({ weeklyCompletions: weekly, now: new Date(reopensAt - 1) }))).not.toBeNull();
    expect(canAcceptQuest(w, ctx({ weeklyCompletions: weekly, now: new Date(reopensAt) }))).toBeNull();
  });
});

describe('main story names', () => {
  it('marks a quest main only when its name starts with the prefix', () => {
    expect(MAIN_QUEST_PREFIX).toBe('Progress:');
    expect(isMainQuest({ name: 'Progress: Over the Ridge' })).toBe(true);
    expect(isMainQuest({ name: 'Progress:Over the Ridge' })).toBe(true);
    expect(isMainQuest({ name: 'Side Errand (Progress: none)' })).toBe(false);
    expect(isMainQuest({ name: ' Progress: leading space' })).toBe(false);
    expect(isMainQuest({ name: 'progress: lower case' })).toBe(false);
    expect(isMainQuest({ name: '' })).toBe(false);
  });

  it('strips the prefix and the space after it from a main title, and leaves other names alone', () => {
    expect(questTitle({ name: 'Progress: Over the Ridge' })).toBe('Over the Ridge');
    expect(questTitle({ name: 'Progress:   Spaced Out  ' })).toBe('Spaced Out');
    expect(questTitle({ name: 'A Side Errand ' })).toBe('A Side Errand ');
    expect(questTitle({ name: 'Side (Progress: none)' })).toBe('Side (Progress: none)');
  });
});

describe('quest steps', () => {
  const staged = quest('staged', {
    objectives: [
      { kind: 'kill', monsterId: 'goblin', count: 2 },
      { kind: 'visit', tileId: 'well' },
      { kind: 'collect', itemId: 'pelt', count: 3, stage: 2 },
      { kind: 'clear', dungeonId: 'crypt', count: 1, stage: 3 },
    ],
  });

  it('reads a missing or bad stage as step 1', () => {
    expect(objectiveStage({ kind: 'visit', tileId: 'a' })).toBe(1);
    expect(objectiveStage({ kind: 'visit', tileId: 'a', stage: 0 })).toBe(1);
    expect(objectiveStage({ kind: 'visit', tileId: 'a', stage: Number.NaN })).toBe(1);
    expect(objectiveStage({ kind: 'visit', tileId: 'a', stage: 2.9 })).toBe(2);
  });

  it('counts the steps, one for a quest without stages', () => {
    expect(questStageCount(staged)).toBe(3);
    expect(questStageCount(quest('plain', { objectives: [{ kind: 'visit', tileId: 'a' }] }))).toBe(1);
    expect(questStageCount(quest('empty'))).toBe(1);
  });

  it('is on the lowest step with something left, and the last once all is done', () => {
    expect(currentStage(staged, [])).toBe(1);
    expect(currentStage(staged, [2, 0, 0, 0])).toBe(1);
    expect(currentStage(staged, [2, 1, 1, 0])).toBe(2);
    expect(currentStage(staged, [2, 1, 3, 0])).toBe(3);
    expect(currentStage(staged, [2, 1, 3, 1])).toBe(3);
  });

  it('opens an objective when its step is the current one or an earlier one', () => {
    expect(isObjectiveOpen(staged, [0, 0, 0, 0], 1)).toBe(true);
    expect(isObjectiveOpen(staged, [0, 0, 0, 0], 2)).toBe(false);
    expect(isObjectiveOpen(staged, [2, 1, 0, 0], 2)).toBe(true);
    expect(isObjectiveOpen(staged, [2, 1, 0, 0], 3)).toBe(false);
    expect(isObjectiveOpen(staged, [2, 1, 0, 0], 9)).toBe(false);
  });

  it('points at the first unfinished objective of the current step', () => {
    expect(nextObjectiveIndex(staged, [2, 0, 0, 0])).toBe(1);
    expect(nextObjectiveIndex(staged, [2, 1, 0, 0])).toBe(2);
    expect(nextObjectiveIndex(staged, [2, 1, 3, 1])).toBe(-1);
  });
});

describe('which kills count', () => {
  const kill = (over: Partial<QuestKill> = {}): QuestKill => ({ monsterId: 'goblin', tier: 'trash', zoneId: 'wood', players: 1, hires: 0, ...over });

  it('checks a party rule against the players and hired fighters in the fight', () => {
    expect(partyRuleMet(undefined, kill())).toBe(true);
    expect(partyRuleMet({}, kill({ hires: 4 }))).toBe(true);
    expect(partyRuleMet({ minPlayers: 3 }, kill({ players: 2, hires: 3 }))).toBe(false);
    expect(partyRuleMet({ minPlayers: 3 }, kill({ players: 3 }))).toBe(true);
    expect(partyRuleMet({ noHires: true }, kill({ players: 5, hires: 1 }))).toBe(false);
    expect(partyRuleMet({ minPlayers: 2, noHires: true }, kill({ players: 2 }))).toBe(true);
  });

  it('matches a kill objective on the monster and its party rule', () => {
    expect(killCounts({ kind: 'kill', monsterId: 'goblin', count: 1 }, kill())).toBe(true);
    expect(killCounts({ kind: 'kill', monsterId: 'wolf', count: 1 }, kill())).toBe(false);
    expect(killCounts({ kind: 'kill', monsterId: 'goblin', count: 1, party: { minPlayers: 2 } }, kill())).toBe(false);
  });

  it('matches a hunt on every filter it gives', () => {
    expect(killCounts({ kind: 'hunt', count: 1, monsterIds: ['wolf', 'goblin'] }, kill())).toBe(true);
    expect(killCounts({ kind: 'hunt', count: 1, monsterIds: ['wolf'] }, kill())).toBe(false);
    expect(killCounts({ kind: 'hunt', count: 1, tier: 'elite' }, kill())).toBe(false);
    expect(killCounts({ kind: 'hunt', count: 1, tier: 'elite', zoneId: 'wood' }, kill({ tier: 'elite' }))).toBe(true);
    expect(killCounts({ kind: 'hunt', count: 1, tier: 'elite', zoneId: 'wood' }, kill({ tier: 'elite', zoneId: 'cave' }))).toBe(false);
    expect(killCounts({ kind: 'hunt', count: 1, monsterIds: ['goblin'], zoneId: 'cave' }, kill())).toBe(false);
  });

  it('never matches a zone hunt on a dungeon floor', () => {
    expect(killCounts({ kind: 'hunt', count: 1, zoneId: 'wood' }, kill({ zoneId: undefined }))).toBe(false);
  });

  it('skips a prop unless the hunt names it', () => {
    expect(killCounts({ kind: 'hunt', count: 1, zoneId: 'wood' }, kill({ passive: true }))).toBe(false);
    expect(killCounts({ kind: 'hunt', count: 1, monsterIds: ['goblin'] }, kill({ passive: true }))).toBe(true);
  });

  it('matches nothing for a hunt with no filter', () => {
    expect(killCounts({ kind: 'hunt', count: 1 }, kill())).toBe(false);
    expect(killCounts({ kind: 'hunt', count: 1, monsterIds: [] }, kill())).toBe(false);
  });
});
