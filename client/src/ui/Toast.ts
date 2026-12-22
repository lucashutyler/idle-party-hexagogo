import { deferWhilePressed } from './render';

export type ToastKind = 'map' | 'notif' | 'recap' | 'mastery' | 'opened' | 'dungeon' | 'arrival' | 'event';

export const TOAST_MS = 6000;
export const MAX_TOASTS = 3;
/** Fading out is the last part of a toast's time, not added to it. */
const LEAVE_MS = 250;
const RANKS = { low: 0, normal: 1, high: 2 };

export interface ToastOptions {
  /** Sets the look (`{kind}-toast`). */
  kind: ToastKind;
  text: string;
  title?: string;
  durationMs?: number;
  /** Replaces the toast that is up with the same key. */
  key?: string;
  /** Shows it inside this element instead of in the stack. */
  container?: HTMLElement;
  /** A full stack drops its lowest rank first, then its oldest; a `low` toast can be the one dropped. */
  rank?: keyof typeof RANKS;
  /** A tap always dismisses the toast first. */
  onTap?: () => void;
  /** Its time ran out: not called for a tap, `dismiss`, a replacement or a full stack. */
  onTimeout?: () => void;
}

export interface Toast {
  readonly el: HTMLElement;
  dismiss(): void;
}

interface Stacked extends Toast {
  rank: number;
}

const byKey = new Map<string, Toast>();
let stackEl: HTMLElement | null = null;
let stacked: Stacked[] = [];
const timedOut = new Set<() => void>();
interface Held {
  toast: Stacked;
  inStack: boolean;
  raise: () => void;
}

/** Set while toasts are held. */
let held: Held[] | null = null;

/** New toasts wait, their time not running, until the returned function is called. Those already up are left alone. */
export function holdToasts(): () => void {
  const mine: Held[] = held ?? [];
  held = mine;
  return () => {
    if (held !== mine) return;
    held = null;
    for (const { raise } of mine) raise();
  };
}

/** The one way to show a short message that goes away on its own. See docs/architecture/client.md → Toasts. */
export function showToast(options: ToastOptions): Toast {
  const { key, container, onTap, onTimeout, durationMs = TOAST_MS } = options;
  if (key) byKey.get(key)?.dismiss();

  const el = buildToast(options);
  let isUp = true;
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  const close = (then?: () => void): void => {
    if (!isUp) return;
    isUp = false;
    clearTimeout(leaveTimer);
    clearTimeout(endTimer);
    el.remove();
    stacked = stacked.filter(t => t !== toast);
    const heldAt = held?.findIndex(h => h.toast === toast) ?? -1;
    if (heldAt >= 0) held!.splice(heldAt, 1);
    if (key) byKey.delete(key);
    then?.();
  };
  const toast: Stacked = { el, dismiss: () => close(), rank: RANKS[options.rank ?? 'normal'] };
  const raise = (): void => {
    leaveTimer = setTimeout(() => el.classList.add('toast-leaving'), Math.max(0, durationMs - LEAVE_MS));
    const stack = container ? null : toastStack();
    endTimer = setTimeout(() => {
      const end = (): void => close(onTimeout);
      if (!stack) return deferWhilePressed(el, end);
      timedOut.add(end);
      deferWhilePressed(stack, tidyToasts);
    }, durationMs);
    if (!stack) {
      el.classList.add('toast-over');
      container!.appendChild(el);
      return;
    }
    stack.appendChild(el);
    stacked.push(toast);
    deferWhilePressed(stack, tidyToasts);
  };
  el.addEventListener('click', () => close(onTap));

  if (key) byKey.set(key, toast);
  if (held) {
    held.push({ toast, inStack: !container, raise });
    dropExtra(() => (held ?? []).filter(h => h.inStack).map(h => h.toast));
  } else {
    raise();
  }
  return toast;
}

export function dismissToast(key: string): void {
  byKey.get(key)?.dismiss();
}

function buildToast({ kind, title, text }: ToastOptions): HTMLElement {
  const el = document.createElement('div');
  el.className = `toast ${kind}-toast`;
  el.setAttribute('role', 'status');
  const body = document.createElement('button');
  body.type = 'button';
  body.className = 'toast-body';
  for (const [className, line] of [['toast-title', title], ['toast-text', text]] as const) {
    if (!line) continue;
    const span = document.createElement('span');
    span.className = className;
    span.textContent = line;
    body.appendChild(span);
  }
  el.appendChild(body);
  return el;
}

function toastStack(): HTMLElement {
  if (stackEl?.isConnected) return stackEl;
  stackEl = document.createElement('div');
  stackEl.className = 'toast-stack';
  (document.getElementById('notification-center-root') ?? document.body).appendChild(stackEl);
  return stackEl;
}

/** Held off while any stacked toast is pressed: one going from above would move it from under the finger. */
function tidyToasts(): void {
  for (const end of [...timedOut]) {
    timedOut.delete(end);
    end();
  }
  stacked = stacked.filter(t => t.el.isConnected);
  dropExtra(() => stacked);
}

function dropExtra(list: () => readonly Stacked[]): void {
  while (list().length > MAX_TOASTS) {
    const lowest = Math.min(...list().map(t => t.rank));
    list().find(t => t.rank === lowest)!.dismiss();
  }
}
