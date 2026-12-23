import { describe, expect, it } from 'vitest';
import { isEmptyWeek, weekSummaryText } from '../src/systems/WeekStats.js';

const MONDAY = Date.UTC(2026, 11, 14);
const week = (changes: Partial<Parameters<typeof weekSummaryText>[0]> = {}) => ({ weekStart: MONDAY, monsters: 0, xp: 0, items: 0, ...changes });

describe('weekSummaryText', () => {
  it('names the week and what was done in it', () => {
    expect(weekSummaryText(week({ monsters: 12_340, xp: 88_210, items: 312 })))
      .toBe('14 to 20 December: you helped defeat 12,340 monsters, gained 88,210 XP and found 312 items.');
  });

  it.each([
    [{ monsters: 1, items: 1 }, 'you helped defeat 1 monster and found 1 item.'],
    [{ xp: 5 }, 'you gained 5 XP.'],
    [{ items: 2 }, 'you found 2 items.'],
  ])('leaves out what is 0: %o', (part, text) => {
    expect(weekSummaryText(week(part))).toBe(`14 to 20 December: ${text}`);
  });

  it('names both months when the week crosses one, also over New Year', () => {
    expect(weekSummaryText(week({ weekStart: Date.UTC(2026, 8, 28), xp: 5 }))).toContain('28 September to 4 October: ');
    expect(weekSummaryText(week({ weekStart: Date.UTC(2026, 11, 28), xp: 5 }))).toContain('28 December to 3 January: ');
  });

  it('has nothing to say about an empty week', () => {
    expect(weekSummaryText(week())).toBeNull();
    expect(isEmptyWeek(week())).toBe(true);
    expect(isEmptyWeek(week({ items: 1 }))).toBe(false);
  });
});
