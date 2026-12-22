import { createHash } from 'node:crypto';
import { buildClientCombatSnapshot, cloneCombatState, createPartyCombatState, processCombatStep } from '../src/systems/CombatEngine';
import type { CombatSetup, PartyCombatantInit } from '../src/systems/CombatEngine';
import { ALL_CLASS_NAMES, calculateBaseDamage, calculateMaxHp } from '../src/systems/CharacterStats';
import type { ClassName, DamageType } from '../src/systems/CharacterStats';
import type { CombatPotion } from '../src/systems/ConsumableTypes';
import { AUTHORED_PACE, COMBAT_PACE } from '../src/systems/CombatPace';
import { MONSTER_SKILL_CATALOG } from '../src/systems/MonsterSkills';
import type { MonsterInstance, MonsterTier } from '../src/systems/MonsterTypes';
import { SEED_SKILLS, findAttackSkill } from '../src/systems/SkillTypes';
import type { SkillDefinition } from '../src/systems/SkillTypes';
import type { PartyGridPosition } from '../src/systems/SocialTypes';
import { createRng } from '../src/systems/combat/CombatRng';
import { makeMonster, makePlayer } from './combatTestUtils';
import { SEED_ENCOUNTERS } from '../src/systems/EncounterTypes';
import { openSimFight, prepareSim } from '../src/systems/FightSim';
import type { SimContent } from '../src/systems/FightSim';
import { SEED_ITEMS } from '../src/systems/ItemTypes';
import { SEED_MONSTERS } from '../src/systems/MonsterTypes';
import { SEED_SKILL_SLOT_SCHEDULES } from '../src/systems/SkillTypes';
import { SEED_ZONES } from '../src/systems/ZoneTypes';
import { firstSkills, newCharacter } from '../src/systems/SimSetup';
import { DEFAULT_DUEL_RULES, createDuel, stepDuel } from '../src/systems/combat/Duel';
import { randomClasses, seedTeam } from './duelTestUtils';

export const GOLDEN_FIGHTS = 400;
const GROUPS = 8;
const DAMAGE_TYPES: DamageType[] = ['physical', 'magical', 'holy'];
const TIERS: MonsterTier[] = ['trash', 'trash', 'trash', 'boss'];

