import type { GameClient } from '../network/GameClient';
import { pausedLimit, pausedLimitText } from './QuestLogModel';

/** XP hairline under the HUD, on every screen. The HUD shows the level; raw numbers live on the Hero screen. */
export class PersistentXpBar {
  private container: HTMLElement;
  private track: HTMLElement;
  private fill: HTMLElement;
  private forcedHidden = false;
  private hasCharacter = false;

  constructor(gameClient: GameClient) {
    this.container = document.getElementById('persistent-xp-bar')!;
    this.container.setAttribute('aria-label', 'Experience');
    this.container.innerHTML = '<div class="xpbar-track" role="progressbar" aria-label="Experience" aria-valuemin="0" aria-valuemax="100"><div class="xpbar-fill"></div></div>';
    this.track = this.container.querySelector('.xpbar-track')!;
    this.fill = this.container.querySelector('.xpbar-fill')!;

    gameClient.subscribe((state) => {
      const char = state.character;
      this.hasCharacter = !!char;
      this.applyVisibility();
      if (!char) return;
      const fraction = char.xpForNextLevel > 0 ? Math.max(0, Math.min(1, char.xp / char.xpForNextLevel)) : 0;
      this.fill.style.transform = `scaleX(${fraction})`;
      this.track.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
      const paused = pausedLimit(char);
      this.container.toggleAttribute('data-paused', !!paused);
      if (paused) this.track.setAttribute('aria-valuetext', pausedLimitText(paused).title);
      else this.track.removeAttribute('aria-valuetext');
    }, { replay: true });
  }

  setVisible(visible: boolean): void {
    this.forcedHidden = !visible;
    this.applyVisibility();
  }

  private applyVisibility(): void {
    this.container.style.display = this.hasCharacter && !this.forcedHidden ? '' : 'none';
  }
}
