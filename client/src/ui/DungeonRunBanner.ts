import type { DungeonRunInfo, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed } from './render';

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
  private banner: HTMLElement | null = null;
  private timer?: ReturnType<typeof setTimeout>;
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
    this.remove();
  }

  private update(state: ServerStateMessage): void {
    const run = newRunStarted(this.previous, state);
    this.previous = state;
    if (!state.dungeon) this.remove();
    if (!run) return;
    // After every subscriber: the entry dialog of the player who tapped Enter switches to Battle first.
    queueMicrotask(() => {
      if (this.isBattleShowing() || this.previous?.dungeon?.dungeonId !== run.dungeonId) return;
      if (this.banner) deferWhilePressed(this.banner, () => this.show(run));
      else this.show(run);
    });
  }

  private show(run: DungeonRunInfo): void {
    this.remove();
    const banner = document.createElement('button');
    banner.type = 'button';
    banner.className = 'opened-banner dungeon-run-banner';
    banner.setAttribute('role', 'status');
    banner.textContent = `🗝️ Your party entered ${run.name}. Watch the fight`;
    banner.addEventListener('click', () => {
      this.remove();
      this.showBattle();
    });
    document.body.appendChild(banner);
    bringToFront(banner);
    this.banner = banner;
    this.timer = setTimeout(() => this.remove(), DUNGEON_BANNER_MS);
  }

  private remove(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.banner) return;
    release(this.banner);
    this.banner.remove();
    this.banner = null;
  }
}
