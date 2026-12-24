/**
 * Click-order z-index for overlays, the dismiss order Back and Escape follow, and keyboard focus for modals.
 * `bringToFront` on open and on interaction, `release` on close. See docs/architecture/client.md.
 */

import type { AnalyticsView } from '@idle-party-rpg/shared';
import { DIALOG, backdropOf, coverBackground } from './modalBackground';
import { rememberControl } from './sameControl';

const BASE_Z = 1500;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let counter = 0;

interface StackEntry {
  order: number;
  dismiss?: () => void;
  back?: () => boolean;
  holdsFocus: boolean;
  /** The opener, or what stands in for it after a repaint. */
  returnFocus: () => HTMLElement | null;
  view?: AnalyticsView;
}

export interface BringToFrontOptions {
  /** False for a panel that opens with a dismiss but must not take keyboard focus. */
  holdFocus?: boolean;
  /** Back and Escape call this first; true means it stepped back inside the overlay, which stays open. */
  back?: () => boolean;
  /** Name this window is recorded under in player analytics. */
  view?: AnalyticsView;
}

const tracked = new Map<HTMLElement, StackEntry>();
let onStackChange: (() => void) | null = null;

/** Called, batched into a microtask, after windows open or close. */
export function setStackListener(listener: (() => void) | null): void {
  onStackChange = listener;
}

function noteStackChange(): void {
  queueMicrotask(syncBackground);
  if (onStackChange) queueMicrotask(() => onStackChange?.());
}

/** The named window on top, or null when the screen itself is showing. */
export function topView(): AnalyticsView | null {
  let top: StackEntry | null = null;
  for (const [el, entry] of tracked) {
    if (entry.view && entry.dismiss && el.isConnected && (!top || entry.order > top.order)) top = entry;
  }
  return top?.view ?? null;
}

/** The browser's CloseWatcher, not yet in TypeScript's DOM types. */
interface CloseWatcherLike {
  addEventListener(type: 'close', listener: () => void): void;
  destroy(): void;
}
type CloseWatcherConstructor = new () => CloseWatcherLike;

let closeWatcher: CloseWatcherLike | null = null;

function hasDismissable(): boolean {
  for (const [el, entry] of tracked) {
    if (entry.dismiss && el.isConnected) return true;
  }
  return false;
}

/**
 * While anything can be dismissed, hold one CloseWatcher, so Android's back gesture and button close the top overlay
 * without a history step or the browser's page animation. One at a time: a watcher made outside a tap joins a group that
 * a single Back closes whole. Browsers without CloseWatcher fall back to the history guard in navigate.ts.
 */
function syncCloseWatcher(): void {
  const Watcher = (globalThis as { CloseWatcher?: CloseWatcherConstructor }).CloseWatcher;
  if (!Watcher) return;
  const wanted = hasDismissable();
  if (wanted && !closeWatcher) {
    const watcher = new Watcher();
    watcher.addEventListener('close', () => {
      if (closeWatcher === watcher) closeWatcher = null;
      dismissTop();
      syncCloseWatcher();
    });
    closeWatcher = watcher;
  } else if (!wanted && closeWatcher) {
    const watcher = closeWatcher;
    closeWatcher = null;
    watcher.destroy();
  }
}

function pruneDetached(keep?: HTMLElement): void {
  for (const el of tracked.keys()) {
    if (el !== keep && !el.isConnected) tracked.delete(el);
  }
}

/** Watches for a window taken off the page without `release`, which would leave the page behind it inert. */
let removalWatcher: MutationObserver | null = null;

function isRaised(el: HTMLElement): boolean {
  return el.isConnected && el.style.zIndex !== '' && (el.checkVisibility?.() ?? true);
}

function syncBackground(): void {
  removalWatcher?.disconnect();
  removalWatcher = null;
  const raised = [...tracked].filter(([el]) => isRaised(el)).sort(([, a], [, b]) => b.order - a.order);
  for (const [i, [el, entry]] of raised.entries()) {
    if (!entry.holdsFocus) continue;
    const backdrop = backdropOf(el, raised.slice(i + 1).map(([lower]) => lower));
    if (!backdrop) continue;
    coverBackground(backdrop.getBoundingClientRect(), [backdrop, ...raised.slice(0, i + 1).map(([front]) => front)]);
    removalWatcher = new MutationObserver(() => { if (!el.isConnected) syncBackground(); });
    removalWatcher.observe(el.parentElement!, { childList: true });
    return;
  }
  coverBackground(null, []);
}

function topModal(): HTMLElement | null {
  let top: HTMLElement | null = null;
  let topOrder = -1;
  for (const [el, entry] of tracked) {
    if (entry.holdsFocus && el.isConnected && entry.order > topOrder) {
      top = el;
      topOrder = entry.order;
    }
  }
  return top;
}

/** The dialog in an overlay: only focus on it, not on the backdrop around it, has a screen reader say its name. */
function dialogOf(el: HTMLElement): HTMLElement {
  return el.matches(DIALOG) ? el : el.querySelector<HTMLElement>(DIALOG) ?? el;
}

export function focusModal(el: HTMLElement): void {
  if (!el.isConnected || !tracked.get(el)?.holdsFocus || el.contains(document.activeElement)) return;
  // The panel, not its first control: focusing a text field would raise a phone's keyboard.
  const panel = dialogOf(el);
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  if (panel.matches(DIALOG)) panel.setAttribute('aria-modal', 'true');
  panel.focus({ preventScroll: true });
}

