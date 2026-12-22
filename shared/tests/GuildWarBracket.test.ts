import { describe, expect, it } from 'vitest';
import { createBracket, createRoomBattle } from '../src/systems/GuildWarBracket';
import type { RoomBattleSetup, WarTeam } from '../src/systems/GuildWarBracket';
import { DEFAULT_DUEL_RULES } from '../src/systems/combat/Duel';
import { createRng } from '../src/systems/combat/CombatRng';
import { makePlayer } from './combatTestUtils';

const field = (n: number, levels: (i: number) => number = i => i + 1) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, levels: levels(i) }));

function playBracket(n: number, seed = 1, levels?: (i: number) => number) {
  const rng = createRng(seed);
  const bracket = createBracket(field(n, levels), rng);
  const played: { round: number; a: string; b: string; winner: string }[] = [];
  while (bracket.current) {
    const { round, a, b } = bracket.current;
    const winner = rng() < 0.5 ? a : b;
    played.push({ round, a, b, winner });
    bracket.settle(winner);
  }
  return { played, winner: bracket.winner };
}

describe('the attackers\' bracket', () => {
  it.each(Array.from({ length: 33 }, (_, i) => i + 1))('knocks out all but one of %i guilds', n => {
    const { played, winner } = playBracket(n);
    expect(played).toHaveLength(n - 1);
    const out = played.map(m => (m.winner === m.a ? m.b : m.a));
    expect(new Set(out).size).toBe(n - 1);
    expect(out).not.toContain(winner);
    const firstRound = played.filter(m => m.round === 1).flatMap(m => [m.a, m.b]);
    const byes = field(n).map(g => g.id).filter(id => !firstRound.includes(id));
    if (n > 1) expect(byes).toEqual(field(byes.length).map(g => g.id));
    expect((firstRound.length / 2 + byes.length) & (firstRound.length / 2 + byes.length - 1)).toBe(0);
  });

  it('pairs the weakest with the weakest', () => {
    const bracket = createBracket([{ id: 'strong', levels: 90 }, { id: 'weak', levels: 5 }, { id: 'mid', levels: 40 }, { id: 'low', levels: 10 }], createRng(1));
    expect(bracket.current).toEqual({ round: 1, a: 'weak', b: 'low' });
    bracket.settle('low');
    expect(bracket.current).toEqual({ round: 1, a: 'mid', b: 'strong' });
    bracket.settle('mid');
    expect(bracket.current).toEqual({ round: 2, a: 'low', b: 'mid' });
    expect(() => bracket.settle('strong')).toThrow();
  });

  it('orders equal levels by the dice', () => {
    const firsts = new Set(Array.from({ length: 30 }, (_, seed) => createBracket(field(4, () => 10), createRng(seed)).current!.a));
    expect(firsts.size).toBe(4);
  });

  it('has no winner without entrants', () => {
    expect(createBracket([], createRng(1))).toMatchObject({ current: null, winner: null });
  });
});

const team = (guildId: string, baseDamage: number, level = 10): WarTeam => ({
  guildId, fighters: [makePlayer(`${guildId}-1`, 5, { hp: 100, baseDamage, level })],
});

function fight(setup: Omit<RoomBattleSetup, 'seed'>, stepsAtOnce = 1000, seed = 'secret') {
  const battle = createRoomBattle({ seed, ...setup });
  while (!battle.done) battle.advance(stepsAtOnce);
  return battle;
}

const IDLE = { ...DEFAULT_DUEL_RULES, healthScale: 50, damageScale: 0.1, suddenDeathSeconds: 600, timeLimitSeconds: 11 };

describe('a room\'s battle', () => {
  it('goes to whoever is alone', () => {
    expect(fight({ attackers: [] })).toMatchObject({ winner: null, matches: [] });
    expect(fight({ attackers: [team('a', 10)] })).toMatchObject({ winner: 'a', matches: [] });
    expect(fight({ attackers: [], holder: team('h', 10) })).toMatchObject({ winner: 'h', matches: [] });
    expect(fight({ attackers: [team('a', 10)], holder: { guildId: 'h', fighters: [] } })).toMatchObject({ winner: 'a', matches: [] });
    expect(fight({ attackers: [{ guildId: 'a', fighters: [] }], holder: team('h', 10) })).toMatchObject({ winner: 'h', matches: [] });
  });

  it('sends the bracket winner to the holder last', () => {
    const attackers = [team('a', 5), team('b', 400), team('c', 5)];
    const won = fight({ attackers, holder: team('h', 5) });
    expect(won.winner).toBe('b');
    expect(won.matches.map(m => m.round)).toEqual([1, 2, null].slice(0, won.matches.length));
    expect(won.matches[won.matches.length - 1]).toMatchObject({ a: 'b', b: 'h', winner: 'b', round: null });
    expect(fight({ attackers, holder: team('h', 9000) }).winner).toBe('h');
    expect(fight({ attackers }).winner).toBe('b');
  });

  it('settles a tie for the holder, else for the lower levels, else by the dice', () => {
    const idle = (id: string, level = 10): WarTeam => ({ guildId: id, fighters: [makePlayer(`${id}-1`, 5, { hp: 1e6, baseDamage: 0, level, className: 'Priest', skills: [] })] });
    const tied = { attackers: [idle('a')], holder: idle('h'), rules: { ...IDLE, headStartSeconds: 0 } };
    const held = fight(tied);
    expect(held.matches[0].result.reason).toBe('time');
    expect(held.matches[0].result.winner).toBeNull();
    expect(held.winner).toBe('h');
    expect(fight({ attackers: [idle('high', 12), idle('low', 11)], rules: IDLE }).winner).toBe('low');
    const coin = new Set(Array.from({ length: 20 }, (_, i) => fight({ attackers: [idle('x'), idle('y')], rules: IDLE }, 1000, `s${i}`).winner));
    expect(coin.size).toBe(2);
  });

  it('comes out the same however it is sliced', () => {
    const setup = { attackers: [team('a', 9), team('b', 10), team('c', 11)], holder: team('h', 10) };
    const whole = fight(setup, 1e6);
    expect(fight(setup, 7).matches).toEqual(whole.matches);
    expect(whole.matches[0].log.length).toBeGreaterThan(0);
    expect(fight(setup, 1e6, 'another').matches).not.toEqual(whole.matches);
  });
});
