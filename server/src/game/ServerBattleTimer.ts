import {
  RESULT_PAUSE,
  MOVE_DURATION,
  COMBAT_STEP_MS,
  COMBAT_SEND_MS,
  COMBAT_SNAPSHOT_MS,
  KILL_BEAT_MS,
  RUN_AVAILABLE_MS,
  AUTO_RUN_ROOM_MS,
  combatRealElapsedMs,
  combatRealStepMs,
  processCombatStep,
} from '@idle-party-rpg/shared';
import type {
  BattleTimerState,
  BattleResult,
  BattleVisual,
  CombatEvent,
  CombatLineKind,
  PartyCombatState,
  TickResult,
} from '@idle-party-rpg/shared';
import { ServerParty } from './ServerParty.js';

export const LIVE_LOG_RING_SIZE = 30;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;

let nextBattleId = Date.now();

export type CombatSnapshotKind = 'full' | 'dynamic';

/** One batch of live combat output, handed to the delivery layer. */
export interface CombatFlush {
  battleId: number;
  combat: PartyCombatState;
  events: CombatEvent[];
  log: string[];
  logKinds: CombatLineKind[];
  /** Which snapshot to attach, if any. Building it is left to the receiver (skipped when nobody listens). */
  snapshot: CombatSnapshotKind | null;
}

export interface ServerBattleCallbacks {
  onBattleStart?: () => void;
  onBattleEnd?: (result: BattleResult) => void;
  onStateChange?: (state: BattleTimerState) => void;
  onMove?: () => void;
  canMoveToNextTile?: () => boolean;
  onCombatFlush?: (flush: CombatFlush) => void;
  /** A retreat is ending battle `battleId`; runs before the party moves on, so it may still set the route. */
  onRetreat?: (battleId: number) => void;
  /** Whether auto run is on for this party. */
  isAutoRun?: () => boolean;
  /** Run now: the timer found auto run due. */
  onAutoRun?: () => void;
  /** With the leg walked: step through the route's next door. False leaves the party fighting where it stands. */
  onDoorStep?: () => boolean;
}

/** Drives one party's battle loop. See docs/architecture/combat.md (battle state machine). */
export class ServerBattleTimer {
  private party: ServerParty;
  private label: string;
  private state: BattleTimerState = 'battle';
  private currentVisual: BattleVisual = 'none';
  private currentResult?: BattleResult;
  private battleDuration = 0;
  private currentBattleId = 0;
  private battleStartedAt = 0;

  private started = false;
  private destroyed = false;
  private consecutiveFailures = 0;
  private loggedFailureBattleId = -1;
  private recovering = false;
  /** Autorun ended the current fight, or let it be won on the way, so the coming walk is its own. */
  private leftByAutoRun = false;
  /** Walking after such an exit, until the next fight starts. */
  private autoRunHop = false;

  private stepInterval?: ReturnType<typeof setInterval>;
  private killBeatTimeout?: ReturnType<typeof setTimeout>;
  private resultTimeout?: ReturnType<typeof setTimeout>;
  private moveTimeout?: ReturnType<typeof setTimeout>;
  private retryTimeout?: ReturnType<typeof setTimeout>;
  private retreatTimeout?: ReturnType<typeof setTimeout>;
  private autoRunTimeout?: ReturnType<typeof setTimeout>;
  private regroupTimeout?: ReturnType<typeof setTimeout>;
  /** Wall-clock time before which no fight starts. Only ever moves later. */
  private regroupUntil = 0;
  /** As `regroupUntil`, for a choice the players may finish early. */
  private choiceUntil = 0;
  /** When the usual pause after the last finished fight ends. */
  private pauseEndsAt = 0;

  private combatState: PartyCombatState | null = null;
  private createCombat: () => PartyCombatState;
  private pendingResult: BattleResult | null = null;
  private resultSettled = false;

  private pendingEvents: CombatEvent[] = [];
  private pendingLog: string[] = [];
  private pendingKinds: CombatLineKind[] = [];
  private liveLog: string[] = [];
  private liveKinds: CombatLineKind[] = [];
  private lastFlushMs = 0;
  private lastSnapshotMs = 0;

