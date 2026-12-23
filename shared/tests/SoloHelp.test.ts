import { describe, expect, it } from 'vitest';
import type { ClassName } from '../src/systems/CharacterStats';
import { cloneCombatState } from '../src/systems/CombatEngine';
import { levelGapMultiplier } from '../src/systems/CombatScaling';
import { createDuel } from '../src/systems/combat/Duel';
import { createSimBatch, openSimFight, prepareSim, stepSimFight } from '../src/systems/FightSim';
import type { SimContent, SimFight, SimPlace } from '../src/systems/FightSim';
import { COMBAT_PACE } from '../src/systems/CombatPace';
import { runForecast } from '../src/systems/Forecast';
import { activeSoloHelp, changeGameRules, gameRulesIssues } from '../src/systems/GameRules';
import type { GameRules } from '../src/systems/GameRules';
import type { MonsterTier } from '../src/systems/MonsterTypes';
import { suggestMonsterStats } from '../src/systems/MonsterTemplates';
import { newCharacter } from '../src/systems/SimSetup';
import { SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES } from '../src/systems/SkillTypes';
import { MAX_SOLO_HELP_PERCENT, helpedGap, soloHelpPercent, soloHelpProblems } from '../src/systems/SoloHelp';

const HALF: GameRules = { soloHelp: { archerPercent: 50 } };
const TABLE = [{ encounterId: 'pack', weight: 1 }];

interface Case {
  party?: ClassName[];
  level?: number;
  above?: number;
  count?: number;
  tier?: MonsterTier;
  levelled?: boolean;
  hire?: boolean;
  place?: SimPlace;
}

function fightOf(rules: GameRules | undefined, { party = ['Archer'], level = 20, above = 4, count = 2, tier = 'trash', levelled = true, hire = false, place = {} }: Case = {}): SimFight {
  const content: SimContent = {
    monsters: { wolf: { id: 'wolf', name: 'Wolf', damageType: 'physical', tier, ...suggestMonsterStats(level + above, tier), ...(levelled ? { level: level + above } : {}) } },
    items: {
      bow: { id: 'bow', name: 'Bow', rarity: 'common', equipSlot: 'mainhand', bonusAttackMin: 3, bonusAttackMax: 10 },
      coat: { id: 'coat', name: 'Coat', rarity: 'common', equipSlot: 'chest', damageReductionMin: 1, damageReductionMax: 8 },
    },
    sets: {}, zones: {}, skills: { skills: SEED_SKILLS, slotSchedules: SEED_SKILL_SLOT_SCHEDULES },
    encounters: { pack: { id: 'pack', name: 'Pack', type: 'random', monsterPool: [{ monsterId: 'wolf', min: count, max: count }] } },
    henchmen: { guard: { id: 'guard', name: 'Guard', className: 'Knight', level, maxHp: 80, baseDamage: 6, skillIds: [], emoji: '' } },
    gameRules: rules,
  };
  const seats = [5, 2, 8, 4, 1] as const;
  const characters = party.map((className, i) => ({ ...newCharacter(className, level, seats[i], `${className}${i}`, content), equipment: { mainhand: 'bow', chest: 'coat' } }));
  const fight = prepareSim({ characters, hires: hire ? [{ henchmanId: 'guard', gridPosition: 4 }] : [], place: { table: TABLE, ...place } }, content);
  if ('problem' in fight) throw new Error(fight.problem);
  return fight;
}

/** Everything ten fights did, step by step. */
function played(fight: SimFight): string {
  const log: unknown[] = [];
  for (let run = 0; run < 10; run++) {
    const open = openSimFight(fight, 1, run);
    while (!open.state.finished && open.state.elapsedMs < 120_000) log.push(stepSimFight(open).events);
  }
  return JSON.stringify(log);
}

const helps = (rules: GameRules, fight: Case) => played(fightOf(rules, fight)) !== played(fightOf(undefined, fight));

function winPct(fight: SimFight, runs: number): number {
  const batch = createSimBatch(fight, runs, 1);
  while (!batch.done) batch.advance(10_000);
  return batch.report().winPct;
}

describe('helpedGap', () => {
  it('is whole to 5 levels above, then fades out by 10', () => {
    expect([1, 5, 6, 9, 10, 15].map(above => helpedGap(1.4, 50, above))).toEqual([1.2, 1.2, 1.24, 1.36, 1.4, 1.4].map(gap => expect.closeTo(gap, 9)));
    expect(helpedGap(0.6, 25, 3)).toBeCloseTo(0.7, 9);
  });

  it('changes nothing at or below the fighter\'s level', () => {
    expect([helpedGap(0.8, 75, -4), helpedGap(1, 75, 0)]).toEqual([0.8, 1]);
  });

  it('never makes a higher monster easier, nor a higher one weaker than an even one', () => {
    for (const level of [1, 10, 50, 100, 200]) {
      for (let percent = 0; percent <= MAX_SOLO_HELP_PERCENT; percent += 5) {
        let [taken, dealt] = [1, 1];
        for (let above = 0; above <= 12; above++) {
          const [nextTaken, nextDealt] = [helpedGap(levelGapMultiplier(level + above, level), percent, above), helpedGap(levelGapMultiplier(level, level + above), percent, above)];
          expect(nextTaken).toBeGreaterThanOrEqual(taken - 1e-12);
          expect(nextDealt).toBeLessThanOrEqual(dealt + 1e-12);
          [taken, dealt] = [nextTaken, nextDealt];
        }
      }
    }
  });
});

