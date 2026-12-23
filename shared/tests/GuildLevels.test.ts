import { describe, expect, it } from 'vitest';
import {
  BASE_GUILD_LIMITS, activeGuildLevels, changeGameRules, guildLevelAt, guildLevelsProblems, guildLimits, guildPerkNeeds, guildPointsAt, guildPointsLeft,
} from '../src/index.js';
import type { GuildLevelRules, GuildPerkDefinition } from '../src/index.js';

const perk = (id: string, parts: Partial<GuildPerkDefinition> = {}): GuildPerkDefinition =>
  ({ id, name: `Perk ${id}`, description: 'More room.', level: 1, cost: 1, effect: { kind: 'bank_slots', amount: 100 }, ...parts });
const RULES: GuildLevelRules = {
  killXp: { trash: 1 }, clearXp: 0, memberDailyCap: 10,
  levels: [{ xp: 10 }, { xp: 30, points: 0 }, { xp: 60, points: 5 }],
  perks: [perk('a'), perk('b', { requires: ['a'], level: 3 })],
};
const withPerks = (...perks: unknown[]) => ({ ...RULES, perks });

describe('the checks', () => {
  it('pass good rules, with every tier and with none', () => {
    expect(guildLevelsProblems(RULES)).toEqual([]);
    expect(guildLevelsProblems({ ...RULES, killXp: {}, perks: [] })).toEqual([]);
    expect(guildLevelsProblems({ ...RULES, killXp: { trash: 0, elite: 1, boss: 2, raid: 3 } })).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['nothing', null, 'must be an object'],
    ['a field left out', { ...RULES, clearXp: undefined }, 'clearXp'],
    ['an unknown field', { ...RULES, partyXp: 5 }, 'partyXp'],
    ['an unknown tier', { ...RULES, killXp: { giant: 1 } }, 'giant'],
    ['a part of a point', { ...RULES, killXp: { trash: 0.5 } }, 'killXp.trash'],
    ['no cap', { ...RULES, memberDailyCap: 0 }, 'memberDailyCap'],
    ['no levels', { ...RULES, levels: [] }, 'levels must be a list'],
    ['too many levels', { ...RULES, levels: Array.from({ length: 101 }, (_, i) => ({ xp: i + 1 })) }, 'levels must be a list'],
    ['levels that don\'t rise', { ...RULES, levels: [{ xp: 10 }, { xp: 10 }] }, 'levels[1] (level 3) xp must be more'],
    ['too many points', { ...RULES, levels: [{ xp: 10, points: 21 }] }, 'points'],
    ['a level that isn\'t one', { ...RULES, levels: [5] }, 'levels entry 0'],
    ['no perk list', { ...RULES, perks: undefined }, 'perks must be a list'],
    ['a perk with no id', withPerks({ ...perk('a'), id: undefined }), 'needs an id'],
    ['a perk id every object has', withPerks(perk('constructor')), 'needs an id'],
    ['a perk twice', withPerks(perk('a'), perk('a')), 'there twice'],
    ['a perk with no name', withPerks(perk('a', { name: ' ' })), 'needs a name'],
    ['hidden characters', withPerks(perk('a', { name: 'Ba\u202enk' })), 'needs a name'],
    ['a long description', withPerks(perk('a', { description: 'x'.repeat(201) })), 'needs a description'],
    ['a perk past the last level', withPerks(perk('a', { level: 5 })), 'from 1 to 4'],
    ['a perk with a free-form effect', withPerks(perk('a', { effect: { kind: 'party_xp', amount: 5 } as never })), 'effect kind must be one of: bank_slots, event_slots, hall_style'],
    ['an amount on a look for the hall', withPerks(perk('a', { effect: { kind: 'hall_style', amount: 1 } as never })), 'amount'],
    ['too large an effect', withPerks(perk('a', { effect: { kind: 'event_slots', amount: 11 } })), 'from 1 to 10'],
    ['a perk that requires nothing there', withPerks(perk('a', { requires: ['z'] })), 'requires \'z\''],
    ['a perk that requires itself', withPerks(perk('a', { requires: ['a'] })), 'require each other: a'],
    ['a loop', withPerks(perk('a', { requires: ['c'] }), perk('b', { requires: ['a'] }), perk('c', { requires: ['b'] }), perk('d')), 'require each other: a, b, c.'],
  ])('name %s', (_what, raw, problem) => {
    expect(guildLevelsProblems(raw).join(' ')).toContain(problem);
  });

  it('pass perks that share a requirement', () => {
    expect(guildLevelsProblems(withPerks(perk('d', { requires: ['b', 'c'] }), perk('b', { requires: ['a'] }), perk('c', { requires: ['a'] }), perk('a')))).toEqual([]);
  });

  it('keep unusable rules out of the game', () => {
    expect(activeGuildLevels({ guildLevels: RULES })).toBe(RULES);
    expect(activeGuildLevels({ guildLevels: { ...RULES, levels: [] } })).toBeNull();
    expect(activeGuildLevels({ guildLevels: null })).toBeNull();
    expect(activeGuildLevels(undefined)).toBeNull();
  });

  it('let one field change on its own, checked against the rest', () => {
    expect(changeGameRules({ guildLevels: RULES }, { guildLevels: { clearXp: 7 } })).toEqual({ changed: { guildLevels: { ...RULES, clearXp: 7 } } });
    expect(changeGameRules({ guildLevels: RULES }, { guildLevels: { levels: [{ xp: 10 }] } })).toMatchObject({ error: expect.stringContaining('Guild levels: Perk \'b\' level') });
    expect(changeGameRules({}, { guildLevels: { clearXp: 7 } })).toHaveProperty('error');
  });
});

describe('levels and points', () => {
  it('come from the total', () => {
    expect([0, 9, 10, 29, 30, 60, 1e9].map(xp => guildLevelAt(RULES, xp))).toEqual([1, 1, 2, 2, 3, 4, 4]);
    expect([1, 2, 3, 4].map(level => guildPointsAt(RULES, level))).toEqual([0, 1, 1, 6]);
  });

  it('count what was bought at today\'s cost, never below nothing, and skip perks that are gone', () => {
    expect(guildPointsLeft(RULES, { level: 4, owned: ['a', 'gone'] })).toBe(5);
    expect(guildPointsLeft({ ...RULES, perks: [perk('a', { cost: 50 })] }, { level: 2, owned: ['a'] })).toBe(0);
  });

  it('say what a perk still needs', () => {
    expect(guildPerkNeeds(RULES, { level: 1, owned: [] }, RULES.perks[1])).toEqual(['Needs guild level 3', 'Needs Perk a', 'Needs 1 point']);
    expect(guildPerkNeeds(RULES, { level: 4, owned: ['a'] }, RULES.perks[1])).toEqual([]);
  });
});

describe('limits', () => {
  it('add up what was bought, up to the most there can be', () => {
    expect(guildLimits(RULES, [])).toEqual(BASE_GUILD_LIMITS);
    expect(guildLimits(RULES, ['a', 'gone'])).toEqual({ ...BASE_GUILD_LIMITS, bankSlots: 200 });
    const many = { ...RULES, perks: ['a', 'b', 'c'].flatMap(id => [perk(id), perk(`${id}2`, { effect: { kind: 'event_slots', amount: 10 } })]) };
    expect(guildLimits(many, many.perks.map(p => p.id))).toEqual({ bankSlots: 300, eventSlots: 30 });
  });
});