function restoreFocus(el: HTMLElement, target: HTMLElement | null): void {
  const active = document.activeElement;
  if (active && active !== document.body && !el.contains(active)) return;
  const next = target?.isConnected && !el.contains(target) ? target : topModal();
  if (!next) return;
  const wouldRaiseKeyboard = next.matches('input, textarea') && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  if (!wouldRaiseKeyboard) next.focus({ preventScroll: true });
}

function tabStops(el: HTMLElement): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(item => item.tabIndex >= 0 && (item.checkVisibility?.() ?? true));
}

/** The bar over every window of a visit takes one turn in the round. */
function visitingBarStop(): HTMLElement | undefined {
  const bar = document.querySelector<HTMLElement>('.visiting-bar');
  return bar ? tabStops(bar)[0] : undefined;
}

function keepTabInsideModal(e: KeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const modal = topModal();
  if (!modal) return;
  const stops = tabStops(modal);
  const first = stops[0];
  const last = stops[stops.length - 1];
  const active = document.activeElement as HTMLElement | null;
  const inside = !!active && modal.contains(active);
  const atEdge = stops.length === 0 || (e.shiftKey ? active === first || active === modal || active === dialogOf(modal) : active === last);
  if (inside && !atEdge) return;
  e.preventDefault();
  const wayHome = inside ? visitingBarStop() : undefined;
  (wayHome ?? (e.shiftKey ? last : first))?.focus({ preventScroll: true });
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', keepTabInsideModal, true);
  window.addEventListener('resize', syncBackground);
}

/**
 * Promote `el` to the top. `dismiss` is what Back and Escape call; a re-promotion without one keeps the earlier one.
 * Opening with a `dismiss` makes `el` a modal: it takes focus, keeps Tab inside, and hands focus back on `release`.
 */
export function bringToFront(el: HTMLElement, dismiss?: () => void, options: BringToFrontOptions = {}): void {
  pruneDetached(el);
  counter++;
  el.style.zIndex = String(BASE_Z + counter);
  const existing = tracked.get(el);
  const opensModal = !existing?.holdsFocus && !!dismiss && options.holdFocus !== false;
  const opener = document.activeElement as HTMLElement | null;
  tracked.set(el, {
    order: counter,
    dismiss: dismiss ?? existing?.dismiss,
    back: options.back ?? existing?.back,
    holdsFocus: existing?.holdsFocus || opensModal,
    view: options.view ?? existing?.view,
    returnFocus: opensModal ? (opener && !el.contains(opener) ? rememberControl(opener) : () => null) : existing?.returnFocus ?? (() => null),
  });
  // A microtask: callers often append or reveal `el` after this call, and it can't take focus until then.
  if (opensModal) queueMicrotask(() => focusModal(el));
  if (dismiss) queueMicrotask(syncCloseWatcher);
  noteStackChange();
}

/** Make Back and Escape close `el` without touching its z-index, for panels docked inside a screen. Undo with `release`. */
export function registerDismiss(el: HTMLElement, dismiss: () => void): void {
  const entry = tracked.get(el);
  if (entry) {
    entry.dismiss = dismiss;
  } else {
    counter++;
    tracked.set(el, { order: counter, dismiss, holdsFocus: false, returnFocus: () => null });
  }
  syncCloseWatcher();
  noteStackChange();
}

/** Back and Escape skip `el`, but it holds its place in the order until `registerDismiss` gives it a dismiss again. */
export function suspendDismiss(el: HTMLElement): void {
  const entry = tracked.get(el);
  if (entry) {
    entry.dismiss = undefined;
  } else {
    counter++;
    tracked.set(el, { order: counter, holdsFocus: false, returnFocus: () => null });
  }
  syncCloseWatcher();
  noteStackChange();
}

/** Lift `el` to the z-index of its place in the order, or drop it back into the page, without moving it in that order. */
export function setRaised(el: HTMLElement, raised: boolean): void {
  const entry = tracked.get(el);
  if (raised && entry) el.style.zIndex = String(BASE_Z + entry.order);
  else el.style.removeProperty('z-index');
}

/** Remove `el` from the stack when the overlay closes. */
export function release(el: HTMLElement): void {
  el.style.removeProperty('z-index');
  const entry = tracked.get(el);
  tracked.delete(el);
  syncBackground();
  if (entry?.holdsFocus) restoreFocus(el, entry.returnFocus());
  syncCloseWatcher();
  noteStackChange();
}

/** Step back inside, or else dismiss, the most recently promoted overlay that can be dismissed. Returns whether there was one. */
export function dismissTop(): boolean {
  pruneDetached();
  let top: StackEntry | null = null;
  for (const entry of tracked.values()) {
    if (entry.dismiss && (!top || entry.order > top.order)) top = entry;
  }
  if (!top?.dismiss) {
    syncCloseWatcher();
    return false;
  }
  if (top.back?.()) return true;
  top.dismiss();
  return true;
}

/** Close every open modal, newest first, so something behind them can be shown. Docked panels stay. */
export function dismissModals(): void {
  pruneDetached();
  const modals = [...tracked.values()]
    .filter(entry => entry.holdsFocus && entry.dismiss)
    .sort((a, b) => b.order - a.order);
  for (const entry of modals) entry.dismiss?.();
}

/** Whether anything Back would close is on screen, leaving out what matches `except`. */
export function hasOpenWindow(except: string): boolean {
  for (const [el, entry] of tracked) {
    if (entry.dismiss && el.isConnected && !el.matches(except) && (el.checkVisibility?.() ?? true)) return true;
  }
  return false;
}

/** Promote `el` on every press while it is open. */
export function wireFocusOnInteract(el: HTMLElement): void {
  const handler = () => bringToFront(el);
  el.addEventListener('mousedown', handler, true);
  el.addEventListener('touchstart', handler, true);
}
