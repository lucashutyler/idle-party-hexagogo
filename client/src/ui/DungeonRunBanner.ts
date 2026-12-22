import type { DungeonRunInfo, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { deferWhilePressed } from './render';
import type { Toast } from './Toast';
import { showToast } from './Toast';

export const DUNGEON_BANNER_MS = 8000;

/** A run that started since the last state; the first state seen only seeds. */
export function newRunStarted(previous: ServerStateMessage | null, next: ServerStateMessage): DungeonRunInfo | null {
  if (!previous || previous.dungeon || !next.dungeon) return null;
  return next.dungeon;
}

/**
 * "Your party entered …" for members who weren't the one to tap Enter, unless Battle is already showing.
 * See docs/architecture/client.md → Dungeons (client).
 */
export class DungeonRunBanner {
  private previous: ServerStateMessage | null = null;
  private toast: Toast | null = null;
  private unsubscribe: () => void;

  constructor(
    gameClient: GameClient,
    private isBattleShowing: () => boolean,
    private showBattle: () => void,
  ) {
    this.unsubscribe = gameClient.subscribe(state => this.update(state), { replay: true });
  }

  destroy(): void {
    this.unsubscribe();
    this.toast?.dismiss();
  }

  private update(state: ServerStateMessage): void {
    const run = newRunStarted(this.previous, state);
    this.previous = state;
    if (!state.dungeon) this.toast?.dismiss();
    if (!run) return;
    // After every subscriber: the entry dialog of the player who tapped Enter switches to Battle first.
    queueMicrotask(() => {
      if (this.isBattleShowing() || this.previous?.dungeon?.dungeonId !== run.dungeonId) return;
      if (this.toast) deferWhilePressed(this.toast.el, () => this.show(run));
      else this.show(run);
    });
  }

  private show(run: DungeonRunInfo): void {
    this.toast = showToast({
      kind: 'dungeon',
      key: 'dungeon',
      text: `🗝️ Your party entered ${run.name}. Watch the fight`,
      durationMs: DUNGEON_BANNER_MS,
      onTap: this.showBattle,
    });
  }
}
