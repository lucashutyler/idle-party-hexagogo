import { describe, expect, it } from 'vitest';
import {
  MAX_BOSS_SCHEDULES, bossCountProblem, bossNoticeId, bossRisesText, bossScheduleProblems, bossTimeInSummary, isBossEncounter, resolveEncounter, schedulesOverlap, shownAppearance,
} from '../src/index.js';
import type { BossSchedule, EncounterDefinition, MonsterDefinition, WorldEventSchedule } from '../src/index.js';

const FRIDAY = Date.parse('2027-01-01T00:00:00Z');
const HOUR = 3_600_000;
const weekly = (days: number[], time: string, durationMinutes: number): WorldEventSchedule => ({ kind: 'weekly', days, time, durationMinutes });
const once = (startsAt: number, endsAt: number): WorldEventSchedule => ({ kind: 'once', startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() });
const boss = (changes: Record<string, unknown> = {}): BossSchedule => ({
  id: 'warden', name: 'Warden', description: 'Rises.', tileId: 'r1', encounterId: 'court', schedule: weekly([5], '18:00', 60), ...changes,
});

describe('bossScheduleProblems', () => {
  it('accepts the least and the most a boss can have', () => {
    expect(bossScheduleProblems(boss())).toEqual([]);
    expect(bossScheduleProblems(boss({
      icon: 'X', announceMinutes: 0, rewardXp: 0, rewardGold: 5, rewards: [{ itemId: 'gem', chance: 0.5, minQty: 1, maxQty: 3, classRestriction: ['Mage'] }],
    }))).toEqual([]);
  });

  it.each([
    ['nothing', null, 'must be an object'],
    ['a misspelt field', boss({ rewardXP: 5 }), "'rewardXP'"],
    ['a misspelt schedule field', boss({ schedule: { ...weekly([5], '18:00', 60), timezone: 'UTC' } }), "'timezone'"],
    ['an id that names a built-in', boss({ id: 'constructor' }), 'id must'],
    ['no name', boss({ name: ' ' }), 'name must'],
    ['no room', boss({ tileId: '' }), 'tileId'],
    ['no encounter', boss({ encounterId: undefined }), 'encounterId'],
    ['no schedule', boss({ schedule: undefined }), ''],
    ['an announcement too early', boss({ announceMinutes: 61 }), 'announceMinutes'],
    ['part of an XP', boss({ rewardXp: 1.5 }), 'rewardXp'],
    ['gold taken away', boss({ rewardGold: -1 }), 'rewardGold'],
    ['a reward that never drops', boss({ rewards: [{ itemId: 'gem', chance: 0 }] }), 'reward 1 chance'],
    ['too many rewards', boss({ rewards: Array(13).fill({ itemId: 'gem', chance: 1 }) }), 'at most 12'],
  ])('refuses %s', (_what, raw, message) => {
    const problems = bossScheduleProblems(raw);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join(' ')).toContain(message);
  });

  it('caps how many there are', () => {
    expect(bossCountProblem(MAX_BOSS_SCHEDULES)).toBeNull();
    expect(bossCountProblem(MAX_BOSS_SCHEDULES + 1)).toContain(String(MAX_BOSS_SCHEDULES));
  });
});

describe('schedulesOverlap', () => {
  it.each([
    ['the same hour', weekly([5], '18:00', 60), weekly([5], '18:30', 60), true],
    ['back to back', weekly([5], '18:00', 60), weekly([5], '19:00', 60), false],
    ['other days', weekly([5], '18:00', 60), weekly([4], '18:00', 60), false],
    ['over midnight at the end of the week', weekly([6], '23:30', 60), weekly([0], '00:00', 30), true],
    ['once inside a weekly run', once(FRIDAY + 18.5 * HOUR, FRIDAY + 18.6 * HOUR), weekly([5], '18:00', 60), true],
    ['once between weekly runs', once(FRIDAY + 20 * HOUR, FRIDAY + 30 * HOUR), weekly([5], '18:00', 60), false],
    ['two single runs apart', once(FRIDAY, FRIDAY + HOUR), once(FRIDAY + 5 * HOUR, FRIDAY + 6 * HOUR), false],
    ['two single runs together', once(FRIDAY, FRIDAY + 2 * HOUR), once(FRIDAY + HOUR, FRIDAY + 6 * HOUR), true],
  ])('%s', (_what, a, b, expected) => {
    expect(schedulesOverlap(a, b)).toBe(expected);
    expect(schedulesOverlap(b, a)).toBe(expected);
  });
});

