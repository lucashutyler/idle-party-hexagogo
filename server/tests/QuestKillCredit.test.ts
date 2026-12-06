import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DEFAULT_MAP_ID, KILL_BEAT_MS, combatRealStepMs } from '@idle-party-rpg/shared';
import type { DungeonDefinition, HenchmanDefinition, QuestDefinition, QuestObjective } from '@idle-party-rpg/shared';
import { START, forecastWorld, joinAlice } from './forecastFixture.js';
import type { ForecastWorld, WorldOptions } from './forecastFixture.js';
import type { WebSocket } from 'ws';

const AT_START = `${START.col},${START.row}`;
const DEN: DungeonDefinition = {
  id: 'den',
  name: 'The Den',
  floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'gnats', weight: 1 }] }],
};

function quest(id: string, objectives: QuestObjective[], extra: Partial<QuestDefinition> = {}): QuestDefinition {
  return { id, name: `Quest ${id}`, description: '', scope: 'party_shared', objectives, rewards: [], ...extra };
}

/** A world of one-hit gnats where alice holds every quest given. */
async function questWorld(quests: QuestDefinition[], opts: WorldOptions = {}): Promise<ForecastWorld> {
  const w = await forecastWorld({ defaultEncounter: 'gnats', ...opts });
  const catalog = Object.fromEntries(quests.map(q => [q.id, q]));
  Object.assign(w.content, {
    getAllQuests: () => catalog,
    getQuestCatalog: () => catalog,
    getQuest: (id: string) => catalog[id],
  });
  for (const q of quests) expect(w.session.quests.accept(q, { playerLevel: 1, partySize: 1 })).toBeNull();
  return w;
}

function progress(w: ForecastWorld, questId: string): number[] {
  return w.session.quests.getProgress(questId)!.progress;
}

function waitOutPause(w: ForecastWorld): void {
  const timer = w.entry().battleTimer;
  if (!timer.isLive) vi.advanceTimersByTime(timer.regroupRemainingMs);
}

function finishFight(w: ForecastWorld): void {
  const combat = () => w.entry().battleTimer.currentCombat!;
  const step = combatRealStepMs(combat());
  for (let i = 0; i < 1000 && !combat().finished; i++) vi.advanceTimersByTime(step);
  expect(combat().finished).toBe(true);
  vi.advanceTimersByTime(KILL_BEAT_MS);
}

