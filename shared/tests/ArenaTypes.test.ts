import { describe, expect, it } from 'vitest';
import { ARENA_START_RATING, arenaCountProblem, arenaProblems, arenaRewardAt, pairTeams, ratingChange, resolveArenaRules, seedBracket } from '../src/systems/ArenaTypes';
import type { PairableTeam } from '../src/systems/ArenaTypes';
import { awayArenaText, createAwayLedger, recordAwayArena } from '../src/systems/AwayTypes';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import { ALL_CLASS_NAMES } from '../src/systems/CharacterStats';
import type { ClassName } from '../src/systems/CharacterStats';
import { DEFAULT_DUEL_RULES } from '../src/systems/combat/Duel';
import { createRng } from '../src/systems/combat/CombatRng';
import { duelResult, seedTeam } from './duelTestUtils';

const CUP = { id: 'cup', name: 'Cup', schedule: { kind: 'weekly', days: [6], time: '12:00', durationMinutes: 60 }, maxTeams: 8, roundMinutes: 10 };
const arena = (changes: object = {}): object => ({ id: 'pit', name: 'Pit', description: 'Fight.', teamSize: 3, roundMinutes: 60, ...changes });
const cup = (changes: object): object => arena({ tournaments: [{ ...CUP, ...changes }] });

describe('arenaProblems', () => {
  it('accepts a sound one', () => {
    expect(arenaProblems(arena())).toEqual([]);
    expect(arenaProblems(arena({
      icon: '🏟️', maxSameClass: 1, minLevel: 5, maxLevel: 5, rules: { healthScale: 3 }, closed: true,
      tournaments: [{ ...CUP, rewards: [{ toPlace: 1, cosmeticIds: ['a'] }, { toPlace: 4, cosmeticIds: ['b'] }] }],
    }))).toEqual([]);
  });

  it.each([
    ['nothing', null, 'object'],
    ['an unknown field', arena({ gold: 5 }), 'gold'],
    ['markup in its name', arena({ name: '<b>Pit</b>' }), 'name'],
    ['a reserved id', arena({ id: 'constructor' }), 'id'],
    ['a team of one', arena({ teamSize: 1 }), 'teamSize'],
    ['a team of six', arena({ teamSize: 6 }), 'teamSize'],
    ['rounds too close', arena({ roundMinutes: 29 }), 'roundMinutes'],
    ['levels the wrong way round', arena({ minLevel: 9, maxLevel: 8 }), 'minLevel'],
    ['an unknown rule', arena({ rules: { goldScale: 2 } }), 'goldScale'],
    ['a head start', arena({ rules: { headStartSeconds: 2 } }), 'headStartSeconds'],
    ['a rule out of range', arena({ rules: { healthScale: -1 } }), 'rules'],
    ['a flag that is a word', arena({ closed: 'yes' }), 'closed'],
    ['an odd bracket', cup({ maxTeams: 6 }), 'maxTeams'],
    ['a schedule without days', cup({ schedule: { ...CUP.schedule, days: [] } }), 'tournament 1'],
    ['prizes out of order', cup({ rewards: [{ toPlace: 2, cosmeticIds: ['a'] }, { toPlace: 1, cosmeticIds: ['a'] }] }), 'higher'],
    ['a prize for third place', cup({ rewards: [{ toPlace: 3, cosmeticIds: ['a'] }] }), 'toPlace'],
    ['two tournaments with one id', arena({ tournaments: [CUP, CUP] }), 'same id'],
  ])('refuses %s', (_what, value, words) => {
    expect(arenaProblems(value).join(' ')).toContain(words);
  });

  it('allows ten', () => {
    expect(arenaCountProblem(10)).toBeNull();
    expect(arenaCountProblem(11)).toContain('10');
  });
});

describe('the rules of a match', () => {
  it('are the guild war\'s defaults without a head start', () => {
    expect(resolveArenaRules(undefined)).toEqual({ ...DEFAULT_DUEL_RULES, headStartSeconds: 0 });
    expect(resolveArenaRules({ suddenDeathSeconds: 42 }).suddenDeathSeconds).toBe(42);
  });
});

describe('ratings', () => {
  it('move by up to 32, more for an upset, and by nothing for an even draw', () => {
    expect(ratingChange(1000, 1000, 1)).toBe(16);
    expect(ratingChange(1000, 1000, 0)).toBe(-16);
    expect(Object.is(ratingChange(1000, 1000, 0.5), 0)).toBe(true);
    expect(ratingChange(1000, 1400, 1)).toBe(29);
    expect(ratingChange(1400, 1000, 1)).toBe(3);
  });
});

const team = (id: string, rating = ARENA_START_RATING, changes: Partial<PairableTeam> = {}): PairableTeam =>
  ({ id, rating, members: [`${id}1`, `${id}2`], recentOpponents: [], satOutAt: 0, ...changes });
const met = (pairs: [string, string][]): string[] => pairs.map(pair => [...pair].sort().join('-')).sort();

