import { describe, it, expect } from 'vitest';
import { autoAcceptMatches, isAutoAcceptOn, sanitizePartyAutoAccept, MAX_AUTO_ACCEPT_USERS } from '../src/systems/SocialTypes.js';

describe('party auto-accept rules', () => {
  const stranger = { isFriend: false, isGuildmate: false };

  it('reads anything unreadable as "ask me"', () => {
    expect(sanitizePartyAutoAccept(undefined)).toEqual({ invites: {}, requests: {} });
    expect(sanitizePartyAutoAccept({ invites: { everyone: 'yes', users: 'bob' }, requests: null })).toEqual({ invites: {}, requests: {} });
  });

  it('keeps named players once each, within the cap', () => {
    const users = ['bob', 'bob', '', 7, ...Array.from({ length: 60 }, (_, i) => `p${i}`)];
    const rules = sanitizePartyAutoAccept({ invites: { users }, requests: {} });
    expect(rules.invites.users?.[0]).toBe('bob');
    expect(rules.invites.users).toHaveLength(MAX_AUTO_ACCEPT_USERS);
  });

  it('matches everyone, friends, guildmates or a named player', () => {
    expect(autoAcceptMatches({ everyone: true }, 'bob', stranger)).toBe(true);
    expect(autoAcceptMatches({ friends: true }, 'bob', stranger)).toBe(false);
    expect(autoAcceptMatches({ friends: true }, 'bob', { isFriend: true, isGuildmate: false })).toBe(true);
    expect(autoAcceptMatches({ guild: true }, 'bob', { isFriend: false, isGuildmate: true })).toBe(true);
    expect(autoAcceptMatches({ users: ['bob'] }, 'bob', stranger)).toBe(true);
    expect(autoAcceptMatches({ users: ['bob'] }, 'carol', stranger)).toBe(false);
  });

  it('says whether a rule takes anyone at all', () => {
    expect(isAutoAcceptOn({})).toBe(false);
    expect(isAutoAcceptOn({ users: [] })).toBe(false);
    expect(isAutoAcceptOn({ guild: true })).toBe(true);
  });
});
