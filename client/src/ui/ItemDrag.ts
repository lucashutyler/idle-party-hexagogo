/** Pointer drag for item cells: a mouse drags at once, a finger after a long press, so swipes still scroll. See docs/architecture/client.md → Dragging items. */

export const LONG_PRESS_MS = 350;
const MOUSE_START_PX = 6;
const TOUCH_SLOP_PX = 10;
const SCROLL_EDGE_PX = 40;
const SCROLL_STEP_PX = 9;
const CLICK_AFTER_DROP_MS = 350;

export interface DragSource<T> {
  item: T;
  el: HTMLElement;
}

export interface ItemDragOptions<T> {
  /** What a press on `target` would drag, or null. */
  sourceAt: (target: Element) => DragSource<T> | null;
  /** Show where the item can go. */
  onStart: (source: DragSource<T>) => void;
  /** The place under the pointer that takes the item, or null. */
  targetAt: (under: Element, item: T) => HTMLElement | null;
  /** Every drag ends here once, before any drop. */
  onEnd: () => void;
  onDrop: (item: T, target: HTMLElement) => void;
  /** Scrolls while the pointer is held at its top or bottom edge. */
  scroller?: HTMLElement;
}

interface Press<T> {
  source: DragSource<T>;
  pointerId: number;
  touch: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  dragging: boolean;
  moved: boolean;
}

export class ItemDrag<T> {
  private press: Press<T> | null = null;
  private longPress: ReturnType<typeof setTimeout> | undefined;
  private clickGuard: ReturnType<typeof setTimeout> | undefined;
  private scrollFrame = 0;
  private ghost: HTMLElement | null = null;
  private target: HTMLElement | null = null;

  constructor(root: HTMLElement, private readonly options: ItemDragOptions<T>) {
    root.addEventListener('pointerdown', (e) => this.onDown(e));
    // Has to be there before the touch starts, or the browser won't let it stop the scrolling.
    root.addEventListener('touchmove', (e) => { if (this.active && e.cancelable) e.preventDefault(); }, { passive: false });
    root.addEventListener('contextmenu', (e) => { if (this.press?.touch) e.preventDefault(); });
    root.addEventListener('dragstart', (e) => { if (this.press) e.preventDefault(); });
  }

  get active(): boolean {
    return this.press?.dragging ?? false;
  }

  /** Puts the item back. Safe to call when nothing is dragged. */
  cancel(): void {
    this.finish();
  }

  private onDown(e: PointerEvent): void {
    this.dropClickGuard();
    if (this.press) {
      this.cancel();
      return;
    }
    if (e.button !== 0 || !e.isPrimary || !(e.target instanceof Element)) return;
    const source = this.options.sourceAt(e.target);
    if (!source) return;
    const touch = e.pointerType !== 'mouse';
    this.press = {
      source, touch, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, dragging: false, moved: false,
    };
    if (touch) this.longPress = setTimeout(() => this.start(), LONG_PRESS_MS);
    this.listen(true);
  }

  private readonly onMove = (e: PointerEvent): void => {
    const press = this.press;
    if (!press || e.pointerId !== press.pointerId) return;
    if (!press.touch && e.buttons === 0) {
      this.cancel();
      return;
    }
    press.x = e.clientX;
    press.y = e.clientY;
    const distance = Math.hypot(press.x - press.startX, press.y - press.startY);
    if (!press.dragging) {
      if (press.touch) {
        if (distance > TOUCH_SLOP_PX) this.cancel();
        return;
      }
      if (distance < MOUSE_START_PX) return;
      this.start();
    }
    if (distance > TOUCH_SLOP_PX || !press.touch) press.moved = true;
    this.follow();
  };

  private readonly onUp = (e: PointerEvent): void => {
    const press = this.press;
    if (!press || e.pointerId !== press.pointerId) return;
    if (press.dragging) {
      press.x = e.clientX;
      press.y = e.clientY;
      this.follow();
    }
    const { target } = this;
    const { dragging, moved, source } = press;
    this.finish();
    if (!dragging) return;
    // A long press let go where it began is still a tap.
    if (moved) this.guardClick();
    if (moved && target) this.options.onDrop(source.item, target);
  };

