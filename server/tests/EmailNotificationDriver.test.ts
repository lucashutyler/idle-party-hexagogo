import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationEntry } from '@idle-party-rpg/shared';
import type { Account, AccountStore } from '../src/auth/AccountStore.js';
import type { NotificationMail } from '../src/auth/EmailService.js';
import { EmailNotificationDriver } from '../src/game/social/EmailNotificationDriver.js';

const { sendNotificationEmail, notificationEmailsOn } = vi.hoisted(() => ({
  sendNotificationEmail: vi.fn<(email: string, mail: NotificationMail) => Promise<void>>(),
  notificationEmailsOn: vi.fn(() => true),
}));
vi.mock('../src/auth/EmailService.js', () => ({ sendNotificationEmail, notificationEmailsOn }));

const EMAIL = 'bob@example.test';

function entry(eventKey: string, title: string, body: string): NotificationEntry {
  return {
    id: 'n1',
    category: eventKey === 'dm_received' ? 'dm' : 'party',
    eventKey,
    title,
    body,
    createdAt: 0,
    readAt: null,
  };
}

describe('EmailNotificationDriver', () => {
  let account: Partial<Account>;
  let driver: EmailNotificationDriver;

  beforeEach(() => {
    sendNotificationEmail.mockReset();
    sendNotificationEmail.mockResolvedValue(undefined);
    notificationEmailsOn.mockReturnValue(true);
    account = { email: EMAIL, username: 'bob' };
    driver = new EmailNotificationDriver({
      findByUsername: (name: string) => (name === 'bob' ? account : null),
      mailIdFor: async () => 'mail-1',
    } as unknown as AccountStore);
  });

  it('leaves a direct message out of the email', async () => {
    await driver.deliver({ username: 'bob', entry: entry('dm_received', 'Message from alice', 'meet me at <b>the docks</b>') });

    expect(sendNotificationEmail).toHaveBeenCalledWith(EMAIL, {
      title: 'Message from alice',
      lines: ['You have a new direct message. Open the game to read it.'],
      category: 'dm',
      mailId: 'mail-1',
    });
  });

  it('leaves the line someone was named in out of the email', async () => {
    await driver.deliver({ username: 'bob', entry: entry('chat_mention', 'alice mentioned you', 'bob, secret') });
    expect(JSON.stringify(sendNotificationEmail.mock.calls)).not.toContain('secret');
  });

  it('leaves the name a member gave a guild event out of the email', async () => {
    await driver.deliver({ username: 'bob', entry: entry('guild_event_reminder', 'Guild event soon', 'secret starts in 15 minutes.') });
    expect(sendNotificationEmail.mock.calls[0][1]).toMatchObject({ title: 'Guild event soon', lines: ['A guild event you answered starts soon. Open the game to see it.'] });
  });

  it('sends other events with their own body', async () => {
    await driver.deliver({ username: 'bob', entry: entry('party_invite_received', 'Party invite', 'alice invited you to a party') });
    expect(sendNotificationEmail.mock.calls[0][1]).toMatchObject({ title: 'Party invite', lines: ['alice invited you to a party'], category: 'party' });
  });

  it.each<[string, string, Partial<Account>]>([
    ['the account has no email', 'nobody', {}],
    ['the address bounced', 'bob', { emailProblem: { kind: 'bounce', at: '' } }],
    ['a player marked one as spam', 'bob', { emailProblem: { kind: 'complaint', at: '' } }],
    ['the account is suspended', 'bob', { deactivated: true }],
  ])('sends nothing when %s', async (_why, username, change) => {
    Object.assign(account, change);
    expect(driver.canReach(username)).toBe(false);
    await driver.deliver({ username, entry: entry('party_invite_received', 'Party invite', 'hi') });
    await driver.deliverDigest(username, { title: '2 new notifications', lines: ['a', 'b'] });
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the operator turned notification emails off', () => {
    notificationEmailsOn.mockReturnValue(false);
    expect(driver.canReach('bob')).toBe(false);
  });
});