describe('isBossEncounter', () => {
  const MONSTERS = { rat: { tier: 'trash' as const }, king: { tier: 'boss' as const }, god: { tier: 'raid' as const } };
  const pool = (...entries: [string, number][]): EncounterDefinition => ({ id: 'e', name: 'E', type: 'random', monsterPool: entries.map(([monsterId, min]) => ({ monsterId, min, max: 2 })) });

  it('needs a boss in every fight the encounter can roll', () => {
    expect(isBossEncounter({ id: 'e', name: 'E', type: 'explicit', placements: [{ monsterId: 'rat', gridPosition: 0 }, { monsterId: 'king', gridPosition: 1 }] }, MONSTERS)).toBe(true);
    expect(isBossEncounter(pool(['rat', 1], ['god', 1]), MONSTERS)).toBe(true);
    expect(isBossEncounter(pool(['rat', 1], ['king', 0]), MONSTERS)).toBe(false);
    expect(isBossEncounter(pool(['god', 0], ['king', 0]), MONSTERS)).toBe(false);
    expect(isBossEncounter(pool(['god', 0], ['king', 1]), MONSTERS)).toBe(true);
    expect(isBossEncounter(pool(), MONSTERS)).toBe(false);
    expect(isBossEncounter(pool(['toString', 1]), MONSTERS)).toBe(false);
  });

  const monster = (id: string, tier: 'trash' | 'boss'): MonsterDefinition => ({ id, name: id, hp: 1, damage: 1, damageType: 'physical', xp: 1, goldMin: 0, goldMax: 0, tier });
  const FIGHTERS: Record<string, MonsterDefinition> = Object.fromEntries([monster('king', 'boss'), ...['a', 'b', 'c'].map(id => monster(id, 'trash'))].map(m => [m.id, m]));
  it.each<[string, [string, number, number][], number | undefined, boolean]>([
    ['more kinds than places, so the trim can drop the boss', [['king', 1, 1], ['a', 1, 1], ['b', 1, 1], ['c', 1, 1]], 3, false],
    ['a place for every kind', [['king', 1, 1], ['a', 1, 1], ['b', 1, 1], ['c', 1, 1]], 4, true],
    ['large counts trimmed around the boss', [['king', 1, 1], ['a', 3, 9], ['b', 2, 9]], 3, true],
    ['one that never comes takes no place', [['king', 1, 1], ['a', 1, 1], ['b', 0, 0]], 2, true],
    ['no places at all', [['king', 1, 1]], 0, false],
    ['the usual limit', [['king', 1, 1], ['a', 9, 9]], undefined, true],
  ])('agrees with what is rolled: %s', (_what, entries, roomMax, expected) => {
    const encounter: EncounterDefinition = { id: 'e', name: 'E', type: 'random', monsterPool: entries.map(([monsterId, min, max]) => ({ monsterId, min, max })), ...(roomMax !== undefined ? { roomMax } : {}) };
    expect(isBossEncounter(encounter, FIGHTERS)).toBe(expected);
    const rolls = Array.from({ length: 200 }, () => resolveEncounter(encounter, FIGHTERS).some(m => m.id === 'king'));
    expect(rolls.every(Boolean)).toBe(expected);
  });

  it('does not count on a boss that may find no free cell', () => {
    const placed = (count: number): EncounterDefinition => ({
      id: 'e', name: 'E', type: 'explicit', gridShape: { cols: 3, rows: 3 },
      placements: Array.from({ length: count }, (_, i) => ({ monsterId: i === count - 1 ? 'king' : 'a', gridPosition: i })),
    });
    expect([isBossEncounter(placed(9), FIGHTERS), isBossEncounter(placed(10), FIGHTERS)]).toEqual([true, false]);
    expect(resolveEncounter(placed(10), FIGHTERS).some(m => m.id === 'king')).toBe(false);
  });
});

describe('shownAppearance', () => {
  const start = FRIDAY + 18 * HOUR;
  it('starts at the announcement and ends with the boss', () => {
    const at = (now: number, changes = {}) => shownAppearance(boss(changes), now);
    expect(at(start - 10 * 60_000 - 1)).toBeNull();
    expect(at(start - 10 * 60_000)).toEqual({ startsAt: start, endsAt: start + HOUR });
    expect(at(start + HOUR - 1)).toEqual({ startsAt: start, endsAt: start + HOUR });
    expect(at(start + HOUR)).toBeNull();
    expect(at(start - 1, { announceMinutes: 0 })).toBeNull();
    expect(at(start, { announceMinutes: 0 })).not.toBeNull();
  });

  it('words the announcement', () => {
    expect(bossRisesText('The Warden', 'Gull Point', 10)).toBe('The Warden rises at Gull Point in 10 minutes.');
    expect(bossRisesText('The Warden', 'Gull Point', 1)).toContain('in 1 minute.');
    expect(bossRisesText('The Warden', null, 10)).toBe('The Warden rises in 10 minutes, in a room you haven\'t found.');
    expect(bossTimeInSummary('The Warden', 'Gull Point', FRIDAY + 12 * HOUR)).toBe('The Warden, at Gull Point from 1 Jan, 12:00 UTC.');
  });

  it('names each appearance in a way a tapped push can carry', () => {
    const ids = [bossNoticeId({ id: 'a', startsAt: 1 }), bossNoticeId({ id: 'a', startsAt: 2 }), bossNoticeId({ id: 'b, of: x '.repeat(14), startsAt: 1 })];
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^[\w-]{1,64}$/);
  });
});
