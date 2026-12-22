import { describe, it, expect, beforeEach } from 'vitest';
import { QuestSystem } from '../src/game/QuestSystem.js';
import type { QuestDefinition, QuestKill, QuestProgressEntry } from '@idle-party-rpg/shared';

function kill(monsterId: string, over: Partial<QuestKill> = {}): QuestKill {
  return { monsterId, tier: 'trash', zoneId: 'darkwood', players: 1, hires: 0, ...over };
}

const killGoblinsParty: QuestDefinition = {
  id: 'kill_goblins',
  name: 'Kill Goblins',
  description: 'Kill 3 goblins.',
  scope: 'party_shared',
  objectives: [{ kind: 'kill', monsterId: 'goblin', count: 3 }],
  rewards: [{ kind: 'xp', amount: 50 }],
};

const killWolfSolo: QuestDefinition = {
  id: 'kill_wolf',
  name: 'Slay the Wolf',
  description: 'Solo a wolf.',
  scope: 'solo',
  objectives: [{ kind: 'kill', monsterId: 'wolf', count: 1 }],
  rewards: [{ kind: 'gold', amount: 25 }],
};

const collectPelts: QuestDefinition = {
  id: 'collect_pelts',
  name: 'Pelt Collector',
  description: 'Bring 5 pelts.',
  scope: 'party_shared',
  objectives: [{ kind: 'collect', itemId: 'mangy_pelt', count: 5 }],
  rewards: [{ kind: 'gold', amount: 100 }],
};

const visitWell: QuestDefinition = {
  id: 'visit_well',
  name: 'Find the Well',
  description: 'Travel to the Old Well.',
  scope: 'party_shared',
  objectives: [{ kind: 'visit', tileId: 'tile-well-id' }],
  rewards: [{ kind: 'xp', amount: 20 }],
};

const advancedQuest: QuestDefinition = {
  id: 'advanced',
  name: 'Advanced',
  description: 'Requires kill_goblins.',
  scope: 'party_shared',
  objectives: [{ kind: 'kill', monsterId: 'wolf', count: 1 }],
  rewards: [{ kind: 'xp', amount: 100 }],
  prerequisiteQuestIds: ['kill_goblins'],
  requiredLevel: 5,
};

const weeklyQuest: QuestDefinition = {
  id: 'weekly',
  name: 'Weekly',
  description: 'Once per week.',
  scope: 'party_shared',
  objectives: [{ kind: 'visit', tileId: 'tile-anywhere' }],
  rewards: [{ kind: 'xp', amount: 200 }],
  repeat: 'weekly',
};

const allQuests: Record<string, QuestDefinition> = {
  kill_goblins: killGoblinsParty,
  kill_wolf: killWolfSolo,
  collect_pelts: collectPelts,
  visit_well: visitWell,
  advanced: advancedQuest,
  weekly: weeklyQuest,
};

