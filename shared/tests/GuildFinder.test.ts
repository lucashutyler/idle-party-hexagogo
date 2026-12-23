import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GUILD_LIST_QUERY, canRemoveGuildMessage, guildMuteText, guildWeekEnd, guildWeekStart, isChatMention, isGuildMuteMinutes, isMuteActive, parseGuildListQuery, removedChatMessage, waitText,
} from '../src/index.js';
import type { ChatMessage } from '../src/index.js';

describe('guild list query', () => {
  it('reads anything unreadable as no filter', () => {
    for (const junk of [undefined, null, 'x', 7, { search: 5, size: 'huge', activity: [], focus: 'war', page: -2 }, { page: 1.5 }]) {
      expect(parseGuildListQuery(junk)).toEqual(DEFAULT_GUILD_LIST_QUERY);
    }
  });

  it('keeps what fits and trims the search', () => {
    expect(parseGuildListQuery({ search: ` \u202E${'a'.repeat(50)}`, size: 'small', activity: 'week', focus: 'dungeons', page: 2 }))
      .toEqual({ search: 'a'.repeat(20), size: 'small', activity: 'week', focus: 'dungeons', page: 2 });
  });
});

describe('guild week', () => {
  it('starts on Monday at midnight UTC', () => {
    const monday = Date.UTC(2026, 11, 21);
    expect(guildWeekStart(monday)).toBe(monday);
    expect(guildWeekStart(monday - 1)).toBe(Date.UTC(2026, 11, 14));
    expect(guildWeekStart(Date.UTC(2026, 11, 27, 23, 59))).toBe(monday);
    expect(guildWeekEnd(monday)).toBe(Date.UTC(2026, 11, 28));
  });
});

describe('guild mutes', () => {
  it('take only the offered lengths and end on time', () => {
    expect([15, 60, 1440, null].every(isGuildMuteMinutes)).toBe(true);
    expect([0, 16, '15', undefined, Infinity].some(isGuildMuteMinutes)).toBe(false);
    expect(isMuteActive({ until: 10 }, 9)).toBe(true);
    expect(isMuteActive({ until: 10 }, 10)).toBe(false);
    expect(isMuteActive({ until: null }, 1e15)).toBe(true);
  });

  it('say how long is left', () => {
    expect(guildMuteText({ until: 1 }, 0, false)).toBe('You can post in guild chat again in 1 min.');
    expect(guildMuteText({ until: 90 * 60_000 }, 0, false)).toBe('You can post in guild chat again in 1 h 30 min.');
    expect(guildMuteText({ until: 24 * 60 * 60_000 }, 0, false)).toBe('You can post in guild chat again in 24 h.');
    expect(guildMuteText({ until: null }, 0, false)).toBe('You can\'t post in guild chat until your mute is lifted.');
    expect(guildMuteText({ until: 1 }, 0, true)).toBe('You can post in guild or alliance chat again in 1 min.');
    expect(guildMuteText({ until: null }, 0, true)).toBe('You can\'t post in guild or alliance chat until your mute is lifted.');
  });
});

describe('waitText', () => {
  it.each([
    [47 * 60 + 59, '47 h 59 min'], [48 * 60, '2 days'], [48 * 60 + 1, '2 days 1 h'], [51 * 60, '2 days 3 h'], [7 * 24 * 60 - 1, '7 days'], [7 * 24 * 60, '7 days'],
  ])('says %i minutes as %s', (minutes, text) => {
    expect(waitText(minutes * 60_000)).toBe(text);
  });
});

describe('canRemoveGuildMessage', () => {
  it('needs the permission and a lower rank, a sender who left, or the reader\'s own line', () => {
    const info = { permissions: { officer: ['moderate_chat' as const], member: [], recruit: [] } };
    expect(canRemoveGuildMessage(info, 'officer', 'member', false)).toBe(true);
    expect(canRemoveGuildMessage(info, 'officer', null, false)).toBe(true);
    expect(canRemoveGuildMessage(info, 'officer', 'officer', true)).toBe(true);
    expect(canRemoveGuildMessage(info, 'officer', 'officer', false)).toBe(false);
    expect(canRemoveGuildMessage(info, 'officer', 'leader', false)).toBe(false);
    expect(canRemoveGuildMessage(info, 'member', 'recruit', false)).toBe(false);
    expect(canRemoveGuildMessage(info, 'member', 'member', true)).toBe(false);
  });
});

describe('removedChatMessage', () => {
  it('leaves nothing of the text, and no longer mentions anyone', () => {
    const line: ChatMessage = { id: 'm', channelType: 'guild', channelId: 'g', senderUsername: 'bob', text: '@alice rude', timestamp: 1 };
    const removed = removedChatMessage(line, 'staff');
    expect(removed).toMatchObject({ id: 'm', removed: 'staff', text: 'Message removed by the game staff' });
    expect(line.text).toBe('@alice rude');
    expect(isChatMention({ ...removed, text: '@alice rude' }, 'alice')).toBe(false);
  });
});
