import { createRng } from '../src/systems/combat/CombatRng';
import { DEFAULT_DUEL_RULES, createDuel, stepDuel } from '../src/systems/combat/Duel';
import type { Duel, DuelResult, DuelRules, Duelist } from '../src/systems/combat/Duel';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import type { CombatEvent } from '../src/systems/CombatEvents';
import { AUTHORED_PACE } from '../src/systems/CombatPace';
import { ALL_CLASS_NAMES, calculateBaseDamage, calculateMaxHp } from '../src/systems/CharacterStats';
import type { ClassName } from '../src/systems/CharacterStats';
import { SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES, findAttackSkill } from '../src/systems/SkillTypes';
import type { SkillDefinition } from '../src/systems/SkillTypes';
import type { PartyGridPosition } from '../src/systems/SocialTypes';
import { makePlayer } from './combatTestUtils';

export type Side = 'a' | 'b';
export const SIDES: Side[] = ['a', 'b'];
export const otherSide = (side: Side): Side => (side === 'a' ? 'b' : 'a');

/** Numbers as written: no health scaling, no head start, no sudden death. */
export const PLAIN: DuelRules = {
  ...DEFAULT_DUEL_RULES, healthScale: 1, healingScale: 1, headStartSeconds: 0, stunGuardSeconds: 2, suddenDeathSeconds: 300, timeLimitSeconds: 600,
};

export interface DuelLog {
  events: CombatEvent[];
  log: string[];
}

/** `own` on the side named and `foes` on the other, at authored pace. */
export function duelFrom(side: Side, own: PartyCombatantInit[], foes: PartyCombatantInit[], rules: Partial<DuelRules> = {}): Duel {
  return createDuel(...(side === 'a' ? [own, foes] : [foes, own]) as [PartyCombatantInit[], PartyCombatantInit[]], { ...PLAIN, ...rules }, AUTHORED_PACE);
}

export function fighterOf(duel: Duel, username: string): Duelist {
  return [...duel.a.players, ...duel.b.players].find(p => p.username === username) as Duelist;
}

/** Steps until `stop` holds, the duel ends or `maxMs` of engine time passes. */
export function runDuel(duel: Duel, rng: () => number, stop: () => boolean = () => false, maxMs = 60_000): DuelLog {
  const out: DuelLog = { events: [], log: [] };
  const until = duel.a.elapsedMs + maxMs;
  while (!duel.result && !stop() && duel.a.elapsedMs < until) {
    const step = stepDuel(duel, rng);
    out.events.push(...step.events);
    out.log.push(...step.logEntries);
  }
  return out;
}

const SPOTS: Record<ClassName, PartyGridPosition[]> = {
  Knight: [5, 2, 8, 4, 1], Archer: [1, 4, 7, 0, 3], Priest: [3, 0, 6, 1, 4], Mage: [0, 3, 6, 4, 7], Bard: [6, 1, 7, 3, 0],
};

/** A team on random loadouts of the seed skills it could have at its level, with the class's attack. */
export function seedTeam(tag: string, classes: readonly ClassName[], level: number, rng: () => number): PartyCombatantInit[] {
  const taken = new Set<PartyGridPosition>();
  return classes.map((className, i) => {
    const spot = SPOTS[className].find(p => !taken.has(p)) ?? ([0, 1, 2, 3, 4, 5, 6, 7, 8] as PartyGridPosition[]).find(p => !taken.has(p))!;
    taken.add(spot);
    const skills: SkillDefinition[] = [];
    for (const slot of SEED_SKILL_SLOT_SCHEDULES[className]) {
      const open = Object.values(SEED_SKILLS).filter(s => s.className === className && s.type === slot.type && !skills.includes(s) && (s.unlockLevel ?? Infinity) <= level);
      if (level >= slot.unlocksAtLevel && open.length > 0) skills.push(open[Math.floor(rng() * open.length)]);
    }
    return {
      ...makePlayer(`${tag}${i}`, spot, {
        className, level, hp: calculateMaxHp(level, className), baseDamage: calculateBaseDamage(level, className),
        skills,
      }),
      attack: findAttackSkill(className, SEED_SKILLS),
    };
  });
}

export function randomClasses(rng: () => number, count = 5): ClassName[] {
  return Array.from({ length: count }, () => ALL_CLASS_NAMES[Math.floor(rng() * ALL_CLASS_NAMES.length)]);
}

/** Fights to the end at the game's pace and rules. */
export function duelResult(a: PartyCombatantInit[], b: PartyCombatantInit[], seed: number, rules: Partial<DuelRules> = {}): DuelResult {
  const duel = createDuel(a, b, { ...DEFAULT_DUEL_RULES, ...rules });
  const rng = createRng(seed);
  while (!duel.result) stepDuel(duel, rng);
  return duel.result;
}
