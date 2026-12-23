import type { CombatScrollKind, ItemDefinition } from '@idle-party-rpg/shared';
import { COMBAT_SCROLL_LABELS } from '@idle-party-rpg/shared';
import { ITEM_POPUP_CLOSE_HTML } from '../ui/ItemPopup';
import { renderItemIcon } from '../ui/ItemIcon';
import { bringToFront, release } from '../ui/ModalStack';
import { deferWhilePressed, setHtml } from '../ui/render';
import { escapeHtml, formatSeconds } from './CombatFormat';

export interface ScrollChoice {
  itemId: string;
  def: ItemDefinition;
  kind: CombatScrollKind;
  count: number;
}

export interface ScrollSkill {
  id: string;
  name: string;
  icon: string;
  remainingMs: number;
}

export interface ScrollAlly {
  pos: number;
  name: string;
  icon: string;
  self: boolean;
  /** Their skills aren't shown to players, so the server picks the longest charge. */
  henchman: boolean;
  fallen: boolean;
  skills: ScrollSkill[];
  dots: string[];
}

export interface ScrollPickerModel {
  scrolls: ScrollChoice[];
  /** The player first, then by seat, so rows never swap places under a finger. */
  allies: ScrollAlly[];
  /** Why the player can't use any scroll right now. */
  blocked?: string;
}

export interface ScrollUse {
  itemId: string;
  targetPos: number;
  skillId?: string;
}

export interface CombatScrollPickerOptions {
  /** The fight as it stands, or null once this picker's fight has no use for it. */
  read: () => ScrollPickerModel | null;
  onUse: (use: ScrollUse) => void;
  onClose: () => void;
  /** The tap that opened it, so a double tap doesn't choose something too. */
  openedBy?: MouseEvent;
}

interface Row {
  value: string;
  iconHtml: string;
  title: string;
  sub: string;
  /** Present on a charging skill: its time left, kept up to date in place. */
  remainingMs?: number;
  off?: boolean;
}

type Step = 'scroll' | 'ally' | 'skill';

const REPEAT_TAP_MS = 500;
const REPEAT_TAP_PX = 30;

const STEP_TITLES: Record<Step, string> = { scroll: 'Use which scroll?', ally: 'Use it on whom?', skill: 'Make which skill ready?' };

/** Asks which scroll, on whom and, for a reset, which skill. The fight goes on, so its rows follow it live. */
export class CombatScrollPicker {
  private readonly overlay: HTMLElement;
  private readonly head: HTMLElement;
  private readonly blocked: HTMLElement;
  private readonly body: HTMLElement;
  private readonly options: CombatScrollPickerOptions;
  private itemId: string | null = null;
  private pos: number | null = null;
  private open = true;
  private lastTap: { x: number; y: number; at: number } | null = null;

  constructor(options: CombatScrollPickerOptions) {
    this.options = options;
    if (options.openedBy) this.isRepeatTap(options.openedBy);
    this.overlay = document.createElement('div');
    this.overlay.className = 'item-popup-overlay scroll-picker-overlay';
    this.overlay.innerHTML = `<div class="item-popup scroll-picker" role="dialog" aria-modal="true" aria-labelledby="scroll-picker-title">${ITEM_POPUP_CLOSE_HTML}<div class="scroll-picker-head"></div><p class="scroll-picker-blocked" role="status"></p><div class="scroll-picker-body"></div></div>`;
    this.head = this.overlay.querySelector('.scroll-picker-head')!;
    this.blocked = this.overlay.querySelector('.scroll-picker-blocked')!;
    this.body = this.overlay.querySelector('.scroll-picker-body')!;
    this.overlay.addEventListener('click', e => this.onClick(e));
    document.body.appendChild(this.overlay);
    bringToFront(this.overlay, this.close, { view: 'combat_scroll', back: () => this.stepBack() });
    this.render();
  }

  readonly close = (): void => {
    if (!this.open) return;
    this.open = false;
    release(this.overlay);
    this.overlay.remove();
    this.options.onClose();
  };

  /** Repaints from the fight, and closes once the fight is over. */
  refresh(): void {
    deferWhilePressed(this.overlay, () => this.render());
  }

  private render(): void {
    if (!this.open) return;
    const model = this.options.read();
    if (!model || model.scrolls.length === 0) {
      this.close();
      return;
    }
    const { step, scroll, ally } = this.place(model);
    const rows = step === 'scroll'
      ? model.scrolls.map(scrollRow)
      : step === 'ally' ? model.allies.map(each => allyRow(each, scroll!.kind)) : ally!.skills.map(skillRow);
    const about = scroll ? `${scroll.def.name}: ${lowerFirst(COMBAT_SCROLL_LABELS[scroll.kind])}` : '';
    const on = step === 'skill' && !ally!.self ? ` on ${ally!.name}` : '';
    setHtml(this.head, `
      <h2 class="item-popup-name" id="scroll-picker-title" tabindex="-1">${STEP_TITLES[step]}</h2>
      ${about ? `<p class="scroll-picker-about">${escapeHtml(about + on)}</p>` : ''}
    `);
    const blocked = model.blocked ?? '';
    if (this.blocked.textContent !== blocked) this.blocked.textContent = blocked;
    setHtml(this.body, `
      <div class="scroll-picker-rows">${rows.map(row => rowHtml(step, row, !!model.blocked)).join('') || '<p class="ui-empty">No skill here to make ready.</p>'}</div>
      ${this.earlierStep(model) ? '<button type="button" class="item-popup-btn item-popup-btn-secondary scroll-picker-back">Back</button>' : ''}
    `);
    for (const row of rows) {
      const time = this.body.querySelector<HTMLElement>(`[data-value="${CSS.escape(row.value)}"] .scroll-picker-time`);
      const text = row.remainingMs ? `${formatSeconds(row.remainingMs)}s` : '';
      if (time && time.textContent !== text) time.textContent = text;
    }
  }

