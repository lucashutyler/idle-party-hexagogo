import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { KILL_BEAT_MS, MOVE_DURATION, RESULT_PAUSE, RUN_AVAILABLE_MS, combatRealStepMs } from '@idle-party-rpg/shared';
import type { BossSchedule, EncounterDefinition, MonsterDefinition, PartyCombatState } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import type { GameOutcomeSink } from '../src/game/GameOutcomes.js';
import { DEADLY, ENCOUNTERS, MONSTERS, SAFE, START, createWs, forecastWorld, joinAlice, tileId } from './forecastFixture.js';
import type { ForecastWorld } from './forecastFixture.js';
import { wrapGrids } from './testGrids.js';

const HOUR = 3_600_000;
const RETREAT_CYCLE_MS = RUN_AVAILABLE_MS + RESULT_PAUSE + MOVE_DURATION + 200;
const NOW = Date.parse('2027-01-01T12:00:00Z');
const HERE = tileId(START.col, START.row);

const iso = (at: number) => new Date(at).toISOString();
const boss = (changes: Partial<BossSchedule> = {}): BossSchedule => ({
  id: 'warden', name: 'The Warden', description: 'Rises.', tileId: HERE, encounterId: 'wardens',
  schedule: { kind: 'once', startsAt: iso(NOW - HOUR), endsAt: iso(NOW + HOUR) },
  rewardXp: 1, rewardGold: 1000, rewards: [{ itemId: 'trophy', chance: 1 }], ...changes,
});
const encounter = (id: string, monsterId: string): EncounterDefinition => ({ id, name: id, type: 'explicit', placements: [{ monsterId, gridPosition: 4 }] });

/** Alice in a room of gnats where a boss is up. `deadly` makes it unbeatable. */
async function bossWorld({ bosses = [boss()], deadly = false, usual = 'gnats' }: { bosses?: BossSchedule[]; deadly?: boolean; usual?: string } = {}) {
  const w = await forecastWorld({ defaultEncounter: usual, users: ['alice', 'bob', 'cat'] });
  const warden: MonsterDefinition = {
    ...MONSTERS.gnat, id: 'warden', name: 'Warden', tier: 'boss', goldMin: 200, goldMax: 200, xp: 5, drops: [{ itemId: 'scale', chance: 1 }],
    ...(deadly ? { hp: 1_000_000, damage: 100_000 } : {}),
  };
  const monsters: Record<string, MonsterDefinition> = { ...MONSTERS, warden };
  const encounters: Record<string, EncounterDefinition> = { ...ENCOUNTERS, wardens: encounter('wardens', 'warden') };
  const world = w.content.getWorld();
  const state = { bosses };
  const kills: string[][] = [];
  Object.assign(w.content, {
    getMonster: (id: string) => monsters[id], getAllMonsters: () => monsters,
    getEncounter: (id: string) => encounters[id], getAllEncounters: () => encounters,
    getItem: (id: string) => ({ id, name: id, rarity: 'common' }),
    getWorld: () => ({ ...world, startTile: { col: 0, row: 0 } }),
    getAllBossSchedules: () => Object.fromEntries(state.bosses.map(b => [b.id, b])),
  });
  w.contentState.contentEpoch++;
  const partyBattles = w.pm.partyBattles as unknown as { onMonstersKilled: (members: readonly string[]) => void };
  const counted = partyBattles.onMonstersKilled;
  partyBattles.onMonstersKilled = (members, ...rest: unknown[]) => { kills.push([...members]); (counted as (...args: unknown[]) => void)(members, ...rest); };
  const deploy = (next: BossSchedule[]) => { state.bosses = next; w.contentState.contentEpoch++; };
  return { ...w, kills, deploy };
}
type BossWorld = Awaited<ReturnType<typeof bossWorld>>;

const partyOf = (w: ForecastWorld, name: string) => w.pm.getSessionByUsername(name)!.getPartyId()!;
const combat = (w: ForecastWorld, name = 'alice'): PartyCombatState => w.entry(partyOf(w, name)).battleTimer.currentCombat!;
const facing = (w: ForecastWorld, name = 'alice') => combat(w, name).monsters.map(m => m.id);

