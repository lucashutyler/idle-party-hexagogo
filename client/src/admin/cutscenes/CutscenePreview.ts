import { ALL_CLASS_NAMES } from '@idle-party-rpg/shared';
import type { CutsceneScript } from '@idle-party-rpg/shared';
import { CutscenePlayer } from '../../cutscene/CutscenePlayer';
import type { CutsceneViewer } from '../../cutscene/cutsceneArt';
import { reducedMotion } from '../../ui/motion';

const FRAMES = [
  { w: 320, h: 568, label: 'Small phone' },
  { w: 375, h: 812, label: 'Phone' },
  { w: 844, h: 390, label: 'Phone, sideways' },
  { w: 1280, h: 720, label: 'Computer' },
] as const;
const TALLEST_VIEW = 0.62;
const FONTS_ID = 'cutscene-fonts';
const FONTS_URL = 'https://fonts.googleapis.com/css2?family=Lilita+One&family=Nunito:wght@700&display=swap';

export interface CutscenePreviewOptions {
  npcArtworkUrl?: (npcId: string) => string | undefined;
  /** The step on screen while playing, or null once it stops. */
  onStep: (index: number | null) => void;
}

/** The game's own player in a frame the size of a phone or a computer. It sends nothing. */
export class CutscenePreview {
  private readonly frame: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly player: CutscenePlayer;
  private readonly viewer: CutsceneViewer;
  private readonly resizes?: ResizeObserver;
  private size: (typeof FRAMES)[number] = FRAMES[1];
  private shown: { scene: CutsceneScript; index: number } | null = null;
  private playing = false;

  constructor(host: HTMLElement, private readonly opts: CutscenePreviewOptions) {
    host.innerHTML = `
      <div class="cs-stage"><div class="cs-frame"></div></div>
      <div class="admin-form-row">
        <button type="button" class="admin-btn admin-btn-sm cs-play-all">Play all</button>
        <button type="button" class="admin-btn admin-btn-sm cs-play-here">Play from here</button>
        <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary cs-stop" disabled>Stop</button>
      </div>
      <div class="admin-form-row">
        <label>Screen<select class="cs-size">${FRAMES.map((f, i) => `<option value="${i}">${f.label} (${f.w} x ${f.h})</option>`).join('')}</select></label>
        <label>Watched by a<select class="cs-class">${ALL_CLASS_NAMES.map(name => `<option value="${name}">${name}</option>`).join('')}</select></label>
        <label><input type="checkbox" class="cs-still"> Reduced motion</label>
      </div>
      <div class="admin-form-hint">Tap the picture to go on, as a player would. Skip isn't shown here; players always have it at the top right.</div>`;
    const part = <T extends HTMLElement>(name: string): T => host.querySelector<T>(`.cs-${name}`)!;
    this.stage = part('stage');
    this.frame = part('frame');
    const size = part<HTMLSelectElement>('size');
    const className = part<HTMLSelectElement>('class');
    const still = part<HTMLInputElement>('still');
    size.value = String(FRAMES.indexOf(this.size));
    className.value = ALL_CLASS_NAMES[0];
    still.checked = reducedMotion();

    loadGameFonts();
    this.viewer = { name: 'Player', className: ALL_CLASS_NAMES[0], npcArtworkUrl: opts.npcArtworkUrl, pictureStamp: Date.now() };
    this.player = new CutscenePlayer(this.frame, {
      viewer: this.viewer,
      reducedMotion: () => still.checked,
      onStep: index => this.setPlaying(index),
      onEnd: () => this.stop(),
    });
    this.fit();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizes = new ResizeObserver(() => this.fit());
      this.resizes.observe(this.stage);
    }

    size.addEventListener('change', () => {
      this.size = FRAMES[Number(size.value)];
      this.fit();
    });
    className.addEventListener('change', () => {
      this.viewer.className = className.value;
      this.stop();
    });
    still.addEventListener('change', () => this.stop());
    this.frame.addEventListener('click', () => this.player.advance());
    part('play-all').addEventListener('click', () => this.playFrom(0));
    part('play-here').addEventListener('click', () => this.playFrom(Math.max(0, this.shown?.index ?? 0)));
    part('stop').addEventListener('click', () => this.stop());
  }

  /** The stage as it stands after a step. Ends playing. */
  show(scene: CutsceneScript, index: number): void {
    this.shown = { scene, index };
    this.stop();
  }

  /** Loads every picture again, after one was uploaded or removed. */
  refreshPictures(): void {
    this.viewer.pictureStamp = Date.now();
    this.stop();
  }

  destroy(): void {
    this.resizes?.disconnect();
    this.player.destroy();
  }

  private playFrom(index: number): void {
    if (this.shown && this.shown.scene.steps.length > 0) this.player.play(this.shown.scene, index);
  }

  private stop(): void {
    this.setPlaying(null);
    if (this.shown) this.player.showStep(this.shown.scene, this.shown.index);
  }

  private setPlaying(index: number | null): void {
    if (index === null && !this.playing) return;
    this.playing = index !== null;
    const stop = this.stage.parentElement!.querySelector<HTMLButtonElement>('.cs-stop')!;
    stop.disabled = !this.playing;
    this.opts.onStep(index);
  }

  private fit(): void {
    const { w, h } = this.size;
    const scale = Math.min(1, (this.stage.clientWidth || w) / w, (window.innerHeight * TALLEST_VIEW) / h);
    this.frame.style.width = `${w}px`;
    this.frame.style.height = `${h}px`;
    this.frame.style.transform = `scale(${scale})`;
    this.frame.style.marginLeft = `${Math.max(0, (this.stage.clientWidth - w * scale) / 2)}px`;
    this.stage.style.height = `${h * scale}px`;
  }
}

/** So that lines wrap where they do in the game. */
function loadGameFonts(): void {
  if (document.getElementById(FONTS_ID)) return;
  const link = document.createElement('link');
  link.id = FONTS_ID;
  link.rel = 'stylesheet';
  link.href = FONTS_URL;
  document.head.appendChild(link);
}