type Rng = () => number;

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const SEATS: PartyGridPosition[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const POTIONS: CombatPotion[] = [
  { itemId: 'brew', name: 'Brew', uses: 2, effect: { kind: 'heal', amount: 60 } },
  { itemId: 'tonic', name: 'Tonic', uses: 1, effect: { kind: 'cure' } },
  { itemId: 'phoenix', name: 'Phoenix', uses: 1, effect: { kind: 'revive', hpPercent: 30 } },
];

function skillsFor(className: ClassName, rng: Rng): SkillDefinition[] {
  const own = Object.values(SEED_SKILLS).filter(s => s.className === className);
  const actives = shuffled(own.filter(s => s.type === 'active'), rng).slice(0, 3);
  const passives = shuffled(own.filter(s => s.type === 'passive'), rng).slice(0, 2);
  return shuffled([...actives, ...passives], rng);
}

function party(fight: number, rng: Rng): PartyCombatantInit[] {
  const seats = shuffled(SEATS, rng);
  const classes = shuffled(ALL_CLASS_NAMES, rng).slice(0, 1 + (fight % 5));
  return classes.map((className, i) => {
    const level = 5 + (fight % 40);
    const init = makePlayer(`${className}${i}`, seats[i], {
      className, level,
      hp: calculateMaxHp(level, className) * 4,
      baseDamage: calculateBaseDamage(level, className),
      skills: skillsFor(className, rng),
      isHenchman: rng() < 0.2,
      equipBonuses: rng() < 0.5 ? {
        bonusAttackMin: 1, bonusAttackMax: 6, damageReductionMin: 2, damageReductionMax: level, magicReductionMin: 1, magicReductionMax: level,
      } : undefined,
      setBonuses: rng() < 0.3 ? { damagePercent: 10, damageResistancePercent: 5, cooldownReduction: 1, stunResistPercent: 20, dotResistPercent: 10 } : undefined,
      mastery: rng() < 0.3 ? { foe0: 3 } : undefined,
    });
    if (rng() < 0.7) init.attack = findAttackSkill(className, SEED_SKILLS);
    if (rng() < 0.3) init.potions = POTIONS;
    return init;
  });
}

function pack(fight: number, rng: Rng): MonsterInstance[] {
  const ids = Object.keys(MONSTER_SKILL_CATALOG);
  const level = 5 + (fight % 40);
  return shuffled(SEATS, rng).slice(0, 1 + Math.floor(rng() * 5)).map((pos, i) => makeMonster(pos, {
    id: `foe${i}`, name: `Foe ${i}`,
    hp: 60 * level, damage: 3 + level * (1 + Math.floor(rng() * 3)),
    level: rng() < 0.8 ? level + Math.floor(rng() * 5) - 2 : undefined,
    damageType: DAMAGE_TYPES[Math.floor(rng() * 3)],
    attackInterval: 1 + rng(),
    tier: TIERS[Math.floor(rng() * TIERS.length)],
    passive: i > 0 && rng() < 0.1,
    resistances: rng() < 0.4 ? [{ damageType: 'physical', flatReduction: level, percentReduction: 10 }] : undefined,
    skills: [ids[(fight + i) % ids.length], ids[Math.floor(rng() * ids.length)]]
      .filter((id, n, all) => all.indexOf(id) === n)
      .map(skillId => ({ skillId, value: level, cooldown: 2 + Math.floor(rng() * 5) })),
    enrage: rng() < 0.2 ? { afterSeconds: 5, stepSeconds: 2, stepPercent: 0.2, maxStacks: 5 } : undefined,
  }));
}

function setupFor(fight: number): CombatSetup {
  return {
    pace: fight % 5 === 0 ? AUTHORED_PACE : COMBAT_PACE,
    ...(fight % 11 === 0 ? { monsterGrid: { cols: 4, rows: 3 } } : {}),
  };
}

export interface GoldenRun {
  digests: string[];
  skillsUsed: Set<string>;
  equipped: Set<string>;
  monsterSkillsUsed: Set<string>;
  results: Record<string, number>;
}

/** Everything each step returns, snapshots, and the state with its key names, so even an added undefined key shows. */
export function runGoldenFights(): GoldenRun {
  const hashes = Array.from({ length: GROUPS }, () => createHash('sha256'));
  const run: GoldenRun = { digests: [], skillsUsed: new Set(), equipped: new Set(), monsterSkillsUsed: new Set(), results: {} };
  for (let fight = 0; fight < GOLDEN_FIGHTS; fight++) {
    const build = createRng(fight * 7919 + 1);
    const rng = createRng(fight + 100_003);
    const hash = hashes[fight % GROUPS];
    let state = createPartyCombatState(party(fight, build), pack(fight, build), setupFor(fight));
    for (const p of state.players) for (const s of p.equippedSkills) if (s) run.equipped.add(s.id);
    while (!state.finished && state.elapsedMs < 120_000) {
      const step = processCombatStep(state, 100, rng);
      hash.update(JSON.stringify(step));
      for (const e of step.events) {
        if (e.skillId) (e.src?.side === 'monster' ? run.monsterSkillsUsed : run.skillsUsed).add(e.skillId);
      }
      if (state.tickCount % 50 !== 0) continue;
      hash.update(JSON.stringify(buildClientCombatSnapshot(state, fight, state.tickCount % 100 === 0)));
      state = cloneCombatState(state);
    }
    hash.update(JSON.stringify(state));
    for (const unit of [state, ...state.players, ...state.monsters]) hash.update(Object.keys(unit).join());
    hash.update(String(rng()));
    const outcome = state.result ?? 'unfinished';
    run.results[outcome] = (run.results[outcome] ?? 0) + 1;
  }
  run.digests = hashes.map(h => h.digest('hex').slice(0, 16));
  return run;
}

const digestOf = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

/** Every seed encounter 50 times, first as authored, then with a strength or weakness to each of the three oldest damage types. */
export function goldenEncounterDigests(): Record<string, string> {
  const resistances = [
    { damageType: 'physical' as const, flatReduction: 6, percentReduction: 10 },
    { damageType: 'magical' as const, flatReduction: 0, percentReduction: -30 },
    { damageType: 'holy' as const, flatReduction: 3, percentReduction: 25 },
  ];
  const content = (resisting: boolean): SimContent => ({
    monsters: resisting ? Object.fromEntries(Object.entries(SEED_MONSTERS).map(([id, def]) => [id, { ...def, resistances }])) : SEED_MONSTERS,
    items: SEED_ITEMS, sets: {}, zones: SEED_ZONES, encounters: SEED_ENCOUNTERS, henchmen: {},
    skills: { skills: SEED_SKILLS, slotSchedules: SEED_SKILL_SLOT_SCHEDULES },
  });
  const digests: Record<string, string> = {};
  for (const resisting of [false, true]) {
    const world = content(resisting);
    const characters = ALL_CLASS_NAMES.map((className, i) => {
      const member = newCharacter(className, 12, SEATS[i], className, world);
      return { ...member, equippedSkills: firstSkills(member, world) };
    });
    for (const encounterId of Object.keys(SEED_ENCOUNTERS)) {
      const fight = prepareSim({ characters, hires: [], place: { table: [{ encounterId, weight: 1 }] } }, world);
      if ('problem' in fight) throw new Error(fight.problem);
      const parts: unknown[] = [];
      for (let run = 0; run < 50; run++) {
        const { state, rng } = openSimFight(fight, 1, run);
        while (!state.finished && state.elapsedMs < 60_000) {
          const { events, logEntries } = processCombatStep(state, 100, rng);
          parts.push(events, logEntries);
        }
        parts.push(state.players.map(p => p.currentHp), state.monsters.map(m => m.currentHp), rng());
      }
      digests[`${encounterId}${resisting ? ' resisting' : ''}`] = digestOf(parts);
    }
  }
  return digests;
}

/** Duels between random teams of seed skills, every other one in gear. */
export function goldenDuelDigests(): string[] {
  const groups: unknown[][] = [[], [], [], []];
  for (let fight = 0; fight < 80; fight++) {
    const build = createRng(fight + 500);
    const level = 10 + fight % 50;
    const [a, b] = ['a', 'b'].map(tag => seedTeam(tag, randomClasses(build), level, build).map(member => (fight % 2 === 0 ? member : {
      ...member,
      equipBonuses: { bonusAttackMin: 1, bonusAttackMax: 6, damageReductionMin: 2, damageReductionMax: level, magicReductionMin: 1, magicReductionMax: level, dotResistPercent: 10 },
      setBonuses: { damagePercent: 10, damageResistancePercent: 5, stunResistPercent: 20 },
    })));
    const rng = createRng(fight + 900);
    const duel = createDuel(a, b, fight % 3 === 0 ? { ...DEFAULT_DUEL_RULES, levelGap: true } : DEFAULT_DUEL_RULES);
    const parts = groups[fight % groups.length];
    while (!duel.result) parts.push(stepDuel(duel, rng));
    parts.push(duel.result, [...duel.a.players, ...duel.b.players].map(p => p.currentHp), rng());
  }
  return groups.map(digestOf);
}
