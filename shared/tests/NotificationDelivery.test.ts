import { describe, expect, it } from 'vitest';
import { DIGEST_EVENT_KEY, bossNoticeId, parseNotificationPreferences, parsePushTarget, pushNavigationWithoutEntry } from '../src/index.js';

describe('digest cadence in preferences', () => {
  it('keeps known choices and drops the rest', () => {
    expect(parseNotificationPreferences({ cadence: { email: 'daily', browser_push: 'weekly', in_app: 'hourly', discord: 'hourly' } }).cadence).toEqual({ email: 'daily', discord: 'hourly' });
    expect(parseNotificationPreferences({ cadence: 'daily' })).not.toHaveProperty('cadence');
    expect(parseNotificationPreferences({})).not.toHaveProperty('cadence');
  });
});

describe('parsePushTarget', () => {
  it('takes an id with an event the game knows, and nothing else that came along', () => {
    expect(parsePushTarget({ id: 'a-1', eventKey: 'dm_received', url: 'https://evil.test' })).toEqual({ id: 'a-1', eventKey: 'dm_received' });
    expect(parsePushTarget({ id: 'a-1', eventKey: DIGEST_EVENT_KEY })).not.toBeNull();
  });

  it.each([
    [null], ['x'], [{}], [{ id: 'a' }], [{ id: 'a', eventKey: 'javascript:alert(1)' }], [{ id: '<img>', eventKey: 'dm_received' }],
    [{ id: 'x'.repeat(65), eventKey: 'dm_received' }], [{ id: 'a', eventKey: 'constructor' }], [{ id: null, eventKey: 'dm_received' }],
  ])('refuses %j', raw => { expect(parsePushTarget(raw)).toBeNull(); });
});

describe('pushNavigationWithoutEntry', () => {
  it.each([
    ['dm_received', 'chat'], ['trade_proposed', 'party'], ['party_invite_received', 'party'], ['guild_kicked', 'guild'],
    ['world_announcement', 'chat'], ['friend_request_accepted', 'none'], [DIGEST_EVENT_KEY, 'none'],
  ])('%s leads to %s', (eventKey, kind) => { expect(pushNavigationWithoutEntry({ id: 'a', eventKey })).toEqual({ kind }); });

  it('passes on which boss a notice is about', () => {
    const id = bossNoticeId({ id: 'The Warden: 1, of Tides. '.repeat(5), startsAt: 1_800_000_000_000 });
    const target = parsePushTarget({ id, eventKey: 'boss_rising' });
    expect(pushNavigationWithoutEntry(target!)).toEqual({ kind: 'boss', noticeId: id });
  });
});
