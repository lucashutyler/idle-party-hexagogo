import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, MAX_TOASTS, showToast, TOAST_MS } from '../src/ui/Toast';

const texts = () => [...document.querySelectorAll('.toast')].map(el => el.textContent);

describe('showToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('stacks toasts in one live-region list, newest last, and writes text as text', () => {
    showToast({ kind: 'notif', title: '<i>Hi</i>', text: '<b>there</b>' });
    showToast({ kind: 'map', text: 'Second' });
    expect(document.querySelectorAll('.toast-stack')).toHaveLength(1);
    expect(texts()).toEqual(['<i>Hi</i><b>there</b>', 'Second']);
    expect(document.querySelector('.toast')!.getAttribute('role')).toBe('status');
    expect(document.querySelector('.toast button.toast-body')).not.toBeNull();
  });

  it('fades within its time, then goes and reports it once', () => {
    const onTimeout = vi.fn();
    const { el } = showToast({ kind: 'notif', text: 'x', onTimeout });
    vi.advanceTimersByTime(TOAST_MS - 1);
    expect(el.classList.contains('toast-leaving')).toBe(true);
    expect(el.isConnected).toBe(true);
    vi.advanceTimersByTime(1);
    expect(el.isConnected).toBe(false);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('runs onTap once for a tap, and no timeout after it', () => {
    const onTap = vi.fn();
    const onTimeout = vi.fn();
    const { el } = showToast({ kind: 'notif', text: 'x', onTap, onTimeout });
    el.querySelector('button')!.click();
    el.click();
    vi.advanceTimersByTime(TOAST_MS);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTimeout).not.toHaveBeenCalled();
    expect(el.isConnected).toBe(false);
  });

  it('replaces only the toast with the same key, wherever it is', () => {
    const over = document.body.appendChild(document.createElement('div'));
    const onTimeout = vi.fn();
    showToast({ kind: 'map', key: 'map', text: 'First', container: over, onTimeout });
    showToast({ kind: 'notif', text: 'Other' });
    showToast({ kind: 'map', key: 'map', text: 'Second' });
    expect(texts()).toEqual(['Other', 'Second']);
    expect(over.childElementCount).toBe(0);
    dismissToast('map');
    expect(texts()).toEqual(['Other']);
    vi.advanceTimersByTime(TOAST_MS);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('drops the oldest over the cap, but the lowest rank first', () => {
    showToast({ kind: 'recap', text: 'recap', rank: 'high' });
    for (let i = 1; i <= MAX_TOASTS; i++) showToast({ kind: 'notif', text: `n${i}` });
    expect(texts()).toEqual(['recap', 'n2', 'n3']);
    showToast({ kind: 'arrival', text: 'arrival', rank: 'low' });
    expect(texts()).toEqual(['recap', 'n2', 'n3']);
  });

  it('lets a press in flight land on a toast whose time runs out', () => {
    const onTap = vi.fn();
    const onTimeout = vi.fn();
    const { el } = showToast({ kind: 'recap', text: 'x', onTap, onTimeout });
    vi.advanceTimersByTime(TOAST_MS - 10);
    const button = el.querySelector('button')!;
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    vi.advanceTimersByTime(20);
    expect(el.isConnected).toBe(true);
    button.click();
    vi.advanceTimersByTime(1000);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
