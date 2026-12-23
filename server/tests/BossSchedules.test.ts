import { describe, expect, it, vi } from 'vitest';
import type { BossSchedule } from '@idle-party-rpg/shared';
import { BossSchedules } from '../src/game/BossSchedules.js';
import { restoreBossClaims } from '../src/game/BossContent.js';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const boss = (changes: Partial<BossSchedule> = {}): BossSchedule => ({
  id: 'warden', name: 'The Warden', description: 'Rises.', tileId: 'r1', encounterId: 'court',
  schedule: { kind: 'once', startsAt: new Date(NOW).toISOString(), endsAt: new Date(NOW + 60 * MINUTE).toISOString() }, ...changes,
});

function setUp(bosses: BossSchedule[], now = NOW - 60 * MINUTE) {
  const state = { now, epoch: 0, bosses, rooms: ['r1', 'r2'] };
  const room = (id: string) => (state.rooms.includes(id) ? { id, mapId: 'main', col: Number(id.slice(1)), row: 0, type: 'field', zone: 'z', name: `Room ${id}` } : undefined);
  const content = {
    get contentEpoch() { return state.epoch; },
    getAllBossSchedules: vi.fn(() => Object.fromEntries(state.bosses.map(b => [b.id, b]))),
    getWorld: () => ({ defaultMapId: 'main', startTile: { col: 0, row: 0 } }),
    getTileById: room,
    getTileType: (id: string) => ({ id, traversable: true }),
    getEncounter: (id: string) => (id === 'court' ? { id, type: 'explicit', placements: [{ monsterId: 'king', gridPosition: 4 }] } : undefined),
    getAllMonsters: () => ({ king: { id: 'king', tier: 'boss' } }),
    getItem: () => undefined,
  };
  const build = () => {
    const schedules = new BossSchedules(content as never, () => state.now);
    const told: string[] = [];
    schedules.onAnnounce = ({ schedule, roomName, minutes }) => told.push(`${schedule.id} ${roomName} ${minutes}`);
    return { schedules, told };
  };
  return { state, content, build, ...build() };
}

describe('timed bosses on the server', () => {
  it('stays silent in a world without any', () => {
    const { schedules, state, content, told } = setUp([]);
    for (let i = 0; i < 5; i++) { state.now += DAY; expect(schedules.tick()).toBe(false); }
    expect(schedules.shown()).toEqual([]);
    expect(schedules.at('r1')).toBeNull();
    expect(told).toEqual([]);
    expect(content.getAllBossSchedules).toHaveBeenCalledTimes(1);
  });

  it('is announced, rises and goes, with one push each and one line in chat', () => {
    const { schedules, state, told } = setUp([boss()]);
    const tickAt = (now: number) => { state.now = now; return [schedules.tick(), schedules.tick()]; };
    expect(tickAt(NOW - 11 * MINUTE)).toEqual([false, false]);
    expect(tickAt(NOW - 10 * MINUTE)).toEqual([true, false]);
    expect(told).toEqual(['warden Room r1 10']);
    expect(schedules.shown()).toMatchObject([{ id: 'warden', roomName: 'Room r1', startsAt: NOW, endsAt: NOW + 60 * MINUTE }]);
    expect(schedules.at('r1')).toBeNull();
    expect(tickAt(NOW)).toEqual([false, false]);
    expect(schedules.at('r1')).toMatchObject({ startsAt: NOW, schedule: { id: 'warden' } });
    expect(schedules.at('r2')).toBeNull();
    expect(tickAt(NOW + 60 * MINUTE)).toEqual([true, false]);
    expect(schedules.at('r1')).toBeNull();
    expect(told).toHaveLength(1);
  });

  it('says nothing beforehand when told not to', () => {
    const { schedules, state, told } = setUp([boss({ announceMinutes: 0 })]);
    for (let now = NOW - 60 * MINUTE; now < NOW; now += MINUTE) { state.now = now; schedules.tick(); }
    expect(schedules.shown()).toEqual([]);
    state.now = NOW;
    expect(schedules.tick()).toBe(true);
    expect(told).toEqual([]);
  });

  it('is up at once after a restart, and never repeats or makes up an announcement', () => {
    const w = setUp([boss()], NOW - 11 * MINUTE);
    w.schedules.tick();
    w.state.now = NOW - 10 * MINUTE;
    w.schedules.tick();
    expect(w.told).toHaveLength(1);
    w.state.now = NOW - 5 * MINUTE;
    const early = w.build();
    early.schedules.tick();
    w.state.now = NOW + MINUTE;
    const late = w.build();
    expect(late.schedules.at('r1')).not.toBeNull();
    late.schedules.tick();
    w.state.now += MINUTE;
    late.schedules.tick();
    expect([...early.told, ...late.told]).toEqual([]);
  });

  it('skips the times it slept through, and says when a weekly one rises next', () => {
    const { schedules, state, told } = setUp([boss({ schedule: { kind: 'weekly', days: [5], time: '12:00', durationMinutes: 60 } })]);
    schedules.tick();
    state.now = NOW + 2 * 60 * MINUTE;
    expect(schedules.tick()).toBe(false);
    expect(told).toEqual([]);
    state.now = NOW + 7 * DAY;
    expect(schedules.shown()).toMatchObject([{ startsAt: NOW + 7 * DAY, nextAt: NOW + 14 * DAY }]);
  });

  it('follows a deploy within the same second, and never rises where it can not be fought', () => {
    const { schedules, state } = setUp([boss()], NOW);
    expect(schedules.at('r1')).not.toBeNull();
    const deploy = (bosses: BossSchedule[], rooms = ['r1', 'r2']) => { Object.assign(state, { bosses, rooms }); state.epoch++; };
    deploy([boss({ tileId: 'r2' })]);
    expect([schedules.at('r1'), schedules.at('r2')?.schedule.id]).toEqual([null, 'warden']);
    deploy([boss()], ['r2']);
    expect(schedules.shown()).toEqual([]);
    deploy([boss({ encounterId: 'gone' })]);
    expect(schedules.at('r1')).toBeNull();
    deploy([boss({ schedule: 'soon' as never })]);
    expect(schedules.at('r1')).toBeNull();
  });
});

describe('restoreBossClaims', () => {
  const known = { warden: boss() };
  it('reads damaged and older saves as no claims', () => {
    for (const saved of [undefined, null, 'x', [1]]) expect(restoreBossClaims(saved, known, NOW).size).toBe(0);
    expect([...restoreBossClaims({ warden: 'x', other: NaN }, known, NOW)]).toEqual([]);
  });
  it('forgets a boss that is gone once its appearance must be over', () => {
    expect([...restoreBossClaims({ warden: 5, old: 5, recent: NOW - DAY }, known, NOW)]).toEqual([['warden', 5], ['recent', NOW - DAY]]);
  });
});
