import { describe, it, expect } from 'vitest';
import { addXp, createCharacter, xpForNextLevel } from '../src/systems/CharacterStats';
import { SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES } from '../src/systems/SkillTypes';
import {
  getObjectiveTarget,
  isQuestScreen,
  levelCapBinds,
  pendingLevelLimit,
  questScreensWanted,
  QUEST_SCREENS,
  xpPaused,
  type QuestDefinition,
  type QuestProgressEntry,
} from '../src/systems/QuestTypes';

function quest(id: string, extra: Partial<QuestDefinition> = {}): QuestDefinition {
  return { id, name: `Progress: ${id}`, description: '', scope: 'party_shared', objectives: [], rewards: [], ...extra };
}

function knight(level = 1) {
  const char = createCharacter('Knight', { skills: SEED_SKILLS, slotSchedules: SEED_SKILL_SLOT_SCHEDULES });
  char.level = level;
  return char;
}

describe('addXp with a level limit', () => {
  it('stops at the limit and drops what is left over', () => {
    const char = knight();
    const toThree = xpForNextLevel(1) + xpForNextLevel(2);
    expect(addXp(char, toThree + 5000, 3)).toEqual({ leveledUp: true, levelsGained: 2, gained: toThree });
    expect(char.level).toBe(3);
    expect(char.xp).toBe(0);
  });

  it('gains nothing at the limit', () => {
    const char = knight(3);
    expect(addXp(char, 9000, 3)).toEqual({ leveledUp: false, levelsGained: 0, gained: 0 });
    expect(char.xp).toBe(0);
    expect(char.level).toBe(3);
  });

  it('keeps everything below the limit', () => {
    const char = knight();
    expect(addXp(char, 1000, 3)).toEqual({ leveledUp: false, levelsGained: 0, gained: 1000 });
    expect(char.xp).toBe(1000);
  });

  it('reports the whole amount when there is no limit', () => {
    const char = knight();
    const amount = xpForNextLevel(1) + 500;
    expect(addXp(char, amount)).toEqual({ leveledUp: true, levelsGained: 1, gained: amount });
    expect(char.xp).toBe(500);
  });
});

describe('pendingLevelLimit', () => {
  const quests = [quest('town', { levelCap: 10 }), quest('island', { levelCap: 3 }), quest('plain')];

  it('picks the lowest limit the player has not lifted', () => {
    expect(pendingLevelLimit(quests, new Set(), 1)).toEqual({ level: 3, questId: 'island', questName: 'Progress: island' });
    expect(pendingLevelLimit(quests, new Set(['island']), 3)).toEqual({ level: 10, questId: 'town', questName: 'Progress: town' });
    expect(pendingLevelLimit(quests, new Set(['island', 'town']), 3)).toBeNull();
  });

  it('skips a limit the player is already past', () => {
    expect(pendingLevelLimit(quests, new Set(), 4)?.questId).toBe('town');
    expect(pendingLevelLimit(quests, new Set(), 11)).toBeNull();
    expect(pendingLevelLimit(quests, new Set(), 10)?.questId).toBe('town');
  });

  it('breaks a tie by quest id', () => {
    expect(pendingLevelLimit([quest('b', { levelCap: 5 }), quest('a', { levelCap: 5 })], new Set(), 1)?.questId).toBe('a');
  });

  it('ignores a limit on a repeatable quest', () => {
    expect(levelCapBinds({ levelCap: 5, repeat: 'weekly' }, 1)).toBe(false);
    expect(levelCapBinds({ levelCap: 5 }, 5)).toBe(true);
    expect(levelCapBinds({ levelCap: 5 }, 6)).toBe(false);
    expect(levelCapBinds({}, 1)).toBe(false);
  });
});

describe('xpPaused', () => {
  it('is true only at or above the limit', () => {
    expect(xpPaused({ level: 3 }, 2)).toBe(false);
    expect(xpPaused({ level: 3 }, 3)).toBe(true);
    expect(xpPaused(null, 3)).toBe(false);
    expect(xpPaused(undefined, 3)).toBe(false);
  });
});

describe('open-a-screen objectives', () => {
  const def = quest('tour', {
    objectives: [
      { kind: 'open', screen: 'help' },
      { kind: 'open', screen: 'codex', stage: 2 },
      { kind: 'kill', monsterId: 'rat', count: 3, stage: 2 },
    ],
  });
  const entry = (progress: number[]): QuestProgressEntry =>
    ({ questId: 'tour', status: 'active', progress, acceptedAt: '2026-01-01T00:00:00.000Z' });

  it('has a target of 1', () => {
    expect(getObjectiveTarget({ kind: 'open', screen: 'help' })).toBe(1);
  });

  it('wants only the screens of open steps that are not done', () => {
    expect([...questScreensWanted([entry([0, 0, 0])], { tour: def })]).toEqual(['help']);
    expect([...questScreensWanted([entry([1, 0, 0])], { tour: def })]).toEqual(['codex']);
    expect([...questScreensWanted([entry([1, 1, 0])], { tour: def })]).toEqual([]);
    expect([...questScreensWanted([entry([0, 0, 0])], {})]).toEqual([]);
  });

  it('knows its screens', () => {
    expect(QUEST_SCREENS).toEqual(['help', 'codex', 'quests', 'hero', 'map', 'craft', 'party', 'settings']);
    expect(isQuestScreen('codex')).toBe(true);
    expect(isQuestScreen('battle')).toBe(false);
    expect(isQuestScreen(3)).toBe(false);
  });
});
