import { isUnreadRefusal, type GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import type {
  CombatEvent,
  DungeonRunInfo,
  EmoteDefinition,
  ForecastResult,
  GridShape,
  MasteryEntry,
  ServerCombatMessage,
  ServerForecastMessage,
  ServerStateMessage,
  SkillCardType,
  SkillDefinition,
} from '@idle-party-rpg/shared';
import {
  CLASS_GLYPHS,
  CLASS_ICONS,
  COMBAT_SCROLL_REFUSAL_TEXT,
  canClassEquipItem,
  combatScrollsWork,
  getSkillCardType,
  isDamageType,
  isTimedSkill,
  getSkillTrigger,
  henchmanDisplayNames,
  monsterGridOf,
  PARTY_GRID,
  RUN_AVAILABLE_MS,
  COMBAT_PACE,
  paceSkillSeconds,
  SKILL_CARD_TYPE_INFO,
  SKILL_TRIGGER_INFO,
  dungeonFloors,
} from '@idle-party-rpg/shared';
import type { Screen } from './ScreenManager';
import { artworkUrl, placeholderUrl } from '../ui/assets';
import { wireRoleButtons } from '../ui/ItemIcon';
import { bringToFront, registerDismiss, release, wireFocusOnInteract } from '../ui/ModalStack';
import { codexLinkHtml } from '../ui/codexLinks';
import { monsterTraitsHtml } from '../ui/damageTypes';
import { deferWhilePressed, setHtml } from '../ui/render';
import { discoveredRoomName } from '../ui/routeSummary';
import { autoRunTitle } from '../ui/autoRunText';
import { DUNGEON_INTRO_WINDOW_MS, dungeonStageCard, dungeonStageCardHtml, dungeonTrackHtml } from '../combat/DungeonRun';
import type { DungeonStageCard } from '../combat/DungeonRun';
import { BoonChoice, asRoguelike } from '../combat/BoonChoice';
import { leavePotWarning, runButtonHtml, runTrackHtml } from '../combat/RoguelikeRun';
import { AUTO_RUN_FOG_HINT, nextStepInPartyFog } from '../ui/partyFog';
import { AUTO_RUN_FILL_HTML, AutoRunFill } from '../ui/AutoRunFill';
import { CombatPlayback, enrageDisplay, guessCooldownMs, skillDisplayState, timedSkillMs, unitKey } from '../combat/CombatPlayback';
import type { PlaybackUnit, UnitStatics } from '../combat/CombatPlayback';
import { battleStatus, battleStatusHtml, rewardLines } from '../combat/BattleStatus';
import type { CharacterProgress } from '../combat/BattleStatus';
import { CombatFx } from '../combat/CombatFx';
import type { BannerTone, FloaterVariant, FxPoint } from '../combat/CombatFx';
import { isJournalLine } from '../combat/CombatLogBuffer';
import { CombatLogFormatter } from '../combat/CombatLogFormatter';
import { CombatLogView } from '../combat/CombatLogView';
import { CombatSkillBar } from '../combat/CombatSkillBar';
import { WorldBar } from '../ui/WorldBar';
import { classAttackSkill } from '../ui/SkillCardChip';
import type { ScrollButton, SkillBarLayout, SkillBarState } from '../combat/CombatSkillBar';
import { CombatScrollPicker } from '../combat/CombatScrollPicker';
import type { ScrollAlly, ScrollChoice, ScrollPickerModel, ScrollUse } from '../combat/CombatScrollPicker';
import { showMapToast } from '../ui/MapToast';
import { navigate } from '../ui/navigate';
import { UnitCard } from '../combat/CombatUnitCard';
import type { CardIdentity } from '../combat/CombatUnitCard';
import {
  enrageSlotText,
  escapeHtml,
  formatAmount,
  formatClock,
  formatDuration,
  formatMultiplier,
  hasToughTier,
  interruptStampText,
  isBossOrRaid,
  LEAVE_DUNGEON_WARNING,
  masteryLine,
  monsterLevelBadge,
  pipsKey,
  statusPips,
  TIER_INFO,
} from '../combat/CombatFormat';
import { OPEN_OPTIONS_ATTR, renderForecastPopover, renderForecastRing } from '../ui/ForecastChip';
import { QuestTracker, type QuestTrackerActions } from '../ui/QuestTracker';
import { guildTagOf } from '../ui/guildTag';
import { rosterLookOf } from '../ui/look';
import { emotesOn } from '../ui/emoteSetting';
import { onLiveEmote, playEmoteMotion, posePictureUrl } from '../ui/emoteMotion';
import { cutsceneShowing } from '../ui/stageGate';

type Axis = 'x' | 'y';

const TEXT_INTERVAL_MS = 100;
const CHARGE_REDUCED_MIN_MS = 50;
const RUN_HINT_MS = 3000;
const DUNGEON_CARD_MS = 2800;
const POP_IN_STAGGER_MS = 45;
const CAST_LABEL_EDGE_PX = 70;
const SHORT_SCREEN_QUERY = '(max-height: 480px)';
const BOSS_HP_EPSILON = 0.005;
const ANNOUNCE_DELAY_MS = 60;
const LIVE_FORECASTS_KEPT = 4;
/** How long the Scroll button counts a scroll as used before the server has answered. */
const SCROLL_ANSWER_MS = 5000;
const HIRED_ICON = '🛡️';
const ANNOUNCED_LOG_TYPES = new Set(['retreat']);
const BACKGROUND_PLACEHOLDER = { w: 640, h: 360 };
/** A side this small drops its empty depth tracks and scales its cards up. */
const ROOMY_SIDE_UNITS = 2;
/** Past this many cards on the board, per-hit motion and a set look's moving parts play only on the player's own card. */
const FULL_FX_MAX_CARDS = 6;
const GRID_LINES = [0, 1, 2];
const COLLAPSED = '0';
const MONSTER_GRID_VARS = ['--enemy-cols', '--enemy-rows', '--enemy-depth', '--enemy-depth-reversed', '--enemy-lanes'] as const;
const LANE_USED = 'minmax(0, 1fr)';
const LANE_EMPTY = 'minmax(0, 0.25fr)';
const LANE_STRIPS = `<div class="combat-lanes" aria-hidden="true">${'<span></span>'.repeat(PARTY_GRID.rows)}</div>`;

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown';
}

function lines(count: number): number[] {
  return Array.from({ length: count }, (_, line) => line);
}

/** The grid tracks a side actually uses; a seat's row is `pos / cols` and its column `pos % cols`. */
export function usedGridTracks(positions: readonly number[], { cols, rows }: GridShape = PARTY_GRID): { rows: boolean[]; cols: boolean[] } {
  return {
    rows: lines(rows).map(line => positions.some(pos => Math.floor(pos / cols) === line)),
    cols: lines(cols).map(line => positions.some(pos => pos % cols === line)),
  };
}

/** A lane is one grid row. Every unit on the board shares the tracks, so an empty lane stays visible as a strip. */
export function laneTracks(positions: readonly number[], grid: GridShape = PARTY_GRID): string[] {
  const { rows } = usedGridTracks(positions, grid);
  const anyUsed = rows.includes(true);
  return rows.map(used => (used || !anyUsed ? LANE_USED : LANE_EMPTY));
}

/** The header stands in for the log ticker only on short screens, where the ticker is hidden; the chat sheet hides the log too. */
export function headerOpensLog(shortScreen: boolean, chatOpen: boolean): boolean {
  return shortScreen && !chatOpen;
}

export interface LiveForecast {
  result: ForecastResult | null;
  pending: boolean;
}

/** A re-forecast keeps the last estimate on screen, marked as updating, until the new one lands. */
export function mergeLiveForecast(prev: LiveForecast | undefined, msg: ServerForecastMessage): LiveForecast {
  if (msg.status === 'ok' && msg.result) return { result: msg.result, pending: false };
  if (msg.status === 'pending') return { result: prev?.result ?? null, pending: true };
  return { result: null, pending: false };
}

function variantFor(dmgType: string | undefined): FloaterVariant {
  return isDamageType(dmgType) ? dmgType : 'physical';
}

interface MonsterPopupState {
  overlay: HTMLElement;
  key: string;
  battleId: number | null;
  lastKey: string;
}

export class CombatScreen implements Screen {
  private readonly container: HTMLElement;
  private readonly gameClient: GameClient;
  private readonly worldCache: WorldCache;
  private readonly playback: CombatPlayback;
  private readonly formatter = new CombatLogFormatter();
  private showBossRoom: (roomId: string) => void = () => {};
  private isActive = false;
  private lastState: ServerStateMessage | null = null;

  private stage!: HTMLElement;
  private stageGrid!: HTMLElement;
  private stageBg!: HTMLElement;
  private statusEl!: HTMLElement;
  private playerSide!: HTMLElement;
  private enemySide!: HTMLElement;
  private enemyLanes!: HTMLElement;
  private telegraphSvg!: SVGSVGElement;
  private header!: HTMLElement;
  private locationLabel!: HTMLElement;
  private floorBadge!: HTMLElement;
  private dungeonTrack!: HTMLElement;
  private dungeonTrackKey = '';
  private runOpenBtn!: HTMLButtonElement;
  private boonChoice!: BoonChoice;
  /** The run the header last showed, so a new floor gets its title card. */
  private shownDungeon: DungeonRunInfo | null = null;
  /** When this client saw the party's run begin; 0 once its title card has shown. */
  private dungeonEnteredAt = 0;
  private dungeonCard: HTMLElement | null = null;
  private dungeonCardTimer?: ReturnType<typeof setTimeout>;
  private clockEl!: HTMLElement;
  private runBtn!: HTMLButtonElement;
  private autoRunBtn!: HTMLButtonElement;
  private runHint!: HTMLElement;
  private dungeonLeaveBtn!: HTMLButtonElement;
  private runLabel!: HTMLElement;
  private forecastBtn!: HTMLButtonElement;
  private bossBar!: HTMLElement;
  private bossName!: HTMLElement;
  private bossTrack!: HTMLElement;
  private bossPct!: HTMLElement;
  private bossEnrage!: HTMLElement;
  private announcer!: HTMLElement;
  private skillBarRoot!: HTMLElement;
  private logWrapper!: HTMLElement;
  private fx!: CombatFx;
  private questTracker!: QuestTracker;
  private skillBar!: CombatSkillBar;
  private logView!: CombatLogView;
  private popover: HTMLElement | null = null;
  private popoverSkillId = '';
  private scrollPicker: CombatScrollPicker | null = null;
  private scrollSent: { battleId: number; at: number } | null = null;
  private heldScrollsFor: { state: ServerStateMessage; scrolls: ScrollChoice[] } | null = null;

  private cards = new Map<string, UnitCard>();
  private renderedBattleId: number | null = null;
  private renderedVersion = -1;
  private syncedUnits = new Map<string, { unit: PlaybackUnit; st: UnitStatics }>();
  private centres = new Map<string, FxPoint>();
  private centresDirty = true;
  private axis: Axis = 'y';
  private telegraphs = new Map<string, { line: SVGLineElement; ring: SVGCircleElement; targetKey: string; drawnKey: string }>();
  private targetedKeys = new Set<string>();
  private monsterNames: { battleId: number; names: string[] }[] = [];
  private selfKey: string | null = null;
  private rafId = 0;
  private lastTextAt = -Infinity;
  private lastClockText = '';
  private lastRunKey = '';
  private readonly autoRunFill = new AutoRunFill();
  private runHintTimer?: ReturnType<typeof setTimeout>;
  private snapping = false;
  private syncingShown = false;
  private cameFromIdleBoard = false;
  private monsterPopup: MonsterPopupState | null = null;
  private leaveConfirm: HTMLElement | null = null;
  private bossStructureKey = '';
  private bossHpShown = -1;
  private bossTextKey = '';
  private toughFight = false;
  private liveForecasts = new Map<number, LiveForecast>();
  private forecastChipKey = '';
  private forecastPopover: HTMLElement | null = null;
  private announceQueue: string[] = [];
  private announceTimer?: ReturnType<typeof setTimeout>;
  private lastJournalSeq = 0;
  private headerLatch: { battleId: number; state: ServerStateMessage } | null = null;
  private statusFinished = false;
  private statusBattleId: number | null = null;
  private regroupEndsAt = 0;
  private regroupTimer?: ReturnType<typeof setTimeout>;
  private rewardBaseline: CharacterProgress | null = null;
  private rewards: string[] = [];
  private rewardsCounted = false;
  private wonBattleId: number | null = null;
  private fogAheadFor: { state: ServerStateMessage; ahead: boolean } | null = null;

