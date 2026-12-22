import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationPreferences } from '@idle-party-rpg/shared';
import { StaffWorld } from './staffFixture.js';

const PREFS: NotificationPreferences = { events: { dm_received: ['in_app', 'email'], party_invite_received: ['email'] }, channelDisabled: {}, cadence: { email: 'hourly' } };

describe('turning email off from a link', () => {
  let world: StaffWorld;
  const live = () => world.pm.getSessionByUsername('Anna')!;
  const onDisk = () => world.saves.get('Anna')!.notificationPreferences!;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    world = new StaffWorld();
    await world.boot();
    await world.join('Anna');
    live().setNotificationPreferences(PREFS);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('is on disk before it answers', async () => {
    await world.pm.turnOffEmail('Anna', 'dm');
    expect(live().getNotificationPreferences().events).toEqual({ dm_received: ['in_app'], party_invite_received: ['email'] });
    expect(onDisk()).toEqual(live().getNotificationPreferences());
    await world.pm.turnOffEmail('Anna', 'all');
    await world.boot();
    expect(live().getNotificationPreferences()).toMatchObject({ channelDisabled: { email: true }, cadence: { email: 'hourly' } });
  });

  it('reaches a suspended player\'s file', async () => {
    await world.pm.banPlayer('Anna');
    await world.pm.turnOffEmail('Anna', 'all');
    expect(onDisk().channelDisabled.email).toBe(true);
    await expect(world.pm.turnOffEmail('Nobody', 'all')).resolves.toBeUndefined();
  });

  it('keeps the cadence when an older window saves settings without it', () => {
    live().setNotificationPreferences({ events: {}, channelDisabled: {} });
    expect(live().getNotificationPreferences().cadence).toEqual({ email: 'hourly' });
  });

  it('moves the bell with a rename, so nobody who takes the old name reads it', () => {
    world.pm.notify.notify('Anna', 'dm_received', { title: 'Message from Bert', body: 'secret' });
    world.pm.renamePlayer('Anna', 'Anya');
    expect(world.pm.notifications.getInbox('Anya')).toHaveLength(1);
    expect(world.pm.notifications.getInbox('Anna')).toEqual([]);
  });

  it('leaves chat out of a summary once the player has read chat', async () => {
    world.accounts.Anna.email = 'anna@x.test';
    const { notify, outbox } = world.pm;
    notify.notify('Anna', 'dm_received', { title: 'Message from Bert', body: 'hi' });
    notify.notify('Anna', 'party_invite_received', { title: 'Party invite', body: 'x' });
    const [waiting] = outbox.ready();
    expect(waiting.entries).toHaveLength(2);
    waiting.since = 0;
    live().markChatSeen(Date.now());
    world.accountStore.mailIdFor = async () => 'mail-anna';
    await notify.flushDigests();
    const mailed = vi.mocked(console.log).mock.calls.flat().join('\n');
    expect(mailed).toContain('Party invite');
    expect(mailed).not.toContain('Message from Bert');
  });
});
