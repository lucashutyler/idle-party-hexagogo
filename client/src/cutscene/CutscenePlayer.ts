import type { CutsceneMove, CutsceneScript, CutsceneStageState, CutsceneStep } from '@idle-party-rpg/shared';
import {
  DEFAULT_CUTSCENE_CAMERA_SECONDS, DEFAULT_CUTSCENE_SECONDS, EMPTY_CUTSCENE_STAGE, cutsceneLineText, cutsceneStageAt,
} from '@idle-party-rpg/shared';
import '../styles/cutscene.css';
import { t } from '../i18n';
import { reducedMotion } from '../ui/motion';
import { type CutsceneViewer, actorName, layerUrls, portraitUrls, preloadBackdrop, showPicture } from './cutsceneArt';
import { type LayerPlace, type Size, layerPlace } from './cutsceneCamera';

export interface CutscenePlayerOptions {
  viewer: CutsceneViewer;
  /** Absent: the player's Motion setting. */
  reducedMotion?: () => boolean;
  /** Step `index` starts. */
  onStep?: (index: number) => void;
  onEnd?: () => void;
}

interface Layer {
  img: HTMLImageElement;
  depth: number;
  /** Unknown until the picture has loaded. */
  art: Size | null;
}

interface Backdrop {
  el: HTMLElement;
  layers: Layer[];
}

type Camera = CutsceneStageState['camera'];

const transformOf = ({ x, y, zoom }: LayerPlace): string => `translate(${x}px, ${y}px) scale(${zoom})`;

/** Plays a script inside any element that has a size. See docs/architecture/client.md → Cutscenes. */
export class CutscenePlayer {
  readonly el: HTMLElement;
  private readonly picture: HTMLElement;
  private readonly castEl: HTMLElement;
  private readonly veil: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly textEl: HTMLElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly actors = new Map<string, HTMLElement>();
  private readonly animations = new Set<Animation>();
  private readonly clock = new PausableTimer();
  private readonly resizes?: ResizeObserver;
  private backdrop: Backdrop | null = null;
  private script: CutsceneScript | null = null;
  private index = -1;
  private stage: CutsceneStageState = EMPTY_CUTSCENE_STAGE;
  private paused = false;
  /** Had the keyboard when the panel was hidden. */
  private focusBefore: HTMLElement | null = null;

