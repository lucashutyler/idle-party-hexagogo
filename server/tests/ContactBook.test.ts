import { describe, expect, it } from 'vitest';
import { DEFAULT_PRIVACY } from '@idle-party-rpg/shared';
import type { ChatMessage } from '@idle-party-rpg/shared';
import { ContactBook, MAX_ACCEPTED_CONTACTS, MAX_MESSAGE_REQUESTS, MAX_RECENT_PARTY_MEMBERS, MAX_REQUEST_LINES, MESSAGE_REQUEST_TTL_MS } from '../src/game/social/ContactBook.js';

let nextId = 0;
const dm = (from: string, to: string, timestamp = 1000): ChatMessage =>
  ({ id: `m${nextId++}`, channelType: 'dm', channelId: to, senderUsername: from, text: 'hi', timestamp });

describe('ContactBook saves', () => {
  it('keeps every conversation of a save from before message requests', () => {
    const book = ContactBook.fromSave(undefined, 'ann', [dm('bob', 'ann'), dm('ann', 'cara'), { ...dm('dan', 'ann'), channelType: 'global' }]);
    expect(['bob', 'cara', 'dan', 'ann'].map(name => book.isAccepted(name))).toEqual([true, true, false, false]);
    expect(book.getPrivacy()).toEqual(DEFAULT_PRIVACY);
  });

  it('survives a save and load, and does not take declined players from the history', () => {
    const book = new ContactBook();
    book.setPrivacy({ directMessages: 'known', friendRequests: 'nobody', shareLocation: false });
    book.accept('bob');
    book.decline('cara');
    book.holdRequest(dm('dan', 'ann', Date.now()));
    book.notePartied('eve');
    const loaded = ContactBook.fromSave(JSON.parse(JSON.stringify(book.toSave())), 'ann', [dm('cara', 'ann')]);
    expect(loaded.toSave()).toEqual(book.toSave());
    expect(loaded.isAccepted('cara')).toBe(false);
  });

  it('loads a damaged save', () => {
    const book = ContactBook.fromSave({ accepted: [3, 'bob', 'bob'], declined: 'x', requests: [null, { username: 'dan' }, { username: 'dan', messages: [{}] }], recentParty: {}, privacy: 4 }, 'ann', []);
    expect(book.toSave()).toEqual({ privacy: DEFAULT_PRIVACY, accepted: ['bob'] });
  });
});

describe('ContactBook limits', () => {
  it('keeps the first lines of each stranger and the newest strangers', () => {
    const book = new ContactBook();
    const lines = Array.from({ length: MAX_REQUEST_LINES + 2 }, () => dm('spam', 'ann'));
    expect(lines.map(line => book.holdRequest(line) !== null)).toEqual([...Array(MAX_REQUEST_LINES).fill(true), false, false]);
    expect(book.getRequests(1000)[0].messages).toEqual(lines.slice(0, MAX_REQUEST_LINES));
    for (let i = 0; i < MAX_MESSAGE_REQUESTS; i++) book.holdRequest(dm(`p${i}`, 'ann'));
    expect(book.getRequests(1000)).toHaveLength(MAX_MESSAGE_REQUESTS);
    expect(book.getRequests(1000).some(r => r.username === 'spam')).toBe(false);
  });

  it('forgets a request nobody answered', () => {
    const book = new ContactBook();
    book.holdRequest(dm('bob', 'ann', 1000));
    expect(book.getRequests(1000 + MESSAGE_REQUEST_TTL_MS - 1)).toHaveLength(1);
    expect(book.getRequests(1000 + MESSAGE_REQUEST_TTL_MS)).toHaveLength(0);
  });

  it('caps the other lists, oldest out first', () => {
    const book = new ContactBook();
    for (let i = 0; i <= MAX_ACCEPTED_CONTACTS; i++) book.accept(`p${i}`);
    for (let i = 0; i <= MAX_RECENT_PARTY_MEMBERS; i++) book.notePartied(`p${i}`);
    expect([book.isAccepted('p0'), book.isAccepted('p1')]).toEqual([false, true]);
    expect(book.getRecentParty()).toHaveLength(MAX_RECENT_PARTY_MEMBERS);
    book.notePartied('p3');
    expect(book.getRecentParty().slice(0, 2)).toEqual(['p3', `p${MAX_RECENT_PARTY_MEMBERS}`]);
  });
});

it('follows a rename everywhere', () => {
  const book = new ContactBook();
  book.accept('bob');
  book.notePartied('bob');
  book.holdRequest(dm('bob', 'ann'));
  expect(book.rename('nobody', 'x')).toBe(false);
  expect(book.rename('bob', 'rob')).toBe(true);
  expect(JSON.stringify(book.toSave())).not.toContain('bob');
  expect(book.getRequests(1000)[0].messages[0].senderUsername).toBe('rob');
});
