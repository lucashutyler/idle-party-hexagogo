import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NotificationEntry, WebPushSubscription } from '@idle-party-rpg/shared';

const { sendNotification } = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock('web-push', () => ({ default: { sendNotification, setVapidDetails: vi.fn() } }));
import { BrowserPushNotificationDriver } from '../src/game/social/BrowserPushNotificationDriver.js';

const DEVICE: WebPushSubscription = { endpoint: 'https://push.test/1', expirationTime: null, keys: { p256dh: 'p', auth: 'a' } };
const ENTRY: NotificationEntry = { id: 'n1', category: 'world_event', eventKey: 'boss_rising', title: 'Timed boss', body: 'Soon.', createdAt: 0, readAt: null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubEnv('VAPID_PUBLIC_KEY', 'test');
  vi.stubEnv('VAPID_PRIVATE_KEY', 'test');
  sendNotification.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('tells the push service how long news stays true, when it goes out of date', async () => {
  const driver = new BrowserPushNotificationDriver(() => [DEVICE], () => {});
  await driver.deliver({ username: 'alice', entry: ENTRY });
  await driver.deliver({ username: 'alice', entry: ENTRY, expiresAt: 1_600_000 });
  await driver.deliver({ username: 'alice', entry: ENTRY, expiresAt: 999_000 });
  expect(sendNotification.mock.calls.map(call => call[2])).toEqual([undefined, { TTL: 600 }, { TTL: 0 }]);
});
