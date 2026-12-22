import type { DamageType } from '../CharacterStats.js';
import type { CombatLineKind } from '../BattleTypes.js';
import {
  actPlayerSlot,
  applyHitPassives,
  applyStunToPlayer,
  createPartyCombatState,
  emit,
  evaluateLevelTriggers,
  handlePlayerDown,
  logLine,
  mitigateHitOnPlayer,
  overflowSplash,
  partyHpFraction,
  playerStatusPass,
  resolveDueCounters,
  rollDamage,
  rollDodge,
  scheduleNextAction,
  spendAttack,
  triggerMartyr,
  tryReaction,
} from '../CombatEngine.js';
import type { CombatMonster, InFlightAttack, PartyCombatState, PartyCombatant, PartyCombatantInit, Step } from '../CombatEngine.js';
import type { CombatEvent, CombatSide } from '../CombatEvents.js';
import { COMBAT_PACE, paceEngineMs, paceRealMs } from '../CombatPace.js';
import type { CombatPace } from '../CombatPace.js';
import { MAX_DODGE } from '../CombatScaling.js';
import { COMBAT_STEP_MS } from '../CombatTiming.js';
import type { SkillDefinition } from '../SkillTypes.js';
import {
  computeBlessedArmsDamage,
  computeNimbleDodge,
  computeRallyMultiplier,
  computeUnnerveReduction,
  enemyDebuffFactor,
  getPassiveValue,
  getSkillWithPassive,
  hasPassive,
} from './CombatPassives.js';
import { aliveOrUndefined, isAlive, playerRef } from './CombatTargeting.js';

/** Real seconds between sudden death's steps, and what each adds to all damage. */
export const SUDDEN_DEATH_STEP_SECONDS = 3;
export const SUDDEN_DEATH_STEP = 0.1;

/** Times are real seconds. */
export interface DuelRules {
  healthScale: number;
  damageScale: number;
  /** On heals, shields and revives. */
  healingScale: number;
  /** What each further copy of one party-wide passive counts for, of the copy before it: 0 is the strongest only, 1 is in full. */
  buffCopyShare: number;
  /** Whether a higher level adds the damage it adds against monsters, on top of better stats. */
  levelGap: boolean;
  /** How long after a stun a fighter can't be stunned again. */
  stunGuardSeconds: number;
  suddenDeathSeconds: number;
  timeLimitSeconds: number;
  /** How long side B holds the first action any of its fighters has ready. Rounds to a combat step, at least one unless 0. */
  headStartSeconds: number;
}

export const DEFAULT_DUEL_RULES: Readonly<DuelRules> = {
  healthScale: 10,
  damageScale: 1,
  healingScale: 0.5,
  buffCopyShare: 0,
  levelGap: false,
  stunGuardSeconds: 3.6,
  suddenDeathSeconds: 45,
  timeLimitSeconds: 180,
  headStartSeconds: 0.2,
};

/** One fighter, in `players` of its own side's state and in `monsters` of the other's. */
export type Duelist = PartyCombatant & CombatMonster & { duel: DuelFighter };

export interface DuelFighter {
  side: CombatSide;
  stunGuardMs: number;
}

/** What both sides share. Times are engine ms. */
export interface DuelMatch {
  rules: DuelRules;
  stunGuardMs: number;
  suddenAtMs: number;
  suddenStepMs: number;
  limitMs: number;
  suddenStacks: number;
  nextEventId: number;
  ended: CombatSide | 'draw' | null;
}

export interface DuelSide {
  side: CombatSide;
  foeSide: CombatSide;
  foe: PartyCombatState;
  match: DuelMatch;
  /** What is left of the other side's head start. */
  openingDelayMs: number;
}

export interface DuelResult {
  winner: 'a' | 'b' | null;
  /** 'time' with no winner is a tie at the time limit. */
  reason: 'wipe' | 'time' | 'draw';
  /** Share of the side's health left, in basis points. */
  hpA: number;
  hpB: number;
  /** Real time. */
  durationMs: number;
}

/** Side A's events and refs read as 'player', side B's as 'monster'. */
export interface Duel {
  a: PartyCombatState;
  b: PartyCombatState;
  match: DuelMatch;
  result: DuelResult | null;
}

export interface DuelStep {
  logEntries: string[];
  logKinds: CombatLineKind[];
  events: CombatEvent[];
}

export interface DuelHit {
  raw: number;
  type: DamageType;
  /** Blessed Arms. */
  holy?: number;
  crit?: boolean;
  /** Can't be intercepted. */
  isAoe?: boolean;
  /** Skips armor, resistance and level. */
  pierces?: boolean;
  /** Damage made from damage already dealt: no scaling, and it sets nothing off. */
  echo?: boolean;
  skill?: SkillDefinition;
}