function newFight(w: ForecastWorld, name = 'alice'): string[] {
  const timer = w.entry(partyOf(w, name)).battleTimer;
  timer.restartBattle();
  for (let i = 0; i < 1000 && !timer.isLive; i++) vi.advanceTimersByTime(10);
  return facing(w, name);
}

function finish(w: ForecastWorld, result: 'victory' | 'defeat', name = 'alice'): void {
  const fight = combat(w, name);
  const step = combatRealStepMs(fight);
  for (let i = 0; i < 20_000 && !fight.finished; i++) vi.advanceTimersByTime(step);
  expect(fight.result).toBe(result);
  vi.advanceTimersByTime(KILL_BEAT_MS);
}

function held(w: ForecastWorld, name: string) {
  const save = w.pm.getSessionByUsername(name)!.toSaveData();
  const { gold, xp, level, inventory } = save.character!;
  return { gold, progress: level * 1e9 + xp, trophies: inventory.trophy ?? 0, scales: inventory.scale ?? 0, kills: save.monsterKills?.warden ?? 0 };
}

const weekOf = (w: ForecastWorld, name: string) => w.pm.getSessionByUsername(name)!.toSaveData().weekStats!.current;

const bossSeenBy = (w: ForecastWorld, name: string) => w.pm.getSessionByUsername(name)!.getState([]).bosses;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a world without timed bosses', () => {
  it('fights, saves and tells players as before', async () => {
    const w = await bossWorld({ bosses: [] });
    expect(newFight(w)).toEqual(['gnat']);
    finish(w, 'victory');
    expect(w.session.getState([])).toHaveProperty('bosses', undefined);
    expect(JSON.stringify(w.session.toSaveData())).not.toContain('bossClaims');
  });
});

