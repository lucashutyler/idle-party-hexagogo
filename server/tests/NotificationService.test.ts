import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationService, OUTBOUND_LIMITS } from '../src/game/social/NotificationService.js';
import { InAppNotificationDriver } from '../src/game/social/InAppNotificationDriver.js';
import type { NotificationSystem } from '../src/game/social/NotificationSystem.js';
import type { NotificationChannelDriver, NotificationDeliveryContext } from '../src/game/social/NotificationService.js';
import type { NotificationChannel, NotificationPreferences } from '@idle-party-rpg/shared';
import { emptyNotificationPreferences } from '@idle-party-rpg/shared';

function makeDriver(channel: NotificationChannel) {
  const deliver = vi.fn((_ctx: NotificationDeliveryContext) => {});
  const driver: NotificationChannelDriver = { channel, deliver };
  return { driver, deliver };
}

describe('NotificationService', () => {
  let prefsByUser: Map<string, NotificationPreferences>;
  let inApp: ReturnType<typeof makeDriver>;
  let push: ReturnType<typeof makeDriver>;
  let email: ReturnType<typeof makeDriver>;
  let service: NotificationService;

  beforeEach(() => {
    prefsByUser = new Map();
    inApp = makeDriver('in_app');
    push = makeDriver('browser_push');
    email = makeDriver('email');
    service = new NotificationService(
      (username) => prefsByUser.get(username),
      [inApp.driver, push.driver, email.driver],
    );
  });

  it('dispatches to the registry default channel (in_app) when the player has no preferences', () => {
    service.notify('alice', 'party_invite_received', { title: 'Party invite', body: 'bob invited you' });
    expect(inApp.deliver).toHaveBeenCalledTimes(1);
    expect(push.deliver).not.toHaveBeenCalled();
    expect(email.deliver).not.toHaveBeenCalled();

    const ctx = inApp.deliver.mock.calls[0][0] as NotificationDeliveryContext;
    expect(ctx.username).toBe('alice');
    expect(ctx.entry.category).toBe('party');
    expect(ctx.entry.eventKey).toBe('party_invite_received');
    expect(ctx.entry.title).toBe('Party invite');
    expect(ctx.entry.readAt).toBeNull();
  });

  it('does not dispatch anything for an event whose default is off and no override is set', () => {
    service.notify('alice', 'party_member_joined', { title: 'Party', body: 'bob joined' });
    expect(inApp.deliver).not.toHaveBeenCalled();
    expect(push.deliver).not.toHaveBeenCalled();
    expect(email.deliver).not.toHaveBeenCalled();
  });

  it('respects a per-event channel override enabling multiple channels', () => {
    const prefs = emptyNotificationPreferences();
    prefs.events['party_invite_received'] = ['in_app', 'browser_push', 'email'];
    prefsByUser.set('alice', prefs);

    service.notify('alice', 'party_invite_received', { title: 'Party invite', body: 'bob invited you' });
    expect(inApp.deliver).toHaveBeenCalledTimes(1);
    expect(push.deliver).toHaveBeenCalledTimes(1);
    expect(email.deliver).toHaveBeenCalledTimes(1);
  });

  it('a master channelDisabled kill switch suppresses that channel even if the event enables it', () => {
    const prefs = emptyNotificationPreferences();
    prefs.events['party_invite_received'] = ['in_app', 'browser_push'];
    prefs.channelDisabled['browser_push'] = true;
    prefsByUser.set('alice', prefs);

    service.notify('alice', 'party_invite_received', { title: 'Party invite', body: 'bob invited you' });
    expect(inApp.deliver).toHaveBeenCalledTimes(1);
    expect(push.deliver).not.toHaveBeenCalled();
  });

  it('onlyChannels narrows a send, and never adds a channel the player has off', () => {
    const prefs = emptyNotificationPreferences();
    prefs.events['server_announcement'] = ['in_app', 'email'];
    prefsByUser.set('alice', prefs);

    service.notify('alice', 'server_announcement', { title: 'News', body: 'x', onlyChannels: ['browser_push', 'email'] });
    expect(email.deliver).toHaveBeenCalledTimes(1);
    expect(inApp.deliver).not.toHaveBeenCalled();
    expect(push.deliver).not.toHaveBeenCalled();
    expect(service.reaches('alice', 'server_announcement', 'email')).toBe(true);
    expect(service.reaches('alice', 'server_announcement', 'browser_push')).toBe(false);
  });

  it('silently drops unknown event keys', () => {
    service.notify('alice', 'not_a_real_event', { title: 'x', body: 'y' });
    expect(inApp.deliver).not.toHaveBeenCalled();
  });

  it('an event opted out entirely (empty channel list override) dispatches nowhere', () => {
    const prefs = emptyNotificationPreferences();
    prefs.events['party_invite_received'] = [];
    prefsByUser.set('alice', prefs);

    service.notify('alice', 'party_invite_received', { title: 'Party invite', body: 'bob invited you' });
    expect(inApp.deliver).not.toHaveBeenCalled();
  });

  it('a driver throwing does not prevent other drivers from being called', () => {
    const prefs = emptyNotificationPreferences();
    prefs.events['party_invite_received'] = ['in_app', 'browser_push'];
    prefsByUser.set('alice', prefs);
    inApp.deliver.mockImplementation(() => { throw new Error('boom'); });

    expect(() => service.notify('alice', 'party_invite_received', { title: 'x', body: 'y' })).not.toThrow();
    expect(push.deliver).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationService dedupe', () => {
  const vars = { title: 'Friend request', body: 'Testy sent you a friend request.' };
  const fromTesty = { dedupeKey: 'Testy', withinMs: 10 * 60_000 };
  let now: number;
  let inApp: ReturnType<typeof makeDriver>;
  let service: NotificationService;

  beforeEach(() => {
    now = 1_000_000;
    inApp = makeDriver('in_app');
    service = new NotificationService(() => undefined, [inApp.driver], () => now);
  });

  it('suppresses a repeat inside the window and delivers it after', () => {
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    now += 9 * 60_000;
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    expect(inApp.deliver).toHaveBeenCalledTimes(1);

    now += 60_001;
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    expect(inApp.deliver).toHaveBeenCalledTimes(2);
  });

  it('times the window from the last delivered one, not from suppressed repeats', () => {
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    for (let i = 0; i < 9; i++) {
      now += 60_000;
      service.notify('Quill', 'friend_request_received', vars, fromTesty);
    }
    now += 60_001;
    service.notify('Quill', 'friend_request_received', vars, fromTesty);

    expect(inApp.deliver).toHaveBeenCalledTimes(2);
  });

  it('keeps recipients, events and dedupe keys apart', () => {
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    service.notify('Mira', 'friend_request_received', vars, fromTesty);
    service.notify('Quill', 'friend_request_received', vars, { ...fromTesty, dedupeKey: 'Oskar' });
    service.notify('Quill', 'party_invite_received', vars, fromTesty);

    expect(inApp.deliver).toHaveBeenCalledTimes(4);
  });

  it('follows a rename in recipients and dedupe keys, never in the event', () => {
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    service.rename('friend_request_received', 'Zed');
    service.rename('Testy', 'Tess');
    service.rename('Quill', 'Quinn');
    service.notify('Quinn', 'friend_request_received', vars, { ...fromTesty, dedupeKey: 'Tess' });
    expect(inApp.deliver).toHaveBeenCalledTimes(1);
  });

  it('leaves calls without a dedupe key unchanged', () => {
    service.notify('Quill', 'friend_request_received', vars, fromTesty);
    service.notify('Quill', 'friend_request_received', vars);
    service.notify('Quill', 'friend_request_received', vars);

    expect(inApp.deliver).toHaveBeenCalledTimes(3);
  });

  it('forgets windows that have ended', () => {
    service.notify('Quill', 'friend_request_received', vars, { dedupeKey: 'Testy', withinMs: 1_000 });
    expect(service.dedupeKeyCount).toBe(1);

    now += 61_000;
    service.notify('Quill', 'party_invite_received', vars, { dedupeKey: 'Testy', withinMs: 1_000 });

    expect(service.dedupeKeyCount).toBe(1);
  });
});

describe('outbound limits', () => {
  let now: number;
  let inApp: ReturnType<typeof makeDriver>;
  let push: ReturnType<typeof makeDriver>;
  let email: ReturnType<typeof makeDriver>;
  let service: NotificationService;
  const dm = (user = 'Quill') => service.notify(user, 'dm_received', { title: 'Message from Testy', body: 'hi' });
  const titles = (driver: ReturnType<typeof makeDriver>) => driver.deliver.mock.calls.map(([ctx]) => ctx.entry.title);

  beforeEach(() => {
    now = 1_000_000;
    inApp = makeDriver('in_app');
    push = makeDriver('browser_push');
    email = makeDriver('email');
    const channels: NotificationChannel[] = ['in_app', 'browser_push', 'email'];
    service = new NotificationService(
      () => ({ events: { dm_received: channels, chat_mention: channels, quest_ready: channels }, channelDisabled: {} }),
      [inApp.driver, push.driver, email.driver],
      () => now,
    );
  });

  it('holds back a flood of pushes and emails, never the in-app entries', () => {
    for (let i = 0; i < 20; i++) dm();
    expect(inApp.deliver).toHaveBeenCalledTimes(20);
    expect(push.deliver).toHaveBeenCalledTimes(OUTBOUND_LIMITS.browser_push.limit);
    expect(email.deliver).toHaveBeenCalledTimes(OUTBOUND_LIMITS.email.limit);
  });

  it('says how many were held back on the next one, once', () => {
    for (let i = 0; i < 20; i++) dm();
    now += OUTBOUND_LIMITS.browser_push.windowMs + 1;
    dm();
    dm();
    expect(titles(push).slice(-2)).toEqual(['Message from Testy (and 15 more)', 'Message from Testy']);
    expect(titles(inApp).every(title => title === 'Message from Testy')).toBe(true);
  });

  it('forgets what it held back once that is old news', () => {
    for (let i = 0; i < 20; i++) dm();
    now += 3 * OUTBOUND_LIMITS.browser_push.windowMs;
    dm();
    expect(titles(push).at(-1)).toBe('Message from Testy');
  });

  it('keeps players and events apart, so mentions leave room for messages', () => {
    for (let i = 0; i < 6; i++) dm();
    dm('Mira');
    service.notify('Quill', 'quest_ready', { title: 'Quest ready', body: '' });
    service.notify('Quill', 'chat_mention', { title: 'Mentioned', body: '' });
    expect(titles(push).slice(-2)).toEqual(['Quest ready', 'Mentioned']);
  });
});

describe('NotificationService quiet hours', () => {
  const vars = { title: 'Message from bob', body: 'hi' };
  const quietHours = { enabled: true, startMinute: 22 * 60, endMinute: 8 * 60, timeZone: 'America/New_York' };
  const NIGHT = Date.UTC(2026, 0, 15, 4, 0);
  const DAY = Date.UTC(2026, 0, 15, 17, 0);
  let now: number;
  let prefs: NotificationPreferences;
  let inApp: ReturnType<typeof makeDriver>;
  let push: ReturnType<typeof makeDriver>;
  let email: ReturnType<typeof makeDriver>;
  let service: NotificationService;

  beforeEach(() => {
    now = NIGHT;
    prefs = { events: { dm_received: ['in_app', 'browser_push', 'email'] }, channelDisabled: {}, quietHours };
    [inApp, push, email] = [makeDriver('in_app'), makeDriver('browser_push'), makeDriver('email')];
    service = new NotificationService(() => prefs, [inApp.driver, push.driver, email.driver], () => now);
  });

  const sent = () => [inApp, push, email].map(d => d.deliver.mock.calls.length);

  it('hold back push and email but not the inbox, and only until they end', () => {
    service.notify('alice', 'dm_received', vars);
    expect(sent()).toEqual([1, 0, 0]);
    expect(inApp.deliver.mock.calls[0][0].inboxOnly).toBeUndefined();
    now = DAY;
    service.notify('alice', 'dm_received', vars);
    expect(sent()).toEqual([2, 1, 1]);
    expect(push.deliver.mock.calls[0][0].entry.title).toBe('Message from bob');
  });

  it('put a push-only event in the inbox without a live toast', () => {
    prefs.events.dm_received = ['browser_push'];
    prefs.channelDisabled = { in_app: true };
    service.notify('alice', 'dm_received', vars);
    expect(sent()).toEqual([1, 0, 0]);
    expect(inApp.deliver.mock.calls[0][0].inboxOnly).toBe(true);
    now = DAY;
    service.notify('alice', 'dm_received', vars);
    expect(sent()).toEqual([1, 1, 0]);
  });

  it('leave an event the player turned off alone', () => {
    prefs.events.dm_received = [];
    service.notify('alice', 'dm_received', vars);
    expect(sent()).toEqual([0, 0, 0]);
  });

  it('still deliver a required event to the inbox', () => {
    service.notify('alice', 'staff_warning', vars);
    expect(sent()).toEqual([1, 0, 0]);
  });

  it('with a time zone nobody knows, send as usual instead of throwing', () => {
    prefs.quietHours = { ...quietHours, startMinute: 0, endMinute: 0, timeZone: 'Mars/Olympus' };
    expect(() => service.notify('alice', 'dm_received', vars)).not.toThrow();
    expect(sent()).toEqual([1, 1, 1]);
  });
});

describe('InAppNotificationDriver', () => {
  it('keeps an inbox-only entry without a live toast', () => {
    const addEntry = vi.fn();
    const pushLive = vi.fn();
    const driver = new InAppNotificationDriver({ addEntry } as unknown as NotificationSystem, pushLive);
    const entry = { id: 'n1' } as NotificationDeliveryContext['entry'];
    driver.deliver({ username: 'alice', entry, inboxOnly: true });
    expect(addEntry).toHaveBeenCalledWith('alice', entry);
    expect(pushLive).not.toHaveBeenCalled();
    driver.deliver({ username: 'alice', entry });
    expect(pushLive).toHaveBeenCalledTimes(1);
  });
});