  /** A choice there is only one of is made for the player. */
  private place(model: ScrollPickerModel): { step: Step; scroll?: ScrollChoice; ally?: ScrollAlly } {
    const scroll = model.scrolls.length === 1 ? model.scrolls[0] : model.scrolls.find(s => s.itemId === this.itemId);
    if (!scroll) return { step: 'scroll' };
    if (scroll.kind !== 'reset_skill') return { step: 'ally', scroll };
    const only = model.allies.length === 1 && !model.allies[0].henchman ? model.allies[0] : undefined;
    const ally = only ?? model.allies.find(a => a.pos === this.pos && !a.fallen);
    return ally ? { step: 'skill', scroll, ally } : { step: 'ally', scroll };
  }

  private earlierStep(model: ScrollPickerModel): Step | null {
    const { step } = this.place(model);
    if (step === 'skill' && model.allies.length > 1) return 'ally';
    return step !== 'scroll' && model.scrolls.length > 1 ? 'scroll' : null;
  }

  private stepBack(): boolean {
    const model = this.options.read();
    const earlier = model && this.earlierStep(model);
    if (!earlier) return false;
    this.pos = null;
    if (earlier === 'scroll') this.itemId = null;
    this.showStep();
    return true;
  }

  private showStep(): void {
    this.render();
    this.head.querySelector<HTMLElement>('#scroll-picker-title')?.focus({ preventScroll: true });
    this.body.parentElement!.scrollTop = 0;
  }

  /** The second tap of a double tap lands on whatever the first one put there. */
  private isRepeatTap({ detail, clientX: x, clientY: y }: MouseEvent): boolean {
    const fromKeyboard = detail === 0;
    if (fromKeyboard) return false;
    const last = this.lastTap;
    const at = performance.now();
    this.lastTap = { x, y, at };
    return detail > 1 || (!!last && at - last.at < REPEAT_TAP_MS && Math.hypot(x - last.x, y - last.y) < REPEAT_TAP_PX);
  }

  private onClick(e: MouseEvent): void {
    if (this.isRepeatTap(e)) return;
    const target = e.target as Element;
    if (target === this.overlay || target.closest('.item-popup-close')) {
      this.close();
      return;
    }
    if (target.closest('.scroll-picker-back')) {
      this.stepBack();
      return;
    }
    const row = target.closest<HTMLElement>('.scroll-picker-row');
    const model = this.options.read();
    if (!row || !model || row.getAttribute('aria-disabled') === 'true') return;
    this.pick(model, row.dataset.step as Step, row.dataset.value!);
  }

  private pick(model: ScrollPickerModel, step: Step, value: string): void {
    if (step === 'scroll') {
      this.itemId = value;
      this.showStep();
      return;
    }
    const { scroll, ally } = this.place(model);
    if (!scroll) return;
    if (step === 'skill') {
      if (ally) this.use({ itemId: scroll.itemId, targetPos: ally.pos, skillId: value });
      return;
    }
    const picked = model.allies.find(a => a.pos === Number(value));
    if (!picked) return;
    if (scroll.kind === 'reset_skill' && !picked.henchman) {
      this.pos = picked.pos;
      this.showStep();
      return;
    }
    this.use({ itemId: scroll.itemId, targetPos: picked.pos });
  }

  private use(use: ScrollUse): void {
    this.close();
    this.options.onUse(use);
  }
}

function scrollRow({ itemId, def, kind, count }: ScrollChoice): Row {
  return { value: itemId, iconHtml: renderItemIcon(itemId, def, { extraClass: 'hero-row-icon' }), title: `${def.name} ×${count}`, sub: COMBAT_SCROLL_LABELS[kind] };
}

function allyRow(ally: ScrollAlly, kind: CombatScrollKind): Row {
  const row = { value: String(ally.pos), iconHtml: emojiIcon(ally.icon), title: ally.self ? `${ally.name} (you)` : ally.name };
  if (ally.fallen) return { ...row, sub: 'Fallen', off: true };
  if (kind === 'remove_dot') {
    return ally.dots.length > 0 ? { ...row, sub: ally.dots.join(', ') } : { ...row, sub: 'No poison or bleed', off: true };
  }
  if (ally.henchman) return { ...row, sub: 'Their longest charge' };
  const charging = ally.skills.filter(skill => skill.remainingMs > 0).length;
  return charging > 0
    ? { ...row, sub: `${charging} ${charging === 1 ? 'skill' : 'skills'} charging` }
    : { ...row, sub: 'No skill is charging', off: true };
}

function skillRow({ id, name, icon, remainingMs }: ScrollSkill): Row {
  const charging = remainingMs > 0;
  return { value: id, iconHtml: emojiIcon(icon), title: name, sub: charging ? 'Charging' : 'Already charged', remainingMs, off: !charging };
}

function emojiIcon(icon: string): string {
  return `<span class="scroll-picker-icon" aria-hidden="true">${escapeHtml(icon)}</span>`;
}

function rowHtml(step: Step, { value, iconHtml, title, sub, off }: Row, blocked: boolean): string {
  // aria-disabled, not disabled: focus stays on the row and a screen reader still says why.
  return `<button type="button" class="ui-row scroll-picker-row" data-step="${step}" data-value="${escapeHtml(value)}"${off || blocked ? ' aria-disabled="true"' : ''}>
    ${iconHtml}
    <span class="ui-row-main"><span class="ui-row-title">${escapeHtml(title)}</span><span class="ui-row-sub">${escapeHtml(sub)}</span></span>
    ${step === 'skill' ? '<span class="scroll-picker-time" aria-hidden="true"></span>' : ''}
  </button>`;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
