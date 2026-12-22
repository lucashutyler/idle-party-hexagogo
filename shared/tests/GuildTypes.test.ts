import { describe, expect, it } from 'vitest';
import {
  ASSIGNABLE_GUILD_RANKS, DEFAULT_GUILD_PERMISSIONS, GUILD_RANKS, cleanGuildDescription, cleanGuildMotd, guildRankAllows, guildRankOf, guildRanksToGive, outranks,
  parseGuildPermissions, parseGuildTag,
} from '../src/index.js';

describe('guild ranks', () => {
  it('orders ranks, and no rank is above itself', () => {
    expect(outranks('leader', 'officer') && outranks('officer', 'member') && outranks('member', 'recruit')).toBe(true);
    for (const rank of GUILD_RANKS) expect(outranks(rank, rank)).toBe(false);
    expect(outranks('recruit', 'member')).toBe(false);
  });

  it('takes the leader from the guild, and counts any other role it can\'t place as member', () => {
    const info = { leaderUsername: 'Testy' };
    expect(guildRankOf(info, { username: 'Testy', role: 'recruit' })).toBe('leader');
    expect(guildRankOf(info, { username: 'Mira', role: 'leader' })).toBe('member');
    expect(guildRankOf(info, { username: 'Mira', role: 'king' })).toBe('member');
    expect(guildRankOf(info, { username: 'Mira' })).toBe('member');
    expect(guildRankOf(info, { username: 'Mira', role: 'officer' })).toBe('officer');
  });

  it('lets members invite by default, as they always could', () => {
    expect(guildRankAllows({}, 'member', 'invite')).toBe(true);
    expect(guildRankAllows({}, 'member', 'kick')).toBe(false);
    expect(guildRankAllows({}, 'recruit', 'invite')).toBe(false);
    expect(guildRankAllows({ permissions: { officer: [], member: [], recruit: [] } }, 'leader', 'kick')).toBe(true);
  });

  it('only offers ranks below the actor\'s own, for someone below them', () => {
    expect(guildRanksToGive({}, 'leader', 'member')).toEqual(['officer', 'recruit']);
    expect(guildRanksToGive({}, 'officer', 'member')).toEqual(['recruit']);
    expect(guildRanksToGive({}, 'officer', 'officer')).toEqual([]);
    expect(guildRanksToGive({}, 'officer', 'leader')).toEqual([]);
    expect(guildRanksToGive({}, 'member', 'recruit')).toEqual([]);
  });
});

describe('parseGuildPermissions', () => {
  it('keeps the defaults as they are', () => {
    expect(parseGuildPermissions(DEFAULT_GUILD_PERMISSIONS)).toEqual(DEFAULT_GUILD_PERMISSIONS);
  });

  it('drops what a rank can\'t have, and anything unknown', () => {
    expect(parseGuildPermissions({ officer: ['kick', 'bank'], member: ['promote', 'invite', 'invite'], recruit: ['kick'] }))
      .toEqual({ officer: ['kick'], member: ['invite'], recruit: [] });
  });

  it.each([null, 'all', {}, { officer: [], member: [] }, { officer: [], member: [], recruit: 'invite' }])('refuses %j', (value) => {
    expect(parseGuildPermissions(value)).toBeNull();
  });

  it('has a list for every rank but the leader', () => {
    expect(Object.keys(DEFAULT_GUILD_PERMISSIONS)).toEqual([...ASSIGNABLE_GUILD_RANKS]);
  });
});

describe('guild text', () => {
  it.each([['ipr', 'IPR'], [' ab12c ', 'AB12C'], ['a', null], ['abcdef', null], ['a b', null], ['<b>', null], ['Écu', null], ['\u202Eabc', null]])('reads the tag %j as %j', (text, tag) => {
    expect(parseGuildTag(text)).toBe(tag);
  });

  it('puts the message on one line, without direction or control characters', () => {
    expect(cleanGuildMotd('  Raid\n\tat \u202E8\u0007 ')).toBe('Raid at 8');
  });

  it('keeps line breaks in a description, one blank line at most', () => {
    expect(cleanGuildDescription(' We are\r\nfriendly.  \n\n\n\nJoin\tus\u2066!\u0007 ')).toBe('We are\nfriendly.\n\nJoin us!');
  });

  it('cleans to the same text twice', () => {
    for (const text of ['a \u0007 b', 'x\u0007\n\u0007\n\ny', ' \u202E \n z ']) {
      expect(cleanGuildDescription(cleanGuildDescription(text))).toBe(cleanGuildDescription(text));
      expect(cleanGuildMotd(cleanGuildMotd(text))).toBe(cleanGuildMotd(text));
    }
  });
});
