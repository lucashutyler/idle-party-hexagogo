import type { DungeonDefinition, DungeonRunInfo, RoguelikeRunInfo } from '@idle-party-rpg/shared';
import { ITEM_POPUP_CLOSE_HTML } from '../ui/ItemPopup';
import { bringToFront, release } from '../ui/ModalStack';
import { deferWhilePressed, setHtml } from '../ui/render';
import { escapeHtml } from './CombatFormat';
import { floorLabel } from './DungeonRun';
import { boonText, potText, twistText } from './RoguelikeRun';

export type RoguelikeRun = DungeonRunInfo & { roguelike: RoguelikeRunInfo };

/** What a roguelike run is and has: its floor, its pot and the boons taken. */
export class RunWindow {
  private readonly overlay = document.createElement('div');
  private open = true;

  constructor(private readonly read: () => { run: RoguelikeRun; dungeon?: DungeonDefinition } | null, private readonly onClose: () => void) {
    this.overlay.className = 'item-popup-overlay run-window-overlay';
    this.overlay.innerHTML = `<div class="item-popup run-window" role="dialog" aria-modal="true" aria-labelledby="run-window-title">${ITEM_POPUP_CLOSE_HTML}<h2 class="item-popup-name" id="run-window-title"></h2><div class="run-window-body"></div></div>`;
    this.overlay.addEventListener('click', (e) => {
      const target = e.target as Element;
      if (target === this.overlay || target.closest('.item-popup-close')) this.close();
    });
    document.body.appendChild(this.overlay);
    bringToFront(this.overlay, this.close, { view: 'dungeon_run' });
    this.render();
  }

  readonly close = (): void => {
    if (!this.open) return;
    this.open = false;
    release(this.overlay);
    this.overlay.remove();
    this.onClose();
  };

  refresh(): void {
    if (!this.read()) this.close();
    else deferWhilePressed(this.overlay, () => this.render());
  }

  private render(): void {
    const model = this.open && this.read();
    if (!model) return;
    const { run, dungeon } = model;
    this.overlay.querySelector('#run-window-title')!.textContent = run.name;
    setHtml(this.overlay.querySelector('.run-window-body')!, runWindowHtml(run, dungeon));
  }
}

export function runWindowHtml(run: RoguelikeRun, dungeon: DungeonDefinition | undefined): string {
  const { twist, pot, boons } = run.roguelike;
  const rows = boons.map(({ id, count }) => {
    const { icon, name, effect } = boonText(id, dungeon);
    return `<li class="run-boon"><span class="boon-icon" aria-hidden="true">${escapeHtml(icon)}</span>`
      + `<span class="boon-main"><span class="boon-name">${escapeHtml(name)}${count > 1 ? ` ×${count}` : ''}</span><span class="boon-effect">${escapeHtml(effect)}</span></span></li>`;
  }).join('');
  return `<p class="run-floor">${escapeHtml(floorLabel(run))}</p>`
    + (twist ? `<section><h3>This floor: ${escapeHtml(twist.name)}</h3><p>${escapeHtml(twistText(twist))}</p></section>` : '')
    + `<section><h3>Your pot: ${escapeHtml(potText(pot))}</h3><p>It is yours once your party clears the last floor. A defeat, leaving or losing a party member ends the run, and the pot goes with it. XP is yours at once.</p></section>`
    + `<section><h3>Boons</h3>${rows ? `<ul class="run-boons">${rows}</ul>` : '<p>None yet. Your party picks one after each floor.</p>'}</section>`;
}
