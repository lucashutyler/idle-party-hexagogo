import { describe, expect, it } from 'vitest';
import type { AwayLedger, LevelLimit, MainStoryStep, NpcDefinition, QuestDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import {
  levelLimitText,
  nextStoryStep,
  openScreenText,
  pausedLimit,
  pausedLimitText,
  xpRewardLost,
  type NpcRoom,
} from '../src/ui/QuestLogModel';
import { levelLimitHtml, objectiveHtml, objectiveText, rewardsLineHtml } from '../src/ui/QuestText';
import { objectiveShort, trackerLine, type TrackerLookups } from '../src/ui/QuestTrackerModel';
import { recapWarnings } from '../src/ui/RecapModal';
import { xpGaugeLines } from '../src/ui/XpGaugeText';

const LIMIT: LevelLimit = { level: 3, questId: 'leave', questName: 'Progress: Off the Island' };

function text(html: string): string {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el.textContent ?? '';
}

describe('level limit wording', () => {
  it('says what a limit quest holds over the player', () => {
    expect(levelLimitText({ levelCap: 3 }, 1)).toBe('Your XP stops at level 3 until you turn this in.');
    expect(levelLimitText({ levelCap: 3 }, 3)).toBe('Your XP is paused until you turn this in.');
    expect(levelLimitText({ levelCap: 3 }, 4)).toBe('');
    expect(levelLimitText({ levelCap: 3 }, undefined)).toBe('');
    expect(levelLimitText({}, 1)).toBe('');
  });

  it('knows when XP is paused and how to say it', () => {
    expect(pausedLimit({ level: 2, levelLimit: LIMIT })).toBeNull();
    expect(pausedLimit({ level: 3, levelLimit: LIMIT })).toBe(LIMIT);
    expect(pausedLimit({ level: 3 })).toBeNull();
    expect(pausedLimit(null)).toBeNull();
    expect(pausedLimitText(LIMIT)).toEqual({ title: 'XP paused at level 3', fix: 'Turn in "Off the Island" to level up again' });
  });

  it('warns only when another quest would waste its XP', () => {
    const xp = { id: 'errand', rewards: [{ kind: 'xp' as const, amount: 400 }] };
    expect(xpRewardLost(xp, LIMIT)).toBe(true);
    expect(xpRewardLost(xp, null)).toBe(false);
    expect(xpRewardLost({ ...xp, id: 'leave' }, LIMIT)).toBe(false);
    expect(xpRewardLost({ id: 'errand', rewards: [{ kind: 'gold', amount: 5 }] }, LIMIT)).toBe(false);
  });

  it('puts the limit and the lost-XP warning on a card', () => {
    expect(text(levelLimitHtml({ levelCap: 3 }, 2))).toBe('Your XP stops at level 3 until you turn this in.');
    expect(levelLimitHtml({ levelCap: 3 }, 9)).toBe('');
    const quest = { id: 'errand', rewards: [{ kind: 'xp' as const, amount: 400 }] };
    expect(text(rewardsLineHtml(quest, undefined, () => undefined))).toBe('Rewards: 400 XP');
    expect(text(rewardsLineHtml(quest, undefined, () => undefined, LIMIT))).toBe('Rewards: 400 XP XP is paused: the XP would be lost.');
    expect(text(rewardsLineHtml({ ...quest, id: 'leave' }, undefined, () => undefined, LIMIT))).toBe('Rewards: 400 XP');
  });

  it('replaces the XP gauge lines while paused', () => {
    const char = { level: 3, xp: 0, xpForNextLevel: 80_000 };
    expect(xpGaugeLines({ basis: 'steady', perHour: 9000 }, char, false, LIMIT))
      .toEqual({ rate: 'XP paused at level 3', level: 'Turn in "Off the Island" to level up again' });
    expect(xpGaugeLines({ basis: 'steady', perHour: 9000 }, char, false).rate).toBe('9k XP/hr');
  });

  it('leads the recap warnings with the pause', () => {
    const ledger = {
      id: 'r1', since: 0, until: 1, battles: 10, wins: 10, losses: 0, retreats: 0, skips: 0, xp: 0, gold: 0,
      levelFrom: 3, levelTo: 3, xpFracFrom: 0, xpFracTo: 0, items: {}, notableItems: [], itemsLost: 2, kills: 0,
      masteryUps: [], dungeons: [], retreatLog: [], moments: [],
    } as AwayLedger;
    const warnings = recapWarnings(ledger, () => '', 0, LIMIT);
    expect(warnings[0]).toEqual({
      kind: 'xp_paused', action: 'quests', text: 'XP paused at level 3. Turn in "Off the Island" to level up again.',
    });
    expect(warnings).toHaveLength(2);
    expect(recapWarnings(ledger).map(w => w.kind)).toEqual(['items_lost']);
  });
});

describe('open-a-screen wording', () => {
  it('names the screen, and where to find the ones that are tucked away', () => {
    expect(openScreenText('help')).toBe('Open Help');
    expect(openScreenText('help', true)).toBe('Open Help (in Settings: tap your portrait)');
    expect(openScreenText('codex', true)).toBe('Open the Codex (in Settings: tap your portrait)');
    expect(openScreenText('map', true)).toBe('Open the Map');
    expect(openScreenText('settings', true)).toBe('Open Settings (tap your portrait)');
  });

  it('reads as a quest objective, done or not', () => {
    expect(objectiveText({ kind: 'open', screen: 'help' }, 0, undefined)).toBe('Open Help (in Settings: tap your portrait)');
    expect(objectiveText({ kind: 'open', screen: 'help' }, 1, undefined)).toBe('Open Help — done');
    expect(objectiveHtml({ kind: 'open', screen: 'quests' }, 0, undefined, new Set())).toBe('Open the Quest Log');
    expect(objectiveShort({ kind: 'open', screen: 'codex' }, 0, { questResolutions: undefined })).toEqual({ detail: 'Open the Codex' });
  });
});

describe('nextStoryStep with a level limit', () => {
  const rooms: Record<string, NpcRoom[]> = { home: [{ id: 'room-home', mapId: 'overworld', name: 'Home', zoneName: 'Vale' }] };
  const steps: MainStoryStep[] = [
    { questId: 'near', name: 'near', status: 'available', giverNpcIds: ['home'] },
    { questId: 'limit', name: 'limit', status: 'available', giverNpcIds: ['away'], levelCap: 3, liftsLimit: true },
  ];

  it('prefers the step that lifts the limit over one on this map', () => {
    expect(nextStoryStep({ steps, mainQuestIds: [] }, id => rooms[id] ?? [], 'overworld')?.questId).toBe('limit');
  });

  it('falls back to the usual order when that step is level-locked', () => {
    const locked = [steps[0], { ...steps[1], status: 'needs_level' as const }];
    expect(nextStoryStep({ steps: locked, mainQuestIds: [] }, id => rooms[id] ?? [], 'overworld')?.questId).toBe('near');
  });
});

describe('tracker while XP is paused', () => {
  const ORLA: NpcDefinition = { id: 'orla', name: 'Orla', emoji: '🧭', greeting: '', questIds: ['leave', 'first'] };
  const ROOMS: Record<string, NpcRoom[]> = { orla: [{ id: 'r-camp', mapId: 'overworld', name: 'Camp', zoneName: 'Vale' }] };
  const lookups: TrackerLookups = {
    getAllNpcs: () => [ORLA],
    getNpc: id => (id === 'orla' ? ORLA : undefined),
    getRoomsWithNpc: id => ROOMS[id] ?? [],
    getTileByGuid: () => undefined,
    getMaps: () => [{ id: 'overworld', name: 'Overworld', startTile: { col: 0, row: 0 } }],
  };
  const quest = (id: string, name: string, over: Partial<QuestDefinition> = {}): QuestDefinition =>
    ({ id, name, description: '', scope: 'party_shared', objectives: [{ kind: 'kill', monsterId: 'm-rat', count: 5 }], rewards: [], ...over });
  const state = (parts: object, level = 3): ServerStateMessage => ({
    currentMapId: 'overworld',
    unlocked: ['r-camp'],
    questResolutions: { monsters: { 'm-rat': 'Rat' }, items: {}, tiles: {} },
    character: { level, levelLimit: LIMIT },
    ...parts,
  } as unknown as ServerStateMessage);
  const other = { questId: 'm1', name: 'Progress: Other', status: 'active' as const };
  const otherActive = {
    activeQuests: [{ questId: 'm1', status: 'ready' as const, progress: [5], acceptedAt: '2026-01-01T00:00:00.000Z' }],
    questDefinitions: { m1: quest('m1', 'Progress: Other') },
  };

  it('points at the giver of the quest that lifts the limit, ahead of a ready main quest', () => {
    const s = state({
      ...otherActive,
      questGuide: { steps: [other, { questId: 'leave', name: LIMIT.questName, status: 'available', giverNpcIds: ['orla'], levelCap: 3, liftsLimit: true }], mainQuestIds: ['m1'] },
    });
    expect(trackerLine(s, lookups)).toEqual({ kind: 'paused', title: 'Off the Island', detail: 'Talk to Orla', action: { type: 'room', roomId: 'r-camp' } });
  });

  it('shows the limit quest once it is taken, and its turn-in when ready', () => {
    const taken = (status: 'in_progress' | 'ready', progress: number[]) => state({
      activeQuests: [{ questId: 'leave', status, progress, acceptedAt: '2026-01-01T00:00:00.000Z' }],
      questDefinitions: { leave: quest('leave', LIMIT.questName) },
      questGuide: { steps: [{ questId: 'leave', name: LIMIT.questName, status: 'active', levelCap: 3, liftsLimit: true }], mainQuestIds: ['leave'] },
    });
    expect(trackerLine(taken('in_progress', [2]), lookups)).toEqual({ kind: 'paused', title: 'Off the Island', detail: 'Rat', count: '2/5', action: { type: 'log' } });
    expect(trackerLine(taken('ready', [5]), lookups)).toMatchObject({ kind: 'paused', title: 'Off the Island', detail: 'Turn in to Orla' });
  });

  it('leads through a quest the limit quest waits on', () => {
    const s = state({
      ...otherActive,
      questGuide: { steps: [other, { questId: 'first', name: 'Progress: First Things', status: 'available', giverNpcIds: ['orla'], liftsLimit: true }], mainQuestIds: ['m1'] },
    });
    expect(trackerLine(s, lookups)).toMatchObject({ kind: 'paused', title: 'First Things', detail: 'Talk to Orla' });
  });

  it('still says XP is paused when the guide has no step for it', () => {
    expect(trackerLine(state({}), lookups)).toEqual({ kind: 'paused', title: 'Off the Island', detail: 'XP paused at level 3', action: { type: 'log' } });
  });

  it('is an ordinary main line below the limit', () => {
    const s = state({
      questGuide: { steps: [{ questId: 'leave', name: LIMIT.questName, status: 'available', giverNpcIds: ['orla'], levelCap: 3, liftsLimit: true }], mainQuestIds: [] },
    }, 2);
    expect(trackerLine(s, lookups)).toMatchObject({ kind: 'main', title: 'Off the Island', detail: 'Talk to Orla' });
  });
});