  onBattleStart?: () => void;
  onBattleEnd?: (result: BattleResult) => void;
  onStateChange?: (state: BattleTimerState) => void;
  onMove?: () => void;
  canMoveToNextTile?: () => boolean;
  onCombatFlush?: (flush: CombatFlush) => void;
  onRetreat?: (battleId: number) => void;
  isAutoRun?: () => boolean;
  onAutoRun?: () => void;
  onDoorStep?: () => boolean;

  constructor(
    party: ServerParty,
    createCombat: () => PartyCombatState,
    callbacks?: ServerBattleCallbacks,
    label = 'party',
  ) {
    this.party = party;
    this.createCombat = createCombat;
    this.label = label;

    if (callbacks) {
      this.onBattleStart = callbacks.onBattleStart;
      this.onBattleEnd = callbacks.onBattleEnd;
      this.onStateChange = callbacks.onStateChange;
      this.onMove = callbacks.onMove;
      this.canMoveToNextTile = callbacks.canMoveToNextTile;
      this.onCombatFlush = callbacks.onCombatFlush;
      this.onRetreat = callbacks.onRetreat;
      this.isAutoRun = callbacks.isAutoRun;
      this.onAutoRun = callbacks.onAutoRun;
      this.onDoorStep = callbacks.onDoorStep;
    }
  }

  get currentState(): BattleTimerState {
    return this.state;
  }

  get visual(): BattleVisual {
    return this.currentVisual;
  }

  get lastResult(): BattleResult | undefined {
    return this.currentResult;
  }

  get currentDuration(): number {
    return this.battleDuration;
  }

  get currentCombat(): PartyCombatState | null {
    return this.combatState;
  }

  get battleId(): number {
    return this.currentBattleId;
  }

