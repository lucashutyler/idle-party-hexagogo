/** Keeps a CSS variable on the page equal to an element's real height, so large text can make a fixed bar grow. Returns a stop. */
export function shareHeight(element: HTMLElement, variable: `--${string}`): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const { style } = document.documentElement;
  const observer = new ResizeObserver(() => {
    const height = element.offsetHeight;
    if (height > 0) style.setProperty(variable, `${height}px`);
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
    style.removeProperty(variable);
  };
}
