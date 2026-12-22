import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CutsceneDefinition } from '@idle-party-rpg/shared';
import type { PlayerSession } from '../src/game/PlayerSession.js';
import { BURROW, DUNGEON, ROOM, STURDY, setupTravel } from './routeTravelFixture.js';
import type { RoomKey, TravelOptions, TravelWorld } from './routeTravelFixture.js';
import { deployScenes, scene } from './cutsceneFixture.js';

const waiting = (session: PlayerSession) => session.toSaveData().cutscenes?.pending ?? [];
const reached = (session: PlayerSession) => Object.keys(session.toSaveData().cutscenes?.reached ?? {});

async function world(scenes: CutsceneDefinition[], opts: TravelOptions = {}): Promise<TravelWorld> {
  const t = await setupTravel(['ann'], { monster: STURDY, ...opts });
  deployScenes(t.content, t.bump, ...scenes);
  return t;
}

function visit(t: TravelWorld, ...rooms: RoomKey[]): void {
  for (const room of rooms) {
    t.placeParty('ann', room);
    t.timerOf('ann').restartBattle();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('scenes across maps', () => {
  it('plays a map\'s scene on the first way in, with the room\'s after it', async () => {
    const t = await world([scene('room', [{ kind: 'enter_room', roomId: ROOM.b0 }]), scene('map', [{ kind: 'enter_map', mapId: BURROW }])]);
    visit(t, 'e2');
    expect(reached(t.sessions.ann)).toEqual([]);
    visit(t, 'b0');
    expect(waiting(t.sessions.ann)).toEqual(['map', 'room']);
  });

  it('remembers through every door which rooms were only found', async () => {
    const t = await world([]);
    visit(t, 'w1', 'e2', 'b0', 'e2', 'b1');
    const unentered = t.sessions.ann.toSaveData().unenteredRoomIds!;
    for (const room of ['w0', 'w1', 'e2', 'b0', 'b1'] as const) expect(unentered).not.toContain(ROOM[room]);
    expect(unentered).toEqual(expect.arrayContaining([ROOM.w2, ROOM.e1, ROOM.b2]));

    deployScenes(t.content, t.bump, scene('old', [{ kind: 'enter_room', roomId: ROOM.w1 }]), scene('new', [{ kind: 'enter_room', roomId: ROOM.w2 }]), scene('map', [{ kind: 'enter_map', mapId: BURROW }]));
    visit(t, 'w1', 'w2', 'b0');
    expect(waiting(t.sessions.ann)).toEqual(['new']);
  });

  it('counts a room walked through before it was found', async () => {
    const t = await world([]);
    t.sessions.ann.enterPlace({ roomId: ROOM.p1, zoneId: 'test_dale', mapId: 'pit' });
    t.reveal('ann', 'p1');
    expect(t.sessions.ann.toSaveData().unenteredRoomIds).not.toContain(ROOM.p1);
  });
});

describe('scenes in dungeons', () => {
  const scenes = [
    scene('cleared', [{ kind: 'dungeon_cleared', dungeonId: DUNGEON.id }]),
    scene('entered', [{ kind: 'dungeon_floor', dungeonId: DUNGEON.id, floor: 1 }]),
    scene('second', [{ kind: 'dungeon_floor', dungeonId: DUNGEON.id, floor: 2 }]),
  ];
  const run = async (t: TravelWorld) => {
    expect(t.pm.partyBattles.enterDungeon(t.partyOf('ann'), DUNGEON.id).success).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
  };

  it('plays the entrance and the clear, once each', async () => {
    const t = await world(scenes, { monster: undefined });
    t.sessions.ann.beginAway();
    await run(t);
    expect(t.sessions.ann.hasDungeonCleared(DUNGEON.id)).toBe(true);
    expect(waiting(t.sessions.ann)).toEqual(['entered', 'cleared']);
  });

  it('gives nothing to someone who cleared it before the scenes came', async () => {
    const t = await world([], { monster: undefined });
    await run(t);
    expect(t.sessions.ann.hasDungeonCleared(DUNGEON.id)).toBe(true);
    deployScenes(t.content, t.bump, ...scenes);
    t.placeParty('ann', 'w0');
    await run(t);
    expect(reached(t.sessions.ann)).toEqual([]);
  });
});