  get isStarted(): boolean {
    return this.started;
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /** Time left before the next fight may start, while a hold runs: the pause kept by a restart. */
  get regroupRemainingMs(): number {
    return Math.max(0, Math.max(this.regroupUntil, this.choiceUntil) - Date.now());
  }

  /** Whether the party leaves this room after the fight: it has a route and the next room is open. */
  get walksOn(): boolean {
    return this.party.hasDestination && (this.canMoveToNextTile?.() ?? false);
  }

  /**
   * Whether Autorun is walking the party on. A fight counts only with an exit armed for it: a room that
   * opens mid-fight arms none. Between fights, the next one will arm its own.
   */
  get autoRunWalking(): boolean {
    if (this.recovering) return false;
    // The walk into the route's last room has nowhere left to go, but it is still Autorun's.
    if (this.autoRunHop && !!this.isAutoRun?.()) return true;
    return this.autoRunApplies && (!this.isFighting(this.currentBattleId) || this.autoRunTimeout !== undefined);
  }

  /** Whether a fight failed to run and the server is waiting to try again. */
  get isRecovering(): boolean {
    return this.recovering;
  }

  /** Time until Autorun leaves this fight, while its exit is armed or a win it waited out has yet to walk on. */
  get autoRunLeaveMs(): number | undefined {
    const waiting = this.autoRunTimeout !== undefined || (this.leftByAutoRun && !this.autoRunHop);
    return waiting && this.autoRunApplies ? this.autoRunDueMs() : undefined;
  }

  /** True while a fight (including its kill beat) is on screen. */
  get isLive(): boolean {
    return !this.destroyed && this.state === 'battle' && this.combatState !== null;
  }

  /** The current battle's last flushed live log lines, oldest first. */
  get recentLog(): string[] {
    return [...this.liveLog];
  }

  get recentLogKinds(): CombatLineKind[] {
    return [...this.liveKinds];
  }

  /** Send whatever the stream is holding now, so a snapshot built next already accounts for it. */
  flushPending(): void {
    if (!this.isLive) return;
    if (this.pendingEvents.length === 0 && this.pendingLog.length === 0) return;
    this.flush(null);
  }

  /** No fight starts before `atMs`, whatever asks for one. Never brings an earlier hold forward. */
  holdNextFightUntil(atMs: number): void {
    this.regroupUntil = Math.max(this.regroupUntil, atMs);
  }

  /** As {@link holdNextFightUntil}, until {@link releaseChoice} or {@link dropChoiceHold}. */
  holdForChoice(untilMs: number): void {
    this.choiceUntil = untilMs;
  }

  /** The choice is made: the next fight starts after what is left of the usual pause. */
  releaseChoice(): void {
    if (this.choiceUntil === 0) return;
    this.dropChoiceHold();
    // Still in the kill beat, the result comes first and finds no hold.
    if (!this.regroupTimeout) return;
    this.holdNextFightUntil(this.pauseEndsAt);
    clearTimeout(this.regroupTimeout);
    this.regroupTimeout = setTimeout(() => this.guard(() => this.endRegroup()), this.regroupRemainingMs);
  }

  /** For a caller that restarts the battle itself. */
  dropChoiceHold(): void {
    this.choiceUntil = 0;
  }

  /** Begin the loop. Idempotent; a destroyed timer never starts. */
  start(): void {
    if (this.started || this.destroyed) return;
    this.started = true;
    this.guard(() => this.triggerBattle());
  }

  canEscape(): boolean {
    const combat = this.combatState;
    return !!combat && !combat.finished && combatRealElapsedMs(combat) >= RUN_AVAILABLE_MS;
  }

  /** Escape the current battle — skip rewards, move like defeat (only to discovered rooms). */
  escapeBattle(): boolean {
    if (this.destroyed || !this.canEscape()) return false;
    this.leaveFight(RESULT_PAUSE);
    return true;
  }

  /** Autorun's exit: no rewards and no wait for Run to open, and with no result to show it walks at once. */
  autoRunAway(): boolean {
    if (!this.isFighting(this.currentBattleId) || !this.walksOn) return false;
    this.leftByAutoRun = true;
    this.leaveFight(0);
    return true;
  }

  /** Whether battle `battleId` is the current one and still undecided (not won, lost or retreated from). */
  isFighting(battleId: number): boolean {
    const combat = this.combatState;
    return !this.destroyed && battleId === this.currentBattleId && !!combat && !combat.finished && this.pendingResult === null;
  }

  /**
   * Change battle `battleId` between two steps and send the outcome at once.
   * False, with `change` not called, when that fight is no longer going on. A null from `change` sends nothing.
   */
  act(battleId: number, change: (combat: PartyCombatState) => TickResult | null): boolean {
    const combat = this.combatState;
    if (!combat || !this.isFighting(battleId)) return false;
    const tick = change(combat);
    if (!tick) return true;
    this.pendingEvents.push(...tick.events);
    this.pendingLog.push(...tick.logEntries);
    this.pendingKinds.push(...tick.logKinds);
    this.guard(() => this.flush('dynamic'));
    return true;
  }

  /**
   * End battle `battleId` as a retreat: no rewards, no defeat. Only a live, undecided fight at least
   * RUN_AVAILABLE_MS old can be left. The party then shows the result and walks on, or fights here again.
   */
  retreat(battleId: number, reason: string): boolean {
    const combat = this.combatState;
    if (!combat || !this.isLive || !this.isFighting(battleId) || combatRealElapsedMs(combat) < RUN_AVAILABLE_MS) return false;
    this.clearTimers();
    combat.finished = true;
    combat.result = 'retreat';
    this.pendingEvents.push({ id: combat.nextEventId++, t: combatRealElapsedMs(combat), kind: 'battle_end', result: 'retreat' });
    this.pendingLog.push(reason);
    this.pendingKinds.push('other');
    try {
      this.onRetreat?.(battleId);
    } catch (err) {
      console.error(`[ServerBattleTimer] ${this.label} battle ${battleId}: retreat bookkeeping failed:`, err);
    }
    this.flush('dynamic');
    this.currentResult = undefined;
    this.currentVisual = 'retreat';
    this.party.exitBattle();
    this.continueAfterResult(this.party.hasDestination && (this.canMoveToNextTile?.() ?? false));
    return true;
  }

  /** Retreat from battle `battleId` after `delayMs`, or as soon after as it is allowed. Cancelled with the battle. */
  scheduleRetreat(battleId: number, delayMs: number, reason: string): void {
    if (!this.isFighting(battleId)) return;
    if (this.retreatTimeout) clearTimeout(this.retreatTimeout);
    this.retreatTimeout = setTimeout(() => this.guard(() => {
      this.retreatTimeout = undefined;
      const combat = this.combatState;
      if (!combat || !this.isFighting(battleId)) return;
      const wait = RUN_AVAILABLE_MS - combatRealElapsedMs(combat);
      if (wait > 0) this.scheduleRetreat(battleId, Math.max(COMBAT_STEP_MS, wait), reason);
      else this.retreat(battleId, reason);
    }), Math.max(0, delayMs));
  }

  /** Call off a retreat scheduled with {@link scheduleRetreat}; the fight goes on. */
  cancelRetreat(): void {
    if (this.retreatTimeout) clearTimeout(this.retreatTimeout);
    this.retreatTimeout = undefined;
  }

  /**
   * Arm (or disarm) the auto run for the current fight: with auto run on and a walkable next room,
   * the party leaves in time to reach it `AUTO_RUN_ROOM_MS` after the fight began. Call whenever
   * auto run or the route changes mid-fight.
   */
  syncAutoRun(): void {
    if (this.autoRunTimeout) clearTimeout(this.autoRunTimeout);
    this.autoRunTimeout = undefined;
    if (!this.isFighting(this.currentBattleId) || !this.autoRunApplies) return;
    const battleId = this.currentBattleId;
    this.autoRunTimeout = setTimeout(() => this.guard(() => {
      this.autoRunTimeout = undefined;
      if (!this.isFighting(battleId)) return;
      if (this.walksOn) this.onAutoRun?.();
      else this.standDownAutoRun();
    }), this.autoRunDueMs());
  }

  private get autoRunApplies(): boolean {
    return !!this.isAutoRun?.() && this.walksOn;
  }

  /** Timed by the wall clock: the combat clock only moves in whole steps, which would round each room up. */
  private autoRunDueMs(): number {
    return Math.max(0, this.battleStartedAt + AUTO_RUN_ROOM_MS - MOVE_DURATION - Date.now());
  }

  /** Autorun will not leave this fight after all; screens showing its timer hear at once. */
  private standDownAutoRun(): void {
    if (this.autoRunTimeout) clearTimeout(this.autoRunTimeout);
    this.autoRunTimeout = undefined;
    this.onStateChange?.(this.state);
  }

  private leaveFight(pauseMs: number): void {
    this.clearTimers();
    this.combatState = null;
    this.currentVisual = 'none';
    this.party.exitBattle();
    this.moveOnOrFightHere(pauseMs);
  }

  /** After a fight ends early: walk on after `pauseMs` if the next room is open, else fight again here at once. */
  private moveOnOrFightHere(pauseMs: number): void {
    if (this.walksOn) {
      this.setState('result');
      this.resultTimeout = setTimeout(() => this.guard(() => this.moveThenFight()), pauseMs);
    } else {
      this.guard(() => this.triggerBattle());
    }
  }

  /** Grant a finished-but-unshown battle's result now, without moving. The kill beat stays armed
   *  (and then skips the grant) so a caller that bails out afterwards doesn't strand the party. */
  settlePendingResult(): void {
    if (this.destroyed || this.pendingResult === null || this.resultSettled) return;
    this.resultSettled = true;
    this.currentResult = this.pendingResult;
    try {
      this.onBattleEnd?.(this.pendingResult);
    } catch (err) {
      console.error(`[ServerBattleTimer] ${this.label} battle ${this.currentBattleId}: settling the result failed:`, err);
    }
  }

  /**
   * Throw away the current fight and start a fresh one, no sooner than the usual pause after a fight
   * that is already over. On a never-started timer this is `start()`.
   */
  restartBattle(): void {
    if (this.destroyed) return;
    if (!this.started) {
      this.start();
      return;
    }
    // Mid-walk the next fight isn't built yet, and holding it here would walk the party a second room.
    if (this.moveTimeout) return;
    this.settlePendingResult();
    this.holdNextFightUntil(this.pauseEndsAt);
    this.clearTimers();
    this.guard(() => this.triggerBattle());
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimers();
  }

  private triggerBattle(): void {
    this.clearTimers();
    if (this.holdForRegroup()) return;
    this.currentBattleId = ++nextBattleId;
    this.combatState = null;
    this.pendingResult = null;
    this.resultSettled = false;
    this.currentResult = undefined;
    this.recovering = false;
    this.leftByAutoRun = false;
    this.autoRunHop = false;
    this.pendingEvents = [];
    this.pendingLog = [];
    this.pendingKinds = [];
    this.liveLog = [];
    this.liveKinds = [];
    this.lastFlushMs = 0;
    this.lastSnapshotMs = 0;
    this.battleDuration = 0;
    this.battleStartedAt = Date.now();

    this.combatState = this.createCombat();
    this.currentVisual = 'fighting';
    this.party.enterBattle();
    // Armed first: the callbacks below report whether Autorun is walking the party on.
    this.syncAutoRun();

    this.onBattleStart?.();
    this.setState('battle');
    this.flush('full');

    this.stepInterval = setInterval(() => this.guard(() => this.step()), combatRealStepMs(this.combatState));
  }

  private step(): void {
    const combat = this.combatState;
    if (!combat || combat.finished) return;

    const tick = processCombatStep(combat, COMBAT_STEP_MS);
    const elapsed = combatRealElapsedMs(combat);
    this.battleDuration = elapsed;
    if (tick.events.length > 0) this.pendingEvents.push(...tick.events);
    if (tick.logEntries.length > 0) {
      this.pendingLog.push(...tick.logEntries);
      this.pendingKinds.push(...tick.logKinds);
    }

    if (tick.finished) {
      this.stopStepping();
      this.pendingResult = tick.result === 'victory' ? 'victory' : 'defeat';
      // A fight won before Autorun left is paid, and the party still walks on schedule.
      const onTheWay = this.pendingResult === 'victory' && this.autoRunTimeout !== undefined;
      const lostOnTheWay = !onTheWay && this.autoRunTimeout !== undefined;
      if (onTheWay) this.leftByAutoRun = true;
      const beatMs = onTheWay ? this.autoRunDueMs() : KILL_BEAT_MS;
      const pauseMs = onTheWay ? 0 : RESULT_PAUSE;
      this.pauseEndsAt = Date.now() + beatMs + pauseMs + MOVE_DURATION;
      this.killBeatTimeout = setTimeout(() => this.guard(() => this.showBattleResult(pauseMs)), beatMs);
      this.flush('dynamic');
      if (lostOnTheWay) this.standDownAutoRun();
      return;
    }

    // The nearest step to COMBAT_SEND_MS: rounding up would hold events past the client's playback delay.
    if (elapsed - this.lastFlushMs + combatRealStepMs(combat) / 2 < COMBAT_SEND_MS) return;
    const snapshotDue = elapsed - this.lastSnapshotMs >= COMBAT_SNAPSHOT_MS;
    if (snapshotDue || this.pendingEvents.length > 0 || this.pendingLog.length > 0) {
      this.flush(snapshotDue ? 'dynamic' : null);
    } else {
      this.lastFlushMs = elapsed;
    }
  }

  private flush(snapshot: CombatSnapshotKind | null): void {
    const combat = this.combatState;
    if (!combat) return;
    const events = this.pendingEvents;
    const log = this.pendingLog;
    const logKinds = this.pendingKinds;
    this.pendingEvents = [];
    this.pendingLog = [];
    this.pendingKinds = [];
    if (log.length > 0) {
      this.liveLog = [...this.liveLog, ...log].slice(-LIVE_LOG_RING_SIZE);
      this.liveKinds = [...this.liveKinds, ...logKinds].slice(-LIVE_LOG_RING_SIZE);
    }
    const elapsed = combatRealElapsedMs(combat);
    this.lastFlushMs = elapsed;
    if (snapshot) this.lastSnapshotMs = elapsed;
    this.onCombatFlush?.({ battleId: this.currentBattleId, combat, events, log, logKinds, snapshot });
  }

  private showBattleResult(walkPauseMs: number): void {
    this.killBeatTimeout = undefined;
    const result = this.pendingResult;
    if (result === null) return;
    const alreadySettled = this.resultSettled;
    this.pendingResult = null;
    this.resultSettled = true;

    this.currentResult = result;
    this.currentVisual = result === 'victory' ? 'victory' : 'defeat';
    this.party.exitBattle();

    // Before the move check, so rooms unlocked by this victory are walkable this cycle.
    if (!alreadySettled) this.onBattleEnd?.(result);
    this.consecutiveFailures = 0;

    this.continueAfterResult(this.walksOn, walkPauseMs);
  }

  /** Show the result, then walk on or fight again in this room. */
  private continueAfterResult(canMove: boolean, walkPauseMs: number = RESULT_PAUSE): void {
    if (this.holdForRegroup()) return;
    this.setState('result');

    if (canMove) {
      this.resultTimeout = setTimeout(() => this.guard(() => this.moveThenFight()), walkPauseMs);
    } else {
      this.resultTimeout = setTimeout(() => this.guard(() => {
        this.currentVisual = 'none';
        this.triggerBattle();
      }), RESULT_PAUSE + MOVE_DURATION);
    }
  }

  /** Sit out what is left of a hold, in place of the usual pause. False when there is none. */
  private holdForRegroup(): boolean {
    const wait = this.regroupRemainingMs;
    if (wait <= 0) return false;
    this.clearTimers();
    if (this.combatState && !this.combatState.finished) this.combatState = null;
    if (this.currentVisual === 'fighting') this.currentVisual = this.currentResult === 'defeat' ? 'defeat' : 'none';
    this.party.exitBattle();
    this.setState('result');
    this.regroupTimeout = setTimeout(() => this.guard(() => this.endRegroup()), wait);
    return true;
  }

  private endRegroup(): void {
    this.regroupTimeout = undefined;
    if (this.party.hasDestination && (this.canMoveToNextTile?.() ?? false)) {
      this.moveThenFight();
      return;
    }
    this.currentVisual = 'none';
    this.triggerBattle();
  }

  private moveThenFight(): void {
    this.resultTimeout = undefined;
    if (this.party.moveToNextTile()) {
      this.autoRunHop = this.leftByAutoRun;
      this.onMove?.();
    } else if (this.onDoorStep?.()) {
      // Never restartBattle here: moveTimeout is not set yet, so it would start a second fight.
      this.autoRunHop = this.leftByAutoRun;
    }
    this.currentVisual = 'none';
    this.onStateChange?.(this.state);
    this.moveTimeout = setTimeout(() => this.guard(() => this.triggerBattle()), MOVE_DURATION);
  }

  private guard(fn: () => void): void {
    if (this.destroyed) return;
    try {
      fn();
    } catch (err) {
      this.recoverFromFailure(err);
    }
  }

  private recoverFromFailure(err: unknown): void {
    if (this.loggedFailureBattleId !== this.currentBattleId) {
      this.loggedFailureBattleId = this.currentBattleId;
      console.error(`[ServerBattleTimer] ${this.label} battle ${this.currentBattleId} failed:`, err);
    }
    this.clearTimers();
    this.combatState = null;
    this.pendingResult = null;
    this.resultSettled = true;
    this.currentVisual = 'none';
    this.party.exitBattle();
    this.recovering = true;
    this.leftByAutoRun = false;
    this.autoRunHop = false;
    try {
      this.state = 'result';
      this.onStateChange?.('result');
    } catch (broadcastErr) {
      console.error(`[ServerBattleTimer] ${this.label}: broadcast after failure failed:`, broadcastErr);
    }
    if (this.destroyed) return;
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** this.consecutiveFailures);
    this.consecutiveFailures++;
    this.retryTimeout = setTimeout(() => this.guard(() => this.triggerBattle()), delay);
  }

  private stopStepping(): void {
    if (this.stepInterval) {
      clearInterval(this.stepInterval);
      this.stepInterval = undefined;
    }
  }

  private clearTimers(): void {
    this.stopStepping();
    for (const t of [this.killBeatTimeout, this.resultTimeout, this.moveTimeout, this.retryTimeout, this.retreatTimeout, this.autoRunTimeout, this.regroupTimeout]) {
      if (t) clearTimeout(t);
    }
    this.killBeatTimeout = undefined;
    this.resultTimeout = undefined;
    this.moveTimeout = undefined;
    this.retryTimeout = undefined;
    this.retreatTimeout = undefined;
    this.autoRunTimeout = undefined;
    this.regroupTimeout = undefined;
  }

  private setState(newState: BattleTimerState): void {
    if (this.state !== newState) {
      this.state = newState;
      this.onStateChange?.(newState);
    }
  }
}
