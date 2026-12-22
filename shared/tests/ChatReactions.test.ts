import { describe, expect, it } from 'vitest';
import { CHAT_REACTIONS, DEFAULT_PRIVACY, MAX_CHAT_REACTIONS, applyChatReaction, canReactTo, isChatReaction, removedChatMessage, sanitizePrivacy } from '../src/index';
import type { ChatMessage, ChatReaction } from '../src/index';

const line: ChatMessage = { id: 'm1', channelType: 'global', channelId: 'global', senderUsername: 'ann', text: 'hi', timestamp: 1 };

describe('applyChatReaction', () => {
  it('adds, counts per emoji, and takes back', () => {
    const one = applyChatReaction(undefined, { emoji: '👍', username: 'ann', on: true })!;
    const two = applyChatReaction(one, { emoji: '👍', username: 'bob', on: true })!;
    expect(two).toEqual([{ emoji: '👍', by: ['ann', 'bob'] }]);
    expect(applyChatReaction(two, { emoji: '👍', username: 'ann', on: false })).toEqual([{ emoji: '👍', by: ['bob'] }]);
    expect(applyChatReaction([{ emoji: '👍', by: ['bob'] }], { emoji: '👍', username: 'bob', on: false })).toEqual([]);
  });

  it('is null when nothing would change', () => {
    expect(applyChatReaction([{ emoji: '👍', by: ['ann'] }], { emoji: '👍', username: 'ann', on: true })).toBeNull();
    expect(applyChatReaction(undefined, { emoji: '👍', username: 'ann', on: false })).toBeNull();
  });

  it('holds only so many, and still lets one be taken back', () => {
    const full: ChatReaction[] = [{ emoji: '👍', by: Array.from({ length: MAX_CHAT_REACTIONS }, (_, i) => `p${i}`) }];
    expect(applyChatReaction(full, { emoji: '😢', username: 'ann', on: true })).toBeNull();
    expect(applyChatReaction(full, { emoji: '👍', username: 'p0', on: false })![0].by).toHaveLength(MAX_CHAT_REACTIONS - 1);
  });
});

describe('what can be reacted to', () => {
  it('takes only the listed emoji', () => {
    expect(CHAT_REACTIONS.every(isChatReaction)).toBe(true);
    for (const bad of ['🔥', '<b>', '', null, 3]) expect(isChatReaction(bad)).toBe(false);
  });

  it('leaves out server lines, guild notices and removed lines', () => {
    expect(canReactTo(line)).toBe(true);
    expect(canReactTo({ ...line, channelType: 'server' })).toBe(false);
    expect(canReactTo({ ...line, kind: 'motd' })).toBe(false);
    expect(canReactTo({ ...line, removed: 'officer' })).toBe(false);
  });

  it('drops reactions with the text of a removed line', () => {
    const removed = removedChatMessage({ ...line, reactions: [{ emoji: '👍', by: ['bob'] }], reactedAt: 5 }, 'officer');
    expect(removed.reactions).toBeUndefined();
    expect(removed.reactedAt).toBeUndefined();
  });
});

describe('sanitizePrivacy', () => {
  it('keeps valid choices and takes the default for anything else', () => {
    const chosen = { directMessages: 'nobody', friendRequests: 'nobody', shareLocation: false } as const;
    expect(sanitizePrivacy(chosen)).toEqual(chosen);
    for (const bad of [undefined, null, 'x', { directMessages: 'x', friendRequests: 1, shareLocation: 'no' }]) expect(sanitizePrivacy(bad)).toEqual(DEFAULT_PRIVACY);
  });
});
