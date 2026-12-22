import type { NotificationEntry } from '@idle-party-rpg/shared';
import { getNotificationEventDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { reducedMotion } from './motion';

export const TITLE_FLASH_MS = 1000;
/** Their titles name the sender; every other event is named by its label. */
const TITLED_EVENTS = new Set(['dm_received', 'chat_mention']);

/** Never the body: a tab title can be read over a shoulder or in a screen share. */
export function flashTitle({ eventKey, title }: Pick<NotificationEntry, 'eventKey' | 'title'>): string {
  return TITLED_EVENTS.has(eventKey) ? title : getNotificationEventDefinition(eventKey)?.label ?? title;
}

/** Tells a player on another tab, in this tab's title, that something came in. See docs/architecture/notifications.md → Tab title. */
export class TitleFlasher {
  private pageTitle = document.title;
  private count = 0;
  private latest = '';
  private showsLatest = false;
  private timer?: ReturnType<typeof setInterval>;
  private readonly unsubscribe: () => void;
  private readonly onVisibility = (): void => { if (!document.hidden) this.stop(); };
  private readonly stop = (): void => {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.count > 0) document.title = this.pageTitle;
    this.count = 0;
  };

  constructor(gameClient: GameClient) {
    this.unsubscribe = gameClient.onNotification(entry => this.notice(entry));
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('focus', this.stop);
  }

  destroy(): void {
    this.unsubscribe();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('focus', this.stop);
    this.stop();
  }

  private notice(entry: NotificationEntry): void {
    if (!document.hidden) return;
    if (this.count === 0) this.pageTitle = document.title;
    this.count++;
    this.latest = flashTitle(entry);
    const still = reducedMotion();
    this.paint(!still);
    clearInterval(this.timer);
    this.timer = still ? undefined : setInterval(() => this.paint(!this.showsLatest), TITLE_FLASH_MS);
  }

  private paint(showLatest: boolean): void {
    this.showsLatest = showLatest;
    document.title = showLatest ? this.latest : `(${this.count}) ${this.pageTitle}`;
  }
}
