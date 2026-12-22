import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CutsceneScript } from '@idle-party-rpg/shared';
import { CutscenePlayer } from '../src/cutscene/CutscenePlayer';
import { setReducedMotionOverride } from '../src/ui/motion';
import { SCENE, VIEWER, stubAnimations } from './cutsceneFixture';

const q = (selector: string) => document.querySelector<HTMLElement>(selector);
const line = () => (q('.cutscene-panel')!.hidden ? null : q('.cutscene-text')!.textContent);
const onStage = () => [...document.querySelectorAll<HTMLElement>('.cutscene-actor')].map(el => `${el.dataset.actor}:${el.dataset.at}${el.hasAttribute('data-dim') ? ':dim' : ''}`);

describe('CutscenePlayer', () => {
  let player: CutscenePlayer;
  const onEnd = vi.fn();
  const steps: number[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    stubAnimations();
    document.body.innerHTML = '';
    onEnd.mockClear();
    steps.length = 0;
    setReducedMotionOverride(false);
    player = new CutscenePlayer(document.body, { viewer: VIEWER, onStep: i => steps.push(i), onEnd });
  });
  afterEach(() => {
    player.destroy();
    setReducedMotionOverride(null);
    vi.useRealTimers();
  });

  it('plays every step in turn and waits at each line', () => {
    player.play(SCENE);
    expect(steps).toEqual([0, 1, 2]);
    expect(line()).toBeNull();
    vi.advanceTimersByTime(1500);
    expect(line()).toBe('No bells.');
    expect(q('.cutscene-veil')!.dataset.veil).toBe('clear');
    expect(player.isWaiting()).toBe(false);
    vi.advanceTimersByTime(3000);
    expect(player.isWaiting()).toBe(true);
    vi.advanceTimersByTime(600_000);
    expect(line()).toBe('No bells.');

    player.advance();
    expect(line()).toBeNull();
    expect(onStage()).toEqual(['master:left', 'you:right']);
    vi.advanceTimersByTime(600);
    expect(line()).toBe('You came, Wren. <b>Good</b>.');
    expect(q('.cutscene-text b')).toBeNull();
    expect(q('.cutscene-name')!.textContent).toBe('Aldwin');
    expect(onStage()).toEqual(['master:left', 'you:right:dim']);
    expect(q('.cutscene-next')!.textContent).toBe('Next');

    player.advance();
    vi.advanceTimersByTime(600);
    expect(onStage()).toEqual(['you:right']);
    vi.advanceTimersByTime(1999);
    expect(line()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(line()).toBe('The end.');
    expect(q('.cutscene-name')!.textContent).toBe('Wren');
    expect(q('.cutscene-next')!.textContent).toBe('Done');
    expect(onEnd).not.toHaveBeenCalled();
    player.advance();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(steps).toEqual(SCENE.steps.map((_, i) => i));
  });

  it('finishes a movement on the first tap and goes on with the second', () => {
    player.play(SCENE, 3);
    player.advance();
    expect(line()).toBe('No bells.');
    expect(player.isWaiting()).toBe(true);
    player.advance();
    expect(onStage()).toHaveLength(2);
  });

  it('stands still while paused', () => {
    player.play(SCENE, 9);
    vi.advanceTimersByTime(1500);
    player.setPaused(true);
    vi.advanceTimersByTime(60_000);
    expect(line()).toBeNull();
    player.setPaused(false);
    vi.advanceTimersByTime(499);
    expect(line()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(line()).toBe('The end.');
  });

  it('drops the movement, but not a pause, under reduced motion', () => {
    setReducedMotionOverride(true);
    player.play(SCENE, 3);
    expect(line()).toBe('No bells.');
    expect(player.isWaiting()).toBe(true);
    player.advance();
    expect(line()).toContain('You came');
    player.advance();
    expect(line()).toBeNull();
    vi.advanceTimersByTime(1999);
    expect(line()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(line()).toBe('The end.');
  });

  it('holds each picture for its time under reduced motion, without moving', () => {
    setReducedMotionOverride(true);
    const picture = (id: string) => ({ id, kind: 'backdrop' as const, seconds: 4, layers: [{ art: { kind: 'cutscene' as const, id } }] });
    player.play({ ...SCENE, steps: [picture('one'), picture('two'), { id: 'f', kind: 'fade', to: 'black', seconds: 2 }] });
    expect(Element.prototype.animate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3999);
    expect(steps).toEqual([0]);
    vi.advanceTimersByTime(4001);
    expect(steps).toEqual([0, 1, 2]);
    vi.advanceTimersByTime(1999);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('starts nothing over that had finished before a pause', () => {
    const made: { playState: string; pause: () => void; play: () => void; cancel: () => void }[] = [];
    Element.prototype.animate = vi.fn(() => {
      const animation = { playState: 'running', cancel: vi.fn(), pause: vi.fn(() => { animation.playState = 'paused'; }), play: vi.fn(() => { animation.playState = 'running'; }) };
      made.push(animation);
      return animation;
    }) as unknown as Element['animate'];
    player.play(SCENE, 5);
    expect(made).toHaveLength(2);
    made[0].playState = 'finished';
    player.setPaused(true);
    player.setPaused(false);
    expect(made.map(({ pause, play }) => [vi.mocked(pause).mock.calls.length, vi.mocked(play).mock.calls.length])).toEqual([[0, 0], [1, 1]]);
  });

  it('draws the cast anew each time a step is shown', () => {
    const viewer = { ...VIEWER, className: 'Knight', pictureStamp: 1 };
    player.destroy();
    player = new CutscenePlayer(document.body, { viewer });
    const portraits = () => [...document.querySelectorAll<HTMLImageElement>('.cutscene-actor img')].map(img => img.getAttribute('src'));
    player.showStep(SCENE, 7);
    const [master, you] = portraits();
    const [first, ...others] = SCENE.cast;
    viewer.className = 'Mage';
    player.showStep({ ...SCENE, cast: [{ ...first, portrait: { kind: 'npc', id: 'other' } }, ...others] }, 7);
    const changed = portraits();
    expect(changed).toEqual([expect.stringContaining('other'), expect.stringContaining('mage')]);
    expect(changed).not.toContain(master);
    expect(changed).not.toContain(you);
    viewer.pictureStamp = 2;
    player.showStep(SCENE, 7);
    expect(portraits().every(src => src!.endsWith('t=2'))).toBe(true);
  });

  it('shows any step on its own, and jumps between them', () => {
    player.showStep(SCENE, 7);
    expect(line()).toContain('You came');
    expect(document.querySelectorAll('.cutscene-backdrop')).toHaveLength(1);
    expect(document.querySelectorAll('.cutscene-layer')).toHaveLength(2);
    player.showStep(SCENE, 0);
    expect(line()).toBeNull();
    expect(onStage()).toEqual([]);
    expect(document.querySelectorAll('.cutscene-backdrop')).toHaveLength(0);
    expect(q('.cutscene-veil')!.dataset.veil).toBe('black');
  });

  it('goes past a step it does not know', () => {
    const newer = { ...SCENE, steps: [{ id: 'x', kind: 'sparkle' }, ...SCENE.steps.slice(10)] } as unknown as CutsceneScript;
    player.play(newer);
    expect(line()).toBe('The end.');
  });

  it('draws a landscape for a missing bottom picture and leaves out a missing upper one', () => {
    player.showStep({ ...SCENE, steps: [{ id: 'b', kind: 'backdrop', layers: [{ art: { kind: 'zone', id: 'gone-a' } }, { art: { kind: 'zone', id: 'gone-b' } }] }] }, 0);
    const layers = () => [...document.querySelectorAll<HTMLImageElement>('.cutscene-layer')];
    const [bottom, upper] = layers();
    bottom.onerror!(new Event('error'));
    upper.onerror!(new Event('error'));
    expect(bottom.src).toMatch(/^data:image\/svg/);
    expect(layers()).toEqual([bottom]);
  });

  it('ends at once when it has no steps', () => {
    player.play({ ...SCENE, steps: [] });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('does nothing more once destroyed', () => {
    player.play(SCENE, 9);
    player.destroy();
    vi.advanceTimersByTime(60_000);
    expect(onEnd).not.toHaveBeenCalled();
    expect(q('.cutscene-player')).toBeNull();
  });
});
