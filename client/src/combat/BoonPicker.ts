import { BOON_CHOICE_MS } from '@idle-party-rpg/shared';
import { ITEM_POPUP_CLOSE_HTML } from '../ui/ItemPopup';
import { bringToFront, release } from '../ui/ModalStack';
import { deferWhilePressed, setHtml } from '../ui/render';
import { escapeHtml } from './CombatFormat';
import type { BoonText } from './RoguelikeRun';
import { countText } from './RoguelikeRun';

export interface BoonOption extends BoonText {
  id: string;
  /** Votes from everyone, the player's own among them. */
  votes: number;
  mine: boolean;
  /** How often this run has it already. */
  taken: number;
}

export interface BoonPickerModel {
  /** "Floor 4 of 12 · Boss", the floor the choice is made for. */
  nextFloor: string;
  twist?: { name: string; text: string };
  options: BoonOption[];
  pot: string;
  inParty: boolean;
  canLeave: boolean;
}

export interface BoonPickerOptions {
  /** The offer as it stands, or null once it has closed. */
  read: () => BoonPickerModel | null;
  msLeft: () => number;
  onVote: (boonId: string) => void;
  onLeave: () => void;
  onClose: () => void;
}

/** A tap meant for what was under the window when it opened chooses nothing. */
export const BOON_TAP_GUARD_MS = 450;
const LAST_CALL_SECONDS = 5;

/** The choice between floors. The clock runs on, so its rows and votes follow the state live. */
export class BoonPicker {
  private readonly overlay = document.createElement('div');
  private readonly openedAt = performance.now();
  private open = true;
  private saidLastCall = false;

  constructor(private readonly options: BoonPickerOptions) {
    this.overlay.className = 'item-popup-overlay boon-overlay';
    this.overlay.innerHTML = `<div class="item-popup boon-picker" role="dialog" aria-modal="true" aria-labelledby="boon-picker-title" aria-describedby="boon-picker-about">
      ${ITEM_POPUP_CLOSE_HTML}
      <h2 class="item-popup-name" id="boon-picker-title">Choose a boon</h2>
      <div class="boon-clock" aria-hidden="true"><span class="boon-clock-track"><span class="boon-clock-fill"></span></span><span class="boon-clock-time"></span></div>
      <div class="boon-about" id="boon-picker-about"></div>
      <div class="boon-options" role="group" aria-label="Boons"></div>
      <p class="boon-status" role="status"></p>
      <p class="boon-last-call visually-hidden" role="status"></p>
      <div class="boon-foot"></div>
    </div>`;
    this.overlay.addEventListener('click', e => this.onClick(e));
    document.body.appendChild(this.overlay);
    bringToFront(this.overlay, this.close, { view: 'boon_choice' });
    this.render();
    this.tick();
  }

  readonly close = (): void => {
    if (!this.open) return;
    this.open = false;
    release(this.overlay);
    this.overlay.remove();
    this.options.onClose();
  };

  refresh(): void {
    if (!this.options.read()) this.close();
    else deferWhilePressed(this.overlay, () => this.render());
  }

  tick(): void {
    const ms = Math.max(0, this.options.msLeft());
    const seconds = Math.ceil(ms / 1000);
    this.find('.boon-clock-time').textContent = `${seconds}s`;
    this.find('.boon-clock-fill').style.transform = `scaleX(${Math.min(1, ms / BOON_CHOICE_MS).toFixed(3)})`;
    this.find('.boon-clock').toggleAttribute('data-last-call', seconds <= LAST_CALL_SECONDS);
    if (seconds > LAST_CALL_SECONDS || this.saidLastCall) return;
    this.saidLastCall = true;
    this.find('.boon-last-call').textContent = `${countText(seconds, 'second')} left to choose`;
  }

  private find(selector: string): HTMLElement {
    return this.overlay.querySelector<HTMLElement>(selector)!;
  }

  private render(): void {
    const model = this.open && this.options.read();
    if (!model) return;
    const { nextFloor, twist, options, pot, inParty, canLeave } = model;
    setHtml(this.find('.boon-about'), `<p>It lasts until this run ends. Next: ${escapeHtml(nextFloor)}.</p>`
      + (twist ? `<p class="boon-twist"><b>${escapeHtml(twist.name)}</b> ${escapeHtml(twist.text)}</p>` : ''));
    setHtml(this.find('.boon-options'), options.map(option => optionHtml(option, inParty)).join(''));
    const mine = options.find(option => option.mine);
    const status = mine
      ? `You chose ${mine.name}.${inParty ? ' You can change it until everyone here has chosen.' : ''}`
      : inParty ? 'The most votes win. A tie goes to the party owner\'s vote.' : '';
    const statusEl = this.find('.boon-status');
    if (statusEl.textContent !== status) statusEl.textContent = status;
    setHtml(this.find('.boon-foot'), `<span class="boon-pot">Your pot: ${escapeHtml(pot)}</span>`
      + (canLeave ? '<button type="button" class="item-popup-btn item-popup-btn-secondary boon-leave">Leave the run</button>' : ''));
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as Element;
    const isPointer = e.detail > 0;
    if (isPointer && performance.now() - this.openedAt < BOON_TAP_GUARD_MS) return;
    if (target === this.overlay || target.closest('.item-popup-close')) {
      this.close();
      return;
    }
    if (target.closest('.boon-leave')) {
      this.options.onLeave();
      return;
    }
    const option = target.closest<HTMLElement>('.boon-option');
    if (option && option.getAttribute('aria-pressed') !== 'true') this.options.onVote(option.dataset.boonId!);
  }
}

function optionHtml({ id, icon, name, effect, description, votes, mine, taken }: BoonOption, inParty: boolean): string {
  return `<button type="button" class="boon-option" data-boon-id="${escapeHtml(id)}" aria-pressed="${mine}">
    <span class="boon-icon" aria-hidden="true">${escapeHtml(icon)}</span>
    <span class="boon-main">
      <span class="boon-name">${escapeHtml(name)}</span>
      <span class="boon-effect">${escapeHtml(effect)}</span>
      ${description ? `<span class="boon-flavor">${escapeHtml(description)}</span>` : ''}
      ${taken > 0 ? `<span class="boon-taken">You have it ${taken === 1 ? 'once' : `${taken} times`} already</span>` : ''}
    </span>
    ${inParty && votes > 0 ? `<span class="boon-votes">${countText(votes, 'vote')}</span>` : ''}
  </button>`;
}
