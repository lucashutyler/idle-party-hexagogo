import { describe, expect, it } from 'vitest';
import { DEFAULT_GUILD_BANK_LIMITS, GUILD_ACHIEVEMENTS, GUILD_BANK_MAX_STACK, cleanGuildEventTitle, guildBankDay, parseGuildBankLimits } from '../src/index.js';

describe('guild bank limits', () => {
  it('reads a whole set and drops anything else in it', () => {
    expect(parseGuildBankLimits({ ...DEFAULT_GUILD_BANK_LIMITS, leader: { items: 0, gold: 0 } })).toEqual(DEFAULT_GUILD_BANK_LIMITS);
    const open = { officer: { items: null, gold: null }, member: { items: 0, gold: 0 }, recruit: { items: 1, gold: 1 } };
    expect(parseGuildBankLimits(open)).toEqual(open);
  });

  it.each([
    [null], ['x'], [{}], [{ officer: DEFAULT_GUILD_BANK_LIMITS.officer }],
    ...[-1, 1.5, '5', undefined, NaN, Infinity, GUILD_BANK_MAX_STACK + 1].map(items => [{ ...DEFAULT_GUILD_BANK_LIMITS, member: { items, gold: 0 } }]),
  ])('refuses %j', (value) => {
    expect(parseGuildBankLimits(value)).toBeNull();
  });

  it('changes day at midnight UTC', () => {
    expect(guildBankDay(Date.UTC(2026, 0, 2)) - guildBankDay(Date.UTC(2026, 0, 2) - 1)).toBe(1);
  });
});

describe('guild achievements and events', () => {
  it('has an id for each achievement once', () => {
    expect(new Set(GUILD_ACHIEVEMENTS.map(a => a.id)).size).toBe(GUILD_ACHIEVEMENTS.length);
  });

  it('puts an event name on one line without direction controls', () => {
    expect(cleanGuildEventTitle(' Raid\n \u202Enight ')).toBe('Raid night');
  });
});