function winFight(w: ForecastWorld): void {
  w.entry().battleTimer.restartBattle();
  waitOutPause(w);
  finishFight(w);
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('kills a fight credits to quests', () => {
  it('counts a hunt by zone and by tier in an overworld room', async () => {
    const w = await questWorld([
      quest('zone', [{ kind: 'hunt', count: 5, zoneId: 'z' }]),
      quest('other_zone', [{ kind: 'hunt', count: 5, zoneId: 'elsewhere' }]),
      quest('elites', [{ kind: 'hunt', count: 5, tier: 'elite' }]),
      quest('bosses', [{ kind: 'hunt', count: 5, tier: 'boss' }]),
    ], { defaultEncounter: 'frail_brutes' });

    winFight(w);

    expect(progress(w, 'zone')).toEqual([1]);
    expect(progress(w, 'other_zone')).toEqual([0]);
    expect(progress(w, 'elites')).toEqual([1]);
    expect(progress(w, 'bosses')).toEqual([0]);
  });

  it('counts a minimum-players kill only once enough players fight', async () => {
    const w = await questWorld([quest('pair', [{ kind: 'kill', monsterId: 'gnat', count: 5, party: { minPlayers: 2 } }])]);
    winFight(w);
    expect(progress(w, 'pair')).toEqual([0]);

    await joinAlice(w, 'bob', 'Mage');
    winFight(w);
    expect(progress(w, 'pair')).toEqual([1]);
  });

  it('does not count a no-hires kill while a hired fighter is in the fight', async () => {
    const w = await questWorld([
      quest('alone', [{ kind: 'kill', monsterId: 'gnat', count: 5, party: { noHires: true } }]),
      quest('any', [{ kind: 'kill', monsterId: 'gnat', count: 5 }]),
    ]);
    winFight(w);
    expect(progress(w, 'alone')).toEqual([1]);

    const hand: HenchmanDefinition = { id: 'hand', name: 'Hand', className: 'Knight', level: 1, maxHp: 500, baseDamage: 1, skillIds: [], emoji: 'x' };
    Object.assign(w.content, { getHenchman: (id: string) => (id === 'hand' ? hand : undefined) });
    const hired = w.pm.hireHenchman('alice', 'hand', DEFAULT_MAP_ID);
    if (typeof hired === 'string') throw new Error(hired);
    w.pm.partyBattles.henchmenChanged(w.partyId, [hired]);

    winFight(w);
    expect(progress(w, 'alone')).toEqual([1]);
    expect(progress(w, 'any')).toEqual([2]);
  });
});

describe('dungeon runs and quests', () => {
  it('counts a finished run for a clear objective, and no floor kill for a zone hunt', async () => {
    const w = await questWorld([
      quest('clear', [{ kind: 'clear', dungeonId: 'den', count: 1 }]),
      quest('zone', [{ kind: 'hunt', count: 5, zoneId: 'z' }]),
      quest('gnats', [{ kind: 'kill', monsterId: 'gnat', count: 5 }]),
    ], { dungeon: { def: DEN, at: AT_START } });

    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den').success).toBe(true);
    waitOutPause(w);
    finishFight(w);

    expect(w.session.quests.getProgress('clear')).toMatchObject({ status: 'ready', progress: [1] });
    expect(progress(w, 'zone')).toEqual([0]);
    expect(progress(w, 'gnats')).toEqual([1]);
  });

  it('opens a clear step only after the step before it', async () => {
    const w = await questWorld([
      quest('staged', [
        { kind: 'kill', monsterId: 'gnat', count: 2 },
        { kind: 'clear', dungeonId: 'den', count: 1, stage: 2 },
      ]),
    ], { dungeon: { def: DEN, at: AT_START } });

    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den').success).toBe(true);
    waitOutPause(w);
    finishFight(w);
    expect(progress(w, 'staged')).toEqual([1, 0]);

    winFight(w);
    expect(progress(w, 'staged')).toEqual([2, 0]);
    expect(w.journal()).toContain('Quest staged: step 2 of 2');
  });
});

describe('a player who is not connected', () => {
  it('moves through every step with the party, and the turn-in waits for them', async () => {
    const w = await questWorld([
      quest('staged', [
        { kind: 'kill', monsterId: 'gnat', count: 1 },
        { kind: 'hunt', count: 1, zoneId: 'z', stage: 2 },
        { kind: 'clear', dungeonId: 'den', count: 1, stage: 3 },
      ], { rewards: [{ kind: 'xp', amount: 50 }] }),
    ], { dungeon: { def: DEN, at: AT_START } });
    w.pm.removeConnection(w.ws as unknown as WebSocket);

    winFight(w);
    winFight(w);
    expect(progress(w, 'staged')).toEqual([1, 1, 0]);

    expect(w.pm.partyBattles.enterDungeon(w.partyId, 'den').success).toBe(true);
    waitOutPause(w);
    finishFight(w);

    expect(w.session.quests.getProgress('staged')).toMatchObject({ status: 'ready', progress: [1, 1, 1] });
    expect(w.session.quests.getCompletedQuestIds().has('staged')).toBe(false);
    expect(w.journal()).toEqual(expect.arrayContaining(['Quest staged: step 2 of 3', 'Quest staged: step 3 of 3']));
  });
});

describe('abandoning a quest', () => {
  it('drops it, says so in the journal, and refuses a quest that is not held', async () => {
    const w = await questWorld([quest('gnats', [{ kind: 'kill', monsterId: 'gnat', count: 5 }])]);
    winFight(w);

    expect(w.session.handleAbandonQuest('gnats')).toEqual({ success: true });
    expect(w.session.quests.hasAccepted('gnats')).toBe(false);
    expect(w.journal()).toContain('Abandoned quest: Quest gnats');
    expect(w.session.handleAbandonQuest('gnats')).toEqual({ success: false, error: 'Quest not accepted.' });
  });
});

describe('quest names sent to the client', () => {
  it('resolves the zone of a hunt and the dungeon of a clear', async () => {
    const w = await questWorld([
      quest('hunt', [{ kind: 'hunt', count: 5, monsterIds: ['gnat', 'ogre'], zoneId: 'z' }]),
      quest('clear', [{ kind: 'clear', dungeonId: 'den', count: 1 }]),
    ], { dungeon: { def: DEN, at: AT_START } });

    const state = w.session.getState();
    expect(state.questResolutions).toMatchObject({
      monsters: { gnat: 'Gnat', ogre: 'Ogre' },
      zones: { z: 'Zed Wilds' },
      dungeons: { den: 'The Den' },
    });
  });
});
