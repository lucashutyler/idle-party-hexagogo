import { afterEach, describe, expect, it, vi } from 'vitest';
import { DelayMonitor, summarizeParties } from '../src/admin/liveOverview.js';
import type { PartySnapshot } from '../src/game/PartyBattleManager.js';
import { forecastWorld, joinAlice } from './forecastFixture.js';

const party = (members: string[], over: Partial<PartySnapshot> = {}): PartySnapshot =>
  ({ members, roomId: 'r1', zoneId: 'z1', fighting: false, travelling: false, inDungeon: false, ...over });
const labels = { zone: (id: string) => `Zone ${id}`, room: (id: string) => `Room ${id}` };

afterEach(() => { vi.useRealTimers(); });

describe('summarizeParties', () => {
  it('counts each party once, a dungeon before travel before a fight', () => {
    const live = summarizeParties([
      party(['a'], { inDungeon: true, travelling: true, fighting: true }),
      party(['b', 'c'], { travelling: true, fighting: true }),
      party(['d'], { fighting: true }),
      party(['e']),
    ], new Set(['a', 'c']), labels);
    expect(live).toMatchObject({ parties: 4, battles: 3 });
    expect(live.activities.map(a => [a.id, a.online, a.offline])).toEqual([['dungeon', 1, 0], ['travelling', 1, 0], ['fighting', 0, 1], ['waiting', 0, 1]]);
  });

  it('counts characters by place, fullest first, and only so many rooms', () => {
    const crowd = Array.from({ length: 20 }, (_, i) => party([`p${i}`], { roomId: `x${i}`, zoneId: 'z2' }));
    const live = summarizeParties([party(['a', 'b', 'c']), ...crowd], new Set(['a']), labels);
    expect(live.zones).toEqual([{ id: 'z2', label: 'Zone z2', online: 0, offline: 20 }, { id: 'z1', label: 'Zone z1', online: 1, offline: 2 }]);
    expect(live.rooms[0]).toEqual({ id: 'r1', label: 'Room r1', online: 1, offline: 2 });
    expect(live.rooms.length).toBeLessThan(21);
    expect(live.occupiedRooms).toBe(21);
  });
});

it('reads real parties', async () => {
  vi.useFakeTimers();
  const w = await forecastWorld({ defaultEncounter: 'gnats' });
  await joinAlice(w, 'bob', 'Mage');
  w.entry().battleTimer.restartBattle();
  const snapshot = w.pm.partyBattles.partySnapshots().find(p => p.members.includes('alice'))!;
  expect(snapshot).toMatchObject({ zoneId: 'z', travelling: false, inDungeon: false });
  expect([...snapshot.members].sort()).toEqual(['alice', 'bob']);
});

describe('DelayMonitor', () => {
  it('gives the worst delay of the last full minute, once there is one', () => {
    vi.useFakeTimers();
    let at = 0;
    const delay = new DelayMonitor(() => at);
    expect(delay.read()).toBeNull();
    const pass = (seconds: number, late = 0): void => {
      for (let i = 0; i < seconds; i++) {
        at += 1000 + late;
        vi.advanceTimersByTime(1000);
      }
    };
    pass(1, 250);
    pass(58);
    expect(delay.read()).toBeNull();
    pass(1);
    expect(delay.read()).toBe(250);
    pass(60);
    expect(delay.read()).toBe(0);
  });
});
