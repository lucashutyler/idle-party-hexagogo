import type { QuestScreen } from '@idle-party-rpg/shared';
import { questScreensWanted } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';

export const SCREEN_STEP_RESEND_MS = 5000;

/** Tells the server when the player opens a screen one of their quests asks for. See docs/architecture/content.md → Open steps. */
export class QuestScreenSteps {
  private readonly sentAt = new Map<QuestScreen, number>();
  private readonly unsubscribe: () => void;

  /** `currentScreen`: the screen the player is on, which also counts when a step opens while they are there. */
  constructor(
    private readonly gameClient: GameClient,
    private readonly currentScreen: () => QuestScreen | null,
    private readonly now: () => number = Date.now,
  ) {
    this.unsubscribe = gameClient.subscribe(() => {
      const here = this.currentScreen();
      if (here) this.opened(here);
    });
  }

  opened(screen: QuestScreen): void {
    const state = this.gameClient.lastState;
    if (!state || !questScreensWanted(state.activeQuests ?? [], state.questDefinitions ?? {}).has(screen)) {
      this.sentAt.delete(screen);
      return;
    }
    const now = this.now();
    if (now - (this.sentAt.get(screen) ?? -Infinity) < SCREEN_STEP_RESEND_MS) return;
    if (this.gameClient.sendQuestScreenOpened(screen)) this.sentAt.set(screen, now);
  }

  destroy(): void {
    this.unsubscribe();
  }
}
