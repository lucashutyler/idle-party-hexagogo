import type { DungeonRunInfo, RoguelikeRunInfo, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE, isUnreadRefusal, type GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { showMapToast } from '../ui/MapToast';
import { hasOpenWindow } from '../ui/ModalStack';
import { leadsParty } from '../ui/partyRole';
import { DOCKED_PANELS, cutsceneShowing, isChatting } from '../ui/stageGate';
import type { Toast } from '../ui/Toast';
import { showToast } from '../ui/Toast';
import { BoonPicker } from './BoonPicker';
import type { BoonPickerModel } from './BoonPicker';
import { floorLabel } from './DungeonRun';
import { boonTaken, boonText, isEmptyPot, potText, twistText } from './RoguelikeRun';
import { RunWindow } from './RunWindow';
import type { RoguelikeRun } from './RunWindow';

/** Lets the floor's last hit and Victory play first. */
export const BOON_OPEN_DELAY_MS = 1200;
const ANSWER_MS = 4000;

type Offer = NonNullable<RoguelikeRunInfo['offer']>;

export interface BoonChoiceHost {
  isBattleShowing: () => boolean;
  showBattle: () => void;
  confirmLeave: () => void;
  /** An open offer's clock moved on. */
  onTick: () => void;
}

/** Asks for a boon between floors of a roguelike run, and tells how the choice and the run ended. See docs/architecture/client.md → Roguelike runs. */
export class BoonChoice {
  private run: RoguelikeRun | null = null;
  private resultId: string | undefined;
  private endsAt = 0;
  /** The player closed the picker on this offer: only they open it again. */
  private dismissed = false;
  private ready = false;
  private leaving = false;
  private votedAt = -Infinity;
  private openTimer?: ReturnType<typeof setTimeout>;
  private clock?: ReturnType<typeof setInterval>;
  private picker: BoonPicker | null = null;
  private window: RunWindow | null = null;
  private toast: Toast | null = null;

  constructor(private readonly gameClient: GameClient, private readonly worldCache: Pick<WorldCache, 'getDungeon'>, private readonly host: BoonChoiceHost) {
    gameClient.subscribe(state => this.update(state));
    if (gameClient.lastState) this.update(gameClient.lastState);
    gameClient.onServerError((message, code) => {
      if (!isUnreadRefusal(code) || performance.now() - this.votedAt > ANSWER_MS) return;
      this.votedAt = -Infinity;
      showMapToast(document.body, message);
    });
  }

  /** Whole seconds left of an open offer. */
  get secondsLeft(): number {
    return Math.ceil(this.msLeft() / 1000);
  }

  /** The player asked: the choice while one is open, else the run. */
  open(): void {
    if (this.offer()) this.openPicker();
    else if (this.run && !this.window) this.window = new RunWindow(() => this.runModel(), () => { this.window = null; });
  }

  battleShown(): void {
    if (this.ready) this.present();
  }

  battleHidden(): void {
    this.window?.close();
    const wasDismissed = this.dismissed;
    this.picker?.close();
    this.dismissed = wasDismissed;
  }

  /** The player confirmed leaving, so the run's end is no news to them. */
  noteLeaving(): void {
    this.leaving = true;
  }

  private update(state: ServerStateMessage): void {
    const before = this.run;
    const next = asRoguelike(state.dungeon);
    this.run = next;
    const offer = next?.roguelike.offer;
    if (offer) this.endsAt = this.gameClient.lastStateAt + offer.msLeft;
    if (before?.roguelike.offer?.id !== offer?.id) {
      this.endOffer();
      if (offer) this.beginOffer(offer);
      else if (before && next) this.tellTaken(before, next);
    }
    if (before && !next) this.tellEnded(before, state);
    this.resultId = state.dungeonResult?.id;
    if (!next) this.leaving = false;
    this.picker?.refresh();
    this.window?.refresh();
    if (offer?.mine !== undefined) this.toast?.dismiss();
  }

  private beginOffer(offer: Offer): void {
    this.dismissed = offer.mine !== undefined;
    this.openTimer = setTimeout(() => {
      this.ready = true;
      this.present();
    }, BOON_OPEN_DELAY_MS);
    this.clock = setInterval(() => {
      this.picker?.tick();
      this.host.onTick();
    }, 1000);
  }

  private endOffer(): void {
    clearTimeout(this.openTimer);
    clearInterval(this.clock);
    this.ready = false;
    this.picker?.close();
    this.toast?.dismiss();
    this.toast = null;
  }

  private present(): void {
    if (this.dismissed || this.picker || this.gameClient.viewing || !this.offer()) return;
    const canCover = this.host.isBattleShowing() && document.visibilityState !== 'hidden' && !hasOpenWindow(DOCKED_PANELS) && !cutsceneShowing() && !isChatting();
    if (canCover) {
      this.openPicker();
      return;
    }
    this.toast = showToast({
      kind: 'dungeon',
      key: 'boon',
      text: '✨ Your party cleared a floor. Choose a boon',
      durationMs: Math.max(1000, this.msLeft()),
      onTap: () => {
        this.host.showBattle();
        this.openPicker();
      },
    });
  }

  private openPicker(): void {
    if (this.picker || !this.offer()) return;
    this.toast?.dismiss();
    this.window?.close();
    this.picker = new BoonPicker({
      read: () => this.pickerModel(),
      msLeft: () => this.msLeft(),
      onVote: boonId => this.vote(boonId),
      onLeave: () => this.host.confirmLeave(),
      onClose: () => {
        this.picker = null;
        this.dismissed = true;
      },
    });
  }

  private vote(boonId: string): void {
    const offer = this.offer();
    if (!offer) return;
    if (this.gameClient.sendVoteBoon(offer.id, boonId)) this.votedAt = performance.now();
    else showMapToast(document.body, OFFLINE_NOTICE);
  }

  private tellTaken(before: RoguelikeRun, next: RoguelikeRun): void {
    const id = boonTaken(before.roguelike, next.roguelike);
    if (id === undefined || !this.host.isBattleShowing()) return;
    const { icon, name, effect } = boonText(id, this.dungeon());
    showToast({ kind: 'dungeon', key: 'boon', text: `${icon} Boon taken: ${name}. ${effect}`.trim(), durationMs: 4000 });
  }

  /** A cleared or lost run has its card, which staff viewing a player never get; one that ended another way would go without a word. */
  private tellEnded(before: RoguelikeRun, state: ServerStateMessage): void {
    const hasCard = state.dungeonResult !== undefined && state.dungeonResult.id !== this.resultId;
    if (this.leaving || this.gameClient.viewing || hasCard || isEmptyPot(before.roguelike.pot)) return;
    showToast({ kind: 'dungeon', key: 'dungeon', text: `🗝️ Your run in ${before.name} ended early. The battle log says what became of the pot`, onTap: () => this.host.showBattle() });
  }

  private offer(): Offer | undefined {
    return this.run?.roguelike.offer;
  }

  private msLeft(): number {
    return this.offer() ? Math.max(0, this.endsAt - Date.now()) : 0;
  }

  private dungeon() {
    return this.run ? this.worldCache.getDungeon(this.run.dungeonId) : undefined;
  }

  private runModel(): { run: RoguelikeRun; dungeon: ReturnType<BoonChoice['dungeon']> } | null {
    return this.run && { run: this.run, dungeon: this.dungeon() };
  }

  private pickerModel(): BoonPickerModel | null {
    const { run } = this;
    const offer = this.offer();
    if (!run || !offer) return null;
    const dungeon = this.dungeon();
    const { boons, twist, pot } = run.roguelike;
    const state = this.gameClient.lastState;
    return {
      nextFloor: floorLabel(run),
      ...(twist ? { twist: { name: twist.name, text: twistText(twist) } } : {}),
      options: offer.boonIds.map(id => ({
        id, ...boonText(id, dungeon), votes: offer.votes[id] ?? 0, mine: offer.mine === id, taken: boons.find(boon => boon.id === id)?.count ?? 0,
      })),
      pot: potText(pot),
      inParty: (state?.social?.party?.members.length ?? 1) > 1,
      canLeave: leadsParty(state),
    };
  }
}

export function asRoguelike(run: DungeonRunInfo | null | undefined): RoguelikeRun | null {
  return run?.roguelike ? { ...run, roguelike: run.roguelike } : null;
}
