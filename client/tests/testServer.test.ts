import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showTestServer } from '../src/ui/testServer';

describe('the test server bar', () => {
  let resized: () => void;
  const disconnect = vi.fn();

  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resized = callback; }
      observe = vi.fn();
      disconnect = disconnect;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.testServer;
  });

  it('makes room for its real height, and gives it back when hidden', () => {
    const { style } = document.documentElement;
    showTestServer();
    const bar = document.querySelector<HTMLElement>('.test-server-bar')!;
    Object.defineProperty(bar, 'offsetHeight', { value: 134, configurable: true });
    resized();
    expect(style.getPropertyValue('--test-server-height')).toBe('134px');

    Object.defineProperty(bar, 'offsetHeight', { value: 0 });
    resized();
    expect(style.getPropertyValue('--test-server-height')).toBe('134px');

    bar.querySelector('button')!.click();
    expect(disconnect).toHaveBeenCalled();
    expect(style.getPropertyValue('--test-server-height')).toBe('');
    expect(document.querySelector('.test-server-bar')).toBeNull();
  });
});
