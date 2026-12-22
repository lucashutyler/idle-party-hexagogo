import type { CutsceneScript, CutsceneShowing, ServerCutsceneMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { CutsceneEnd, CutsceneOverlay } from '../cutscene/CutsceneOverlay';
import type { CutsceneViewer } from '../cutscene/cutsceneArt';
import { t } from '../i18n';
import { cutsceneKey } from '../network/CutsceneAcks';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { finderPromptKey } from './dungeonFinderText';
import { showMapToast } from './MapToast';
import { hasOpenWindow } from './ModalStack';
import { partyCards } from './PartyInviteCard';
import { cutsceneShowing, setCutsceneShowing } from './stageGate';
import { holdToasts } from './Toast';

export const CUTSCENE_QUIET_MS = 1800;
export const CUTSCENE_RETRY_MS = 60_000;
export const REPLAY_REPLY_MS = 10_000;
const CHECK_MS = 250;
/** Panels beside the game that players leave open. */
const DOCKED = '.map-view-banner, #screen-map[data-sheet="side"] .room-sheet';
const TEXT_FIELD = 'textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="range"])';
const COARSE_POINTER = '(pointer: coarse)';

interface Stage {
  open(script: CutsceneScript, viewer: CutsceneViewer, onClose: (end: CutsceneEnd) => void): CutsceneOverlay;
  prepare(script: CutsceneScript, viewer: CutsceneViewer): Promise<unknown>;
}

export interface CutsceneDirectorOptions {
  /** The dungeon result card is up or still to come. */
  resultPending: () => boolean;
  loadStage?: () => Promise<Stage>;
}

interface Wanted {
  showing: CutsceneShowing;
  script: CutsceneScript | null;
  askedAt: number;
  ready: boolean;
}

interface Replay {
  showing: CutsceneShowing;
  watched: boolean;
  timer: ReturnType<typeof setTimeout>;
}

async function loadStage(): Promise<Stage> {
  const [{ CutsceneOverlay }, { preloadOpening }] = await Promise.all([import('../cutscene/CutsceneOverlay'), import('../cutscene/cutsceneArt')]);
  return { open: (script, viewer, onClose) => new CutsceneOverlay({ script, viewer, onClose }), prepare: preloadOpening };
}

/** Decides when the next cutscene plays, and plays the ones asked for in the Codex. See docs/architecture/client.md → Cutscenes. */
export class CutsceneDirector {
  private wanted: Wanted | null = null;
  private replay: Replay | null = null;
  private overlay: CutsceneOverlay | null = null;
  /** What is on the screen, unless it is a replay that changes nothing. */
  private shown: CutsceneShowing | null = null;
  private releaseToasts: (() => void) | null = null;
  private cardsAtStart = new Set<string>();
  /** Showings that won't start on their own again on this page. */
  private readonly given = new Set<string>();
  /** The ones of `given` that ran with nobody there. */
  private readonly left = new Set<string>();
  private checkTimer?: ReturnType<typeof setInterval>;
  private busyAt = 0;
  private pointerDown = false;
  /** What a finger rests on. A scrolling finger has no pointer events after `pointercancel`. */
  private touched: EventTarget | null = null;
  private destroyed = false;
  private readonly unsubscribes: (() => void)[];

  constructor(private readonly gameClient: GameClient, private readonly worldCache: WorldCache, private readonly opts: CutsceneDirectorOptions) {
    const listen = <K extends keyof DocumentEventMap>(type: K, on: (e: DocumentEventMap[K]) => void): (() => void) => {
      document.addEventListener(type, on, { capture: true, passive: true });
      return () => document.removeEventListener(type, on, { capture: true });
    };
    const press = (down: boolean) => () => {
      this.pointerDown = down;
      this.busyAt = Date.now();
    };
    const busy = (): void => { this.busyAt = Date.now(); };
    const touch = (e: TouchEvent): void => {
      this.touched = e.touches[0]?.target ?? null;
      busy();
    };
    this.unsubscribes = [
      listen('pointerdown', press(true)),
      listen('pointerup', press(false)),
      listen('pointercancel', press(false)),
      listen('touchstart', touch),
      listen('touchmove', touch),
      listen('touchend', touch),
      listen('touchcancel', touch),
      listen('keydown', busy),
      listen('wheel', busy),
      gameClient.onCutscene(message => this.onScript(message)),
      gameClient.onCutsceneWatched(showing => this.onWatched(showing)),
      gameClient.onConnection((connected) => { if (connected) this.askAgain(); }),
      gameClient.onWorldUpdate(() => {
        if (this.wanted) Object.assign(this.wanted, { script: null, ready: false });
        this.askAgain();
      }),
      gameClient.subscribe(state => this.onState(state), { replay: true }),
    ];
  }

  /** Plays a scene from the Codex, at once and over it. */
  watch(showing: CutsceneShowing, watched: boolean): void {
    if (this.overlay || this.replay) return;
    if (!this.gameClient.sendRequestCutscene(showing.id)) {
      showMapToast(document.body, t('cutscene.loadFailed'));
      return;
    }
    this.replay = { showing, watched, timer: setTimeout(() => this.failReplay(), REPLAY_REPLY_MS) };
  }

  /** Takes a scene off the screen without counting it as watched. */
  destroy(): void {
    this.destroyed = true;
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    clearInterval(this.checkTimer);
    this.clearReplay();
    this.overlay?.close('replaced');
  }

  private onState(state: ServerStateMessage): void {
    if (this.overlay) this.noteParty(state);
    const next = state.cutscenes?.next;
    if (!next || this.given.has(cutsceneKey(next)) || this.gameClient.isCutsceneAcked(next)) {
      if (next && this.left.has(cutsceneKey(next))) this.gameClient.leaveCutscene(next);
      this.wanted = null;
      this.stopChecking();
      return;
    }
    if (!this.wanted || cutsceneKey(this.wanted.showing) !== cutsceneKey(next)) {
      this.wanted = { showing: next, script: null, askedAt: -Infinity, ready: false };
    }
    this.ask();
  }

  private askAgain(): void {
    if (!this.wanted || this.wanted.ready) return;
    this.wanted.askedAt = -Infinity;
    this.ask();
  }

  private ask(): void {
    const { wanted } = this;
    if (!wanted || wanted.ready || Date.now() - wanted.askedAt < CUTSCENE_RETRY_MS) return;
    wanted.askedAt = Date.now();
    if (wanted.script) void this.prepare(wanted, wanted.script);
    else this.gameClient.sendRequestCutscene(wanted.showing.id);
  }

  private onScript({ cutsceneId, scene }: ServerCutsceneMessage): void {
    if (this.replay?.showing.id === cutsceneId) void this.startReplay(this.replay, scene);
    const { wanted } = this;
    if (wanted?.showing.id !== cutsceneId || wanted.script) return;
    if (!scene) {
      this.given.add(cutsceneKey(wanted.showing));
      this.wanted = null;
      this.stopChecking();
      return;
    }
    wanted.script = scene;
    void this.prepare(wanted, scene);
  }

  private async prepare(wanted: Wanted, script: CutsceneScript): Promise<void> {
    try {
      const stage = await this.loadStage();
      await stage.prepare(script, this.viewer());
    } catch {
      return;
    }
    if (this.destroyed || this.wanted !== wanted || wanted.script !== script) return;
    wanted.ready = true;
    if (this.checkTimer) return;
    this.busyAt = Date.now();
    this.checkTimer = setInterval(() => void this.check(), CHECK_MS);
  }

  private stopChecking(): void {
    clearInterval(this.checkTimer);
    this.checkTimer = undefined;
  }

  private async check(): Promise<void> {
    const { wanted } = this;
    if (!wanted?.script || this.given.has(cutsceneKey(wanted.showing)) || this.gameClient.isCutsceneAcked(wanted.showing)) return this.stopChecking();
    if (this.isBusy()) this.busyAt = Date.now();
    if (Date.now() - this.busyAt < CUTSCENE_QUIET_MS) return;
    this.stopChecking();
    const { script, showing } = wanted;
    this.wanted = null;
    await this.play(script, showing, true);
  }

  /** Anything here restarts the quiet time a scene needs before it covers the game. */
  private isBusy(): boolean {
    const { chatOpen, chatLayout, chatTyping } = document.body.dataset;
    return document.hidden
      || document.getElementById('splash') !== null
      || cutsceneShowing()
      || this.pointerDown
      // An element taken off the page mid-touch never reports the end of it.
      || (this.touched instanceof Node && this.touched.isConnected)
      || this.gameClient.lastRecap !== null
      || this.opts.resultPending()
      || (chatOpen === '1' && chatLayout !== 'column')
      || chatTyping !== undefined
      || isWriting()
      || hasOpenWindow(DOCKED);
  }

  private async startReplay(replay: Replay, scene: CutsceneScript | null): Promise<void> {
    clearTimeout(replay.timer);
    if (!scene) {
      this.replay = null;
      showMapToast(document.body, t('cutscene.gone'));
      return;
    }
    try {
      const stage = await this.loadStage();
      await stage.prepare(scene, this.viewer());
    } catch {
      if (this.replay === replay) this.failReplay();
      return;
    }
    if (this.replay !== replay) return;
    this.replay = null;
    const next = this.gameClient.lastState?.cutscenes?.next;
    const waiting = !!next && cutsceneKey(next) === cutsceneKey(replay.showing);
    await this.play(scene, replay.showing, !replay.watched || waiting);
  }

  private failReplay(): void {
    this.clearReplay();
    showMapToast(document.body, t('cutscene.loadFailed'));
  }

  private clearReplay(): void {
    if (this.replay) clearTimeout(this.replay.timer);
    this.replay = null;
  }

  private loadStage(): Promise<Stage> {
    return (this.opts.loadStage ?? loadStage)();
  }

  private async play(script: CutsceneScript, showing: CutsceneShowing, countsAsWatched: boolean): Promise<void> {
    const stage = await this.loadStage();
    if (this.destroyed || this.overlay) return;
    this.cardsAtStart = this.partyCardKeys(this.gameClient.lastState);
    this.releaseToasts = holdToasts();
    setCutsceneShowing(true);
    this.shown = countsAsWatched ? showing : null;
    this.given.add(cutsceneKey(showing));
    let isOver = false;
    const overlay = stage.open(script, this.viewer(), (end) => {
      isOver = true;
      this.overlay = null;
      this.shown = null;
      this.releaseToasts?.();
      this.releaseToasts = null;
      if (countsAsWatched && (end === 'watched' || end === 'skipped')) this.gameClient.ackCutscene(showing);
      if (countsAsWatched && end === 'left') {
        this.left.add(cutsceneKey(showing));
        this.gameClient.leaveCutscene(showing);
      }
      setCutsceneShowing(false);
    });
    if (!isOver) this.overlay = overlay;
  }

  /** Another tab finished it. */
  private onWatched(showing: CutsceneShowing): void {
    if (this.shown && cutsceneKey(this.shown) === cutsceneKey(showing)) this.overlay?.close('replaced');
  }

  /** Invite cards sit under the scene and the dungeon finder waits for it, so what comes in meanwhile is named on it. */
  private noteParty(state: ServerStateMessage): void {
    const fresh = [...this.partyCardKeys(state)].filter(key => !this.cardsAtStart.has(key));
    const text = fresh.length === 0 ? null
      : fresh.some(key => key.startsWith('finder:')) ? t('cutscene.dungeonGroup')
        : fresh.some(key => key.startsWith('invite:')) ? t('cutscene.partyInvite') : t('cutscene.joinRequest');
    this.overlay?.setNotice(text);
  }

  private partyCardKeys(state: ServerStateMessage | null): Set<string> {
    const keys = new Set((state ? partyCards(state) : []).filter(card => card.kind !== 'trip').map(card => card.key));
    const finder = finderPromptKey(state);
    return finder ? keys.add(finder) : keys;
  }

  private viewer(): CutsceneViewer {
    const state = this.gameClient.lastState;
    return {
      name: state?.username ?? '',
      className: state?.character?.className,
      npcArtworkUrl: id => this.worldCache.getNpc(id)?.artworkUrl,
    };
  }
}

/** Chat beside the game holds the keyboard from the start on a computer, so an empty field alone doesn't count there. */
function isWriting(): boolean {
  const field = document.activeElement;
  if (!field?.matches(TEXT_FIELD)) return false;
  if (window.matchMedia?.(COARSE_POINTER).matches) return true;
  return ((field as HTMLInputElement).value ?? field.textContent ?? '') !== '';
}
