import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BossSchedule, DungeonDefinition, GameRules, RoomForecastInput } from '@idle-party-rpg/shared';
import { START, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { ForecastWorld } from './forecastFixture.js';

const RULES: GameRules = { soloHelp: { knightPercent: 20 } };
const NOW = Date.parse('2027-01-01T12:00:00Z');
const HERE = tileId(START.col, START.row);
const PIT = { id: 'pit', name: 'Pit', floors: [{ floorNumber: 1, encounterTable: [{ encounterId: 'ogres', weight: 1 }] }] } as unknown as DungeonDefinition;
const BOSS: BossSchedule = {
  id: 'big_ogre', name: 'Big Ogre', description: 'Rises.', tileId: HERE, encounterId: 'warlord_court',
  schedule: { kind: 'once', startsAt: new Date(NOW - 3_600_000).toISOString(), endsAt: new Date(NOW + 3_600_000).toISOString() }, rewardGold: 5,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Alice, a Knight, alone in a room. */
async function world(rules: GameRules = RULES, dungeon = true) {
  const w = await forecastWorld(dungeon ? { dungeon: { def: PIT, at: `${START.col},${START.row}` } } : {});
  const deploy = (next: GameRules) => {
    Object.assign(w.content, { getGameRules: () => next });
    w.contentState.contentEpoch++;
  };
  deploy(rules);
  return { ...w, deploy };
}

function fightHelp(w: ForecastWorld): number | undefined {
  w.entry().battleTimer.restartBattle();
  return w.entry().battleTimer.currentCombat!.soloHelpPercent;
}

const shown = (w: ForecastWorld) => w.session.getState([]).soloHelp;

describe('solo help', () => {
  it('is in a lone fight in a room, and follows a deploy from the next fight', async () => {
    const w = await world({});
    expect([fightHelp(w), shown(w)]).toEqual([undefined, undefined]);
    w.deploy(RULES);
    expect(w.entry().battleTimer.currentCombat!.soloHelpPercent).toBeUndefined();
    expect([fightHelp(w), shown(w)]).toEqual([20, 20]);
    w.deploy({ soloHelp: null });
    expect([fightHelp(w), shown(w)]).toEqual([undefined, undefined]);
  });

  it('ends with company, offline or not, and the player still sees their class\'s number', async () => {
    const w = await world();
    const bob = await joinAlice(w, 'bob', 'Mage');
    expect(fightHelp(w)).toBeUndefined();
    w.pm.removeConnection(bob as never);
    expect(fightHelp(w)).toBeUndefined();
    expect(shown(w)).toBe(20);
    expect(w.pm.getSessionByUsername('bob')!.getState([]).soloHelp).toBeUndefined();
  });

  it('counts in a room guilds fight over, where parties meet ordinary monsters', async () => {
    const w = await world();
    w.content.getWorld().tiles.find(tile => tile.id === HERE)!.defendable = { gold: 5, to: 'bank' };
    w.contentState.contentEpoch++;
    expect(fightHelp(w)).toBe(20);
  });

  it('stays out of dungeons and timed boss fights', async () => {
    const w = await world();
    w.pm.partyBattles.restoreDungeonRun(w.partyId, { dungeonId: 'pit', currentFloorIndex: 0, entrance: { ...START } });
    expect(fightHelp(w)).toBeUndefined();

    const b = await world(RULES, false);
    const map = b.content.getWorld();
    Object.assign(b.content, {
      getAllBossSchedules: () => ({ [BOSS.id]: BOSS }), getWorld: () => ({ ...map, startTile: { col: 0, row: 0 } }),
    });
    b.contentState.contentEpoch++;
    expect(fightHelp(b)).toBeUndefined();
    expect(b.entry().battleTimer.currentCombat!.monsters.map(m => m.id)).toEqual(['warlord']);
  });

  it('is in every room forecast and in no dungeon forecast', async () => {
    const w = await world();
    w.pm.partyBattles.setForecaster(w.svc);
    w.pm.handleForecastRequest('alice', { kind: 'room', tileId: HERE }, () => {});
    w.pm.handleForecastRequest('alice', { kind: 'dungeon', dungeonId: 'pit' }, () => {});
    vi.advanceTimersByTime(200);
    const inputs = w.stub.jobs.map(job => job.input);
    const rooms = inputs.filter((input): input is RoomForecastInput => input.kind === 'room');
    expect(rooms.length).toBeGreaterThan(0);
    expect(rooms.every(input => input.soloHelp?.knightPercent === 20)).toBe(true);
    expect(inputs.filter(input => input.kind === 'dungeon').map(input => 'soloHelp' in input)).toEqual([false]);
  });
});
