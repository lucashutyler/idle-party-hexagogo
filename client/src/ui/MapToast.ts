import { dismissToast, showToast, TOAST_MS } from './Toast';

export const MAP_TOAST_MS = TOAST_MS;
const KEY = 'map';

/** A refusal or answer to a tap, one at a time: over `container`, or in the toast stack for `document.body`. */
export function showMapToast(container: HTMLElement, message: string): HTMLElement {
  const over = container === document.body ? undefined : container;
  return showToast({ kind: 'map', key: KEY, text: message, container: over }).el;
}

export function dismissMapToast(): void {
  dismissToast(KEY);
}
