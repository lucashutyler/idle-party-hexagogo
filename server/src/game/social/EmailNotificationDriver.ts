import type { Account, AccountStore } from '../../auth/AccountStore.js';
import { notificationEmailsOn, sendNotificationEmail } from '../../auth/EmailService.js';
import type { NotificationMail } from '../../auth/EmailService.js';
import type { NotificationChannelDriver, NotificationDeliveryContext } from './NotificationService.js';
import { outsideBody } from './OutsideText.js';
import type { DigestText } from './OutsideText.js';

/** Sends via the account's verified login email (reuses the SES-backed EmailService). */
export class EmailNotificationDriver implements NotificationChannelDriver {
  readonly channel = 'email' as const;

  constructor(private readonly accounts: Pick<AccountStore, 'findByUsername' | 'mailIdFor'>) {}

  isSetUp(): boolean {
    return notificationEmailsOn();
  }

  canReach(username: string): boolean {
    return this.recipient(username) !== null;
  }

  deliver({ username, entry }: NotificationDeliveryContext): Promise<void> {
    return this.send(username, { title: entry.title, lines: [outsideBody(entry)], category: entry.category });
  }

  deliverDigest(username: string, { title, lines }: DigestText): Promise<void> {
    return this.send(username, { title, lines });
  }

  private async send(username: string, mail: Omit<NotificationMail, 'mailId'>): Promise<void> {
    const account = this.recipient(username);
    if (!account) return;
    try {
      await sendNotificationEmail(account.email, { ...mail, mailId: await this.accounts.mailIdFor(account) });
    } catch (err) {
      console.error(`[EmailNotificationDriver] send failed for ${username}:`, err);
    }
  }

  private recipient(username: string): Account | null {
    if (!notificationEmailsOn()) return null;
    const account = this.accounts.findByUsername(username);
    return account?.email && !account.deactivated && !account.emailProblem ? account : null;
  }
}