  constructor(host: HTMLElement, private readonly opts: CutscenePlayerOptions) {
    this.el = document.createElement('div');
    this.el.className = 'cutscene-player';
    this.el.tabIndex = -1;
    this.el.innerHTML = `
      <div class="cutscene-picture" aria-hidden="true"></div>
      <div class="cutscene-front">
        <div class="cutscene-cast" aria-hidden="true"></div>
        <div class="cutscene-panel" hidden>
          <div class="cutscene-name"></div>
          <div class="cutscene-text"></div>
          <button type="button" class="cutscene-next"></button>
        </div>
      </div>
      <div class="cutscene-veil" data-veil="clear"></div>
    `;
    const part = <T extends HTMLElement>(name: string) => this.el.querySelector<T>(`.cutscene-${name}`)!;
    this.picture = part('picture');
    this.castEl = part('cast');
    this.veil = part('veil');
    this.panel = part('panel');
    this.nameEl = part('name');
    this.textEl = part('text');
    this.nextBtn = part<HTMLButtonElement>('next');
    this.nextBtn.textContent = t('cutscene.next');
    host.appendChild(this.el);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizes = new ResizeObserver(() => this.placeLayers(this.stage.camera));
      this.resizes.observe(this.el);
    }
  }

  play(script: CutsceneScript, from = 0): void {
    this.showStep(script, from - 1);
    this.run(from);
  }

  /** The stage as it stands after a step, without moving. */
  showStep(script: CutsceneScript, index: number): void {
    this.clock.cancel();
    this.script = script;
    this.index = index;
    this.removeBackdrops(null);
    this.backdrop = null;
    this.castEl.replaceChildren();
    this.actors.clear();
    this.drawStill(cutsceneStageAt(script, index));
  }

  /** A line that only a tap moves on is up. */
  isWaiting(): boolean {
    return this.stage.line !== null && !this.clock.running;
  }

  /** Finishes what is moving, or else goes on. */
  advance(): void {
    if (!this.script) return;
    if (this.clock.running) {
      this.clock.cancel();
      this.finishSteps();
    } else if (this.stage.line) {
      this.run(this.index + 1);
    }
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.clock.setPaused(paused);
    for (const animation of this.animations) {
      // Playing a finished animation would start it over.
      if (paused && animation.playState === 'running') animation.pause();
      else if (!paused && animation.playState === 'paused') animation.play();
    }
  }

  destroy(): void {
    this.script = null;
    this.clock.cancel();
    this.stopAnimations();
    this.resizes?.disconnect();
    this.el.remove();
  }

  /** Steps marked `together` start with the one after them. */
  private run(start: number): void {
    const { script } = this;
    if (!script) return;
    if (start >= script.steps.length) {
      this.script = null;
      this.opts.onEnd?.();
      return;
    }
    let seconds = 0;
    for (let i = start; i < script.steps.length; i++) {
      this.index = i;
      this.stage = cutsceneStageAt(script, i);
      seconds = Math.max(seconds, this.begin(script.steps[i]));
      this.opts.onStep?.(i);
      if (!script.steps[i].together) break;
    }
    this.drawLine();
    if (this.stage.line && this.still()) seconds = 0;
    void preloadBackdrop(script, this.index, this.opts.viewer);
    if (seconds > 0) this.clock.start(seconds * 1000, () => this.finishSteps());
    else this.finishSteps();
  }

  private still(): boolean {
    return (this.opts.reducedMotion ?? reducedMotion)();
  }

  private finishSteps(): void {
    this.drawStill(this.stage);
    if (!this.stage.line) this.run(this.index + 1);
  }

  /** Starts one step and returns how long it holds the scene up. */
  private begin(step: CutsceneStep): number {
    const still = this.still();
    switch (step.kind) {
      case 'backdrop': {
        const seconds = step.seconds ?? DEFAULT_CUTSCENE_SECONDS;
        this.addBackdrop(this.stage);
        this.animate(this.backdrop!.el, [{ opacity: 0 }, { opacity: 1 }], still ? 0 : seconds);
        return seconds;
      }
      case 'camera': {
        const seconds = step.seconds ?? DEFAULT_CUTSCENE_CAMERA_SECONDS;
        this.placeLayers(this.stage.camera, still ? 0 : seconds);
        return seconds;
      }
      case 'fade': {
        const seconds = step.seconds ?? DEFAULT_CUTSCENE_SECONDS;
        this.fade(step.to, still ? 0 : seconds);
        return seconds;
      }
      case 'enter':
        return this.enter(step.actorId, step.at, step.by ?? 'slide', still);
      case 'leave':
        return this.leave(step.actorId, step.by ?? 'slide', still);
      case 'wait':
        return step.seconds;
      default:
        return 0;
    }
  }

  private drawStill(stage: CutsceneStageState): void {
    this.stopAnimations();
    this.stage = stage;
    if (stage.layers.length === 0) this.backdrop = null;
    else if (!this.backdrop) this.addBackdrop(stage);
    this.removeBackdrops(this.backdrop);
    this.placeLayers(stage.camera);
    this.veil.dataset.veil = stage.veil;
    const standing = new Set(stage.actors.map(actor => actor.actorId));
    for (const el of [...this.castEl.children] as HTMLElement[]) {
      if (!standing.has(el.dataset.actor!) || this.actors.get(el.dataset.actor!) !== el) el.remove();
    }
    for (const id of [...this.actors.keys()]) if (!standing.has(id)) this.actors.delete(id);
    for (const { actorId, at } of stage.actors) this.actorEl(actorId).dataset.at = at;
    this.drawLine();
  }

  private drawLine(): void {
    const { line } = this.stage;
    if (!line) this.takeFocus();
    this.panel.hidden = !line;
    if (line) this.giveFocusBack();
    const speaker = this.script?.cast.find(actor => actor.id === line?.actorId);
    for (const [id, el] of this.actors) el.toggleAttribute('data-dim', !!speaker && id !== speaker.id);
    if (!line) return;
    const text = cutsceneLineText(line.text, this.opts.viewer.name);
    this.nameEl.textContent = speaker ? actorName(speaker, this.opts.viewer) : '';
    this.nameEl.hidden = !speaker;
    if (this.textEl.textContent !== text) {
      this.textEl.textContent = text;
      this.textEl.scrollTop = 0;
    }
    this.nextBtn.textContent = t(this.index === this.script!.steps.length - 1 ? 'cutscene.done' : 'cutscene.next');
  }

  /** A hidden control drops the focus to the page, out of reach of the scene's keys. */
  private takeFocus(): void {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !this.panel.contains(active)) return;
    this.focusBefore = active;
    this.el.focus({ preventScroll: true });
  }

  private giveFocusBack(): void {
    if (document.activeElement === this.el) this.focusBefore?.focus({ preventScroll: true });
    this.focusBefore = null;
  }

  private addBackdrop(stage: CutsceneStageState): void {
    const el = document.createElement('div');
    el.className = 'cutscene-backdrop';
    const backdrop: Backdrop = { el, layers: [] };
    stage.layers.forEach((source, i) => {
      const layer: Layer = { img: document.createElement('img'), depth: source.depth ?? 0, art: null };
      layer.img.className = 'cutscene-layer';
      layer.img.alt = '';
      layer.img.hidden = true;
      backdrop.layers.push(layer);
      el.appendChild(layer.img);
      showPicture(layer.img, layerUrls(source, i === 0, this.opts.viewer), (size) => {
        layer.art = size;
        layer.img.hidden = false;
        this.place(layer, backdrop === this.backdrop ? this.stage.camera : stage.camera);
      }, () => layer.img.remove());
    });
    this.backdrop = backdrop;
    this.picture.appendChild(el);
  }

  private removeBackdrops(keep: Backdrop | null): void {
    for (const el of [...this.picture.children]) if (el !== keep?.el) el.remove();
  }

  private placeLayers(camera: Camera, seconds = 0): void {
    for (const layer of this.backdrop?.layers ?? []) this.place(layer, camera, seconds);
  }

  private place(layer: Layer, camera: Camera, seconds = 0): void {
    const stage = { w: this.el.clientWidth, h: this.el.clientHeight };
    if (!layer.art || stage.w === 0 || stage.h === 0) return;
    const place = layerPlace(stage, layer.art, camera, layer.depth);
    const { style } = layer.img;
    const from = style.transform;
    style.width = `${place.w}px`;
    style.height = `${place.h}px`;
    style.transform = transformOf(place);
    if (from) this.animate(layer.img, [{ transform: from }, { transform: style.transform }], seconds, 'ease-in-out');
  }

  private fade(to: CutsceneStageState['veil'], seconds: number): void {
    const from = getComputedStyle(this.veil);
    const before = { opacity: from.opacity, backgroundColor: from.backgroundColor };
    const wasClear = this.veil.dataset.veil === 'clear';
    this.veil.dataset.veil = to;
    const after = getComputedStyle(this.veil);
    const colour = to === 'clear' ? before.backgroundColor : after.backgroundColor;
    this.animate(this.veil, [
      { opacity: before.opacity, backgroundColor: wasClear ? colour : before.backgroundColor },
      { opacity: after.opacity, backgroundColor: colour },
    ], seconds);
  }

  private enter(actorId: string, at: string, by: CutsceneMove, still: boolean): number {
    const known = this.actors.get(actorId);
    if (still) {
      this.actorEl(actorId).dataset.at = at;
      return 0;
    }
    const before = known?.offsetLeft;
    const el = this.actorEl(actorId);
    el.dataset.at = at;
    if (by === 'fade') this.animate(el, [{ opacity: 0 }, { opacity: 1 }], DEFAULT_CUTSCENE_SECONDS);
    else if (before !== undefined) this.animate(el, [{ transform: `translateX(${before - el.offsetLeft}px)` }, { transform: 'none' }], DEFAULT_CUTSCENE_SECONDS);
    else this.animate(el, [{ opacity: 0, transform: offStage(at) }, { opacity: 1, transform: 'none' }], DEFAULT_CUTSCENE_SECONDS);
    return DEFAULT_CUTSCENE_SECONDS;
  }

  private leave(actorId: string, by: CutsceneMove, still: boolean): number {
    const el = this.actors.get(actorId);
    if (!el) return 0;
    this.actors.delete(actorId);
    if (still) {
      el.remove();
      return 0;
    }
    this.animate(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: by === 'fade' ? 'none' : offStage(el.dataset.at!) }], DEFAULT_CUTSCENE_SECONDS);
    return DEFAULT_CUTSCENE_SECONDS;
  }

  private actorEl(actorId: string): HTMLElement {
    const known = this.actors.get(actorId);
    if (known) return known;
    const el = document.createElement('div');
    el.className = 'cutscene-actor';
    el.dataset.actor = actorId;
    const actor = this.script?.cast.find(member => member.id === actorId);
    if (actor) {
      const img = document.createElement('img');
      img.alt = '';
      el.appendChild(img);
      showPicture(img, portraitUrls(actor, this.opts.viewer), () => {}, () => img.remove());
    }
    this.actors.set(actorId, el);
    this.castEl.appendChild(el);
    return el;
  }

  private animate(el: HTMLElement, frames: Keyframe[], seconds: number, easing = 'ease'): void {
    if (seconds <= 0 || typeof el.animate !== 'function') return;
    const animation = el.animate(frames, { duration: seconds * 1000, easing, fill: 'forwards' });
    if (this.paused) animation.pause();
    this.animations.add(animation);
  }

  private stopAnimations(): void {
    for (const animation of this.animations) animation.cancel();
    this.animations.clear();
  }
}

function offStage(at: string): string {
  if (at === 'center') return 'translateY(30%)';
  return `translateX(${at === 'left' ? -40 : 40}%)`;
}

class PausableTimer {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private then: (() => void) | null = null;
  private left = 0;
  private startedAt = 0;
  private paused = false;

  get running(): boolean {
    return this.then !== null;
  }

  start(ms: number, then: () => void): void {
    this.cancel();
    this.then = then;
    this.left = ms;
    if (!this.paused) this.tick();
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.then = null;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!this.then) return;
    if (paused) {
      clearTimeout(this.timer);
      this.left -= Date.now() - this.startedAt;
    } else {
      this.tick();
    }
  }

  private tick(): void {
    this.startedAt = Date.now();
    this.timer = setTimeout(() => {
      const { then } = this;
      this.then = null;
      then?.();
    }, Math.max(0, this.left));
  }
}