describe('the rule', () => {
  it('needs whole percents in bounds, one of them above 0', () => {
    expect(soloHelpProblems({ archerPercent: 10 })).toEqual([]);
    expect(soloHelpProblems({ archerPercent: MAX_SOLO_HELP_PERCENT, knightPercent: 0 })).toEqual([]);
    expect(soloHelpProblems({ archerPercent: 0 })).toEqual(['set at least one class above 0.']);
    for (const wrong of [{}, null, [], 5, { archerPercent: 76 }, { archerPercent: -1 }, { archerPercent: 1.5 }, { archerPercent: '10' }, { archerPercent: 10, wizardPercent: 5 }]) {
      expect(soloHelpProblems(wrong), JSON.stringify(wrong)).not.toEqual([]);
    }
    expect(gameRulesIssues({ soloHelp: {} })).toEqual([{ section: 'soloHelp', message: 'Solo help: set at least one class above 0.' }]);
  });

  it('is off while unset, null or broken', () => {
    expect([undefined, {}, { soloHelp: null }, { soloHelp: { magePercent: 90 } }].map(activeSoloHelp)).toEqual([null, null, null, null]);
    expect(soloHelpPercent(activeSoloHelp(HALF), 'Archer')).toBe(50);
    expect(soloHelpPercent(HALF.soloHelp, 'Mage')).toBe(0);
    expect(soloHelpPercent(HALF.soloHelp, undefined)).toBe(0);
  });

  it('is changed one class at a time', () => {
    expect(changeGameRules(HALF, { soloHelp: { magePercent: 25 } })).toEqual({ changed: { soloHelp: { archerPercent: 50, magePercent: 25 } } });
    expect(changeGameRules(HALF, { soloHelp: { archerPercent: null } })).toHaveProperty('error');
    expect(changeGameRules(HALF, { soloHelp: null })).toEqual({ changed: { soloHelp: null } });
  });
});

describe('a fight', () => {
  it('is easier for a lone fighter of a helped class against higher monsters', () => {
    expect(helps(HALF, {})).toBe(true);
    const { state } = openSimFight(fightOf(HALF), 1);
    expect(state.soloHelpPercent).toBe(50);
    expect(cloneCombatState(state).soloHelpPercent).toBe(50);
  });

  it.each<[string, Case]>([
    ['two players', { party: ['Archer', 'Archer'] }],
    ['a player and a hire', { hire: true }],
    ['a class with no help', { party: ['Mage'] }],
    ['a monster of the same level', { above: 0 }],
    ['a monster below', { above: -3 }],
    ['a monster 10 levels above', { above: 10 }],
    ['a monster with no level set', { levelled: false }],
    ['a dungeon', { place: { dungeon: true } }],
  ])('is the same to the last step for %s', (_name, fight) => {
    const plain = ({ state }: ReturnType<typeof openSimFight>) => ({ ...state, soloHelpPercent: undefined });
    const [on, off] = [openSimFight(fightOf(HALF, fight), 1), openSimFight(fightOf(undefined, fight), 1)];
    expect(plain(on)).toEqual(plain(off));
    while (!off.state.finished && off.state.elapsedMs < 120_000) expect(stepSimFight(on)).toEqual(stepSimFight(off));
    expect(plain(on)).toEqual(plain(off));
  });

  it.each<MonsterTier>(['boss', 'raid'])('against a %s is never helped', (tier) => {
    const fight: Case = { tier, count: 1 };
    const events = (rules: GameRules | undefined) => {
      const open = openSimFight(fightOf(rules, fight), 1);
      const seen: unknown[] = [];
      while (!open.state.finished && open.state.elapsedMs < 60_000) seen.push(stepSimFight(open).events);
      return seen;
    };
    expect(events(HALF)).toEqual(events(undefined));
  });

  it('against another player is never helped', () => {
    const [player] = fightOf(HALF).players;
    const duel = createDuel([player], [{ ...player, username: 'Foe', level: 30 }]);
    expect([duel.a, duel.b].some(side => 'soloHelpPercent' in side)).toBe(false);
  });

  it('keeps no trace of a rule that does not apply', () => {
    for (const fight of [fightOf(undefined), fightOf({ soloHelp: null }), fightOf(HALF, { party: ['Mage'] }), fightOf(HALF, { hire: true }), fightOf(HALF, { place: { dungeon: true } })]) {
      expect(openSimFight(fight, 1).state).not.toHaveProperty('soloHelpPercent');
    }
  });
});

describe('win rates', () => {
  it('rise for a lone Archer, and a Knight beside them still does better', () => {
    const rules: GameRules = { soloHelp: { archerPercent: 10 } };
    const [off, on, duo] = [winPct(fightOf(undefined), 100), winPct(fightOf(rules), 100), winPct(fightOf(rules, { party: ['Knight', 'Archer'] }), 100)];
    expect(on).toBeGreaterThan(off);
    expect(duo).toBeGreaterThanOrEqual(on);
  });

  it('are the same in a room forecast as in the simulator', () => {
    const forecast = (rules: GameRules | undefined) => {
      const { players, content } = fightOf(rules);
      return runForecast({ kind: 'room', players, table: TABLE, monsters: content.monsters, encounters: content.encounters, pace: COMBAT_PACE, soloHelp: activeSoloHelp(rules) }, { key: 'solo' }).winPct;
    };
    const near = (rules: GameRules | undefined) => expect(Math.abs(forecast(rules) - winPct(fightOf(rules), 300))).toBeLessThan(12);
    near(undefined);
    near(HALF);
    expect(forecast(HALF)).toBeGreaterThan(forecast(undefined) + 20);
  });
});