describe('a timed boss', () => {
  it('takes over the room, pays once, then gives the room back', async () => {
    const w = await bossWorld();
    expect(newFight(w)).toEqual(['warden']);
    expect(bossSeenBy(w, 'alice')).toMatchObject([{ id: 'warden', roomName: 'Room 1-1' }]);
    expect(bossSeenBy(w, 'alice')![0].paid).toBeUndefined();
    expect(bossSeenBy(w, 'alice')![0].fighting).toBe(true);
    const before = held(w, 'alice');
    finish(w, 'victory');
    const after = held(w, 'alice');
    expect(after.gold - before.gold).toBeGreaterThan(1000);
    expect(after.progress).toBeGreaterThan(before.progress);
    expect(after).toMatchObject({ trophies: 1, kills: 1 });
    expect(bossSeenBy(w, 'alice')![0].paid).toBe(true);
    expect(bossSeenBy(w, 'alice')![0].fighting).toBeUndefined();
    expect(newFight(w)).toEqual(['gnat']);
  });

  it('is only in its own room and its own time', async () => {
    const w = await bossWorld({ bosses: [boss({ tileId: tileId(2, 1) })] });
    expect(newFight(w)).toEqual(['gnat']);
    w.deploy([boss({ schedule: { kind: 'once', startsAt: iso(NOW + HOUR), endsAt: iso(NOW + 2 * HOUR) } })]);
    expect(newFight(w)).toEqual(['gnat']);
  });

  it('pays again the next time it rises', async () => {
    const daily = boss({ schedule: { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], time: '11:30', durationMinutes: 60 } });
    const w = await bossWorld({ bosses: [daily] });
    newFight(w);
    finish(w, 'victory');
    vi.setSystemTime(NOW + 24 * HOUR);
    expect(newFight(w)).toEqual(['warden']);
    finish(w, 'victory');
    expect(held(w, 'alice').trophies).toBe(2);
  });

  it('pays each player of a mixed party once, and helpers nothing at all', async () => {
    const w = await bossWorld();
    newFight(w);
    finish(w, 'victory');
    await joinAlice(w, 'bob', 'Mage');
    expect(newFight(w)).toEqual(['warden']);
    const before = held(w, 'alice');
    w.kills.length = 0;
    const quests = vi.spyOn(w.session.quests, 'applyKill');
    finish(w, 'victory');
    expect(held(w, 'alice')).toEqual(before);
    expect(quests).not.toHaveBeenCalled();
    expect(w.kills).toEqual([['bob']]);
    expect(w.journal('alice').join()).toContain('helping pays nothing');
    expect(held(w, 'bob')).toMatchObject({ trophies: 1, kills: 1 });
    expect(weekOf(w, 'alice')).toMatchObject({ monsters: 1, items: 2 });
    expect(weekOf(w, 'bob')).toMatchObject({ monsters: 1, items: 2 });
    expect(newFight(w)).toEqual(['gnat']);
  });

  it('counts the whole pack and their own XP in the week of each member of a party', async () => {
    const w = await bossWorld({ bosses: [] });
    await joinAlice(w, 'bob', 'Mage');
    newFight(w);
    finish(w, 'victory');
    for (const name of ['alice', 'bob']) {
      const { xp, level } = w.pm.getSessionByUsername(name)!.toSaveData().character!;
      expect(level).toBe(1);
      expect(xp).toBeGreaterThan(0);
      expect(weekOf(w, name)).toMatchObject({ monsters: 1, xp, items: 0 });
    }
  });

  it('pays two parties in one room for a fight of their own each', async () => {
    const w = await bossWorld();
    const bob = await w.pm.login(createWs() as unknown as WebSocket, 'bob');
    bob.setClass('Mage');
    w.pm.ensureParty('bob');
    expect(partyOf(w, 'bob')).not.toBe(partyOf(w, 'alice'));
    expect([newFight(w, 'alice'), newFight(w, 'bob')]).toEqual([['warden'], ['warden']]);
    finish(w, 'victory', 'alice');
    vi.advanceTimersByTime(60_000);
    for (const name of ['alice', 'bob']) {
      expect(held(w, name).trophies).toBe(1);
      expect(facing(w, name)).toEqual(['gnat']);
    }
  });

  it('checks the claim again when it pays, so two fights won by one player pay one', async () => {
    const w = await bossWorld();
    newFight(w);
    w.session.claimBoss('warden', NOW - HOUR);
    const before = held(w, 'alice');
    finish(w, 'victory');
    expect(held(w, 'alice')).toEqual(before);
  });

  it('finishes and pays a fight that outlasts it, and one it is deployed away from', async () => {
    for (const end of [(_w: BossWorld) => vi.setSystemTime(NOW + 2 * HOUR), (w: BossWorld) => w.deploy([])]) {
      vi.setSystemTime(NOW);
      const w = await bossWorld();
      newFight(w);
      end(w);
      finish(w, 'victory');
      expect(held(w, 'alice').trophies).toBe(1);
      expect(newFight(w)).toEqual(['gnat']);
    }
  });

  it('keeps the claim over a restart, and through a start moved earlier, but not a new appearance', async () => {
    const w = await bossWorld();
    newFight(w);
    finish(w, 'victory');
    const save = JSON.parse(JSON.stringify(w.session.toSaveData()));
    expect(save.bossClaims).toEqual({ warden: NOW - HOUR });
    const again = PlayerSession.fromSaveData(save, wrapGrids(w.grid), w.content);
    expect(again.hasClaimedBoss('warden', NOW - HOUR)).toBe(true);
    expect(again.hasClaimedBoss('warden', NOW - 2 * HOUR)).toBe(true);
    expect(again.hasClaimedBoss('warden', NOW)).toBe(false);
    delete save.bossClaims;
    expect(PlayerSession.fromSaveData(save, wrapGrids(w.grid), w.content).hasClaimedBoss('warden', NOW - HOUR)).toBe(false);
  });

  it('leaves auto-retreat and the room\'s XP gauge out of it', async () => {
    const w = await bossWorld();
    newFight(w);
    expect((w.entry() as unknown as { battle?: unknown }).battle).toBeUndefined();
    finish(w, 'victory');
    newFight(w);
    expect((w.entry() as unknown as { battle?: unknown }).battle).toBeDefined();
  });

  it('is never where auto-retreat takes a party', async () => {
    const w = await bossWorld({ bosses: [], usual: 'ogres' });
    w.pm.partyBattles.setForecaster(w.svc);
    w.stub.fallback.verdict = DEADLY;
    const start = w.tileAt(START.col, START.row);
    const next = w.grid.getAllNeighbors(start.coord).find(t => t.id !== start.id)!;
    w.stub.verdicts.set(start.id, SAFE);
    const party = w.entry().serverParty;
    party.setDestination(next);
    party.moveToNextTile();
    w.deploy([boss()]);
    w.entry().battleTimer.restartBattle();
    vi.advanceTimersByTime(3 * RETREAT_CYCLE_MS);
    expect(party.tile.id).toBe(next.id);
    expect(w.entry().retreatHold).toBeUndefined();
    w.deploy([]);
    w.entry().battleTimer.restartBattle();
    vi.advanceTimersByTime(3 * RETREAT_CYCLE_MS);
    expect(party.tile.id).toBe(start.id);
  });

  it('is told apart from the room\'s usual fights in the game\'s totals', async () => {
    const w = await bossWorld();
    const places: unknown[] = [];
    w.pm.setOutcomeSink(new Proxy({}, { get: (_t, key) => (fight: { place: unknown }) => { if (key === 'fight') places.push(fight.place); } }) as GameOutcomeSink);
    newFight(w);
    finish(w, 'victory');
    newFight(w);
    finish(w, 'victory');
    expect(places).toHaveLength(2);
    expect(places[0]).toMatchObject({ encounterId: 'wardens', boss: true });
    expect(places[1]).not.toHaveProperty('boss');
  });

  it('lets a party on its way through walk on', async () => {
    const w = await bossWorld();
    vi.spyOn(w.entry().serverParty, 'hasDestination', 'get').mockReturnValue(true);
    expect(newFight(w)).toEqual(['gnat']);
  });

  it('follows a player renamed in the middle of it', async () => {
    const w = await bossWorld();
    newFight(w);
    w.pm.renamePlayer('alice', 'zelda');
    expect(newFight(w, 'zelda')).toEqual(['warden']);
    finish(w, 'victory', 'zelda');
    expect(held(w, 'zelda').trophies).toBe(1);
    expect(w.pm.getSessionByUsername('zelda')!.toSaveData().bossClaims).toEqual({ warden: NOW - HOUR });
    expect(newFight(w, 'zelda')).toEqual(['gnat']);
  });
});

