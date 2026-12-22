import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CutsceneOverlay, EARLY_PRESS_MS, END_SHIELD_MS, LEFT_ALONE_MS } from '../src/cutscene/CutsceneOverlay';
import { dismissTop } from '../src/ui/ModalStack';
import { setReducedMotionOverride } from '../src/ui/motion';
import { unnamedControls } from './accessibleNames';
import { SCENE, VIEWER, stubAnimations } from './cutsceneFixture';

const q = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const root = () => q('.cutscene-overlay');
const spoken = () => q('.cutscene-status')!.textContent;

function tap(el: HTMLElement): void {
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
}

function key(el: HTMLElement, name: string, repeat = false): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: name, repeat, bubbles: true, cancelable: true }));
}

describe('CutsceneOverlay', () => {
  const onClose = vi.fn();
  let overlay: CutsceneOverlay;

  function open(from = 0): void {
    overlay = new CutsceneOverlay({ script: { ...SCENE, steps: SCENE.steps.slice(from) }, viewer: VIEWER, onClose });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    stubAnimations();
    document.body.innerHTML = '';
    onClose.mockClear();
    setReducedMotionOverride(false);
  });
  afterEach(() => {
    overlay.close('replaced');
    vi.runOnlyPendingTimers();
    setReducedMotionOverride(null);
    vi.useRealTimers();
  });

  it('is a named dialog with Skip as the first control', () => {
    open();
    expect(root()!.getAttribute('role')).toBe('dialog');
    expect(root()!.getAttribute('aria-modal')).toBe('true');
    expect(root()!.getAttribute('aria-label')).toBe('The Quiet Harbor');
    expect(root()!.querySelector('button')!.textContent).toBe('Skip');
    expect(unnamedControls()).toEqual([]);
  });

  it.each(SCENE.steps.map((step, i) => [step.kind, i] as const))('can be skipped during %s (step %i), once', (_kind, from) => {
    for (const skip of [() => tap(q('.cutscene-skip')!), () => { dismissTop(); }]) {
      onClose.mockClear();
      open(from);
      vi.advanceTimersByTime(EARLY_PRESS_MS);
      skip();
      expect(onClose.mock.calls).toEqual([['skipped']]);
      expect(root()).toBeNull();
      overlay.close('watched');
      expect(onClose).toHaveBeenCalledTimes(1);
    }
  });

  it('ignores a tap that was already under way when it appeared', () => {
    open(10);
    tap(root()!);
    tap(q('.cutscene-skip')!);
    root()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    root()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(onClose).not.toHaveBeenCalled();
    tap(root()!);
    expect(onClose.mock.calls).toEqual([['watched']]);
  });

  it('goes on with Space and Enter, but not while one is held', () => {
    open(9);
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    key(root()!, ' ', true);
    expect(q('.cutscene-panel')!.hidden).toBe(true);
    key(root()!, ' ');
    expect(q('.cutscene-text')!.textContent).toBe('The end.');
    key(q('.cutscene-next')!, 'Enter');
    expect(onClose).not.toHaveBeenCalled();
    key(root()!, 'Enter');
    expect(onClose.mock.calls).toEqual([['watched']]);
  });

  it('keeps the next tap off whatever was under it', () => {
    open();
    overlay.close('skipped');
    expect(q('.cutscene-shield')).not.toBeNull();
    vi.advanceTimersByTime(END_SHIELD_MS);
    expect(q('.cutscene-shield')).toBeNull();
  });

  it('keeps the last key off whatever was under it for as long as it is held', () => {
    const pressed = vi.fn();
    const under = document.body.appendChild(document.createElement('button'));
    under.addEventListener('keydown', pressed);
    open();
    overlay.close('watched');
    key(under, 'Enter', true);
    key(under, ' ');
    key(under, 'a');
    expect(pressed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(END_SHIELD_MS * 5);
    key(under, 'Enter', true);
    expect(pressed).toHaveBeenCalledTimes(1);
    under.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    key(under, 'Enter');
    expect(pressed).toHaveBeenCalledTimes(2);
  });

  it('keeps the keys working when Next disappears between two lines', () => {
    open(7);
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    q('.cutscene-next')!.focus();
    q('.cutscene-next')!.click();
    expect(q('.cutscene-panel')!.hidden).toBe(true);
    expect(document.activeElement).toBe(q('.cutscene-player'));
    key(document.activeElement as HTMLElement, 'Enter');
    key(document.activeElement as HTMLElement, 'Enter');
    expect(q('.cutscene-text')!.textContent).toBe('The end.');
    expect(document.activeElement).toBe(q('.cutscene-next'));
  });

  it('closes unwatched after a minute on a line, unless someone is there', () => {
    open(10);
    vi.advanceTimersByTime(LEFT_ALONE_MS - 1);
    document.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(LEFT_ALONE_MS - 1);
    expect(onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onClose.mock.calls).toEqual([['left']]);
  });

  it('stands still in a hidden tab', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    open(9);
    vi.advanceTimersByTime(LEFT_ALONE_MS * 5);
    expect(onClose).not.toHaveBeenCalled();
    expect(q('.cutscene-panel')!.hidden).toBe(true);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(2000);
    expect(q('.cutscene-panel')!.hidden).toBe(false);
    hidden.mockRestore();
  });

  it('reads out each line with its speaker, and a picture with the line after it', () => {
    setReducedMotionOverride(true);
    open();
    vi.advanceTimersByTime(1500);
    expect(spoken()).toBe('');
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    expect(spoken()).toBe('Picture: A harbor with no ships. No bells.');
    tap(root()!);
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    expect(spoken()).toBe('Aldwin: You came, Wren. <b>Good</b>.');
  });

  it('reads out a picture that no line follows', () => {
    overlay = new CutsceneOverlay({ script: { ...SCENE, steps: [SCENE.steps[1], SCENE.steps[9]] }, viewer: VIEWER, onClose });
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    expect(spoken()).toBe('Picture: A harbor with no ships.');
  });

  it('names what needs the player, and a tap on it ends the scene', () => {
    open(10);
    expect(q('.cutscene-notice')).toBeNull();
    overlay.setNotice('Party invite');
    vi.advanceTimersByTime(EARLY_PRESS_MS);
    tap(q('.cutscene-notice')!);
    expect(onClose.mock.calls).toEqual([['skipped']]);
  });
});
