const ZOOMED_FROM = 1.01;

/** The browser's own pinch zoom, not the map's. */
export function isPageZoomed(): boolean {
  return (window.visualViewport?.scale ?? 1) > ZOOMED_FROM;
}

/** The height the page can lay out in: less while a phone keyboard is up, the same however far the page is zoomed. */
export function usableHeight(viewport: Pick<VisualViewport, 'height' | 'scale'>): number {
  return Math.round(viewport.height * (viewport.scale || 1));
}

/** Keeps the app above the phone keyboard. While zoomed the browser moves the view itself, so nothing is offset. */
export function fitAppToViewport(app: HTMLElement, viewport: Pick<VisualViewport, 'height' | 'scale' | 'offsetTop'>): void {
  const zoomed = isPageZoomed();
  document.documentElement.toggleAttribute('data-page-zoomed', zoomed);
  app.style.height = `${usableHeight(viewport)}px`;
  app.style.transform = zoomed ? '' : `translateY(${viewport.offsetTop}px)`;
}
