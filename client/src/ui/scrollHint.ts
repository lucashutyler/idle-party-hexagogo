const SLACK_PX = 4;

/**
 * Keeps `data-more` on a scrolling box's parent at "1" while there is more below, and lets Tab reach the box while it scrolls.
 * Watches the box and the children it has now. Returns the way to stop.
 */
export function watchOverflow(box: HTMLElement): () => void {
  const update = (): void => {
    const hidden = box.scrollHeight - box.clientHeight;
    box.parentElement!.dataset.more = hidden - box.scrollTop > SLACK_PX ? '1' : '0';
    if (hidden > 0) box.tabIndex = 0;
    else if (document.activeElement !== box) box.removeAttribute('tabindex');
  };
  box.addEventListener('scroll', update, { passive: true });
  const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
  for (const el of [box, ...box.children]) resizes?.observe(el);
  update();
  return () => {
    box.removeEventListener('scroll', update);
    resizes?.disconnect();
  };
}