  private readonly onCancel = (e: PointerEvent): void => {
    if (e.pointerId === this.press?.pointerId) this.cancel();
  };

  private readonly onOtherPointer = (e: PointerEvent): void => {
    if (this.press && e.pointerId !== this.press.pointerId) this.cancel();
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !this.active) return;
    e.preventDefault();
    e.stopPropagation();
    this.cancel();
  };

  private readonly onGone = (): void => this.cancel();

  private readonly onHidden = (): void => {
    if (document.visibilityState === 'hidden') this.cancel();
  };

  private readonly swallowClick = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
    this.dropClickGuard();
  };

  private listen(on: boolean): void {
    const set = on ? 'addEventListener' : 'removeEventListener';
    document[set]('pointermove', this.onMove as EventListener);
    document[set]('pointerup', this.onUp as EventListener);
    document[set]('pointercancel', this.onCancel as EventListener);
    document[set]('pointerdown', this.onOtherPointer as EventListener, true);
    document[set]('visibilitychange', this.onHidden);
    window[set]('keydown', this.onKey as EventListener, true);
    window[set]('blur', this.onGone);
  }

  private start(): void {
    const { press } = this;
    if (!press || press.dragging) return;
    clearTimeout(this.longPress);
    if (!press.source.el.isConnected) {
      this.cancel();
      return;
    }
    press.dragging = true;
    this.ghost = this.makeGhost(press.source.el);
    press.source.el.classList.add('item-drag-source');
    document.body.classList.add('item-dragging');
    if (press.touch) navigator.vibrate?.(15);
    this.options.onStart(press.source);
    this.follow();
    if (this.options.scroller) this.scrollFrame = requestAnimationFrame(this.scrollStep);
  }

  private makeGhost(el: HTMLElement): HTMLElement {
    const rect = el.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.className = 'item-drag-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    const copy = el.cloneNode(true) as HTMLElement;
    copy.removeAttribute('id');
    copy.removeAttribute('tabindex');
    copy.style.width = `${rect.width}px`;
    copy.style.height = `${rect.height}px`;
    ghost.appendChild(copy);
    document.body.appendChild(ghost);
    return ghost;
  }

  private follow(): void {
    const { press } = this;
    if (!press?.dragging || !this.ghost) return;
    this.ghost.style.transform = `translate(${press.x}px, ${press.y}px)`;
    const under = document.elementFromPoint(press.x, press.y);
    const target = under ? this.options.targetAt(under, press.source.item) : null;
    if (target === this.target) return;
    this.target?.classList.remove('item-drag-over');
    target?.classList.add('item-drag-over');
    this.target = target;
  }

  private readonly scrollStep = (): void => {
    const { press } = this;
    const { scroller } = this.options;
    if (!press?.dragging || !scroller) return;
    const { top, bottom } = scroller.getBoundingClientRect();
    const step = press.y < top + SCROLL_EDGE_PX ? -SCROLL_STEP_PX : press.y > bottom - SCROLL_EDGE_PX ? SCROLL_STEP_PX : 0;
    if (step !== 0) {
      scroller.scrollTop += step;
      this.follow();
    }
    this.scrollFrame = requestAnimationFrame(this.scrollStep);
  };

  private finish(): void {
    const { press } = this;
    if (!press) return;
    this.press = null;
    clearTimeout(this.longPress);
    cancelAnimationFrame(this.scrollFrame);
    this.listen(false);
    if (!press.dragging) return;
    this.ghost?.remove();
    this.ghost = null;
    this.target?.classList.remove('item-drag-over');
    this.target = null;
    press.source.el.classList.remove('item-drag-source');
    document.body.classList.remove('item-dragging');
    this.options.onEnd();
  }

  private guardClick(): void {
    document.addEventListener('click', this.swallowClick, true);
    this.clickGuard = setTimeout(() => this.dropClickGuard(), CLICK_AFTER_DROP_MS);
  }

  private dropClickGuard(): void {
    clearTimeout(this.clickGuard);
    document.removeEventListener('click', this.swallowClick, true);
  }
}
