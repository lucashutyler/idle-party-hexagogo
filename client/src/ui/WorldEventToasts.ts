import type { ActiveWorldEvent, ServerStateMessage } from '@idle-party-rpg/shared';
import { describeEventModifiers, enabledChannels, getNotificationEventDefinition, occurrenceId } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { showToast } from './Toast';
import { eventTitle } from './worldEffects';

export const WORLD_EVENT_TOAST_MS = 10_000;

const NEWS = getNotificationEventDefinition('world_announcement')!;

/** Says when a world event starts or ends, to players who want world event news in the game. What the first state holds is only noted. */
export class WorldEventToasts {
  private running: Map<string, ActiveWorldEvent> | null = null;
  private unsubscribe: () => void;

  constructor(gameClient: GameClient) {
    this.unsubscribe = gameClient.subscribe(state => this.update(state), { replay: true });
  }

  destroy(): void {
    this.unsubscribe();
  }

  private update(state: ServerStateMessage): void {
    const before = this.running;
    const now = new Map((state.worldEvents ?? []).map(event => [occurrenceId(event), event]));
    this.running = now;
    if (!before || !enabledChannels(NEWS, state.social?.notificationPreferences).includes('in_app')) return;
    for (const [id, event] of now) {
      if (!before.has(id) && !event.quiet) this.show(id, `${eventTitle(event)} has started!`, describeEventModifiers(event.modifiers) || event.description);
    }
    for (const [id, event] of before) {
      if (!now.has(id) && !event.quiet) this.show(id, `${eventTitle(event)} is over`, now.size === 0 ? 'Fights are back to normal.' : 'Another event is still on.');
    }
  }

  private show(id: string, title: string, text: string): void {
    showToast({ kind: 'event', key: `event:${id}`, title, text, durationMs: WORLD_EVENT_TOAST_MS });
  }
}
