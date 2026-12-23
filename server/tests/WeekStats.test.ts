import { describe, expect, it } from 'vitest';
import { WeekStats } from '../src/game/WeekStats.js';

const DAY = 24 * 60 * 60_000;
const WEEK = 7 * DAY;
const MONDAY = Date.UTC(2026, 11, 14);
const NEXT = MONDAY + WEEK;
const totals = (weekStart: number, monsters = 0, xp = 0, items = 0) => ({ weekStart, monsters, xp, items });

function played(at = MONDAY + DAY): WeekStats {
  const stats = new WeekStats(at);
  stats.add({ monsters: 3 }, at);
  stats.add({ xp: 10, items: 1 }, at);
  return stats;
}

describe('WeekStats', () => {
  it('adds up a week and finishes it exactly at Monday 00:00 UTC', () => {
    const stats = played();
    stats.roll(NEXT - 1);
    expect(stats.toSave()).toEqual({ current: totals(MONDAY, 3, 10, 1) });
    stats.add({ xp: 7 }, NEXT);
    expect(stats.toSave()).toEqual({ current: totals(NEXT, 0, 7), ready: totals(MONDAY, 3, 10, 1) });
  });

  it('never makes an empty week ready, and lets it replace an older one', () => {
    const stats = played();
    stats.roll(NEXT);
    stats.roll(NEXT + WEEK);
    expect(stats.readyWeek).toBeUndefined();
    expect(stats.toSave()).toBeUndefined();
  });

  it('drops a week that ended more than a week ago', () => {
    const stats = played();
    stats.roll(NEXT + WEEK);
    expect(stats.readyWeek).toBeUndefined();
  });

  it('keeps counting when the clock goes back', () => {
    const stats = played();
    stats.add({ xp: 5 }, MONDAY - 1);
    expect(stats.toSave()).toEqual({ current: totals(MONDAY, 3, 15, 1) });
  });

  it('comes back from a save, in the same week, the next one and later', () => {
    const saved = JSON.parse(JSON.stringify(played().toSave()));
    expect(WeekStats.fromSave(saved, NEXT - 1).toSave()).toEqual(saved);
    const next = JSON.parse(JSON.stringify(WeekStats.fromSave(saved, NEXT).toSave()));
    expect(next).toEqual({ current: totals(NEXT), ready: totals(MONDAY, 3, 10, 1) });
    expect(WeekStats.fromSave(next, NEXT + WEEK - 1).readyWeek).toEqual(totals(MONDAY, 3, 10, 1));
    expect(WeekStats.fromSave(next, NEXT + WEEK).toSave()).toBeUndefined();
    expect(WeekStats.fromSave(saved, NEXT + WEEK).toSave()).toBeUndefined();
  });

  it.each([
    ['nothing', undefined], ['null', null], ['a list', []], ['text', 'x'], ['no weeks', {}], ['null weeks', { current: null, ready: null }],
    ['a negative count', { current: totals(MONDAY, -1, 5) }], ['text for a count', { current: { ...totals(MONDAY, 1), xp: '5' } }],
    ['a missing count', { current: { weekStart: MONDAY, xp: 5 } }], ['a week from the future', { current: totals(NEXT, 5) }],
    ['a start that isn\'t a Monday', { current: totals(MONDAY + DAY, 5) }], ['an old ready week', { ready: totals(MONDAY - 2 * WEEK, 5) }],
  ])('starts afresh from a save with %s', (_what, raw) => {
    const stats = WeekStats.fromSave(raw, MONDAY + 2 * DAY);
    expect(stats.toSave()).toBeUndefined();
    stats.add({ xp: 1 }, MONDAY + 2 * DAY);
    expect(stats.toSave()).toEqual({ current: totals(MONDAY, 0, 1) });
  });

  it('is out of the save once taken, can be put back, and is handed out once', () => {
    const stats = played();
    stats.roll(NEXT);
    stats.take();
    expect(stats.toSave()).toBeUndefined();
    stats.putBack(NEXT);
    expect(stats.readyWeek).toEqual(totals(MONDAY, 3, 10, 1));
    stats.take();
    expect(stats.takeForSending()).toEqual(totals(MONDAY, 3, 10, 1));
    expect(stats.takeForSending()).toBeUndefined();
    stats.putBack(NEXT);
    expect(stats.readyWeek).toBeUndefined();
  });

  it('puts back nothing that is out of date or was cleared', () => {
    const late = played();
    late.roll(NEXT);
    late.take();
    late.putBack(NEXT + WEEK);
    expect(late.readyWeek).toBeUndefined();
    const reset = played();
    reset.roll(NEXT);
    reset.take();
    reset.add({ xp: 5 }, NEXT);
    reset.clear(NEXT);
    reset.putBack(NEXT);
    expect(reset.toSave()).toBeUndefined();
  });
});