describe('losing to a timed boss', () => {
  it('goes back to the usual fights until the owner tries again', async () => {
    const w = await bossWorld({ deadly: true });
    expect(newFight(w)).toEqual(['warden']);
    finish(w, 'defeat');
    expect(bossSeenBy(w, 'alice')![0]).toMatchObject({ stoodDown: true });
    expect(bossSeenBy(w, 'alice')![0].fighting).toBeUndefined();
    expect(newFight(w)).toEqual(['gnat']);
    expect(w.pm.handleChallengeBoss('alice')).toBeNull();
    expect(facing(w)).toEqual(['gnat']);
    expect(bossSeenBy(w, 'alice')![0].stoodDown).toBeUndefined();
    expect(bossSeenBy(w, 'alice')![0].fighting).toBeUndefined();
    expect(newFight(w)).toEqual(['warden']);
  });

  it('is not "fighting" when told to try again before the next fight starts', async () => {
    const w = await bossWorld({ deadly: true });
    newFight(w);
    finish(w, 'defeat');
    expect(w.journal('alice').join()).toContain('tries again from this room on the Map');
    expect(w.pm.handleChallengeBoss('alice')).toBeNull();
    expect(bossSeenBy(w, 'alice')![0].stoodDown).toBeUndefined();
    expect(bossSeenBy(w, 'alice')![0].fighting).toBeUndefined();
    expect(newFight(w)).toEqual(['warden']);
    expect(bossSeenBy(w, 'alice')![0].fighting).toBe(true);
  });

  it('offers no other try in the journal once the boss\'s time is up', async () => {
    const w = await bossWorld({ deadly: true });
    newFight(w);
    vi.setSystemTime(NOW + 2 * HOUR);
    finish(w, 'defeat');
    const journal = w.journal('alice').join();
    expect(journal).toContain('The Warden still stands, but its time here is over.');
    expect(journal).not.toContain('tries again');
  });

  it('counts running away as losing', async () => {
    const w = await bossWorld({ deadly: true });
    newFight(w);
    vi.spyOn(w.pm.partyBattles, 'canEscape').mockReturnValue(true);
    expect(w.pm.partyBattles.escapeBattle(w.partyId)).toBe(true);
    expect(w.pm.partyBattles.bossStoodDown(w.partyId)).toBe(`warden@${NOW - HOUR}`);
  });

  it('refuses a try by a plain member, without a boss, and with nobody left to pay', async () => {
    const w = await bossWorld({ deadly: true });
    await joinAlice(w, 'bob', 'Mage');
    newFight(w);
    finish(w, 'defeat');
    expect(w.pm.handleChallengeBoss('bob')).toMatchObject({ code: 'boss_refused', message: expect.stringContaining('owners and leaders') });
    expect(w.pm.handleChallengeBoss('nobody')).toMatchObject({ code: 'boss_refused' });
    for (const name of ['alice', 'bob']) w.pm.getSessionByUsername(name)!.claimBoss('warden', NOW - HOUR);
    expect(w.pm.handleChallengeBoss('alice')).toMatchObject({ message: expect.stringContaining('has had their reward') });
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(w.pm.handleChallengeBoss('alice')).toMatchObject({ message: 'No boss is up in this room.' });
  });
});

