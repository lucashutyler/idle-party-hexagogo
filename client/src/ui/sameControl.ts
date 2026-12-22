const TYPED_INTO = 'input, select, textarea';

/** Empty when nothing about the control tells it from others. */
function likeness(el: HTMLElement): string {
  const data = JSON.stringify(Object.entries(el.dataset));
  const words = data === '[]' ? el.getAttribute('aria-label') ?? el.textContent : '';
  return el.id || data !== '[]' || words ? [el.tagName, el.id, data, words].join('|') : '';
}

function alike(root: ParentNode, tag: string, key: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(tag)].filter(el => likeness(el) === key);
}

/** Remembers a control so that the one standing in for it can be found after a repaint; null when it has gone. */
export function rememberControl(el: HTMLElement, root: ParentNode = document): () => HTMLElement | null {
  const key = likeness(el);
  const place = key ? alike(root, el.tagName, key).indexOf(el) : -1;
  return () => {
    if (el.isConnected) return el;
    if (!key) return null;
    const matches = alike(root, el.tagName, key);
    return matches[place] ?? matches[0] ?? null;
  };
}

/** Runs a repaint of `root` and gives focus back to the same control. Fields are left to their owners, who also keep the caret. */
export function keepFocus(root: Element, paint: () => void): void {
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === root || !root.contains(active) || active.matches(TYPED_INTO)) {
    paint();
    return;
  }
  const again = rememberControl(active, root);
  paint();
  if (!active.isConnected) again()?.focus({ preventScroll: true });
}