describe('pairTeams', () => {
  it('puts neighbours in rating together', () => {
    expect(met(pairTeams([team('a', 1300), team('b', 900), team('c', 1250), team('d', 950)]))).toEqual(['a-c', 'b-d']);
    expect(pairTeams([])).toEqual([]);
    expect(pairTeams([team('a')])).toEqual([]);
  });

  it('avoids recent opponents, and lets them meet when there is nobody else', () => {
    const teams = [team('a', 1300, { recentOpponents: ['b'] }), team('b', 1290, { recentOpponents: ['a'] }), team('c', 1000), team('d', 990)];
    expect(met(pairTeams(teams))).toEqual(['a-c', 'b-d']);
    expect(met(pairTeams(teams.slice(0, 2)))).toEqual(['a-b']);
  });

  it('never matches two teams that share a player', () => {
    const shared = (id: string): PairableTeam => team(id, 1000, { members: ['same', id] });
    expect(pairTeams([shared('a'), shared('b')])).toEqual([]);
    expect(pairTeams([shared('a'), shared('b'), team('c'), team('d')])).toHaveLength(2);
  });

  it('leaves out the team that has gone longest without sitting out', () => {
    const teams = ['a', 'b', 'c', 'd', 'e'].map((id, i) => team(id, 1000, { satOutAt: i }));
    const sat: string[] = [];
    for (let round = 0; round < 10; round++) {
      const paired = new Set(pairTeams(teams).flat());
      const [out, ...more] = teams.filter(({ id }) => !paired.has(id));
      expect(more).toEqual([]);
      sat.push(out.id);
      out.satOutAt = 10 + round;
    }
    expect(sat).toEqual(['a', 'b', 'c', 'd', 'e', 'a', 'b', 'c', 'd', 'e']);
  });

  it('gives every team a match in a thousand random fields', () => {
    const rng = createRng(5);
    for (let field = 0; field < 1000; field++) {
      const count = 2 + Math.floor(rng() * 19);
      const ids = Array.from({ length: count }, (_, i) => `t${i}`);
      const teams = ids.map(id => team(id, 800 + Math.floor(rng() * 400), { recentOpponents: ids.filter(other => other !== id && rng() < 0.2).slice(0, 5) }));
      const paired = pairTeams(teams).flat();
      expect(new Set(paired).size).toBe(paired.length);
      expect(paired).toHaveLength(count - (count % 2));
    }
  });
});

describe('a bracket', () => {
  const seeds = (count: number): string[] => Array.from({ length: count }, (_, i) => String(i + 1));

  it('keeps the best apart until the end', () => {
    expect(seedBracket(seeds(4))).toEqual([['1', '4'], ['2', '3']]);
    expect(seedBracket(seeds(8))).toEqual([['1', '8'], ['4', '5'], ['2', '7'], ['3', '6']]);
  });

  it('lets the best through where there are too few', () => {
    expect(seedBracket(seeds(5))).toEqual([['1', null], ['4', '5'], ['2', null], ['3', null]]);
  });

  it.each([4, 5, 7, 16, 23, 32])('has every one of %i teams once', (count) => {
    const all = seedBracket(seeds(count)).flat().filter(id => id !== null);
    expect(new Set(all).size).toBe(count);
    expect(all).toHaveLength(count);
  });

  it('gives a place the first prize that reaches it', () => {
    const rewards = [{ toPlace: 1 as const, cosmeticIds: ['gold'] }, { toPlace: 4 as const, cosmeticIds: ['silver'] }];
    expect([1, 2, 3, 5].map(place => arenaRewardAt(rewards, place)?.cosmeticIds[0])).toEqual(['gold', 'silver', 'silver', undefined]);
  });
});

describe('what a player hears after being away', () => {
  it('adds up the matches and the rating', () => {
    const won = recordAwayArena(createAwayLedger('l', 0, { level: 1, xpFrac: 0 }), { wins: 1, losses: 0, draws: 0, change: 16 });
    const ledger = recordAwayArena(won, { wins: 0, losses: 2, draws: 0, change: -20 });
    expect(ledger.arena).toMatchObject({ wins: 1, losses: 2, draws: 0, change: -4 });
    expect(awayArenaText(ledger.arena!)).toBe('Arena: 1 win, 2 losses, \u22124');
  });
});

const FIGHTS = 2000;
const LONG = 180_000;
const MIXES: ClassName[][] = [
  ['Knight', 'Priest', 'Mage'], ['Knight', 'Archer', 'Bard'], ['Priest', 'Archer', 'Archer'], ['Mage', 'Mage', 'Bard'], ['Knight', 'Knight', 'Priest', 'Bard'], [...ALL_CLASS_NAMES],
];

/** The first side's share of the wins, a tie counting half. */
function shareOf(classes: readonly ClassName[]): number {
  const rules = resolveArenaRules(undefined);
  const side = (tag: string, seed: number): PartyCombatantInit[] => seedTeam(tag, classes, 30, createRng(seed));
  let wins = 0;
  for (let seed = 0; seed < FIGHTS; seed++) {
    const { winner } = duelResult(side('a', seed), side('b', seed), seed * 7 + 1, rules);
    wins += winner === 'a' ? 1 : winner === null ? 0.5 : 0;
  }
  return wins / FIGHTS;
}

describe('fairness under arena rules', () => {
  it.each([...ALL_CLASS_NAMES.map(name => [name, name, name]), ...MIXES].map(classes => [classes.join(', '), classes] as const))(
    'favours neither side in 2,000 fights between equal teams: %s', (_label, classes) => {
      const share = shareOf(classes);
      expect(share).toBeGreaterThan(0.47);
      expect(share).toBeLessThan(0.53);
    }, LONG);
});