// --- Setup and stepping ---

function duelView(team: readonly PartyCombatantInit[], side: CombatSide, rules: DuelRules, pace: CombatPace): PartyCombatState {
  const state = createPartyCombatState(team.map(member => ({
    ...member,
    maxHp: Math.max(1, Math.round(member.maxHp * rules.healthScale)),
    potions: undefined,
    rewards: undefined,
    mastery: undefined,
  })), [], { pace });
  for (const fighter of state.players) {
    const foeFields: Omit<Duelist, keyof PartyCombatant> & { duel: DuelFighter } = {
      duel: { side, stunGuardMs: 0 },
      id: fighter.username,
      name: fighter.username,
      levelSource: 'authored',
      damage: 0,
      damageType: fighter.playerDamageType,
      xp: 0,
      sunderMark: null,
      buffs: [],
      chaosActive: false,
      resistances: [],
      skills: [],
      enrageState: null,
    };
    Object.assign(fighter, foeFields);
  }
  const { players } = state;
  state.rallyMultiplier = computeRallyMultiplier(players, rules.buffCopyShare);
  state.nimbleDodge = Math.min(MAX_DODGE, computeNimbleDodge(players, rules.buffCopyShare));
  state.unnerveReduction = computeUnnerveReduction(players, rules.buffCopyShare);
  state.blessedArmsDamage = computeBlessedArmsDamage(players, rules.buffCopyShare);
  return state;
}

/** Two teams of players against each other. Side A gets the head start. See docs/architecture/combat.md → Duels. */
export function createDuel(
  teamA: readonly PartyCombatantInit[],
  teamB: readonly PartyCombatantInit[],
  rules: DuelRules = DEFAULT_DUEL_RULES,
  pace: CombatPace = COMBAT_PACE,
): Duel {
  const a = duelView(teamA, 'player', rules, pace);
  const b = duelView(teamB, 'monster', rules, pace);
  const match: DuelMatch = {
    rules,
    stunGuardMs: paceEngineMs(pace, rules.stunGuardSeconds),
    suddenAtMs: paceEngineMs(pace, rules.suddenDeathSeconds),
    suddenStepMs: paceEngineMs(pace, SUDDEN_DEATH_STEP_SECONDS),
    limitMs: paceEngineMs(pace, rules.timeLimitSeconds),
    suddenStacks: 0,
    nextEventId: 1,
    ended: null,
  };
  a.monsters = b.players as Duelist[];
  b.monsters = a.players as Duelist[];
  a.duel = { side: 'player', foeSide: 'monster', foe: b, match, openingDelayMs: 0 };
  b.duel = { side: 'monster', foeSide: 'player', foe: a, match, openingDelayMs: paceEngineMs(pace, rules.headStartSeconds) };
  return { a, b, match, result: null };
}

/** One step for both sides. A coin decides who goes first each time: always going first wins most even fights. */
export function stepDuel(duel: Duel, rng: () => number): DuelStep {
  const { a, b, match } = duel;
  const out: DuelStep = { logEntries: [], logKinds: [], events: [] };
  if (duel.result) return out;
  const shared = { log: out.logEntries, logKinds: out.logKinds, events: out.events, fresh: new Set<string>(), rng, kit: 1 };
  const steps: Step[] = [{ ...shared, state: a }, { ...shared, state: b }];
  for (const { state } of steps) {
    state.elapsedMs += COMBAT_STEP_MS;
    state.tickCount++;
  }
  if (a.tickCount === 1) emit(steps[0], 'battle_start');
  raiseSuddenDeath(steps[0], match);
  if (rng() < 0.5) steps.reverse();
  runDuelStep(steps);

  if (match.ended || a.elapsedMs >= match.limitMs) {
    duel.result = resultOf(duel);
    for (const [state, letter] of [[a, 'a'], [b, 'b']] as const) {
      state.finished = true;
      state.result = duel.result.winner === letter ? 'victory' : 'defeat';
    }
    emit(steps[0], 'battle_end');
  }
  return out;
}

function runDuelStep(steps: readonly Step[]): void {
  for (const step of steps) {
    for (const { duel } of step.state.players) if (duel) duel.stunGuardMs = Math.max(0, duel.stunGuardMs - COMBAT_STEP_MS);
    playerStatusPass(step, COMBAT_STEP_MS);
  }
  if (endDuelIfWiped(steps[0].state.duel!)) return;

  for (const step of steps) {
    resolveDueCounters(step);
    if (endDuelIfWiped(step.state.duel!)) return;
  }
  const seats = Math.max(...steps.map(s => s.state.players.length));
  for (let seat = 0; seat < seats; seat++) {
    for (const step of steps) {
      const fighter = step.state.players[seat];
      if (!fighter) continue;
      actPlayerSlot(step, fighter, COMBAT_STEP_MS);
      if (endDuelIfWiped(step.state.duel!)) return;
    }
  }
  for (const step of steps) {
    evaluateLevelTriggers(step);
    if (endDuelIfWiped(step.state.duel!)) return;
  }
}

