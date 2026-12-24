export const DIALOG = '[role="dialog"], [role="alertdialog"]';
/** Announced, and a toast can still be pressed, while a window is open. */
const STAYS_LIVE = '.toast-stack, .party-invite-list, .visiting-bar';
const EDGE_SLACK = 1;

let covered: HTMLElement[] = [];

/** Makes everything `area` covers inert, except what is `inFront`; null undoes it. See docs/architecture/client.md → Focus. */
export function coverBackground(area: DOMRect | null, inFront: readonly HTMLElement[]): void {
  for (const el of covered) el.inert = false;
  covered = [];
  if (!area) return;
  const stays = [...inFront, ...document.querySelectorAll<HTMLElement>(STAYS_LIVE)];
  const visit = (el: HTMLElement): void => {
    if (stays.includes(el) || el.inert || el.getClientRects().length === 0) return;
    if (stays.some(other => el.contains(other))) {
      for (const child of el.children) if (child instanceof HTMLElement) visit(child);
    } else if (isWithin(el.getBoundingClientRect(), area)) {
      el.inert = true;
      covered.push(el);
    }
  };
  visit(document.body);
}

/** What takes every press around a window; null for a window that leaves the page around it usable. */
export function backdropOf(windowEl: HTMLElement, lower: readonly HTMLElement[]): HTMLElement | null {
  const own = windowEl.getBoundingClientRect();
  if (windowEl.matches(DIALOG)) {
    return lower.find(el => el.parentElement === windowEl.parentElement && !el.querySelector(DIALOG) && isWithin(own, el.getBoundingClientRect())) ?? null;
  }
  const inner = windowEl.firstElementChild;
  return inner instanceof HTMLElement && !inner.matches(DIALOG) && isWithin(own, inner.getBoundingClientRect()) ? inner : windowEl;
}

function isWithin(inner: DOMRect, outer: DOMRect): boolean {
  return outer.width > 0 && outer.height > 0
    && inner.left >= outer.left - EDGE_SLACK && inner.top >= outer.top - EDGE_SLACK
    && inner.right <= outer.right + EDGE_SLACK && inner.bottom <= outer.bottom + EDGE_SLACK;
}
