const CONTROLS = 'button, input, select, textarea, a[href], [role="button"], [role="radio"], [role="dialog"], [role="alertdialog"], [role="progressbar"], [tabindex="0"]';

function spokenText(el: Element): string {
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) return '';
  const label = el.getAttribute('aria-label')?.trim();
  if (label) return label;
  if (el.tagName === 'IMG') return el.getAttribute('alt') ?? '';
  return [...el.childNodes].map(node =>
    (node.nodeType === Node.TEXT_NODE ? node.textContent ?? '' : node instanceof Element ? spokenText(node) : '')).join(' ');
}

/** What a screen reader calls it. A placeholder does not count, and nor does a lone symbol such as × or +. */
export function accessibleName(el: Element): string {
  return rawName(el).replace(/\s+/g, ' ').trim();
}

function rawName(el: Element): string {
  const label = el.getAttribute('aria-label')?.trim();
  if (label) return label;
  const labelledBy = el.getAttribute('aria-labelledby')?.split(/\s+/)
    .map(id => document.getElementById(id)).filter(target => target !== null).map(spokenText).join(' ').trim();
  if (labelledBy) return labelledBy;
  const isField = ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
  if (isField) {
    const tied = el.id ? document.querySelector(`label[for="${el.id}"]`) : null;
    const wrap = tied ?? el.closest('label');
    return wrap ? spokenText(wrap).trim() : '';
  }
  if (el.matches('[role="dialog"], [role="alertdialog"], [role="progressbar"]')) return '';
  return spokenText(el).trim() || (el.getAttribute('title') ?? '');
}

/** Every control under `root` that a screen reader could not name, as its opening tag. */
export function unnamedControls(root: ParentNode = document): string[] {
  return [...root.querySelectorAll(CONTROLS)]
    .filter(el => !el.closest('[hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]') && el.getAttribute('type') !== 'hidden')
    .filter(el => !/[\p{L}\p{N}]/u.test(accessibleName(el)))
    .map(el => el.outerHTML.split('>')[0] + '>');
}