function raiseSuddenDeath(step: Step, match: DuelMatch): void {
  const past = step.state.elapsedMs - match.suddenAtMs;
  if (past < 0) return;
  if (match.suddenStacks === 0) logLine(step, 'other', 'Sudden death! Every hit grows stronger.');
  match.suddenStacks = 1 + Math.floor(past / match.suddenStepMs);
}

export function endDuelIfWiped({ side, foeSide: other, foe, match }: DuelSide): boolean {
  if (match.ended) return true;
  const ownUp = foe.monsters.some(isAlive);
  const foesUp = foe.players.some(isAlive);
  if (ownUp && foesUp) return false;
  match.ended = ownUp ? side : foesUp ? other : 'draw';
  return true;
}

function resultOf({ a, b, match }: Duel): DuelResult {
  const [hpA, hpB] = [a, b].map(state => Math.round(partyHpFraction(state.players) * 10_000));
  const durationMs = paceRealMs(a.pace, a.elapsedMs);
  if (match.ended === 'draw') return { winner: null, reason: 'draw', hpA, hpB, durationMs };
  if (match.ended) return { winner: match.ended === 'player' ? 'a' : 'b', reason: 'wipe', hpA, hpB, durationMs };
  return { winner: hpA === hpB ? null : hpA > hpB ? 'a' : 'b', reason: 'time', hpA, hpB, durationMs };
}

// --- What the engine asks ---

export function foeSide(state: PartyCombatState): CombatSide {
  return state.duel?.foeSide ?? 'monster';
}

/** The same moment seen from the other side. */
export function foeStep(step: Step): Step {
  return { ...step, state: step.state.duel!.foe, kit: 1, lockedCast: false };
}

export function duelDamageFactor({ rules, suddenStacks }: DuelMatch, levelGap = 1): number {
  return rules.damageScale * (1 + suddenStacks * SUDDEN_DEATH_STEP) * (rules.levelGap ? levelGap : 1);
}

export function duelHealing(state: PartyCombatState, amount: number): number {
  return state.duel ? Math.floor(amount * state.duel.match.rules.healingScale) : amount;
}

/** Whether a duel takes this action from the fighter: the head start holds the first one back, and Chaos turns one on an ally. */
export function takesDuelTurn(step: Step, fighter: Duelist): boolean {
  const side = step.state.duel!;
  if (side.openingDelayMs > 0) {
    fighter.actionRemainingMs = side.openingDelayMs;
    side.openingDelayMs = 0;
    return true;
  }
  if (!fighter.chaosActive) return false;
  fighter.chaosActive = false;
  fighter.chaosName = undefined;
  fighter.attackCount++;
  if (fighter.attack) spendAttack(step, fighter, fighter.attack);
  else scheduleNextAction(fighter, 0);
  strikeInConfusion(step, fighter);
  return true;
}

function strikeInConfusion(step: Step, fighter: Duelist): void {
  const allies = step.state.players.filter(isAlive);
  const victim = allies[Math.floor(step.rng() * allies.length)];
  const type = fighter.attack?.damageType ?? fighter.playerDamageType;
  step.kit = fighter.kit;
  const { amount, crit } = rollDamage(step, fighter, undefined, { type });
  step.kit = 1;
  emit(step, 'attack', { src: playerRef(fighter), dst: playerRef(victim) });
  logLine(step, 'skill', `${fighter.username} attacks ${victim.username} in confusion!`);
  const raw = Math.max(1, Math.floor(amount * enemyDebuffFactor(fighter, step.state.duel!.foe)));
  land(step, step, fighter, victim, { raw, type, crit }, true);
}

/** The one way a fighter's damage reaches a fighter. Null when nobody was hit, so nothing rides along. */
export function hitDuelist(step: Step, attacker: Duelist, aimedAt: Duelist, hit: DuelHit): { target: Duelist; dealt: number } | null {
  const defence = foeStep(step);
  const target = hit.isAoe || hit.echo ? aimedAt : whoTakesHit(step, defence, attacker, aimedAt, hit);
  if (!target) return null;
  const weakened = hit.echo ? hit : weaken(hit, enemyDebuffFactor(attacker, defence.state));
  return land(step, defence, attacker, target, weakened, !!hit.echo) ? { target: target as Duelist, dealt: weakened.raw } : null;
}

