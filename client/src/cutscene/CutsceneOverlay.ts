import type { CutsceneScript } from '@idle-party-rpg/shared';
import { cutsceneLineText } from '@idle-party-rpg/shared';
import { t } from '../i18n';
import { bringToFront, release } from '../ui/ModalStack';
import { CutscenePlayer } from './CutscenePlayer';
import { type CutsceneViewer, actorName } from './cutsceneArt';

export const EARLY_PRESS_MS = 300;
export const END_SHIELD_MS = 300;
export const LEFT_ALONE_MS = 60_000;
const SPEAK_DELAY_MS = 150;
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove'] as const;

/** `left`: nobody touched a waiting line for a minute. `replaced`: closed from outside. Neither counts as watched. */
export type CutsceneEnd = 'watched' | 'skipped' | 'left' | 'replaced';

export interface CutsceneOverlayOptions {
  script: CutsceneScript;
  viewer: CutsceneViewer;
  onClose: (end: CutsceneEnd) => void;
}

/** One cutscene over the whole game. See docs/architecture/client.md → Cutscenes. */
export class CutsceneOverlay {
  private readonly el: HTMLElement;
  private readonly player: CutscenePlayer;
  private readonly status: HTMLElement;
  private readonly notice = document.createElement('button');
  private readonly shownAt = Date.now();
  private pressCounts = false;
  private closed = false;
  private unspokenPicture = '';
  private speakTimer?: ReturnType<typeof setTimeout>;
  private aloneTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly opts: CutsceneOverlayOptions) {
    const { script, viewer } = opts;
    const el = document.createElement('div');
    this.el = el;
    el.className = 'cutscene-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', script.name);
    el.innerHTML = `
      <div class="cutscene-top">
        <button type="button" class="cutscene-skip"></button>
        <div class="cutscene-notice-slot" role="status"></div>
      </div>
      <div class="cutscene-status" role="status"></div>
    `;
    el.querySelector('.cutscene-skip')!.textContent = t('cutscene.skip');
    this.notice.type = 'button';
    this.notice.className = 'cutscene-notice';
    this.status = el.querySelector('.cutscene-status')!;
    document.body.appendChild(el);

    el.addEventListener('pointerdown', () => { this.pressCounts = this.isSettled(); }, true);
    el.addEventListener('click', e => this.onClick(e));
    el.addEventListener('keydown', e => this.onKey(e));
    document.addEventListener('visibilitychange', this.onVisibility);
    for (const type of ACTIVITY) document.addEventListener(type, this.watchAlone, { capture: true, passive: true });
    bringToFront(el, () => this.close('skipped'), { view: 'cutscene' });

    this.player = new CutscenePlayer(el, {
      viewer,
      onStep: index => this.speakStep(index),
      onEnd: () => this.close('watched'),
    });
    this.player.play(script);
    this.onVisibility();
  }

  /** Something that needs the player while the scene covers it. Tapping it ends the scene. */
  setNotice(text: string | null): void {
    if (!text) return this.notice.remove();
    if (this.notice.textContent !== text) this.notice.textContent = text;
    if (!this.notice.isConnected) this.el.querySelector('.cutscene-notice-slot')!.appendChild(this.notice);
  }

  close(end: CutsceneEnd): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.speakTimer);
    clearTimeout(this.aloneTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const type of ACTIVITY) document.removeEventListener(type, this.watchAlone, { capture: true });
    this.player?.destroy();
    release(this.el);
    this.el.remove();
    if (end !== 'replaced') shieldFromLastPress();
    this.opts.onClose(end);
  }

  private isSettled(): boolean {
    return Date.now() - this.shownAt >= EARLY_PRESS_MS;
  }

  private onClick(e: MouseEvent): void {
    const byPointer = e.detail > 0;
    if (byPointer && !this.pressCounts) return;
    this.pressCounts = false;
    const target = e.target as Element;
    if (target.closest('.cutscene-skip, .cutscene-notice')) this.close('skipped');
    else this.player.advance();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.stopPropagation();
    if (e.repeat || !this.isSettled()) {
      e.preventDefault();
      return;
    }
    if ((e.target as Element).closest('button')) return;
    e.preventDefault();
    this.player.advance();
  }

  private readonly onVisibility = (): void => {
    this.player.setPaused(document.hidden);
    this.watchAlone();
  };

  private readonly watchAlone = (): void => {
    clearTimeout(this.aloneTimer);
    if (this.closed || document.hidden) return;
    this.aloneTimer = setTimeout(() => {
      if (this.player.isWaiting()) this.close('left');
      else this.watchAlone();
    }, LEFT_ALONE_MS);
  };

  /** A picture's description is spoken with the line that follows it, which would otherwise cut it off. */
  private speakStep(index: number): void {
    const { steps, cast } = this.opts.script;
    const step = steps[index];
    if (step.kind === 'backdrop') {
      this.unspokenPicture = step.alt ? t('cutscene.picture', { description: step.alt }) : '';
      const pause = steps.slice(index + 1).find(({ kind }) => kind === 'say' || kind === 'wait' || kind === 'backdrop');
      if (pause?.kind !== 'say') this.speak('');
    } else if (step.kind === 'say') {
      const { name } = this.opts.viewer;
      const text = cutsceneLineText(step.text, name);
      const speaker = cast.find(actor => actor.id === step.actorId);
      this.speak(speaker ? t('cutscene.line', { name: actorName(speaker, this.opts.viewer), text }) : text);
    }
  }

  private speak(line: string): void {
    const text = [this.unspokenPicture, line].filter(Boolean).join(' ');
    this.unspokenPicture = '';
    if (!text) return;
    clearTimeout(this.speakTimer);
    // The region must be on the page and empty first, or its first text isn't announced.
    this.speakTimer = setTimeout(() => { this.status.textContent = text; }, SPEAK_DELAY_MS);
  }
}

/** The tap after the last one, or the last key still held, would otherwise land on whatever was under the scene. */
function shieldFromLastPress(): void {
  const shield = document.createElement('div');
  shield.className = 'cutscene-shield';
  document.body.appendChild(shield);
  const isPressKey = (e: KeyboardEvent): boolean => e.key === 'Enter' || e.key === ' ';
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!isPressKey(e)) return;
    if (!shield.isConnected && !e.repeat) return stop();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onKeyUp = (e: KeyboardEvent): void => { if (isPressKey(e) && !shield.isConnected) stop(); };
  const stop = (): void => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  setTimeout(() => shield.remove(), END_SHIELD_MS);
}
