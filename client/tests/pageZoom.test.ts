import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitAppToViewport } from '../src/ui/pageZoom';

afterEach(() => vi.unstubAllGlobals());

function fit(viewport: { height: number; scale: number; offsetTop: number }): HTMLElement {
  vi.stubGlobal('visualViewport', viewport);
  const app = document.createElement('div');
  fitAppToViewport(app, viewport);
  return app;
}

describe('fitAppToViewport', () => {
  it('shrinks with the phone keyboard and follows the view', () => {
    const app = fit({ height: 500, scale: 1, offsetTop: 40 });
    expect(app.style.height).toBe('500px');
    expect(app.style.transform).toBe('translateY(40px)');
    expect(document.documentElement.hasAttribute('data-page-zoomed')).toBe(false);
  });

  it('keeps its size while the page is pinched larger', () => {
    const app = fit({ height: 422, scale: 2, offsetTop: 100 });
    expect(app.style.height).toBe('844px');
    expect(app.style.transform).toBe('');
    expect(document.documentElement.hasAttribute('data-page-zoomed')).toBe(true);
  });
});
