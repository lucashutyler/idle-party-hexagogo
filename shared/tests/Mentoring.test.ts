import { describe, expect, it } from 'vitest';
import { activeMentoring, changeGameRules, everyGameRule, gameRulesIssues, mentorXpPercent, rewardFactor } from '../src/index.js';
import type { MentoringRules } from '../src/index.js';

const rules: MentoringRules = { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 12 };
const mentor = { level: 30, mentor: true as const };
const newcomer = { level: 10 };
const between = { level: 20 };

const percent = (member: object, players: object[], monsters: { level?: number }[] = [{ level: 15 }]) =>
  mentorXpPercent({ rules, players, monsters, member } as Parameters<typeof mentorXpPercent>[0]);

describe('mentorXpPercent', () => {
  it('pays the mentor and the new player, and nobody else', () => {
    const party = [mentor, newcomer, between];
    expect(party.map(member => percent(member, party))).toEqual([12, 12, 0]);
  });

  it('needs both, at the levels asked for', () => {
    expect(percent(newcomer, [newcomer, { level: 30 }])).toBe(0);
    expect(percent(newcomer, [newcomer, { level: 29, mentor: true }])).toBe(0);
    expect(percent(mentor, [mentor, { level: 11 }])).toBe(0);
    expect(percent(mentor, [mentor])).toBe(0);
  });

  it('stays the same with two mentors', () => {
    const party = [mentor, { ...mentor, level: 60 }, newcomer];
    expect(party.map(member => percent(member, party))).toEqual([12, 12, 12]);
  });

  it('stops when any monster is more than 5 levels above the highest new player', () => {
    const party = [mentor, { level: 2 }, { level: 6 }];
    expect(percent(party[1], party, [{ level: 11 }, {}])).toBe(12);
    expect(percent(party[1], party, [{ level: 3 }, { level: 12 }])).toBe(0);
  });

  it('never counts a hire', () => {
    const hire = { level: 3, isHenchman: true };
    expect(percent(mentor, [mentor, hire])).toBe(0);
    expect(percent(hire, [mentor, newcomer, hire])).toBe(0);
    expect(percent(newcomer, [newcomer, { ...mentor, isHenchman: true }])).toBe(0);
  });

  it('adds to events and boosters, at most 25', () => {
    expect(rewardFactor('xpPercent', { xpPercent: 50 }, { xpPercent: 20 }, 12)).toBeCloseTo(1.82);
    expect(rewardFactor('xpPercent', undefined, undefined, 900)).toBe(1.25);
    expect(rewardFactor('xpPercent', undefined)).toBe(1);
  });
});

describe('game rules', () => {
  it('are off until authored', () => {
    expect(everyGameRule()).toEqual({ mentoring: null, economy: null });
    expect(gameRulesIssues(undefined)).toEqual([]);
    expect(gameRulesIssues({ mentoring: null })).toEqual([]);
    expect(activeMentoring({})).toBeNull();
    expect(activeMentoring({ mentoring: rules })).toEqual(rules);
    expect(activeMentoring({ mentoring: { ...rules, xpPercent: 400 } })).toBeNull();
  });

  it.each([
    [[], 'must be an object'],
    [{ mentoring: 5 }, 'Mentoring: must be an object'],
    [{ taxes: {} }, "'taxes' is not a section"],
    [{ mentoring: { ...rules, bonus: 1 } }, 'unknown field(s): bonus'],
    [{ mentoring: { ...rules, xpPercent: 26 } }, 'xpPercent must be a whole number from 1 to 25'],
    [{ mentoring: { ...rules, xpPercent: 2.5 } }, 'xpPercent'],
    [{ mentoring: { mentorMinLevel: 30, xpPercent: 5 } }, 'newcomerMaxLevel'],
    [{ mentoring: { ...rules, newcomerMaxLevel: 201 } }, 'newcomerMaxLevel'],
    [{ mentoring: { ...rules, mentorMinLevel: 14 } }, 'at least 5 above'],
  ])('refuses %j', (raw, message) => {
    expect(gameRulesIssues(raw).map(issue => issue.message).join(' ')).toContain(message);
    expect(changeGameRules({}, raw)).toMatchObject({ error: expect.stringContaining(message) });
  });

  it('let a section of a newer build be cleared, but not set or made up', () => {
    const held = { mentoring: rules, taxes: { rate: 5 } };
    expect(everyGameRule(held)).toEqual({ mentoring: rules, economy: null });
    expect(gameRulesIssues(held)).toHaveLength(1);
    expect(changeGameRules(held, { taxes: null })).toEqual({ changed: { taxes: null } });
    expect(gameRulesIssues({ ...held, taxes: null })).toEqual([]);
    expect(changeGameRules(held, { taxes: { rate: 6 } })).toHaveProperty('error');
    expect(changeGameRules({ mentoring: rules }, { mentorign: null })).toEqual({ error: "'mentorign' is not a section of the game rules." });
  });

  it('change only what a patch names', () => {
    const live = { mentoring: rules };
    expect(changeGameRules(live, {})).toEqual({ changed: {} });
    expect(changeGameRules(live, { mentoring: { xpPercent: 20 } })).toEqual({ changed: { mentoring: { ...rules, xpPercent: 20 } } });
    expect(changeGameRules(live, { mentoring: null })).toEqual({ changed: { mentoring: null } });
    expect(live.mentoring).toBe(rules);
    expect(changeGameRules({ mentoring: null }, { mentoring: { xpPercent: 20 } })).toHaveProperty('error');
    expect(changeGameRules(live, { mentoring: { xpPercent: null } })).toHaveProperty('error');
  });
});