function weaken(hit: DuelHit, factor: number): DuelHit {
  return factor === 1 ? hit : { ...hit, raw: Math.max(1, Math.floor(hit.raw * factor)), holy: hit.holy && Math.floor(hit.holy * factor) };
}

function whoTakesHit(step: Step, defence: Step, attacker: Duelist, aimedAt: Duelist, { skill }: DuelHit): PartyCombatant | null {
  const wasStunned = attacker.stunRemainingMs > 0;
  const attack: InFlightAttack = { attacker, target: aimedAt, lockedCast: !!step.lockedCast, redirected: false, skillName: skill?.name };
  tryReaction(defence, 'ally_targeted', defence.state.players.filter(p => p !== aimedAt), {
    trigger: 'ally_targeted', ally: aimedAt, enemy: aliveOrUndefined(attacker), attack,
  }, playerRef(aimedAt));
  if (!isAlive(attacker) || !isAlive(attack.target)) return null;
  if (!wasStunned && !step.lockedCast && attacker.stunRemainingMs > 0) return null;
  return attack.target;
}

/** `quiet` hits set off no reactions, stuns or on-hit passives. Returns whether it landed. */
function land(step: Step, defence: Step, attacker: Duelist, victim: PartyCombatant, hit: DuelHit, quiet: boolean): boolean {
  const { type, crit, isAoe } = hit;
  const src = playerRef(attacker);
  const dst = playerRef(victim);
  const skill = hit.skill?.name;
  if (rollDodge(defence.state, step.rng)) {
    emit(step, 'dodge', { src, dst, skill });
    logLine(step, 'damage', `${victim.username} dodges ${attacker.username}'s ${skill ?? 'attack'}!`);
    return false;
  }

  const direct = directDamage(defence, attacker, victim, hit);
  const holy = hit.holy ? mitigateHitOnPlayer(defence.state, victim, hit.holy, 'holy', attacker) : 0;
  const absorbed = Math.min(direct + holy, victim.damageShield);
  if (absorbed > 0) {
    victim.damageShield -= absorbed;
    emit(step, 'absorb', { src, dst, amount: absorbed, skill });
    logLine(step, 'damage', `${victim.username}'s shield absorbs ${absorbed} damage`);
  }
  const directLeft = Math.max(0, direct - absorbed);
  const damage = direct + holy - absorbed;
  const holyLeft = damage - directLeft;
  const overkill = damage - victim.currentHp;
  victim.currentHp = Math.max(0, victim.currentHp - damage);
  emit(step, 'damage', { src, dst, amount: directLeft, dmgType: type, crit: crit || undefined, skill });
  if (holyLeft > 0) emit(step, 'damage', { src, dst, amount: holyLeft, dmgType: 'holy', skill });
  logLine(step, 'damage', `${attacker.username} ${skill ? `uses ${skill} on` : 'hits'} ${victim.username} for ${directLeft} ${type}${holyLeft > 0 ? ` + ${holyLeft} holy` : ''} damage`);

  if (!quiet && !hit.pierces) applyHitPassives(step, attacker, victim as Duelist, hit.raw, !!isAoe);
  if (!quiet && type === 'physical') tryShieldBash(step, attacker, victim);
  if (victim.className === 'Knight' && damage > 0) triggerMartyr(defence.state, victim);
  if (!isAlive(victim)) handlePlayerDown(defence, victim, src);

  if (quiet) return true;
  if (!isAlive(victim)) {
    if (!isAoe && hasPassive(attacker, 'overflow')) overflowSplash(step, attacker, victim as Duelist, overkill, type);
  } else if (damage > 0) {
    tryReaction(defence, 'self_hit', [victim], {
      trigger: 'self_hit', ally: victim, enemy: aliveOrUndefined(attacker), hit: { amount: damage, damageType: type, attacker },
    }, dst);
  }
  return true;
}

function directDamage({ state }: Step, attacker: Duelist, victim: PartyCombatant, { raw, type, pierces, echo }: DuelHit): number {
  if (echo) return raw;
  if (pierces) return Math.max(1, Math.floor(raw * duelDamageFactor(state.duel!.match)));
  return mitigateHitOnPlayer(state, victim, raw, type, attacker);
}

function tryShieldBash(step: Step, attacker: Duelist, victim: PartyCombatant): void {
  const bash = getSkillWithPassive(victim, 'stun_on_phys_hit');
  if (!bash || !isAlive(attacker) || step.rng() >= getPassiveValue(victim, 'stun_on_phys_hit')) return;
  applyStunToPlayer(step, attacker, playerRef(victim));
}