describe('QuestSystem', () => {
  let qs: QuestSystem;

  beforeEach(() => {
    qs = new QuestSystem(() => 'alice');
  });

  describe('accept', () => {
    it('accepts a quest with no requirements', () => {
      expect(qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 })).toBeNull();
      expect(qs.hasAccepted('kill_goblins')).toBe(true);
      const entry = qs.getProgress('kill_goblins')!;
      expect(entry.status).toBe('accepted');
      expect(entry.progress).toEqual([0]);
    });

    it('rejects duplicate accept', () => {
      qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      expect(qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 })).toMatch(/already/i);
    });

    it('blocks solo quest while in a multi-person party', () => {
      expect(qs.accept(killWolfSolo, { playerLevel: 1, partySize: 3 })).toMatch(/solo/i);
      expect(qs.hasAccepted('kill_wolf')).toBe(false);
    });

    it('allows solo quest in a solo party', () => {
      expect(qs.accept(killWolfSolo, { playerLevel: 1, partySize: 1 })).toBeNull();
    });

    it('blocks accept under required level', () => {
      expect(qs.accept(advancedQuest, { playerLevel: 1, partySize: 1 })).toMatch(/level/i);
    });

    it('blocks accept with missing prerequisite', () => {
      expect(qs.accept(advancedQuest, { playerLevel: 10, partySize: 1 })).toMatch(/prerequisite/i);
    });

    it('allows accept when prerequisite completed', () => {
      qs.accept(killGoblinsParty, { playerLevel: 10, partySize: 1 });
      qs.applyKill(kill('goblin'), allQuests);
      qs.applyKill(kill('goblin'), allQuests);
      qs.applyKill(kill('goblin'), allQuests);
      qs.turnIn('kill_goblins', allQuests, () => true, () => 0);
      expect(qs.accept(advancedQuest, { playerLevel: 10, partySize: 1 })).toBeNull();
    });
  });

  describe('progress transitions (kill)', () => {
    beforeEach(() => qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 }));

    it('accepted → in_progress on first kill', () => {
      qs.applyKill(kill('goblin'), allQuests);
      expect(qs.getProgress('kill_goblins')!.status).toBe('in_progress');
      expect(qs.getProgress('kill_goblins')!.progress).toEqual([1]);
    });

    it('in_progress → ready when all objectives hit target', () => {
      qs.applyKill(kill('goblin'), allQuests);
      qs.applyKill(kill('goblin'), allQuests);
      qs.applyKill(kill('goblin'), allQuests);
      expect(qs.getProgress('kill_goblins')!.status).toBe('ready');
    });

    it('does not over-count past target', () => {
      for (let i = 0; i < 10; i++) qs.applyKill(kill('goblin'), allQuests);
      expect(qs.getProgress('kill_goblins')!.progress).toEqual([3]);
    });

    it('ignores non-matching monsters', () => {
      qs.applyKill(kill('wolf'), allQuests);
      expect(qs.getProgress('kill_goblins')!.status).toBe('accepted');
      expect(qs.getProgress('kill_goblins')!.progress).toEqual([0]);
    });
  });

  describe('progress transitions (visit)', () => {
    beforeEach(() => qs.accept(visitWell, { playerLevel: 1, partySize: 1 }));

    it('marks visit as ready immediately on matching tile', () => {
      qs.applyVisit('tile-well-id', allQuests);
      expect(qs.getProgress('visit_well')!.status).toBe('ready');
      expect(qs.getProgress('visit_well')!.progress).toEqual([1]);
    });

    it('ignores wrong tile id', () => {
      qs.applyVisit('tile-other', allQuests);
      expect(qs.getProgress('visit_well')!.status).toBe('accepted');
    });
  });

  describe('progress transitions (collect)', () => {
    beforeEach(() => qs.accept(collectPelts, { playerLevel: 1, partySize: 1 }));

    it('recompute reflects current ownership; status updates accordingly', () => {
      qs.recomputeCollect(allQuests, () => 2);
      expect(qs.getProgress('collect_pelts')!.progress).toEqual([2]);
      expect(qs.getProgress('collect_pelts')!.status).toBe('in_progress');

      qs.recomputeCollect(allQuests, () => 5);
      expect(qs.getProgress('collect_pelts')!.status).toBe('ready');

      // Drop below threshold — back to in_progress
      qs.recomputeCollect(allQuests, () => 3);
      expect(qs.getProgress('collect_pelts')!.status).toBe('in_progress');
    });

    it('caps progress at target', () => {
      qs.recomputeCollect(allQuests, () => 99);
      expect(qs.getProgress('collect_pelts')!.progress).toEqual([5]);
    });
  });

  describe('turnIn', () => {
    it('rejects when objectives incomplete', () => {
      qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      const result = qs.turnIn('kill_goblins', allQuests, () => true, () => 0);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/incomplete/i);
    });

    it('grants rewards on success', () => {
      qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      qs.applyKill(kill('goblin'), allQuests);
      qs.applyKill(kill('goblin'), allQuests);
      qs.applyKill(kill('goblin'), allQuests);
      const result = qs.turnIn('kill_goblins', allQuests, () => true, () => 0);
      expect(result.success).toBe(true);
      expect(result.rewards).toEqual([{ kind: 'xp', amount: 50 }]);
      expect(qs.hasAccepted('kill_goblins')).toBe(false);
      expect(qs.getCompletedQuestIds().has('kill_goblins')).toBe(true);
    });

    it('consumes collect items on turn-in', () => {
      qs.accept(collectPelts, { playerLevel: 1, partySize: 1 });
      let inv = 5;
      const consume = (_id: string, count: number) => { inv -= count; return true; };
      const getInv = () => inv;

      qs.recomputeCollect(allQuests, getInv);
      const result = qs.turnIn('collect_pelts', allQuests, consume, getInv);
      expect(result.success).toBe(true);
      expect(inv).toBe(0);
    });

    it('blocks repeat once-quests after completion', () => {
      qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      for (let i = 0; i < 3; i++) qs.applyKill(kill('goblin'), allQuests);
      qs.turnIn('kill_goblins', allQuests, () => true, () => 0);
      expect(qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 })).toMatch(/already completed/i);
    });

    it('blocks weekly within 7 days, then allows again', () => {
      // First completion
      qs.accept(weeklyQuest, { playerLevel: 1, partySize: 1 });
      qs.applyVisit('tile-anywhere', allQuests);
      qs.turnIn('weekly', allQuests, () => true, () => 0);

      // Re-accept blocked
      expect(qs.accept(weeklyQuest, { playerLevel: 1, partySize: 1 })).toMatch(/next week/i);

      // Manually rewind weekly completion timestamp by > 7 days
      const data = qs.toSaveData();
      data.weeklyCompletions.weekly = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      qs.loadFromSaveData(data);

      expect(qs.accept(weeklyQuest, { playerLevel: 1, partySize: 1 })).toBeNull();
    });
  });

  describe('persistence', () => {
    it('roundtrips active + completed + weeklyCompletions', () => {
      qs.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      qs.applyKill(kill('goblin'), allQuests);

      const data = qs.toSaveData();
      const restored = new QuestSystem(() => 'alice');
      restored.loadFromSaveData(data);

      const entry = restored.getProgress('kill_goblins')!;
      expect(entry.progress).toEqual([1]);
      expect(entry.status).toBe('in_progress');
    });
  });

  describe('visit credit on accept', () => {
    const visitAndKill: QuestDefinition = {
      ...visitWell,
      id: 'visit_and_kill',
      objectives: [
        { kind: 'kill', monsterId: 'goblin', count: 2 },
        { kind: 'visit', tileId: 'tile-well-id' },
        { kind: 'visit', tileId: 'tile-elsewhere' },
      ],
    };

    it('counts a visit to the room the party stands in, so the quest is ready at once', () => {
      const events: string[] = [];
      const local = new QuestSystem(() => 'bob', (e) => events.push(`${e.type}:${e.questId}`));
      expect(local.accept(visitWell, { playerLevel: 1, partySize: 1, currentTileId: 'tile-well-id' })).toBeNull();

      expect(local.getProgress('visit_well')).toMatchObject({ status: 'ready', progress: [1] });
      expect(events).toEqual(['accepted:visit_well', 'ready:visit_well']);
      expect(local.turnIn('visit_well', allQuests, () => true, () => 0).success).toBe(true);
    });

    it('stays accepted when the party stands somewhere else, or nowhere known', () => {
      const events: string[] = [];
      const local = new QuestSystem(() => 'bob', (e) => events.push(e.type));
      local.accept(visitWell, { playerLevel: 1, partySize: 1, currentTileId: 'tile-other' });
      expect(local.getProgress('visit_well')).toMatchObject({ status: 'accepted', progress: [0] });
      expect(events).toEqual(['accepted']);

      qs.accept(visitWell, { playerLevel: 1, partySize: 1 });
      expect(qs.getProgress('visit_well')).toMatchObject({ status: 'accepted', progress: [0] });
    });

    it('credits only the matching visit of a quest with several objectives', () => {
      qs.accept(visitAndKill, { playerLevel: 1, partySize: 1, currentTileId: 'tile-well-id' });
      expect(qs.getProgress('visit_and_kill')).toMatchObject({ status: 'in_progress', progress: [0, 1, 0] });
    });
  });

  describe('staged quests', () => {
    const staged: QuestDefinition = {
      id: 'staged',
      name: 'The Long Road',
      description: 'Three steps.',
      scope: 'party_shared',
      objectives: [
        { kind: 'kill', monsterId: 'goblin', count: 2 },
        { kind: 'visit', tileId: 'tile-well-id', stage: 2 },
        { kind: 'kill', monsterId: 'wolf', count: 1, stage: 3 },
      ],
      rewards: [{ kind: 'xp', amount: 500 }],
    };
    const quests = { staged };
    const accepted = (events: string[] = [], room?: () => string | undefined): QuestSystem => {
      const local = new QuestSystem(() => 'bob', e => events.push(e.type), room);
      local.accept(staged, { playerLevel: 1, partySize: 1 });
      return local;
    };

    it('counts nothing for a later step until the earlier ones are done', () => {
      const local = accepted();
      local.applyKill(kill('wolf'), quests);
      local.applyVisit('tile-well-id', quests);
      expect(local.getProgress('staged')).toMatchObject({ status: 'accepted', progress: [0, 0, 0] });
    });

    it('opens each step in turn and is ready after the last', () => {
      const events: string[] = [];
      const local = accepted(events);
      local.applyKill(kill('goblin'), quests);
      local.applyKill(kill('goblin'), quests);
      expect(events.filter(e => e === 'stage')).toHaveLength(1);

      local.applyKill(kill('wolf'), quests);
      expect(local.getProgress('staged')!.progress).toEqual([2, 0, 0]);
      local.applyVisit('tile-well-id', quests);
      local.applyKill(kill('wolf'), quests);

      expect(local.getProgress('staged')).toMatchObject({ status: 'ready', progress: [2, 1, 1] });
      expect(events.filter(e => e === 'stage')).toHaveLength(2);
      expect(events.filter(e => e === 'ready')).toHaveLength(1);
    });

    it('counts the room the party stands in the moment its step opens', () => {
      const local = accepted([], () => 'tile-well-id');
      expect(local.getProgress('staged')!.progress).toEqual([0, 0, 0]);
      local.applyKill(kill('goblin'), quests);
      local.applyKill(kill('goblin'), quests);
      expect(local.getProgress('staged')!.progress).toEqual([2, 1, 0]);
    });

    it('holds a later collect step at 0 until it opens, then follows the bags', () => {
      const fetch: QuestDefinition = {
        ...staged,
        objectives: [
          { kind: 'kill', monsterId: 'goblin', count: 1 },
          { kind: 'collect', itemId: 'mangy_pelt', count: 2, stage: 2 },
        ],
      };
      const local = new QuestSystem(() => 'bob');
      local.accept(fetch, { playerLevel: 1, partySize: 1 });
      local.recomputeCollect({ staged: fetch }, () => 5);
      expect(local.getProgress('staged')!.progress).toEqual([0, 0]);

      local.applyKill(kill('goblin'), { staged: fetch });
      local.recomputeCollect({ staged: fetch }, () => 5);
      expect(local.getProgress('staged')).toMatchObject({ status: 'ready', progress: [1, 2] });
    });

    it('passes a collect step by itself once the items are carried, with no one asking for state', () => {
      const carry: QuestDefinition = {
        ...staged,
        objectives: [
          { kind: 'kill', monsterId: 'goblin', count: 1 },
          { kind: 'collect', itemId: 'mangy_pelt', count: 2, stage: 2 },
          { kind: 'kill', monsterId: 'wolf', count: 1, stage: 3 },
        ],
      };
      const bags = { mangy_pelt: 1 };
      const events: string[] = [];
      const local = new QuestSystem(() => 'bob', e => events.push(e.type), undefined, () => bags.mangy_pelt);
      local.accept(carry, { playerLevel: 1, partySize: 1 });

      local.applyKill(kill('goblin'), { staged: carry });
      local.applyKill(kill('wolf'), { staged: carry });
      expect(local.getProgress('staged')!.progress).toEqual([1, 1, 0]);

      bags.mangy_pelt = 2;
      local.applyKill(kill('wolf'), { staged: carry });
      expect(local.getProgress('staged')).toMatchObject({ status: 'ready', progress: [1, 2, 1] });
      expect(events.filter(e => e === 'stage')).toHaveLength(1);
      expect(events.filter(e => e === 'ready')).toHaveLength(1);
    });

    it('skips straight past a collect step whose items are already carried', () => {
      const carry: QuestDefinition = {
        ...staged,
        objectives: [
          { kind: 'kill', monsterId: 'goblin', count: 1 },
          { kind: 'collect', itemId: 'mangy_pelt', count: 2, stage: 2 },
          { kind: 'kill', monsterId: 'wolf', count: 1, stage: 3 },
        ],
      };
      const events: string[] = [];
      const local = new QuestSystem(() => 'bob', e => events.push(e.type), undefined, () => 2);
      local.accept(carry, { playerLevel: 1, partySize: 1 });

      local.applyKill(kill('goblin'), { staged: carry });
      expect(local.getProgress('staged')!.progress).toEqual([1, 2, 0]);
      expect(events.filter(e => e === 'stage')).toHaveLength(1);

      local.applyKill(kill('wolf'), { staged: carry });
      expect(local.getProgress('staged')!.status).toBe('ready');
    });
  });

  describe('hunt objectives', () => {
    const hunt = (objective: Partial<Extract<QuestDefinition['objectives'][number], { kind: 'hunt' }>>): Record<string, QuestDefinition> => ({
      hunt: { ...killGoblinsParty, id: 'hunt', objectives: [{ kind: 'hunt', count: 10, ...objective }] },
    });
    const progressAfter = (quests: Record<string, QuestDefinition>, kills: QuestKill[]): number => {
      const local = new QuestSystem(() => 'bob');
      local.accept(quests.hunt, { playerLevel: 1, partySize: 1 });
      for (const k of kills) local.applyKill(k, quests);
      return local.getProgress('hunt')!.progress[0];
    };

    it('counts any of the monsters it names', () => {
      const quests = hunt({ monsterIds: ['goblin', 'wolf'] });
      expect(progressAfter(quests, [kill('goblin'), kill('wolf'), kill('rat')])).toBe(2);
    });

    it('counts by tier', () => {
      const quests = hunt({ tier: 'elite' });
      expect(progressAfter(quests, [kill('goblin'), kill('ogre', { tier: 'elite' }), kill('lich', { tier: 'boss' })])).toBe(1);
    });

    it('counts by zone, and never on a dungeon floor', () => {
      const quests = hunt({ zoneId: 'darkwood' });
      expect(progressAfter(quests, [kill('goblin'), kill('goblin', { zoneId: 'caves' }), kill('goblin', { zoneId: undefined })])).toBe(1);
    });

    it('needs every filter given to pass', () => {
      const quests = hunt({ tier: 'elite', zoneId: 'darkwood' });
      expect(progressAfter(quests, [
        kill('ogre', { tier: 'elite' }),
        kill('ogre', { tier: 'elite', zoneId: 'caves' }),
        kill('goblin'),
      ])).toBe(1);
    });

    it('skips props unless they are named', () => {
      const prop = kill('crate', { passive: true });
      expect(progressAfter(hunt({ zoneId: 'darkwood' }), [prop])).toBe(0);
      expect(progressAfter(hunt({ monsterIds: ['crate'] }), [prop])).toBe(1);
    });

    it('counts nothing without a filter', () => {
      expect(progressAfter(hunt({}), [kill('goblin')])).toBe(0);
    });
  });

  describe('party rules', () => {
    const ruled: QuestDefinition = {
      ...killGoblinsParty,
      id: 'ruled',
      objectives: [
        { kind: 'kill', monsterId: 'goblin', count: 9, party: { minPlayers: 3 } },
        { kind: 'hunt', tier: 'trash', count: 9, party: { noHires: true } },
      ],
    };
    const quests = { ruled };

    it('counts a kill only with enough players, hired fighters not among them', () => {
      qs.accept(ruled, { playerLevel: 1, partySize: 1 });
      qs.applyKill(kill('goblin', { players: 2, hires: 3 }), quests);
      expect(qs.getProgress('ruled')!.progress).toEqual([0, 0]);
      qs.applyKill(kill('goblin', { players: 3, hires: 1 }), quests);
      expect(qs.getProgress('ruled')!.progress).toEqual([1, 0]);
    });

    it('counts a no-hires kill only when no hired fighter is in the fight', () => {
      qs.accept(ruled, { playerLevel: 1, partySize: 1 });
      qs.applyKill(kill('wolf', { hires: 1 }), quests);
      qs.applyKill(kill('wolf'), quests);
      expect(qs.getProgress('ruled')!.progress).toEqual([0, 1]);
    });
  });

  describe('clear objectives', () => {
    const clear: QuestDefinition = {
      ...killGoblinsParty,
      id: 'clear',
      objectives: [{ kind: 'clear', dungeonId: 'crypt', count: 2 }],
    };

    it('counts finished runs of its dungeon only', () => {
      qs.accept(clear, { playerLevel: 1, partySize: 1 });
      qs.applyClear('mine', { clear });
      expect(qs.getProgress('clear')!.progress).toEqual([0]);
      qs.applyClear('crypt', { clear });
      qs.applyClear('crypt', { clear });
      expect(qs.getProgress('clear')).toMatchObject({ status: 'ready', progress: [2] });
    });
  });

  describe('abandon', () => {
    it('drops the quest and its progress, and it can be taken again', () => {
      const events: string[] = [];
      const local = new QuestSystem(() => 'bob', e => events.push(e.type));
      local.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      local.applyKill(kill('goblin'), allQuests);
      const revision = local.getRevision();

      expect(local.abandon('kill_goblins')).toBe(true);
      expect(local.hasAccepted('kill_goblins')).toBe(false);
      expect(local.getCompletedQuestIds().has('kill_goblins')).toBe(false);
      expect(local.getRevision()).toBeGreaterThan(revision);
      expect(events).toContain('abandoned');

      expect(local.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 })).toBeNull();
      expect(local.getProgress('kill_goblins')!.progress).toEqual([0]);
    });

    it('refuses a quest that is not active', () => {
      expect(qs.abandon('kill_goblins')).toBe(false);
    });
  });

  describe('progress reconcile', () => {
    const killFive: QuestDefinition = { ...killGoblinsParty, objectives: [{ kind: 'kill', monsterId: 'goblin', count: 5 }] };

    function holding(progress: number[], status: QuestProgressEntry['status'] = 'in_progress'): QuestSystem {
      const local = new QuestSystem(() => 'alice');
      local.loadFromSaveData({
        active: [{ questId: 'kill_goblins', status, progress, acceptedAt: '2026-01-01T00:00:00.000Z' }],
        completed: [{ questId: 'visit_well', completedAt: '2026-01-01T00:00:00.000Z' }],
        weeklyCompletions: {},
      });
      return local;
    }

    it('makes a holder ready when content lowers a count below their progress', () => {
      const local = holding([4]);
      local.recomputeCollect(allQuests, () => 0);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'ready', progress: [3] });
      expect(local.turnIn('kill_goblins', allQuests, () => true, () => 0).success).toBe(true);
    });

    it('does the same while loading a save, given the catalog', () => {
      const local = new QuestSystem(() => 'alice');
      local.loadFromSaveData({
        active: [{ questId: 'kill_goblins', status: 'in_progress', progress: [4], acceptedAt: '2026-01-01T00:00:00.000Z' }],
        completed: [],
        weeklyCompletions: {},
      }, allQuests);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'ready', progress: [3] });
    });

    it('moves a ready holder back when content raises the count', () => {
      const local = holding([3], 'ready');
      local.recomputeCollect({ ...allQuests, kill_goblins: killFive }, () => 0);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'in_progress', progress: [3] });
      local.applyKill(kill('goblin'), { ...allQuests, kill_goblins: killFive });
      expect(local.getProgress('kill_goblins')!.progress).toEqual([4]);
    });

    it('pads an added objective with 0, which keeps the quest from being ready', () => {
      const local = holding([3], 'ready');
      const added: QuestDefinition = { ...killGoblinsParty, objectives: [...killGoblinsParty.objectives, { kind: 'visit', tileId: 'tile-well-id' }] };
      const quests = { ...allQuests, kill_goblins: added };
      local.recomputeCollect(quests, () => 0);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'in_progress', progress: [3, 0] });

      local.applyVisit('tile-well-id', quests);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'ready', progress: [3, 1] });
    });

    it('drops the progress of a removed objective', () => {
      const local = holding([2, 1]);
      local.recomputeCollect(allQuests, () => 0);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'in_progress', progress: [2] });
    });

    it('fixes a stored value that is not a number, and keeps a kill from adding to it', () => {
      const local = holding([Number.NaN]);
      local.applyKill(kill('goblin'), allQuests);
      expect(local.getProgress('kill_goblins')!.progress).toEqual([1]);
    });

    it('leaves completed history and quests missing from content alone', () => {
      const local = holding([9]);
      local.recomputeCollect({}, () => 0);
      expect(local.getProgress('kill_goblins')).toMatchObject({ status: 'in_progress', progress: [9] });
      expect(local.getCompleted()).toEqual([{ questId: 'visit_well', completedAt: '2026-01-01T00:00:00.000Z' }]);
    });
  });

  describe('events', () => {
    it('fires accepted, progress, ready, turned_in', () => {
      const events: string[] = [];
      const local = new QuestSystem(() => 'bob', (e) => events.push(e.type));

      local.accept(killGoblinsParty, { playerLevel: 1, partySize: 1 });
      local.applyKill(kill('goblin'), allQuests);
      local.applyKill(kill('goblin'), allQuests);
      local.applyKill(kill('goblin'), allQuests);
      local.turnIn('kill_goblins', allQuests, () => true, () => 0);

      expect(events).toContain('accepted');
      expect(events).toContain('progress');
      expect(events).toContain('ready');
      expect(events).toContain('turned_in');
    });

    it('fires ready from recomputeCollect once per transition, not again while still ready', () => {
      const ready: string[] = [];
      const local = new QuestSystem(() => 'bob', (e) => { if (e.type === 'ready') ready.push(e.questId); });
      local.accept(collectPelts, { playerLevel: 1, partySize: 1 });

      local.recomputeCollect(allQuests, () => 4);
      expect(ready).toEqual([]);
      local.recomputeCollect(allQuests, () => 5);
      local.recomputeCollect(allQuests, () => 7);
      expect(ready).toEqual(['collect_pelts']);

      local.recomputeCollect(allQuests, () => 2);
      local.recomputeCollect(allQuests, () => 5);
      expect(ready).toEqual(['collect_pelts', 'collect_pelts']);
    });

    it('does not fire ready for a restored quest that was already ready', () => {
      const ready: string[] = [];
      const local = new QuestSystem(() => 'bob', (e) => { if (e.type === 'ready') ready.push(e.questId); });
      local.loadFromSaveData({
        active: [{ questId: 'collect_pelts', status: 'ready', progress: [5], acceptedAt: '2026-01-01T00:00:00.000Z' }],
        completed: [],
        weeklyCompletions: {},
      }, allQuests);
      local.recomputeCollect(allQuests, () => 5);
      expect(ready).toEqual([]);
    });
  });
});
