/** Runs `redraw`, then puts the keyboard back on the field or button that `root` held, if it still has one like it. */
export function keepFocus(root: HTMLElement, redraw: () => void): void {
  const active = document.activeElement;
  const held = active instanceof HTMLElement && root.contains(active) ? active : null;
  const selector = held && selectorOf(held);
  const caret = held instanceof HTMLInputElement || held instanceof HTMLTextAreaElement ? [held.selectionStart, held.selectionEnd] : [];
  redraw();
  if (!selector) return;
  const field = root.querySelector<HTMLElement>(selector);
  field?.focus({ preventScroll: true });
  // Number and date fields have no caret to set, and throw.
  if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && typeof caret[0] === 'number') field.setSelectionRange(caret[0], caret[1]!);
}

function selectorOf(el: HTMLElement): string {
  const isRadio = el instanceof HTMLInputElement && el.type === 'radio';
  const parts = [...el.attributes]
    .filter(({ name }) => name === 'id' || name === 'name' || name.startsWith('data-') || (isRadio && name === 'value'))
    .map(({ name, value }) => `[${name}="${CSS.escape(value)}"]`);
  return parts.length > 0 ? el.tagName.toLowerCase() + parts.join('') : '';
}
