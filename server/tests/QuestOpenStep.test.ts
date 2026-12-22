import { describe, it, expect } from 'vitest';
import type { QuestDefinition, QuestObjective } from '@idle-party-rpg/shared';
import { findContentProblems } from '../src/game/ContentValidation.js';
import { QuestSystem } from '../src/game/QuestSystem.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { fakeWorldMeta } from './testGrids.js';

const tour: QuestDefinition = {
  id: 'tour',
  name: 'Look Around',
  description: '',
  scope: 'party_shared',
  objectives: [
    { kind: 'open', screen: 'help' },
    { kind: 'open', screen: 'codex', stage: 2 },
  ],
  rewards: [],
};
const quests = { tour };

function accepted(): QuestSystem {
  const qs = new QuestSystem(() => 'alice');
  qs.accept(tour, { playerLevel: 1, partySize: 1 });
  return qs;
}

describe('open-a-screen steps', () => {
  it('counts the screen the open step asks for', () => {
    const qs = accepted();
    qs.applyOpen('help', quests);
    expect(qs.getProgress('tour')).toMatchObject({ status: 'in_progress', progress: [1, 0] });
  });

  it('ignores another screen and a later step that is not open yet', () => {
    const qs = accepted();
    qs.applyOpen('map', quests);
    qs.applyOpen('codex', quests);
    expect(qs.getProgress('tour')).toMatchObject({ status: 'accepted', progress: [0, 0] });
  });

  it('is ready once every step is done, and reports the change', () => {
    const qs = accepted();
    expect(qs.applyOpen('help', quests)).toEqual(['tour']);
    expect(qs.applyOpen('help', quests)).toEqual([]);
    expect(qs.applyOpen('codex', quests)).toEqual(['tour']);
    expect(qs.getProgress('tour')).toMatchObject({ status: 'ready', progress: [1, 1] });
  });
});

describe('open-a-screen content checks', () => {
  const problems = (objectives: object[]) => findContentProblems({
    monsters: [],
    items: [],
    zones: [{ id: 'wood', displayName: 'Wood', levelRange: [1, 2], encounterTable: [] }],
    encounters: [],
    skills: [],
    dungeons: [],
    quests: [{ id: 'q', name: 'Q', description: '', scope: 'party_shared', objectives: objectives as QuestObjective[], rewards: [] }],
    world: { tiles: [{ id: 'well', mapId: 'main', col: 0, row: 0, type: 'plains', zone: 'wood', name: 'Well' }], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
  } as unknown as ContentSnapshot).filter(p => p.startsWith("Quest 'q'"));

  it('accepts every known screen', () => {
    expect(problems(['help', 'codex', 'quests', 'hero', 'map', 'craft', 'party', 'settings'].map(screen => ({ kind: 'open', screen })))).toEqual([]);
  });

  it('flags an unknown screen', () => {
    const found = problems([{ kind: 'open', screen: 'battle' }]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/screen must be one of help, codex, quests, hero, map, craft, party, settings\./);
  });
});
