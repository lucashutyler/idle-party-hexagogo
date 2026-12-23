import type { AccountStore } from '../../auth/AccountStore.js';
import type { DiscordService } from '../../discord/DiscordService.js';
import type { NotificationChannelDriver, NotificationDeliveryContext } from './NotificationService.js';
import { outsideBody } from './OutsideText.js';
import type { DigestText } from './OutsideText.js';

/** Sends direct messages to players who linked their Discord account. */
export class DiscordNotificationDriver implements NotificationChannelDriver {
  readonly channel = 'discord' as const;

  constructor(
    private readonly accounts: Pick<AccountStore, 'findByUsername'>,
    private readonly discord: Pick<DiscordService, 'isOn' | 'canReach' | 'post'>,
  ) {}

  isSetUp(): boolean {
    return this.discord.isOn;
  }

  canReach(username: string): boolean {
    return this.discord.canReach(this.accounts.findByUsername(username));
  }

  deliver({ username, entry, expiresAt }: NotificationDeliveryContext): Promise<void> {
    return this.send(username, { title: entry.title, lines: [outsideBody(entry)] }, expiresAt);
  }

  deliverDigest(username: string, digest: DigestText): Promise<void> {
    return this.send(username, digest);
  }

  private async send(username: string, { title, lines }: DigestText, expiresAt?: number): Promise<void> {
    const account = this.accounts.findByUsername(username);
    if (account) await this.discord.post(account, title, lines, expiresAt);
  }
}
