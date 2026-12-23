import { emit, logLine } from '../CombatEngine.js';
import type { DotEffect, PartyCombatState, PartyCombatant, Step, TickResult } from '../CombatEngine.js';
import type { CombatScrollEffect, CombatScrollRefusal } from '../CombatScrolls.js';
import { withArticle } from '../ConsumableTypes.js';
import type { SkillDefinition } from '../SkillTypes.js';
import { isUsableActive } from './CombatPassives.js';
import { isAlive, playerRef } from './CombatTargeting.js';

export interface CombatScrollUse {
  username: string;
  scrollName: string;
  effect: CombatScrollEffect;
  /** Grid position of the player or hire it is used on. */
  targetPos: number;
  /** `reset_skill` only. A hire's skills aren't shown to players, so theirs may be left out: the longest charge is picked. */
  skillId?: string;
}

export type CombatScrollOutcome = { ok: true; tick: TickResult } | { ok: false; reason: CombatScrollRefusal };

/** Use a scroll between two steps. Refused, `state` is untouched. Draws no random numbers. */
export function useCombatScroll(state: PartyCombatState, use: CombatScrollUse): CombatScrollOutcome {
  const refuse = (reason: CombatScrollRefusal): CombatScrollOutcome => ({ ok: false, reason });
  if (state.finished) return refuse('over');
  if (state.duel) return refuse('easy_fight');
  if (state.tickCount === 0) return refuse('not_started');
  const user = state.players.find(p => !p.isHenchman && p.username === use.username);
  if (!user) return refuse('not_in_fight');
  if (user.scrollUsed) return refuse('used');
  if (!isAlive(user)) return refuse('fallen');
  if (user.stunRemainingMs > 0) return refuse('stunned');
  const target = state.players.find(p => p.gridPosition === use.targetPos);
  if (!target || !isAlive(target)) return refuse('target_gone');

  const step: Step = { state, log: [], logKinds: [], events: [], fresh: new Set(), rng: Math.random, kit: 1 };
  const refs = { src: playerRef(user), dst: playerRef(target) };
  const reads = `${user.username} reads ${withArticle(use.scrollName)}`;
  if (use.effect.kind === 'reset_skill') {
    if (!use.skillId && !target.isHenchman) return refuse('pick_skill');
    const skill = chargingSkill(target, use.skillId);
    if (!skill) return refuse('not_charging');
    target.skillCooldowns[skill.id] = 0;
    emit(step, 'skill_ready', { ...refs, skill: skill.name, skillId: skill.id });
    logLine(step, 'skill', `${reads}: ${target.username}'s ${skill.name} is ready!`);
  } else {
    const dot = strongestDot(target.dots);
    if (!dot) return refuse('no_dot');
    target.dots = target.dots.filter(d => d.name !== dot.name);
    const name = dot.label ?? dot.name;
    emit(step, 'cleanse', { ...refs, skill: use.scrollName, name });
    logLine(step, 'heal', `${reads}: ${target.username} is free of ${name}.`);
  }
  user.scrollUsed = true;
  return { ok: true, tick: { logEntries: step.log, logKinds: step.logKinds, events: step.events, finished: false, result: null } };
}

/** The skill asked for if it is charging, else the one with the longest charge left. */
function chargingSkill(target: PartyCombatant, skillId: string | undefined): SkillDefinition | null {
  let longest: SkillDefinition | null = null;
  for (const skill of target.equippedSkills) {
    if (!isUsableActive(skill) || (skillId && skill.id !== skillId)) continue;
    const left = target.skillCooldowns[skill.id] ?? 0;
    if (left > 0 && (!longest || left > target.skillCooldowns[longest.id])) longest = skill;
  }
  return longest;
}

/** Stacks share a name and one badge on the unit's card, so they count, and end, together. The most damage still to come wins. */
function strongestDot(dots: readonly DotEffect[]): DotEffect | null {
  const left = new Map<string, number>();
  for (const dot of dots) left.set(dot.name, (left.get(dot.name) ?? 0) + dot.damagePerTick * dot.ticksRemaining);
  let strongest: DotEffect | null = null;
  for (const dot of dots) {
    if (!strongest || left.get(dot.name)! > left.get(strongest.name)!) strongest = dot;
  }
  return strongest;
}