  private onUserClick?: (username: string, anchor: HTMLElement) => void;

  constructor(containerId: string, gameClient: GameClient, worldCache: WorldCache) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;
    this.gameClient = gameClient;
    this.worldCache = worldCache;
    this.playback = new CombatPlayback({
      cooldownHint: id => {
        const skill = this.worldCache.getSkill(id);
        return skill ? guessCooldownMs(skill, this.skillOwnerClass(skill)) : undefined;
      },
    });

    this.buildDOM();
    this.wireSubscriptions();

    const state = gameClient.lastState;
    if (state) {
      this.lastState = state;
      this.playback.ingestState(state.battle.combat);
      this.trackRewards(state);
    }
    if (gameClient.lastCombat) this.playback.ingestMessage(gameClient.lastCombat);
  }

  setOnUserClick(cb: (username: string, anchor: HTMLElement) => void): void {
    this.onUserClick = cb;
  }

  setOnShowBoss(show: (roomId: string) => void): void {
    this.showBossRoom = show;
  }

  setQuestTrackerActions(actions: QuestTrackerActions): void {
    this.questTracker.setActions(actions);
  }

  onActivate(): void {
    this.isActive = true;
    const visible = document.visibilityState !== 'hidden';
    this.playback.setActive(visible);
    this.gameClient.combatLog.setHoldLive(visible);
    this.gameClient.sendCombatView(true);
    this.logView.setActive(true);
    this.lastJournalSeq = this.newestJournalSeq();
    this.updateRoster();
    if (this.lastState) this.applyState(this.lastState);
    this.centresDirty = true;
    if (visible) this.startLoop();
    this.boonChoice.battleShown();
  }

  onDeactivate(): void {
    this.isActive = false;
    this.playback.setActive(false);
    this.gameClient.combatLog.setHoldLive(false);
    this.gameClient.sendCombatView(false);
    this.logView.setActive(false);
    this.logView.setOpen(false);
    this.stopLoop();
    this.closePopover();
    this.closeForecastPopover();
    this.closeLeaveConfirm();
    this.scrollPicker?.close();
    this.boonChoice.battleHidden();
    this.clearDungeonCard();
    this.fx.clearAll();
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="combat-header">
        <span class="combat-run-location"></span>
        <span class="combat-dungeon-floor" style="display:none"></span>
        <button class="combat-run-open" type="button" aria-haspopup="dialog" hidden></button>
        <button class="combat-forecast" type="button" style="display:none"></button>
        <span class="combat-clock">–:––</span>
        <button class="combat-auto-run" type="button" aria-pressed="false" style="display:none">Autorun</button>
        <button class="combat-run-btn combat-run-locked" type="button">${AUTO_RUN_FILL_HTML}<span class="combat-run-label">Run</span><span class="combat-auto-retreat" aria-hidden="true" hidden>🏳</span></button>
        <button class="combat-dungeon-leave" type="button" style="display:none">Leave<span class="combat-auto-retreat" aria-hidden="true" hidden>🏳</span></button>
        <span class="combat-run-hint" style="display:none"></span>
      </div>
      <div class="combat-quest-tracker"></div>
      <div class="combat-dungeon-track" hidden></div>
      <div class="combat-world-bar" hidden></div>
      <div class="combat-stage">
        <div class="combat-stage-bg"></div>
        <div class="combat-stage-scrim"></div>
        <div class="combat-boss-bar" style="display:none" data-enrage="off">
          <span class="combat-boss-name"></span>
          <div class="combat-boss-track" role="progressbar" aria-label="Boss health" aria-valuemin="0" aria-valuemax="100">
            <div class="combat-boss-fill"></div>
            <span class="combat-boss-pct"></span>
          </div>
          <span class="combat-boss-enrage" style="display:none"></span>
        </div>
        <svg class="combat-telegraph" aria-hidden="true"></svg>
        <div class="combat-stage-grid">
          <div class="combat-block combat-block-enemy">
            ${LANE_STRIPS}
            <div class="combat-side combat-enemy-side"></div>
          </div>
          <div class="combat-stage-divider"><div class="combat-status"></div></div>
          <div class="combat-block combat-block-party">
            ${LANE_STRIPS}
            <div class="combat-side combat-player-side"></div>
          </div>
        </div>
        <div class="combat-fx-layer" aria-hidden="true"></div>
        <div class="combat-banner"></div>
      </div>
      <div class="combat-skillbar"></div>
      <div class="combat-log-wrapper"></div>
      <div class="combat-announcer" role="status" aria-live="polite"></div>
    `;

    this.header = this.container.querySelector('.combat-header')!;
    this.locationLabel = this.container.querySelector('.combat-run-location')!;
    this.floorBadge = this.container.querySelector('.combat-dungeon-floor')!;
    this.dungeonTrack = this.container.querySelector('.combat-dungeon-track')!;
    this.runOpenBtn = this.container.querySelector('.combat-run-open')!;
    this.clockEl = this.container.querySelector('.combat-clock')!;
    this.runBtn = this.container.querySelector('.combat-run-btn')!;
    this.autoRunBtn = this.container.querySelector('.combat-auto-run')!;
    this.runHint = this.container.querySelector('.combat-run-hint')!;
    this.dungeonLeaveBtn = this.container.querySelector('.combat-dungeon-leave')!;
    this.runLabel = this.container.querySelector('.combat-run-label')!;
    this.forecastBtn = this.container.querySelector('.combat-forecast')!;
    this.bossBar = this.container.querySelector('.combat-boss-bar')!;
    this.bossName = this.container.querySelector('.combat-boss-name')!;
    this.bossTrack = this.container.querySelector('.combat-boss-track')!;
    this.bossPct = this.container.querySelector('.combat-boss-pct')!;
    this.bossEnrage = this.container.querySelector('.combat-boss-enrage')!;
    this.announcer = this.container.querySelector('.combat-announcer')!;
    this.stage = this.container.querySelector('.combat-stage')!;
    this.stageBg = this.container.querySelector('.combat-stage-bg')!;
    this.stageGrid = this.container.querySelector('.combat-stage-grid')!;
    this.statusEl = this.container.querySelector('.combat-status')!;
    this.playerSide = this.container.querySelector('.combat-player-side')!;
    this.enemySide = this.container.querySelector('.combat-enemy-side')!;
    this.enemyLanes = this.container.querySelector('.combat-block-enemy .combat-lanes')!;
    this.telegraphSvg = this.container.querySelector('.combat-telegraph')!;
    this.skillBarRoot = this.container.querySelector('.combat-skillbar')!;
    this.logWrapper = this.container.querySelector('.combat-log-wrapper')!;

    this.fx = new CombatFx(
      this.container.querySelector('.combat-fx-layer')!,
      this.stageGrid,
      this.container.querySelector('.combat-banner')!,
    );
    this.questTracker = new QuestTracker(this.container.querySelector('.combat-quest-tracker')!, this.gameClient, this.worldCache);
    new WorldBar(this.container.querySelector('.combat-world-bar')!, this.gameClient, this.worldCache, roomId => this.showBossRoom(roomId));
    this.skillBar = new CombatSkillBar(this.skillBarRoot, (id, anchor) => this.toggleSkillPopover(id, anchor), e => this.onScrollButton(e));
    this.logView = new CombatLogView(this.logWrapper, this.gameClient.combatLog, this.formatter);
    this.logView.setOnOpenChange(() => {
      this.closePopover();
      this.closeForecastPopover();
    });

    // Never set `disabled`: disabled buttons swallow taps on mobile, which kills the locked-state hint.
    this.runBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.runBtn.classList.contains('combat-run-locked')) this.showRunHint();
      else this.gameClient.sendRun();
    });
    this.autoRunBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.autoRunBtn.classList.contains('locked')) {
        this.showRunHint();
        return;
      }
      this.gameClient.sendSetAutoRun(this.autoRunBtn.getAttribute('aria-pressed') !== 'true');
    });
    this.dungeonLeaveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.dungeonLeaveBtn.classList.contains('combat-dungeon-leave-locked')) {
        this.showRunHint();
        return;
      }
      // The header keeps showing the run while its last result is on screen.
      if (this.lastState?.dungeon) this.confirmLeaveDungeon();
    });
    this.runOpenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.boonChoice.open();
    });
    this.dungeonTrack.addEventListener('click', (e) => {
      if ((e.target as Element).closest('.run-track')) this.boonChoice.open();
    });
    this.forecastBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleForecastPopover();
    });
    this.header.addEventListener('click', () => {
      const chatOpen = document.body.dataset.chatOpen === '1' && document.body.dataset.chatLayout !== 'column';
      if (headerOpensLog(window.matchMedia?.(SHORT_SCREEN_QUERY).matches ?? false, chatOpen)) {
        this.logView.setOpen(true);
      }
    });
    this.stageGrid.addEventListener('click', (e) => this.onStageClick(e));
    wireRoleButtons(this.stageGrid);
    this.container.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (this.popover && !target.closest('.combat-skill-popover, [data-skill-id]')) this.closePopover();
      if (this.forecastPopover && (!target.closest('.combat-forecast-popover') || target.closest(`[${OPEN_OPTIONS_ATTR}]`))) {
        this.closeForecastPopover();
      }
    });

    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        this.readAxis();
        this.centresDirty = true;
      }).observe(this.stage);
    }
  }

  private wireSubscriptions(): void {
    // Before the screen's own listener, which paints the clock this keeps.
    this.boonChoice = new BoonChoice(this.gameClient, this.worldCache, {
      isBattleShowing: () => this.isActive,
      showBattle: () => navigate('combat'),
      confirmLeave: () => this.confirmLeaveDungeon(),
      onTick: () => this.paintOfferTime(),
    });
    this.gameClient.subscribe((state) => this.handleState(state));
    this.gameClient.onCombat((msg, receivedAt) => this.handleCombat(msg, receivedAt));
    this.gameClient.onForecast((msg) => this.handleForecast(msg));
    this.gameClient.combatLog.subscribe(() => this.announceJournal());
    this.gameClient.onServerError((message, code) => {
      const answersScroll = code === 'item_use_refused' || code === 'item_protected' || isUnreadRefusal(code);
      if (!answersScroll || !this.awaitsScrollAnswer()) return;
      this.scrollSent = null;
      if (this.isActive && code === 'item_use_refused') showMapToast(document.body, message);
      this.refreshScroll();
    });
    onLiveEmote(this.gameClient, this.worldCache, (username, emote) => this.showEmote(username, emote));
    document.addEventListener('visibilitychange', () => {
      if (!this.isActive) return;
      const visible = document.visibilityState !== 'hidden';
      this.playback.setActive(visible);
      this.gameClient.combatLog.setHoldLive(visible);
      if (visible) this.startLoop();
      else this.stopLoop();
    });
  }

  private handleState(state: ServerStateMessage): void {
    if (this.lastState && !this.lastState.dungeon && state.dungeon) this.dungeonEnteredAt = performance.now();
    this.lastState = state;
    this.regroupEndsAt = state.battle.regroupMs ? performance.now() + state.battle.regroupMs : 0;
    this.playback.ingestState(state.battle.combat, performance.now());
    this.trackRewards(state);
    if (!this.isActive) return;
    this.updateRoster();
    deferWhilePressed(this.container, () => {
      if (this.isActive && this.lastState) this.applyState(this.lastState);
    });
    this.wakeLoop();
  }

  private handleCombat(msg: ServerCombatMessage, receivedAt: number): void {
    this.playback.ingestMessage(msg, receivedAt);
    this.wakeLoop();
  }

  private applyState(state: ServerStateMessage): void {
    this.stage.classList.remove('fighting', 'victory', 'defeat', 'retreat');
    if (state.battle.visual !== 'none') this.stage.classList.add(state.battle.visual);
    else if (this.autoRunWalking() && this.wonThisFight()) this.stage.classList.add('victory');
    this.stage.classList.toggle('autorun-walking', this.autoRunWalking());
    this.updateBackground(state);
    this.updateHeader(state);
    this.autoRunFill.paint(this.runBtn, state.battle, this.gameClient.lastStateAt);
    this.syncIdleBoard(state);
    this.paintStatus();
    this.refreshIdentities();
    this.refreshSkillLayout();
    this.refreshScroll();
    this.refreshBossBar();
    this.renderForecastChip();
  }

  private startLoop(): void {
    if (this.rafId || typeof requestAnimationFrame !== 'function') return;
    this.rafId = requestAnimationFrame(() => this.frame());
  }

  private stopLoop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private wakeLoop(): void {
    if (this.isActive && document.visibilityState !== 'hidden') this.startLoop();
  }

  private frame(): void {
    this.rafId = 0;
    try {
      this.renderFrame(performance.now());
    } catch (err) {
      console.error('[CombatScreen] frame error:', err);
    }
    if (!this.nothingToDraw()) this.startLoop();
  }

  /** Effects run on their own timelines; the loop only drives playback, so it sleeps once that has played out. */
  private nothingToDraw(): boolean {
    return this.playback.settled
      && !this.snapping
      && !this.gameClient.combatLog.hasPending
      && this.playback.battleId === this.renderedBattleId
      && this.playback.version === this.renderedVersion;
  }

  private renderFrame(now: number): void {
    const tick = this.playback.tick(now);
    if (tick.jumped !== this.snapping) {
      this.snapping = tick.jumped;
      this.stage.classList.toggle('combat-snap', tick.jumped);
    }
    if (this.playback.syncing !== this.syncingShown) {
      this.syncingShown = this.playback.syncing;
      this.stage.classList.toggle('syncing', this.syncingShown);
    }
    if (this.playback.battleId !== this.renderedBattleId || this.playback.version !== this.renderedVersion) {
      this.rememberMonsterNames();
      this.updateRoster();
      deferWhilePressed(this.stage, () => {
        if (this.isActive) this.syncCards();
      });
    }
    if (this.centresDirty) this.measureCentres();
    for (const ev of tick.events) this.playEvent(ev, now);
    if (this.playback.finished !== this.statusFinished || this.playback.battleId !== this.statusBattleId) {
      this.paintStatus();
      this.refreshScroll();
    }
    if (this.playback.battleId === this.renderedBattleId) {
      for (const unit of this.playback.units) this.cards.get(unit.key)?.update(unit, now);
    }
    this.updateTelegraphs();
    this.updateBossHp();

    const writeText = now - this.lastTextAt >= TEXT_INTERVAL_MS;
    if (writeText) this.lastTextAt = now;
    this.updateSkillBar(writeText);
    if (writeText) {
      this.updateClock();
      this.updateBossText();
      const header = this.headerLatch?.state ?? this.lastState;
      if (header) this.updateRunButton(header);
      this.refreshMonsterPopup();
      this.refreshScroll();
    }
    this.gameClient.combatLog.release(this.playback.battleId, this.playback.renderTime);
  }

  private syncCards(): void {
    const battleChanged = this.playback.battleId !== this.renderedBattleId;
    if (battleChanged) {
      this.fx.clearAll(true);
      this.clearTelegraphs();
      this.stage.classList.remove('big-result');
    }
    this.renderedBattleId = this.playback.battleId;
    this.renderedVersion = this.playback.version;
    if (this.playback.units.length > 0) {
      this.syncFightCards(battleChanged);
    } else if (this.lastState) {
      this.syncIdleBoard(this.lastState);
    }
    this.layoutBlocks();
    this.centresDirty = true;
    this.refreshIdentities();
    this.refreshSkillLayout();
    this.refreshBossBar();
    if (battleChanged) {
      this.closeForecastPopover();
      this.adoptCachedForecast();
      if (this.lastState) this.updateHeader(this.lastState);
    }
    this.renderForecastChip();
  }

  private syncFightCards(battleChanged: boolean): void {
    this.stage.classList.remove('no-combat');
    const units = this.playback.units;
    if (battleChanged) this.dropCardsFromLastFight();
    const live = new Set<string>();
    let order = 0;
    for (const unit of units) {
      live.add(unit.key);
      if (this.cards.has(unit.key)) continue;
      const card = this.addCard(unit.key, unit.side, unit.pos);
      const arriving = battleChanged || this.cameFromIdleBoard;
      if (arriving && !this.autoRunWalking()) this.fx.popIn(card.el, (order++) * POP_IN_STAGGER_MS);
    }
    this.cameFromIdleBoard = false;
    for (const [key, card] of this.cards) {
      if (live.has(key)) continue;
      card.el.remove();
      this.cards.delete(key);
    }
    this.syncedUnits.clear();
    for (const unit of units) {
      const st = this.playback.statics(unit.key);
      if (st) this.syncedUnits.set(unit.key, { unit, st });
    }
  }

  /** A taken party seat keeps its card between fights (its identity is refreshed in place); monsters go. */
  private dropCardsFromLastFight(): void {
    for (const [key, card] of this.cards) {
      if (this.playback.unitByKey(key)?.side === 'player') continue;
      card.el.remove();
      this.cards.delete(key);
    }
  }

  private addCard(key: string, side: 'player' | 'monster', pos: number): UnitCard {
    const card = new UnitCard(key, side, pos);
    (side === 'player' ? this.playerSide : this.enemySide).appendChild(card.el);
    this.cards.set(key, card);
    return card;
  }

  /** With no fight to draw, the last board stays dimmed; on a first load the party comes from the roster. */
  private syncIdleBoard(state: ServerStateMessage): void {
    if (this.playback.units.length > 0) return;
    this.stage.classList.toggle('no-combat', this.playback.battleId === null);
    this.cameFromIdleBoard = true;
    const party = state.social?.party;
    if (!party) return;
    const hired = party.henchmen ?? [];
    const henchmanNames = henchmanDisplayNames(hired.map(h => h.name ?? ''), party.members.map(m => m.username));
    const seats = new Map<string, CardIdentity>();
    for (const member of party.members) {
      const isSelf = member.username === state.username;
      const className = member.className ?? (isSelf ? state.character?.className : undefined) ?? '';
      seats.set(unitKey('player', member.gridPosition), {
        name: member.username, guildTag: guildTagOf(state.social, member.username), look: rosterLookOf(state.social, member.username), isSelf, henchman: false, passive: false,
        art: className ? artworkUrl('class', className) : undefined,
        icon: CLASS_ICONS[className],
      });
    }
    hired.forEach((henchman, i) => {
      seats.set(unitKey('player', henchman.gridPosition), {
        name: henchmanNames[i] ?? henchman.name ?? 'Ally', isSelf: false, henchman: true, passive: false,
        art: henchman.artworkUrl, emoji: henchman.emoji || undefined,
      });
    });
    for (const [key, card] of this.cards) {
      if (card.el.dataset.side !== 'player' || seats.has(key)) continue;
      card.el.remove();
      this.cards.delete(key);
    }
    for (const [key, identity] of seats) {
      if (!this.cards.has(key)) this.centresDirty = true;
      const card = this.cards.get(key) ?? this.addCard(key, 'player', Number(key.split(':')[1]));
      card.setIdentity(identity);
    }
    this.layoutBlocks();
  }

  private layoutBlocks(): void {
    const sides = [this.playerSide, this.enemySide];
    for (const side of sides) this.layoutBlock(side);
    this.layoutMonsterGrid();
    // On another grid the two sides' rows don't line up, so each side keeps its own strips.
    this.layoutLanes(this.stageGrid.dataset.monsterGrid ? [] : sides.flatMap(side => this.seatsOn(side)));
  }

  /** Lay the enemy side out on this fight's own grid; the stylesheet handles the usual 3x3. */
  private layoutMonsterGrid(): void {
    const positions = this.seatsOn(this.enemySide);
    // Between fights the last board's monsters stay up, on the grid they fought on.
    if (this.playback.units.length === 0 && positions.length > 0) return;
    const grid = this.playback.monsterGrid;
    const shaped = monsterGridOf(grid) !== undefined;
    if (shaped) this.placeMonsterCards(grid);
    const key = shaped ? `${grid.cols}x${grid.rows}:${positions.join(',')}` : '';
    if ((this.stageGrid.dataset.monsterGrid ?? '') === key) return;
    this.centresDirty = true;
    this.enemyLanes.innerHTML = '<span></span>'.repeat(grid.rows);
    if (!key) {
      delete this.stageGrid.dataset.monsterGrid;
      delete this.stageGrid.dataset.manyRows;
      for (const name of MONSTER_GRID_VARS) this.stageGrid.style.removeProperty(name);
      return;
    }
    this.stageGrid.dataset.monsterGrid = key;
    this.stageGrid.toggleAttribute('data-many-rows', grid.rows > PARTY_GRID.rows);
    const roomy = positions.length <= ROOMY_SIDE_UNITS;
    const depth = usedGridTracks(positions, grid).cols.map(used => (used || !roomy ? LANE_USED : COLLAPSED));
    const vars: Record<(typeof MONSTER_GRID_VARS)[number], string> = {
      '--enemy-cols': String(Math.max(PARTY_GRID.cols, grid.cols)),
      '--enemy-rows': String(Math.max(PARTY_GRID.rows, grid.rows)),
      '--enemy-depth': depth.join(' '),
      '--enemy-depth-reversed': [...depth].reverse().join(' '),
      '--enemy-lanes': laneTracks(positions, grid).join(' '),
    };
    for (const [name, value] of Object.entries(vars)) this.stageGrid.style.setProperty(name, value);
  }

  private placeMonsterCards(grid: GridShape): void {
    for (const el of this.enemySide.children) {
      const card = el as HTMLElement;
      const pos = Number(card.dataset.grid);
      const col = pos % grid.cols;
      card.style.setProperty('--cell-col', String(col + 1));
      card.style.setProperty('--cell-col-reversed', String(grid.cols - col));
      card.style.setProperty('--cell-row', String(Math.floor(pos / grid.cols) + 1));
    }
  }

  private seatsOn(side: HTMLElement): number[] {
    return [...side.children].map(el => Number((el as HTMLElement).dataset.grid));
  }

  private layoutLanes(positions: readonly number[]): void {
    const lanes = laneTracks(positions);
    const key = lanes.join('|');
    if (this.stageGrid.dataset.laneKey === key) return;
    this.stageGrid.dataset.laneKey = key;
    this.centresDirty = true;
    GRID_LINES.forEach(line => this.stageGrid.style.setProperty(`--lane${line}`, lanes[line]));
  }

  /** Dead units keep their cards, so a side's depth tracks only change when its roster does. */
  private layoutBlock(side: HTMLElement): void {
    const positions = this.seatsOn(side).sort((a, b) => a - b);
    const key = positions.join(',');
    if (side.dataset.layoutKey === key) return;
    side.dataset.layoutKey = key;
    this.centresDirty = true;
    const block = side.parentElement!;
    if (positions.length > 0 && positions.length <= ROOMY_SIDE_UNITS) block.dataset.roomy = String(positions.length);
    else delete block.dataset.roomy;
    const { cols } = usedGridTracks(positions);
    GRID_LINES.forEach((line) => {
      side.style.setProperty(`--track-col${line}`, cols[line] ? LANE_USED : COLLAPSED);
    });
  }

  private progressOf(state: ServerStateMessage): CharacterProgress | null {
    const c = state.character;
    return c ? { level: c.level, xp: c.xp, xpForNextLevel: c.xpForNextLevel, gold: c.gold, potGold: state.dungeon?.roguelike?.pot.gold } : null;
  }

  /** The state push that flips the visual to victory is the one carrying the rewards. */
  private trackRewards(state: ServerStateMessage): void {
    const visual = state.battle.visual;
    if (visual === 'victory') {
      this.wonBattleId = this.playback.battleId;
      if (this.rewardsCounted) return;
      this.rewardsCounted = true;
      this.rewards = rewardLines(this.rewardBaseline, this.progressOf(state));
      return;
    }
    this.rewardBaseline = this.progressOf(state);
    this.rewardsCounted = false;
    if (visual === 'fighting') this.rewards = [];
  }

  /** The server has called this fight won. Walking on, it stops saying so before playback gets there. */
  private wonThisFight(): boolean {
    return this.wonBattleId !== null && this.wonBattleId === this.playback.battleId;
  }

  /** At a room a second, per-fight flourishes would never finish. */
  private autoRunWalking(): boolean {
    return this.lastState?.battle.autoRunWalking === true;
  }

  private paintStatus(): void {
    this.statusFinished = this.playback.finished;
    this.statusBattleId = this.playback.battleId;
    const state = this.lastState;
    if (!state) return;
    const regroupLeftMs = this.regroupEndsAt - performance.now();
    const regroupSeconds = regroupLeftMs > 0 ? Math.ceil(regroupLeftMs / 1000) : 0;
    this.bookRegroupRepaint(regroupLeftMs);
    const walking = state.battle.visual === 'none' && state.battle.state === 'result' && !state.battle.recovering;
    const nextRoom = state.party?.path?.[0];
    const target = walking ? state.party : nextRoom;
    const fought = this.headerLatch?.battleId === this.playback.battleId ? this.headerLatch.state.dungeon : state.dungeon;
    const status = battleStatus({
      visual: state.battle.visual,
      hasFight: this.playback.battleId !== null,
      result: this.playback.result ?? (this.wonThisFight() ? 'victory' : null),
      inDungeon: !!fought,
      lastFloor: !!fought && fought.floor >= fought.totalFloors,
      walking,
      hasDestination: !!nextRoom || !!state.party?.route,
      roomName: target ? discoveredRoomName(state, this.worldCache, target.col, target.row) : null,
      rewards: this.rewards,
      regroupSeconds,
      choosingBoon: !!state.dungeon?.roguelike?.offer,
    });
    this.statusEl.classList.toggle('show', !!status);
    this.stage.classList.toggle('status-shown', !!status);
    if (!status) return;
    this.statusEl.dataset.tone = status.tone;
    setHtml(this.statusEl, battleStatusHtml(status));
  }

  /** While a hold on the next fight runs, the status chip repaints on each whole second left. */
  private bookRegroupRepaint(leftMs: number): void {
    if (this.regroupTimer) clearTimeout(this.regroupTimer);
    this.regroupTimer = undefined;
    if (leftMs <= 0) return;
    this.regroupTimer = setTimeout(() => {
      this.regroupTimer = undefined;
      if (this.isActive) this.paintStatus();
    }, leftMs % 1000 || 1000);
  }

  private refreshIdentities(): void {
    const state = this.lastState;
    const username = state?.username ?? '';
    const henchmen = state?.social?.party?.henchmen ?? [];
    const henchmanNames = henchmanDisplayNames(
      henchmen.map(h => h.name ?? ''),
      (state?.social?.party?.members ?? []).map(m => m.username),
    );
    const viewerLevel = state?.character?.level;
    let tough = false;
    this.selfKey = null;
    for (const unit of this.playback.units) {
      const card = this.cards.get(unit.key);
      const st = this.playback.statics(unit.key);
      if (!card) continue;
      const name = st?.name || (unit.side === 'monster' ? 'Enemy' : 'Ally');
      let identity: CardIdentity;
      if (unit.side === 'player') {
        if (st?.henchman) {
          const hired = henchmen[henchmanNames.indexOf(name)] ?? henchmen.find(h => h.gridPosition === unit.pos);
          identity = { name, isSelf: false, henchman: true, passive: false, art: hired?.artworkUrl, emoji: hired?.emoji || undefined };
        } else {
          const isSelf = !!username && name === username;
          if (isSelf) this.selfKey = unit.key;
          const className = st?.className ?? '';
          identity = {
            name, guildTag: guildTagOf(state?.social, name), look: rosterLookOf(state?.social, name), isSelf, henchman: false, passive: false,
            art: className ? artworkUrl('class', className) : undefined,
            icon: CLASS_ICONS[className],
          };
        }
      } else {
        const artKey = st?.id || slugify(name);
        if (hasToughTier(st?.tier)) tough = true;
        identity = {
          name, isSelf: false, henchman: false, passive: !!st?.passive,
          art: artworkUrl('monster', artKey),
          artFallback: placeholderUrl(name, { w: 160, h: 160 }),
          level: monsterLevelBadge(st, viewerLevel),
          tier: st?.tier,
        };
      }
      card.setIdentity(identity);
      if (st) card.setLook(st.setLook, this.playback.battleId, identity.isSelf || this.cards.size <= FULL_FX_MAX_CARDS);
      card.setPosePicture(posePictureUrl(this.poseOf(st), st?.className ?? ''));
    }
    this.toughFight = tough;
  }

  private poseOf(st: UnitStatics | undefined): EmoteDefinition | undefined {
    return st?.pose === undefined ? undefined : this.worldCache.getEmote(st.pose);
  }

  /** Everyone still standing at once. A pose never delays or hides the next fight: the card's next move ends it. */
  private strikePoses(): void {
    if (!emotesOn() || cutsceneShowing()) return;
    for (const unit of this.playback.units) {
      if (unit.side === 'player' && unit.hp > 0) this.cards.get(unit.key)?.playPose(this.poseOf(this.playback.statics(unit.key))?.motion ?? 'hop');
    }
  }

  private showEmote(username: string, emote: EmoteDefinition): void {
    if (!this.isActive) return;
    const card = [...this.cards.values()].find(({ player }) => player === username);
    if (!card) return;
    this.fx.emote(card.portraitEl, username, emote);
    if (!card.el.classList.contains('dead')) playEmoteMotion(card.portraitEl, emote.motion);
  }

  private rememberMonsterNames(): void {
    const battleId = this.playback.battleId;
    if (battleId === null) return;
    const names = this.playback.units
      .filter(u => u.side === 'monster')
      .map(u => this.playback.statics(u.key)?.name ?? '')
      .filter(Boolean);
    const existing = this.monsterNames.find(m => m.battleId === battleId);
    if (existing) existing.names = [...new Set([...existing.names, ...names])];
    else this.monsterNames.push({ battleId, names });
    while (this.monsterNames.length > 2) this.monsterNames.shift();
  }

  private updateRoster(): void {
    const state = this.lastState;
    const self = state?.username ?? '';
    const party = new Set<string>((state?.social?.party?.members ?? []).map(m => m.username));
    for (const unit of this.playback.units) {
      if (unit.side !== 'player') continue;
      const name = this.playback.statics(unit.key)?.name;
      if (name) party.add(name);
    }
    party.delete(self);
    const enemies = this.monsterNames.flatMap(m => m.names);
    if (this.formatter.setRoster(self, party, enemies)) this.logView.refresh();
  }

  private measureCentres(): void {
    this.centresDirty = false;
    this.centres.clear();
    const stageRect = this.stage.getBoundingClientRect();
    if (stageRect.width === 0 && stageRect.height === 0) return;
    for (const [key, card] of this.cards) {
      const anchor = card.el.closest('.combat-block[data-roomy]') ? card.portraitEl : card.body;
      const r = anchor.getBoundingClientRect();
      const x = r.left + r.width / 2 - stageRect.left;
      this.centres.set(key, {
        x,
        y: r.top + r.height / 2 - stageRect.top,
        w: anchor.offsetWidth || r.width,
        h: anchor.offsetHeight || r.height,
      });
      card.setEdge(x < CAST_LABEL_EDGE_PX ? 'left' : x > stageRect.width - CAST_LABEL_EDGE_PX ? 'right' : '');
    }
    for (const t of this.telegraphs.values()) t.drawnKey = '';
  }

  private readAxis(): void {
    const declared = getComputedStyle(this.stageGrid).getPropertyValue('--combat-axis').trim();
    if (declared === 'x' || declared === 'y') {
      this.axis = declared;
      return;
    }
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    this.axis = h > 0 && w / h >= 1.1 ? 'x' : 'y';
  }

  /** Unit vector from a side toward the enemy on the current axis. */
  private towardEnemy(side: 'player' | 'monster'): { dx: number; dy: number } {
    const sign = side === 'player' ? 1 : -1;
    return this.axis === 'x' ? { dx: sign, dy: 0 } : { dx: 0, dy: -sign };
  }

  private onStageClick(e: MouseEvent): void {
    const cardEl = (e.target as HTMLElement).closest<HTMLElement>('.combat-card');
    if (!cardEl) return;
    const key = unitKey(cardEl.dataset.side === 'player' ? 'player' : 'monster', Number(cardEl.dataset.grid));
    const clicked = this.clickedUnit(key);
    if (!clicked) return;
    const { unit, st } = clicked;
    e.stopPropagation();
    if (unit.side === 'player') {
      if (!st.henchman && st.name) this.onUserClick?.(st.name, cardEl);
      return;
    }
    this.showMonsterPopup(unit, st);
  }

  /** A card held through a press can outlive its battle, so it answers for the battle it was drawn from. */
  private clickedUnit(key: string): { unit: PlaybackUnit; st: UnitStatics } | undefined {
    if (this.playback.battleId !== this.renderedBattleId) return this.syncedUnits.get(key);
    const unit = this.playback.unitByKey(key);
    const st = this.playback.statics(key);
    return unit && st ? { unit, st } : undefined;
  }

  private playEvent(ev: CombatEvent, now: number): void {
    const srcKey = ev.src ? unitKey(ev.src.side, ev.src.pos) : undefined;
    const dstKey = ev.dst ? unitKey(ev.dst.side, ev.dst.pos) : undefined;
    const srcAt = srcKey ? this.centres.get(srcKey) : undefined;
    const dstAt = dstKey ? this.centres.get(dstKey) : undefined;
    const srcCard = srcKey ? this.cards.get(srcKey) : undefined;
    const dstCard = dstKey ? this.cards.get(dstKey) : undefined;
    const fromSelf = !!srcKey && srcKey === this.selfKey;
    const fullFx = this.cards.size <= FULL_FX_MAX_CARDS;

    switch (ev.kind) {
      case 'battle_start':
        this.showStartBanner();
        break;
      case 'battle_end':
        if (ev.result === 'victory' && this.autoRunWalking()) break;
        this.stage.classList.toggle('big-result', this.bigFight());
        if (ev.result === 'victory') {
          this.showBanner('VICTORY!', 'victory', 1400);
          this.strikePoses();
          if (this.bigFight()) this.fx.sparkles(this.stageCentre());
        } else if (ev.result === 'retreat') {
          this.showBanner('RETREAT', 'retreat', 1400);
        } else {
          this.showBanner('DEFEAT', 'defeat', 1400);
        }
        break;
      case 'enrage': {
        if ((ev.amount ?? 0) !== 1) break;
        const unit = srcKey ? this.playback.unitByKey(srcKey) : undefined;
        const mult = unit?.enrage ? 1 + unit.enrage.stepPercent : undefined;
        this.showBanner('ENRAGED!', 'enrage', 1200, mult ? `Enemy damage ${formatMultiplier(mult)} and rising` : undefined);
        break;
      }
      case 'attack':
        srcCard?.endPose();
        if (srcCard && ev.src && (fullFx || fromSelf)) {
          const dir = this.towardEnemy(ev.src.side);
          this.fx.lunge(srcCard.body, dir.dx, dir.dy, !!ev.skill);
        }
        if (fromSelf && ev.skillId) this.skillBar.flash(ev.skillId);
        break;
      case 'damage':
        dstCard?.endPose();
        if (dstCard && dstAt && ev.dst) {
          if (!ev.amount && !ev.overTime) {
            this.fx.text(dstKey!, dstAt, 'BLOCK', 'text-info', now);
            break;
          }
          const motion = fullFx || dstKey === this.selfKey;
          if (motion) this.fx.flash(dstCard.flashEl, ev.overTime ? 0.45 : 0.85);
          this.fx.number(dstKey!, dstAt, ev.amount ?? 0, variantFor(ev.dmgType), { crit: ev.crit, overTime: ev.overTime, now });
          if (motion && !ev.overTime) {
            const away = this.towardEnemy(ev.dst.side);
            this.fx.recoil(dstCard.body, -away.dx, -away.dy);
          }
          if (ev.crit) this.fx.shake();
        }
        break;
      case 'heal':
        if (dstCard && dstAt) {
          this.fx.flash(dstCard.glowEl, 0.9, 520);
          this.fx.number(dstKey!, dstAt, ev.amount ?? 0, 'heal', { overTime: ev.overTime, now });
        }
        break;
      case 'shield':
        if (dstCard && dstAt) {
          this.fx.flash(dstCard.glowEl, 0.7, 480);
          this.fx.number(dstKey!, dstAt, ev.amount ?? 0, 'shield', { now });
        }
        break;
      case 'absorb':
        if (dstAt) this.fx.text(dstKey!, dstAt, 'ABSORB', 'text-info', now);
        break;
      case 'dodge':
        if (dstAt) this.fx.text(dstKey!, dstAt, 'DODGE', 'text-info', now);
        break;
      case 'stun':
        if (dstAt) this.fx.text(dstKey!, dstAt, 'STUNNED', 'text-bad', now);
        break;
      case 'resist':
        if (dstAt) this.fx.text(dstKey!, dstAt, 'RESIST', 'text-good', now);
        break;
      case 'fizzle':
        if (srcAt) this.fx.text(srcKey!, srcAt, 'FIZZLE', 'text-info', now);
        break;
      case 'revive':
        if (dstCard && dstAt) {
          this.fx.flash(dstCard.glowEl, 1, 700);
          this.fx.text(dstKey!, dstAt, 'REVIVED', 'text-good', now);
        }
        break;
      case 'cleanse':
        if (dstCard && dstAt && ev.dst?.side === 'player') {
          this.fx.flash(dstCard.glowEl, 0.8, 480);
          this.fx.text(dstKey!, dstAt, 'CLEANSED', 'text-good', now);
        }
        if (ev.name) this.showScrollRead(srcKey, dstKey, `ended ${ev.name}`, now);
        break;
      case 'skill_ready':
        if (dstCard && dstAt) {
          this.fx.flash(dstCard.glowEl, 0.8, 480);
          this.fx.text(dstKey!, dstAt, 'SKILL READY', 'text-good', now);
        }
        if (dstKey === this.selfKey && ev.skillId) this.skillBar.flash(ev.skillId);
        this.showScrollRead(srcKey, dstKey, `made ${ev.skill} ready`, now);
        break;
      case 'interrupt':
        if (dstCard && dstAt) {
          dstCard.breakCast(now);
          this.fx.stamp(dstAt, interruptStampText(ev));
        }
        break;
      case 'reaction':
        if (srcAt && ev.src) this.fx.reactionCard(srcAt, ev.skill ?? '', this.towardEnemy(ev.src.side).dy || -1);
        if (fromSelf && ev.skillId) this.skillBar.flash(ev.skillId);
        break;
      case 'redirect':
        if (srcAt && dstAt) this.fx.arc(srcAt, dstAt);
        break;
      case 'cast_start':
        if (fromSelf && ev.skillId) this.skillBar.flash(ev.skillId);
        break;
      default:
        break;
    }
  }

  /** Who read a scroll and what it did, on the stage and for screen readers. */
  private showScrollRead(srcKey: string | undefined, dstKey: string | undefined, did: string, now: number): void {
    if (!srcKey || !dstKey) return;
    const nameOf = (key: string): string => (key === this.selfKey ? 'you' : this.playback.statics(key)?.name ?? 'an ally');
    const reader = nameOf(srcKey);
    this.announce(`${reader === 'you' ? 'You' : reader} read a scroll and ${did}${srcKey === dstKey ? '' : ` for ${nameOf(dstKey)}`}`);
    const from = this.centres.get(srcKey);
    const to = this.centres.get(dstKey);
    if (srcKey === dstKey || !from || !to) return;
    this.fx.text(srcKey, from, 'SCROLL', 'text-info', now);
    this.fx.arc(from, to);
  }

  private stageCentre(): FxPoint {
    return { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2, w: 0, h: 0 };
  }

  private showStartBanner(): void {
    if (this.autoRunWalking()) return;
    if (this.playback.bossPositions.length > 0) this.showBanner('BOSS FIGHT!', 'boss', 1300);
    else this.showBanner('FIGHT!', 'fight', 950);
  }

  /** Routine fights loop every few seconds, so only these get the loud banners; the status chip covers the rest. */
  private bigFight(): boolean {
    return this.toughFight || this.playback.bossPositions.length > 0;
  }

  private showBanner(text: string, tone: BannerTone, holdMs: number, sub?: string): void {
    if (this.bigFight()) this.fx.banner(text, tone, holdMs, sub);
    this.announce(sub ? `${text} ${sub}` : text);
  }

  private announce(text: string): void {
    if (!this.isActive || cutsceneShowing()) return;
    this.announceQueue.push(text);
    if (this.announceTimer) return;
    this.announcer.textContent = '';
    this.announceTimer = setTimeout(() => {
      this.announceTimer = undefined;
      if (!cutsceneShowing()) this.announcer.textContent = this.announceQueue.join('. ');
      this.announceQueue = [];
    }, ANNOUNCE_DELAY_MS);
  }

  private newestJournalSeq(): number {
    const entries = this.gameClient.combatLog.entries;
    return entries.length > 0 ? entries[entries.length - 1].seq : 0;
  }

  private announceJournal(): void {
    const entries = this.gameClient.combatLog.entries;
    if (this.isActive) {
      const fresh: string[] = [];
      for (let i = entries.length - 1; i >= 0 && entries[i].seq > this.lastJournalSeq; i--) {
        if (ANNOUNCED_LOG_TYPES.has(entries[i].type) && isJournalLine(entries[i])) fresh.push(entries[i].text);
      }
      for (const text of fresh.reverse()) this.announce(text);
    }
    this.lastJournalSeq = this.newestJournalSeq();
  }

  private refreshBossBar(): void {
    const positions = this.playback.bossPositions;
    const hasBoss = positions.length > 0;
    const bossUnits = positions.map(pos => this.playback.statics(unitKey('monster', pos))).filter((s): s is UnitStatics => !!s);
    const name = bossUnits[0]?.name ?? '';
    const key = hasBoss ? `${this.playback.battleId}|${name}|${bossUnits.length}` : '';
    this.stage.classList.toggle('boss-fight', hasBoss);
    if (key === this.bossStructureKey) return;
    this.bossStructureKey = key;
    this.bossHpShown = -1;
    this.bossTextKey = '';
    if (!hasBoss) {
      this.bossBar.style.display = 'none';
      this.centresDirty = true;
      return;
    }
    this.bossBar.style.display = '';
    const tier = bossUnits.find(s => isBossOrRaid(s.tier))?.tier;
    if (tier) this.bossBar.dataset.tier = tier;
    else delete this.bossBar.dataset.tier;
    const label = bossUnits.length > 1 ? `${name} +${bossUnits.length - 1}` : name;
    this.bossName.textContent = label;
    this.bossName.title = label;
    this.centresDirty = true;
  }

  private updateBossHp(): void {
    if (!this.bossStructureKey) return;
    const frac = this.playback.bossHpFraction();
    if (frac === null) return;
    if (Math.abs(frac - this.bossHpShown) < BOSS_HP_EPSILON && (frac === 0) === (this.bossHpShown === 0)) return;
    this.bossHpShown = frac;
    this.bossTrack.style.setProperty('--boss-hp', frac.toFixed(4));
  }

  private updateBossText(): void {
    if (!this.bossStructureKey) return;
    const frac = Math.max(0, this.bossHpShown);
    const pct = frac > 0 ? Math.max(1, Math.ceil(frac * 100)) : 0;
    const enrage = enrageDisplay(this.playback.enrageSource()?.enrage, this.playback.elapsedMs);
    const enrageText = enrage ? enrageSlotText(enrage) : '';
    const key = `${pct}|${enrageText}|${enrage?.state}`;
    if (key === this.bossTextKey) return;
    this.bossTextKey = key;

    this.bossPct.textContent = `${pct}%`;
    this.bossTrack.setAttribute('aria-valuenow', String(pct));
    this.bossTrack.setAttribute('aria-label', `Boss health ${pct}%`);

    this.bossBar.dataset.enrage = enrage?.state === 'on' ? 'on' : enrage?.state === 'soon' ? 'soon' : 'off';
    if (!enrage) {
      this.bossEnrage.style.display = 'none';
      return;
    }
    this.bossEnrage.style.display = '';
    this.bossEnrage.dataset.state = enrage.state;
    this.bossEnrage.textContent = enrageText;
    this.bossEnrage.title = enrage.state === 'on'
      ? `Enraged: enemy damage ${formatMultiplier(enrage.multiplier)}`
      : `Enrages in ${formatClock(enrage.remainingMs)}: enemy damage rises from then on`;
  }

  private handleForecast(msg: ServerForecastMessage): void {
    if (msg.target?.kind !== 'battle') return;
    const battleId = msg.target.battleId;
    const merged = mergeLiveForecast(this.liveForecasts.get(battleId), msg);
    this.liveForecasts.delete(battleId);
    this.liveForecasts.set(battleId, merged);
    while (this.liveForecasts.size > LIVE_FORECASTS_KEPT) {
      const oldest = this.liveForecasts.keys().next().value;
      if (oldest === undefined) break;
      this.liveForecasts.delete(oldest);
    }
    if (battleId !== this.playback.battleId) return;
    this.renderForecastChip();
    if (this.forecastPopover) deferWhilePressed(this.forecastPopover, () => this.renderForecastPopoverContent());
  }

  private adoptCachedForecast(): void {
    const battleId = this.playback.battleId;
    if (battleId === null || this.liveForecasts.has(battleId)) return;
    const cached = this.gameClient.peekForecast({ kind: 'battle', battleId });
    if (cached) this.liveForecasts.set(battleId, mergeLiveForecast(undefined, cached));
  }

  /** The live forecast to show: a result (stale while a newer one is computed), 'loading', or null to hide the chip. */
  private liveForecast(): { view: ForecastResult | 'loading'; stale: boolean } | null {
    const battleId = this.playback.battleId;
    if (!this.toughFight || battleId === null) return null;
    const entry = this.liveForecasts.get(battleId);
    if (!entry) return null;
    if (entry.result) return { view: entry.result, stale: entry.pending };
    return entry.pending ? { view: 'loading', stale: false } : null;
  }

  private renderForecastChip(): void {
    deferWhilePressed(this.forecastBtn, () => this.paintForecastChip());
  }

  private paintForecastChip(): void {
    const live = this.liveForecast();
    const forecast = live?.view ?? null;
    const stale = !!live?.stale;
    const key = forecast === null ? '' : forecast === 'loading' ? 'loading' : `${forecast.key}|${forecast.winPct}|${forecast.ci.join(',')}|${forecast.sims}|${stale}`;
    if (key === this.forecastChipKey) return;
    this.forecastChipKey = key;
    if (forecast === null) {
      this.forecastBtn.style.display = 'none';
      setHtml(this.forecastBtn, '');
      this.closeForecastPopover();
      return;
    }
    this.forecastBtn.style.display = '';
    setHtml(this.forecastBtn, renderForecastRing(forecast, { kind: 'battle', compact: true, stale }));
    this.forecastBtn.dataset.state = forecast === 'loading' ? 'loading' : stale ? 'stale' : 'ready';
    this.forecastBtn.setAttribute('aria-label', forecast === 'loading'
      ? 'Estimating your chances'
      : `${this.forecastBtn.querySelector('.forecast-chip')?.getAttribute('aria-label') ?? 'Win chance'}. Show details`);
    this.forecastBtn.setAttribute('aria-expanded', String(!!this.forecastPopover));
  }

  private toggleForecastPopover(): void {
    if (this.forecastPopover) {
      this.closeForecastPopover();
      return;
    }
    const forecast = this.liveForecast()?.view;
    if (!forecast || forecast === 'loading') return;
    this.closePopover();
    const pop = document.createElement('div');
    pop.className = 'combat-forecast-popover';
    this.container.appendChild(pop);
    registerDismiss(pop, () => this.closeForecastPopover());
    this.forecastPopover = pop;
    this.renderForecastPopoverContent();
    this.forecastBtn.setAttribute('aria-expanded', 'true');
  }

  private renderForecastPopoverContent(): void {
    const pop = this.forecastPopover;
    const forecast = this.liveForecast()?.view;
    if (!pop) return;
    if (!forecast || forecast === 'loading') {
      this.closeForecastPopover();
      return;
    }
    const state = this.lastState;
    setHtml(pop, renderForecastPopover(forecast, {
      kind: 'battle',
      autoRetreat: state?.dungeon ? undefined : state?.social?.party?.autoRetreat ?? null,
      elapsedMs: this.playback.elapsedMs,
      viewerLevel: state?.character?.level,
    }));
    const host = this.container.getBoundingClientRect();
    const header = this.header.getBoundingClientRect();
    const chip = this.forecastBtn.getBoundingClientRect();
    const width = pop.offsetWidth || 280;
    const left = Math.max(8, Math.min(host.width - width - 8, chip.left - host.left + chip.width / 2 - width / 2));
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(0, header.bottom - host.top) + 6}px`;
    pop.style.setProperty('--arrow-x', `${Math.max(14, Math.min(width - 14, chip.left - host.left + chip.width / 2 - left))}px`);
  }

  private closeForecastPopover(): void {
    if (!this.forecastPopover) return;
    release(this.forecastPopover);
    this.forecastPopover.remove();
    this.forecastPopover = null;
    this.forecastBtn.setAttribute('aria-expanded', 'false');
  }

  private updateTelegraphs(): void {
    const seen = new Set<string>();
    const targeted = new Set<string>();
    for (const unit of this.playback.units) {
      if (unit.side !== 'monster' || unit.cast?.target?.side !== 'player' || unit.hp <= 0) continue;
      const targetKey = unitKey(unit.cast.target.side, unit.cast.target.pos);
      seen.add(unit.key);
      targeted.add(targetKey);
      let t = this.telegraphs.get(unit.key);
      if (!t) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('class', 'combat-telegraph-line');
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        ring.setAttribute('class', 'combat-telegraph-ring');
        this.telegraphSvg.append(line, ring);
        t = { line, ring, targetKey, drawnKey: '' };
        this.telegraphs.set(unit.key, t);
      }
      t.targetKey = targetKey;
      const from = this.centres.get(unit.key);
      const to = this.centres.get(targetKey);
      if (!from || !to) continue;
      const key = `${from.x},${from.y},${to.x},${to.y}`;
      if (key === t.drawnKey) continue;
      t.drawnKey = key;
      t.line.setAttribute('x1', String(from.x));
      t.line.setAttribute('y1', String(from.y));
      t.line.setAttribute('x2', String(to.x));
      t.line.setAttribute('y2', String(to.y));
      t.ring.setAttribute('cx', String(to.x));
      t.ring.setAttribute('cy', String(to.y));
      t.ring.setAttribute('r', String(Math.max(10, Math.min(to.w, to.h) * 0.42)));
    }
    for (const [key, t] of this.telegraphs) {
      if (seen.has(key)) continue;
      t.line.remove();
      t.ring.remove();
      this.telegraphs.delete(key);
    }
    for (const key of this.targetedKeys) if (!targeted.has(key)) this.cards.get(key)?.setTargeted(false);
    for (const key of targeted) this.cards.get(key)?.setTargeted(true);
    this.targetedKeys = targeted;
  }

  private clearTelegraphs(): void {
    for (const t of this.telegraphs.values()) {
      t.line.remove();
      t.ring.remove();
    }
    this.telegraphs.clear();
    for (const key of this.targetedKeys) this.cards.get(key)?.setTargeted(false);
    this.targetedKeys.clear();
  }

  private selfUnit(): PlaybackUnit | undefined {
    return this.selfKey ? this.playback.unitByKey(this.selfKey) : undefined;
  }

  private skillCardType(skillId: string, fromSnapshot?: SkillCardType): SkillCardType {
    if (fromSnapshot) return fromSnapshot;
    const def = this.worldCache.getSkill(skillId);
    return def ? getSkillCardType(def) : 'action';
  }

  private refreshSkillLayout(): void {
    const unit = this.selfUnit();
    const state = this.lastState;
    const layout: SkillBarLayout = { cards: [], passives: [] };
    if (unit?.skills && this.selfKey) {
      const key = this.selfKey;
      layout.cards = unit.skills.map(s => {
        const st = this.playback.skillStatics(key, s.id);
        return { id: s.id, name: st?.name ?? this.worldCache.getSkill(s.id)?.name ?? s.id, cardType: this.skillCardType(s.id, st?.cardType) };
      });
      for (const id of this.playback.statics(key)?.passives ?? []) {
        const def = this.worldCache.getSkill(id);
        if (def) layout.passives.push({ id, name: def.name, cardType: getSkillCardType(def) });
      }
    } else {
      for (const id of state?.character?.skillLoadout.equippedSkills ?? []) {
        if (!id) continue;
        const def = this.worldCache.getSkill(id);
        if (!def) continue;
        if (def.type === 'active') layout.cards.push({ id, name: def.name, cardType: getSkillCardType(def) });
        else layout.passives.push({ id, name: def.name, cardType: getSkillCardType(def) });
      }
      const className = state?.character?.className;
      const attack = className ? classAttackSkill(className, this.worldCache.getSkillContent().skills) : undefined;
      if (attack) layout.cards.push({ id: attack.id, name: attack.name, cardType: getSkillCardType(attack) });
      if (this.playback.battleId !== null && this.playback.units.length > 0 && state?.character) layout.note = 'Joining next battle';
    }
    if (layout.cards.every(card => card.cardType === 'basic') && state?.character) {
      const slot = this.worldCache.getSlotSchedule(state.character.className).find(s => s.type === 'active');
      if (slot && state.character.level < slot.unlocksAtLevel) layout.note = `Active skill unlocks at level ${slot.unlocksAtLevel}`;
      else if (!layout.note) layout.note = 'No active skill equipped';
      layout.noteLinksToSkills = layout.note !== 'Joining next battle';
    }
    deferWhilePressed(this.skillBarRoot, () => this.skillBar.setLayout(layout));
  }

  private updateSkillBar(writeText: boolean): void {
    const unit = this.selfUnit();
    const states: SkillBarState[] = [];
    if (unit?.skills && this.selfKey) {
      for (const s of unit.skills) {
        const trigger = this.playback.skillStatics(this.selfKey, s.id)?.trigger;
        const state = skillDisplayState(unit, s, trigger);
        const castProgress = state === 'casting' && unit.cast && unit.cast.totalMs > 0
          ? 1 - unit.cast.remainingMs / unit.cast.totalMs
          : undefined;
        states.push({ id: s.id, state, remainingMs: s.remainingMs, cooldownMs: s.cooldownMs, castProgress, locked: unit.recoveryMs > 0 && !trigger });
      }
    }
    this.skillBar.update(states, writeText);
  }

  /** The scrolls in the bags that this player could use in some fight. */
  private heldScrolls(): ScrollChoice[] {
    const state = this.lastState;
    const char = state?.character;
    if (!state || !char?.inventory) return [];
    if (this.heldScrollsFor?.state !== state) {
      const scrolls = Object.entries(char.inventory).flatMap(([itemId, count]) => {
        const def = state.itemDefinitions?.[itemId];
        const usable = count > 0 && def?.combatScroll && canClassEquipItem(def, char.className) && !char.questKeptItemIds?.includes(itemId);
        return usable ? [{ itemId, def, kind: def.combatScroll!.kind, count }] : [];
      });
      this.heldScrollsFor = { state, scrolls };
      return scrolls;
    }
    return this.heldScrollsFor.scrolls;
  }

  private scrollButton(): ScrollButton | null {
    const state = this.lastState;
    if (!state) return null;
    const count = this.heldScrolls().reduce((sum, scroll) => sum + scroll.count, 0);
    const special = !!state.dungeon || !!state.battle.timedBoss;
    const { units, finished, battleId } = this.playback;
    const enemies = units.filter(unit => unit.side === 'monster')
      .map(unit => ({ hp: unit.hp, tier: this.playback.statics(unit.key)?.tier, passive: this.playback.statics(unit.key)?.passive }));
    const works = units.length > 0 && !finished && combatScrollsWork(special, enemies);
    if (!works && !special) return null;
    if (this.selfUnit()?.scrollUsed || (this.scrollSent?.battleId === battleId && this.awaitsScrollAnswer())) return { state: 'used', count };
    if (count === 0) return null;
    return { state: works && this.selfUnit() ? 'ready' : 'waiting', count };
  }

  private awaitsScrollAnswer(): boolean {
    return !!this.scrollSent && performance.now() - this.scrollSent.at < SCROLL_ANSWER_MS;
  }

  private refreshScroll(): void {
    if (this.selfUnit()?.scrollUsed) this.scrollSent = null;
    this.skillBar.setScroll(this.scrollButton());
    this.scrollPicker?.refresh();
  }

  private onScrollButton(e: MouseEvent): void {
    const button = this.scrollButton();
    if (!button) return;
    if (button.state === 'used') showMapToast(document.body, COMBAT_SCROLL_REFUSAL_TEXT.used);
    else if (button.state === 'waiting') showMapToast(document.body, 'You can use a scroll once your next fight starts.');
    else this.openScrollPicker(e);
  }

  private openScrollPicker(openedBy: MouseEvent): void {
    const battleId = this.playback.battleId;
    if (battleId === null || this.scrollPicker) return;
    this.closePopover();
    this.closeForecastPopover();
    this.scrollPicker = new CombatScrollPicker({
      read: () => (this.playback.battleId === battleId && this.scrollButton()?.state === 'ready' ? this.scrollModel() : null),
      onUse: use => this.useScroll(battleId, use),
      onClose: () => { this.scrollPicker = null; },
      openedBy,
    });
  }

  private useScroll(battleId: number, { itemId, targetPos, skillId }: ScrollUse): void {
    if (this.gameClient.sendUseCombatScroll(battleId, itemId, targetPos, skillId)) this.scrollSent = { battleId, at: performance.now() };
    this.refreshScroll();
  }

  private scrollModel(): ScrollPickerModel {
    const self = this.selfUnit();
    const allies = this.playback.units.filter(unit => unit.side === 'player').map((unit): ScrollAlly => {
      const st = this.playback.statics(unit.key);
      return {
        pos: unit.pos,
        name: st?.name || 'Ally',
        icon: CLASS_GLYPHS[st?.className ?? ''] ?? HIRED_ICON,
        self: unit.key === this.selfKey,
        henchman: !!st?.henchman,
        fallen: unit.hp <= 0,
        skills: this.scrollSkills(unit),
        dots: unit.statuses.filter(status => status.kind === 'dot').map(status => status.name),
      };
    }).sort((a, b) => Number(b.self) - Number(a.self) || a.pos - b.pos);
    const blocked = !self || self.hp <= 0 ? COMBAT_SCROLL_REFUSAL_TEXT.fallen : self.stunMs > 0 ? COMBAT_SCROLL_REFUSAL_TEXT.stunned : undefined;
    return { scrolls: this.heldScrolls(), allies, blocked };
  }

  private scrollSkills(unit: PlaybackUnit): ScrollAlly['skills'] {
    return (unit.skills ?? []).flatMap(({ id, remainingMs }) => {
      const st = this.playback.skillStatics(unit.key, id);
      const cardType = this.skillCardType(id, st?.cardType);
      if (cardType === 'basic') return [];
      return [{ id, name: st?.name ?? this.worldCache.getSkill(id)?.name ?? id, icon: SKILL_CARD_TYPE_INFO[cardType].icon, remainingMs }];
    });
  }

  private skillOwnerClass(skill: SkillDefinition): string {
    return this.gameClient.lastState?.character?.className ?? skill.className;
  }

  private toggleSkillPopover(skillId: string, anchor: HTMLElement): void {
    if (this.popover && this.popoverSkillId === skillId) {
      this.closePopover();
      return;
    }
    this.closePopover();
    const def = this.worldCache.getSkill(skillId);
    const snapStatics = this.selfKey ? this.playback.skillStatics(this.selfKey, skillId) : undefined;
    const cardType = this.skillCardType(skillId, snapStatics?.cardType);
    const info = SKILL_CARD_TYPE_INFO[cardType];
    const trigger = snapStatics?.trigger ?? (def ? getSkillTrigger(def) : undefined);
    const live = this.selfUnit()?.skills?.find(s => s.id === skillId);
    const stats: string[] = [];
    const castMs = snapStatics?.castTimeMs ?? (def?.castTime ? paceSkillSeconds(COMBAT_PACE, def, this.skillOwnerClass(def), def.castTime) * 1000 : 0);
    const timed = snapStatics?.chargeMs !== undefined
      ? { chargeMs: snapStatics.chargeMs, recoveryMs: snapStatics.recoveryMs ?? 0 }
      : def && isTimedSkill(def) ? timedSkillMs(def) : null;
    if (timed) {
      const cycleMs = live?.useCooldownMs || snapStatics?.useCooldownMs;
      const chargeMs = cycleMs ? Math.max(0, cycleMs - castMs - timed.recoveryMs) : timed.chargeMs;
      const reduced = Math.abs(chargeMs - timed.chargeMs) >= CHARGE_REDUCED_MIN_MS ? ` (base ${formatDuration(timed.chargeMs)})` : '';
      stats.push(`Charge ${formatDuration(chargeMs)}${reduced}`);
      if (!trigger) stats.push(`Recovery ${formatDuration(timed.recoveryMs)}`);
    } else if (def?.type !== 'passive') {
      const baseMs = snapStatics?.baseCooldownMs ?? (def ? guessCooldownMs(def, this.skillOwnerClass(def)) : live?.cooldownMs ?? 0);
      const effectiveMs = live?.useCooldownMs || snapStatics?.useCooldownMs || baseMs;
      const reduced = effectiveMs > 0 && effectiveMs !== baseMs ? ` (base ${formatDuration(baseMs)})` : '';
      if (effectiveMs > 0) stats.push(`Cooldown ${formatDuration(effectiveMs)}${reduced}`);
    }
    if (castMs > 0) stats.push(`Cast ${formatDuration(castMs)}`);
    const triggerInfo = trigger ? SKILL_TRIGGER_INFO[trigger] : undefined;

    const pop = document.createElement('div');
    pop.className = 'combat-skill-popover';
    pop.dataset.cardType = cardType;
    pop.innerHTML = `
      <div class="combat-skill-popover-head">
        <span class="combat-skill-popover-icon">${info.icon}</span>
        <span class="combat-skill-popover-name">${escapeHtml(def?.name ?? snapStatics?.name ?? skillId)}</span>
        <span class="combat-skill-popover-type">${escapeHtml(info.label)}</span>
      </div>
      <div class="combat-skill-popover-blurb">${escapeHtml(info.blurb)}</div>
      ${def?.description ? `<div class="combat-skill-popover-desc">${escapeHtml(def.description)}</div>` : ''}
      ${stats.length > 0 ? `<div class="combat-skill-popover-stats">${stats.map(s => `<span>${escapeHtml(s)}</span>`).join('')}</div>` : ''}
      ${triggerInfo ? `<div class="combat-skill-popover-trigger"><b>⚡ ${escapeHtml(triggerInfo.label)}</b> — ${escapeHtml(triggerInfo.description)}</div>` : ''}
    `;
    this.container.appendChild(pop);
    registerDismiss(pop, () => this.closePopover());
    this.popover = pop;
    this.popoverSkillId = skillId;
    this.positionPopover(pop, anchor);
  }

  private positionPopover(pop: HTMLElement, anchor: HTMLElement): void {
    const host = this.container.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const width = pop.offsetWidth || 260;
    const left = Math.max(8, Math.min(host.width - width - 8, a.left - host.left + a.width / 2 - width / 2));
    pop.style.left = `${left}px`;
    pop.style.bottom = `${Math.max(8, host.bottom - a.top + 8)}px`;
  }

  private closePopover(): void {
    if (this.popover) release(this.popover);
    this.popover?.remove();
    this.popover = null;
    this.popoverSkillId = '';
  }

  /** The server moves on to the next floor or room while the fight's result is still on screen; the header waits for the stage. */
  private headerSource(state: ServerStateMessage): ServerStateMessage {
    const battleId = this.playback.battleId;
    if (battleId === null || state.battle.visual === 'fighting' || this.headerLatch?.battleId !== battleId) {
      this.headerLatch = battleId === null ? null : { battleId, state };
      return state;
    }
    return this.headerLatch.state;
  }

  private updateHeader(latest: ServerStateMessage): void {
    if (!latest.dungeon) this.closeLeaveConfirm();
    const state = this.headerSource(latest);
    const d = state.dungeon;
    this.updateDungeonRun(d ?? null, latest.dungeon);
    if (d) {
      this.locationLabel.textContent = d.name;
      this.floorBadge.style.display = '';
      this.floorBadge.textContent = d.isBossFloor ? `BOSS ${d.floor}/${d.totalFloors}` : `F${d.floor}/${d.totalFloors}`;
      this.floorBadge.classList.toggle('boss', d.isBossFloor);
      this.runBtn.style.display = 'none';
      this.autoRunBtn.style.display = 'none';
      this.dungeonLeaveBtn.style.display = '';
      const role = state.social?.party?.members.find(m => m.username === state.username)?.role;
      const canLeave = role === 'owner' || role === 'leader';
      this.dungeonLeaveBtn.classList.toggle('combat-dungeon-leave-locked', !canLeave);
      this.dungeonLeaveBtn.title = canLeave ? 'Leave Dungeon' : 'Only the party owner or a leader can leave';
      this.runHint.textContent = canLeave ? '' : 'Only the party owner or a leader can leave';
    } else {
      const zone = state.zoneName ?? '';
      const tile = state.party ? this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row) : null;
      const room = tile?.name ?? '';
      this.locationLabel.textContent = zone && room ? `${zone} · ${room}` : (zone || room);
      this.floorBadge.style.display = 'none';
      this.runBtn.style.display = '';
      this.autoRunBtn.style.display = '';
      this.dungeonLeaveBtn.style.display = 'none';
    }
    this.locationLabel.title = this.locationLabel.textContent ?? '';
    this.updateAutoRetreatFlag(state);
    this.updateAutoRunButton(latest);
    this.lastRunKey = '';
    this.updateRunButton(state);
  }

  /** The floor track under the header, the stage's dungeon look, and a title card for a new run or floor. */
  private updateDungeonRun(run: DungeonRunInfo | null, latest: DungeonRunInfo | undefined): void {
    this.paintRoguelike(run, latest);
    this.container.toggleAttribute('data-dungeon', !!run);
    const dungeon = run ? this.worldCache.getDungeon(run.dungeonId) : undefined;
    const floors = dungeon && dungeonFloors(dungeon);
    const trackKey = run ? `${run.dungeonId}|${run.name}|${run.floor}|${run.totalFloors}|${run.isBossFloor}|${floors?.length ?? 0}` : '';
    if (!run?.roguelike && trackKey !== this.dungeonTrackKey) {
      this.dungeonTrackKey = trackKey;
      this.dungeonTrack.hidden = !run;
      setHtml(this.dungeonTrack, run ? dungeonTrackHtml(run, floors) : '');
    }
    const entering = this.dungeonEnteredAt > 0 && performance.now() - this.dungeonEnteredAt < DUNGEON_INTRO_WINDOW_MS;
    const bossFloor = (floors?.findIndex(floor => floor.isBoss) ?? -1) + 1;
    const card = dungeonStageCard(this.shownDungeon, run, entering, bossFloor || undefined);
    if (run) this.dungeonEnteredAt = 0;
    this.shownDungeon = run;
    if (card) this.showDungeonCard(card);
    else if (!run) this.clearDungeonCard();
  }

  /** The floor waits for the stage as the header does; the pot, the boons and the choice are always the latest. */
  private paintRoguelike(shown: DungeonRunInfo | null, latest: DungeonRunInfo | undefined): void {
    const run = asRoguelike(shown);
    this.runOpenBtn.hidden = !run;
    this.container.toggleAttribute('data-roguelike', !!run);
    if (!shown || !run) return;
    this.dungeonTrackKey = 'roguelike';
    this.dungeonTrack.hidden = false;
    const roguelike = latest?.dungeonId === run.dungeonId ? latest.roguelike ?? run.roguelike : run.roguelike;
    setHtml(this.dungeonTrack, runTrackHtml({ ...run, roguelike }));
    setHtml(this.runOpenBtn, runButtonHtml({ ...run, roguelike }));
    this.runOpenBtn.toggleAttribute('data-offer', !!roguelike.offer);
    this.paintOfferTime();
    if (this.leaveConfirm && latest) this.leaveConfirm.querySelector('.item-popup-stats')!.textContent = this.leaveWarning();
  }

  private paintOfferTime(): void {
    const text = `${this.boonChoice.secondsLeft}s`;
    for (const el of this.header.parentElement!.querySelectorAll('.run-offer-time')) if (el.textContent !== text) el.textContent = text;
  }

  private leaveWarning(): string {
    const state = this.lastState;
    return leavePotWarning(state?.dungeon?.roguelike, state?.social?.party?.members.length ?? 1) ?? LEAVE_DUNGEON_WARNING;
  }

  private showDungeonCard(card: DungeonStageCard): void {
    this.clearDungeonCard();
    const holder = document.createElement('div');
    holder.innerHTML = dungeonStageCardHtml(card);
    const el = holder.firstElementChild as HTMLElement | null;
    if (!el) return;
    this.stage.appendChild(el);
    this.dungeonCard = el;
    this.dungeonCardTimer = setTimeout(() => this.clearDungeonCard(), DUNGEON_CARD_MS);
    this.announce(`${card.eyebrow}: ${card.title}. ${card.sub}`);
  }

  private clearDungeonCard(): void {
    if (this.dungeonCardTimer) clearTimeout(this.dungeonCardTimer);
    this.dungeonCardTimer = undefined;
    this.dungeonCard?.remove();
    this.dungeonCard = null;
  }

  /** Auto-retreat only acts in the overworld, so the flag rides on Run and never on Leave. */
  private updateAutoRetreatFlag(state: ServerStateMessage): void {
    const below = state.dungeon ? 0 : state.social?.party?.autoRetreat?.belowPct ?? 0;
    for (const btn of [this.runBtn, this.dungeonLeaveBtn]) {
      const flag = btn.querySelector<HTMLElement>('.combat-auto-retreat');
      const on = btn === this.runBtn && below > 0;
      if (flag) flag.hidden = !on;
      if (on) btn.dataset.autoRetreat = String(below);
      else delete btn.dataset.autoRetreat;
    }
  }

  private updateAutoRunButton(state: ServerStateMessage): void {
    const party = state.social?.party;
    const role = party?.members.find(m => m.username === state.username)?.role;
    const canToggle = role === 'owner' || role === 'leader';
    const on = party?.autoRun === true;
    const fogAhead = on && this.partyFogAhead(state);
    this.autoRunBtn.setAttribute('aria-pressed', String(on));
    this.autoRunBtn.classList.toggle('on', on);
    this.autoRunBtn.classList.toggle('locked', !canToggle);
    this.autoRunBtn.classList.toggle('fog-ahead', fogAhead);
    this.autoRunBtn.title = fogAhead
      ? AUTO_RUN_FOG_HINT
      : !canToggle ? 'Only the party owner or a leader can change Autorun' : autoRunTitle(on);
  }

  /** Autorun stands down before a room only some of the party has explored; the party wins a fight first. */
  private partyFogAhead(state: ServerStateMessage): boolean {
    if (this.fogAheadFor?.state === state) return this.fogAheadFor.ahead;
    const ahead = !state.dungeon && state.battle.autoRunWalking !== true
      && nextStepInPartyFog(state, (mapId, col, row) => this.worldCache.getTileOn(mapId, col, row));
    this.fogAheadFor = { state, ahead };
    return ahead;
  }

  private updateRunButton(state: ServerStateMessage): void {
    if (state.dungeon) return;
    const role = state.social?.party?.members.find(m => m.username === state.username)?.role;
    const canRun = role === 'owner' || role === 'leader';
    const fighting = state.battle.visual === 'fighting' && this.playback.battleId !== null && !this.playback.finished;
    const elapsed = this.playback.elapsedMs;
    // Autorun leaves before Run can open, so charging the button would never finish.
    const walking = state.battle.autoRunWalking === true;
    const charging = fighting && canRun && !walking;
    const available = charging && elapsed >= RUN_AVAILABLE_MS;
    const progress = charging ? Math.min(1, elapsed / RUN_AVAILABLE_MS) : 0;
    const below = state.social?.party?.autoRetreat?.belowPct ?? 0;
    const retreatNote = below > 0 ? `Auto-retreat is on (below ${below} %)` : '';
    const regrouping = this.regroupEndsAt > performance.now();
    const fogAhead = state.social?.party?.autoRun === true && this.partyFogAhead(state);
    const lockedHint = !canRun
      ? 'Only the party owner or a leader can run'
      : regrouping ? 'The party is regrouping'
        : walking ? 'Autorun is walking the party on'
          : fogAhead ? AUTO_RUN_FOG_HINT
            : fighting ? `Run becomes available ${RUN_AVAILABLE_MS / 1000} seconds into a fight` : 'The next fight is about to start';
    const hint = [available ? '' : lockedHint, retreatNote].filter(Boolean).join('. ');
    const key = `${available}|${progress.toFixed(2)}|${hint}`;
    if (key === this.lastRunKey) return;
    this.lastRunKey = key;
    this.runBtn.classList.toggle('combat-run-locked', !available);
    this.runBtn.classList.toggle('ready', available);
    this.runBtn.style.setProperty('--run', progress.toFixed(2));
    const seconds = Math.ceil((RUN_AVAILABLE_MS - elapsed) / 1000);
    this.runLabel.textContent = available ? 'Run' : charging ? `Run ${seconds}s` : '🔒 Run';
    this.runBtn.title = hint;
    this.runBtn.setAttribute('aria-description', hint);
    this.runHint.textContent = hint;
  }

  private confirmLeaveDungeon(): void {
    this.closeLeaveConfirm();
    const overlay = document.createElement('div');
    overlay.className = 'item-popup-overlay combat-leave-confirm';
    overlay.innerHTML = `
      <div class="item-popup" role="alertdialog" aria-modal="true" aria-labelledby="combat-leave-confirm-title" aria-describedby="combat-leave-confirm-text">
        <div class="item-popup-name" id="combat-leave-confirm-title">Leave the dungeon?</div>
        <div class="item-popup-stats" id="combat-leave-confirm-text">${escapeHtml(this.leaveWarning())}</div>
        <div class="item-popup-actions">
          <button type="button" class="item-popup-btn item-popup-btn-danger combat-leave-confirm-yes">Leave</button>
          <button type="button" class="item-popup-btn item-popup-btn-secondary combat-leave-confirm-no">Stay</button>
        </div>
      </div>
    `;
    overlay.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('.combat-leave-confirm-yes')) {
        this.closeLeaveConfirm();
        this.boonChoice.noteLeaving();
        this.gameClient.sendLeaveDungeon();
      } else if (target === overlay || target.closest('.combat-leave-confirm-no')) {
        this.closeLeaveConfirm();
      }
    });
    document.body.appendChild(overlay);
    bringToFront(overlay, () => this.closeLeaveConfirm());
    wireFocusOnInteract(overlay);
    this.leaveConfirm = overlay;
  }

  private closeLeaveConfirm(): void {
    if (!this.leaveConfirm) return;
    release(this.leaveConfirm);
    this.leaveConfirm.remove();
    this.leaveConfirm = null;
  }

  private showRunHint(): void {
    if (!this.runHint.textContent) return;
    if (this.runHintTimer) clearTimeout(this.runHintTimer);
    this.runHint.style.display = '';
    this.runHintTimer = setTimeout(() => {
      this.runHint.style.display = 'none';
      this.runHintTimer = undefined;
    }, RUN_HINT_MS);
  }

  private updateClock(): void {
    const text = this.playback.battleId === null ? '–:––' : formatClock(this.playback.elapsedMs);
    if (text === this.lastClockText) return;
    this.lastClockText = text;
    this.clockEl.textContent = text;
  }

  private updateBackground(state: ServerStateMessage): void {
    const tile = state.party ? this.worldCache.getTileOn(state.currentMapId, state.party.col, state.party.row) : null;
    const zoneId = tile?.zone ?? '';
    const enc = encodeURIComponent;
    const layers: string[] = [];
    if (tile) layers.push(`/combat-bg-artwork/${enc(tile.id)}.png`);
    if (state.party && zoneId) layers.push(`/combat-bg-artwork/${enc(zoneId)}-${state.party.col}-${state.party.row}.png`);
    if (zoneId) layers.push(`/combat-bg-artwork/${enc(zoneId)}.png`);
    if (zoneId) layers.push(`/zone-artwork/${enc(zoneId)}.png`);
    if (state.zoneName) layers.push(placeholderUrl(state.zoneName, BACKGROUND_PLACEHOLDER));
    const layered = layers.map(u => `url('${u}')`).join(', ');
    if (this.stageBg.dataset.bgKey !== layered) {
      this.stageBg.style.backgroundImage = layered || 'none';
      this.stageBg.dataset.bgKey = layered;
    }
  }

  private showMonsterPopup(unit: PlaybackUnit, st: UnitStatics): void {
    const existing = document.querySelector('.monster-popup-overlay') as HTMLElement | null;
    if (existing) { release(existing); existing.remove(); }
    const overlay = document.createElement('div');
    overlay.className = 'monster-popup-overlay';
    const name = st.name;
    const real = artworkUrl('monster', st.id || slugify(name));
    const fallback = placeholderUrl(name, { w: 160, h: 160 });
    const desc = st.description?.trim();
    const tier = st.tier && st.tier !== 'trash' ? st.tier : undefined;
    overlay.innerHTML = `
      <div class="monster-popup" role="dialog" aria-modal="true" aria-label="${escapeHtml(name)}"${tier ? ` data-tier="${tier}"` : ''}>
        <button class="monster-popup-close" aria-label="Close">×</button>
        <div class="monster-popup-art">
          <img src="${real}" alt="${escapeHtml(name)}"
               onerror="if(this.dataset.fb!=='1'){this.dataset.fb='1';this.src='${fallback}';}else{this.style.display='none';}" />
        </div>
        <div class="monster-popup-name">${escapeHtml(name)}</div>
        ${st.id ? codexLinkHtml({ kind: 'monster', id: st.id }, 'Codex ›', 'monster-popup-codex') : ''}
        ${this.monsterMetaHtml(st)}
        <div class="monster-popup-traits"></div>
        <div class="monster-popup-hp"><div class="monster-popup-hp-fill"></div><span></span></div>
        <div class="monster-popup-status"></div>
        <div class="monster-popup-cast"></div>
        ${desc ? `<div class="monster-popup-description">${escapeHtml(desc)}</div>` : ''}
      </div>
    `;
    document.body.appendChild(overlay);
    const close = (): void => {
      release(overlay);
      overlay.remove();
      if (this.monsterPopup?.overlay === overlay) this.monsterPopup = null;
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || (e.target as HTMLElement).closest('.monster-popup-close')) close();
    });
    bringToFront(overlay, close, { view: 'monster' });
    wireFocusOnInteract(overlay);
    this.monsterPopup = { overlay, key: unit.key, battleId: this.renderedBattleId, lastKey: '' };
    this.paintMonsterPopup(this.monsterPopup, unit);
    if (st.id) this.showMonsterTraits(overlay, st.id);
  }

  /** From the player's Codex, which learns of the monster as the fight starts. */
  private showMonsterTraits(overlay: HTMLElement, monsterId: string): void {
    const cached = this.gameClient.lastCodex;
    const known = () => this.gameClient.lastCodex?.monsters.find(m => m.id === monsterId);
    const upToDate = () => !!known()
      && (this.gameClient.lastCodex !== cached || cached?.version === this.gameClient.lastState?.character?.codexVersion);
    const paint = () => setHtml(overlay.querySelector<HTMLElement>('.monster-popup-traits')!, monsterTraitsHtml(known()?.traits));
    paint();
    if (upToDate()) return;
    const stops: (() => void)[] = [];
    const settled = () => {
      if (overlay.isConnected && !upToDate()) return false;
      for (const stop of stops) stop();
      paint();
      return true;
    };
    stops.push(this.gameClient.onCodex(settled));
    // The next state may be the first to say that the Codex has grown.
    stops.push(this.gameClient.subscribe(() => { if (!settled()) this.gameClient.requestCodex(); }));
    this.gameClient.requestCodex();
  }

  private monsterMetaHtml(st: UnitStatics): string {
    const badge = monsterLevelBadge(st, this.lastState?.character?.level);
    const tier = st.tier && st.tier !== 'trash' ? st.tier : undefined;
    const parts: string[] = [];
    if (badge) {
      parts.push(`<span class="monster-popup-level lvl-badge" role="img" data-con="${badge.con}" aria-label="Level ${badge.level}, ${badge.label}">`
        + `<i aria-hidden="true">${escapeHtml(badge.glyph)}</i> L${badge.level}</span>`
        + `<span class="monster-popup-con" data-con="${badge.con}" aria-hidden="true">${escapeHtml(badge.label)}</span>`);
    } else {
      parts.push('<span class="monster-popup-nolevel">No level set</span>');
    }
    if (tier) parts.push(`<span class="monster-popup-tier" data-tier="${tier}">${escapeHtml(`${TIER_INFO[tier].glyph} ${TIER_INFO[tier].label}`)}</span>`);
    let html = `<div class="monster-popup-meta">${parts.join('')}</div>`;
    if (isBossOrRaid(tier)) html += '<div class="monster-popup-group">Built for a group of 3 or more</div>';
    const mastery = this.masteryEntry(st.id);
    if (mastery) html += `<div class="monster-popup-mastery"><b>Mastery</b> ${escapeHtml(masteryLine(mastery))}</div>`;
    return html;
  }

  private masteryEntry(monsterId: string | undefined): MasteryEntry | undefined {
    if (!monsterId) return undefined;
    return this.gameClient.lastBestiary?.entries.find(e => e.monsterId === monsterId)
      ?? this.lastState?.character?.mastery?.recent.find(e => e.monsterId === monsterId);
  }

  private refreshMonsterPopup(): void {
    const pop = this.monsterPopup;
    if (!pop) return;
    if (!pop.overlay.isConnected) {
      this.monsterPopup = null;
      return;
    }
    if (pop.battleId !== this.playback.battleId) return;
    const unit = this.playback.unitByKey(pop.key);
    if (unit) this.paintMonsterPopup(pop, unit);
  }

  private paintMonsterPopup(pop: MonsterPopupState, unit: PlaybackUnit): void {
    const pips = statusPips(unit);
    const dead = unit.hp <= 0;
    const key = `${Math.round(unit.hp)}|${unit.maxHp}|${pipsKey(pips)}|${unit.cast?.skill ?? ''}`;
    if (key === pop.lastKey) return;
    pop.lastKey = key;
    const root = pop.overlay;
    const hpPct = unit.maxHp > 0 ? Math.max(0, Math.min(100, (unit.hp / unit.maxHp) * 100)) : 0;
    root.querySelector<HTMLElement>('.monster-popup')!.classList.toggle('defeated', dead);
    root.querySelector<HTMLElement>('.monster-popup-hp-fill')!.style.width = `${hpPct.toFixed(1)}%`;
    root.querySelector<HTMLElement>('.monster-popup-hp span')!.textContent = dead ? 'Defeated' : `${formatAmount(unit.hp)} / ${formatAmount(unit.maxHp)}`;
    const status = root.querySelector<HTMLElement>('.monster-popup-status')!;
    setHtml(status, pips.map(p => `<span class="combat-pip ${p.tone}">${p.icon}${p.count ? `<b>${p.count}</b>` : ''} ${escapeHtml(p.title)}</span>`).join(''));
    status.style.display = pips.length > 0 ? '' : 'none';
    const cast = root.querySelector<HTMLElement>('.monster-popup-cast')!;
    setHtml(cast, unit.cast ? `Casting <b>${escapeHtml(unit.cast.skill)}</b>` : '');
    cast.style.display = unit.cast ? '' : 'none';
  }
}