describe('telling players', () => {
  it('names the room only to those who have found it, and leaves it out of everyone else\'s state', async () => {
    const soon = boss({ tileId: tileId(2, 1), schedule: { kind: 'once', startsAt: iso(NOW + 10 * 60_000), endsAt: iso(NOW + HOUR) } });
    const w = await bossWorld({ bosses: [soon] });
    const bob = await w.pm.login(createWs() as unknown as WebSocket, 'bob');
    bob.setClass('Mage');
    const finds = (session: PlayerSession, found: boolean) => vi.spyOn(session, 'isTileIdUnlocked').mockImplementation(id => found && id === soon.tileId);
    finds(w.session, false);
    finds(bob, true);
    const said = vi.spyOn(w.pm, 'broadcastServerMessage');
    vi.setSystemTime(NOW - 1000);
    w.pm.tickBosses();
    vi.setSystemTime(NOW);
    w.pm.tickBosses();
    expect(said.mock.calls).toEqual([
      ['The Warden rises at Room 2-1 in 10 minutes.', new Set(['bob'])],
      ['The Warden rises in 10 minutes, in a room you haven\'t found.', new Set(['alice'])],
    ]);
    expect(bossSeenBy(w, 'alice')).toBeUndefined();
    expect(bossSeenBy(w, 'bob')).toMatchObject([{ id: 'warden', roomName: 'Room 2-1' }]);
  });

  it('puts one line in server chat and pushes the list, outside the social block', async () => {
    const w = await bossWorld({ bosses: [boss({ schedule: { kind: 'once', startsAt: iso(NOW + 10 * 60_000), endsAt: iso(NOW + HOUR) } })] });
    const said = vi.spyOn(w.pm, 'broadcastServerMessage');
    vi.setSystemTime(NOW - 1000);
    w.pm.tickBosses();
    vi.setSystemTime(NOW);
    w.ws.send.mockClear();
    w.pm.tickBosses();
    w.pm.tickBosses();
    expect(said.mock.calls).toEqual([['The Warden rises at Room 1-1 in 10 minutes.', new Set(['alice'])]]);
    const states = w.ws.send.mock.calls.map(([sent]) => JSON.parse(String(sent))).filter(message => message.type === 'state' && message.bosses);
    expect(states.length).toBeGreaterThan(0);
    expect(states.at(-1).social ?? {}).not.toHaveProperty('bosses');
    expect(states.at(-1).bosses).toMatchObject([{ id: 'warden', startsAt: NOW + 10 * 60_000 }]);
  });
});
