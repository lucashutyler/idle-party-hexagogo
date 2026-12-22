import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/combat/CombatRng';
import { DEFAULT_DUEL_RULES, createDuel, stepDuel } from '../src/systems/combat/Duel';
import type { Duel } from '../src/systems/combat/Duel';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import { COMBAT_PACE } from '../src/systems/CombatPace';
import type { CombatEvent } from '../src/systems/CombatEvents';
import { ALL_ACTIVE_EFFECT_KINDS } from '../src/systems/SkillOptionCatalog';
import { SEED_SKILLS } from '../src/systems/SkillTypes';
import type { ActiveEffect, ActiveEffectKind, SkillDefinition } from '../src/systems/SkillTypes';
import { activeSkill, makePlayer, ofKind, passiveSkill } from './combatTestUtils';
import type { PlayerOptions } from './combatTestUtils';
import { SIDES, duelFrom, fighterOf, otherSide, randomClasses, runDuel, seedTeam } from './duelTestUtils';

const NEVER = 100_000;
/** 0.4 rolls no damage variance, and no chance below 40%. */
const steady = () => 0.4;

const hero = (opts: PlayerOptions = {}, name = 'Hero') => makePlayer(name, 5, { className: 'Knight', baseDamage: 100, ...opts });
/** Stands there: a Priest so that nothing about the class itself reacts. */
const foe = (opts: PlayerOptions = {}, name = 'Foe') => makePlayer(name, 5, { className: 'Priest', hp: 10_000, baseDamage: 1, ...opts });
const strike = (effect: ActiveEffect, extra: Partial<SkillDefinition> = {}) => activeSkill({ id: 'strike', cooldown: 60, warmup: 0, activeEffects: [effect], ...extra });

const HARMLESS: ActiveEffectKind[] = [
  'stun_aoe', 'heal_lowest', 'redirect_hit', 'cure_debuffs', 'hot_lowest', 'shield_non_knight', 'party_buff_permanent', 'enemy_debuff_aoe', 'chaos',
];
/** Every way an active skill can do damage. A new kind lands here until someone says it does none. */
const HARMFUL: ActiveEffect[] = [
  ...ALL_ACTIVE_EFFECT_KINDS.filter(kind => !HARMLESS.includes(kind)).map(kind => ({ kind })),
  { kind: 'damage_aoe_all', damagePerLevel: 20 },
];

describe.each(SIDES)('a duelist on side %s', side => {
  const other = otherSide(side);

  describe.each(HARMFUL)('striking with $kind (per level: $damagePerLevel)', effect => {
    const reacts = effect.kind === 'brace_reflect';
    const skill = strike(effect, reacts ? { trigger: 'self_hit' } : {});
    const hits = (events: CombatEvent[]) => events.filter(e => e.skill === skill.name && e.kind === 'damage' && (e.amount ?? 0) > 0);
    const landed = (opponent: PlayerOptions, rng = steady, allies: PartyCombatantInit[] = []) => {
      const duel = duelFrom(side, [hero({ level: 5, skills: [skill] })], [foe({ baseDamage: reacts ? 50 : 1, damageType: 'physical', ...opponent }), ...allies]);
      return { duel, target: fighterOf(duel, 'Foe') };
    };

    it('does damage', () => {
      const { duel } = landed({});
      const seen = hits(runDuel(duel, steady, () => false, 4000).events);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen[0].src?.side).toBe(side === 'a' ? 'player' : 'monster');
      expect(seen[0].dst?.side).toBe(side === 'a' ? 'monster' : 'player');
    });

    it('is absorbed by a shield, all but its poison', () => {
      const { duel, target } = landed({});
      target.damageShield = 1e6;
      const { events } = runDuel(duel, steady, () => false, 4000);
      expect(ofKind(events, 'absorb').some(e => e.skill === skill.name)).toBe(true);
      const poison = events.filter(e => e.overTime).reduce((sum, e) => sum + e.amount!, 0);
      expect(target.currentHp).toBe(target.maxHp - poison);
      expect(target.damageShield).toBeLessThan(1e6);
    });

    it('can be dodged, and then nothing rides along', () => {
      const { duel, target } = landed({ skills: [passiveSkill({ id: 'nimble', passiveEffects: [{ kind: 'dodge_party', flatValue: 1, perPartyMember: true }] })] });
      const { events } = runDuel(duel, () => 0, () => false, 4000);
      expect(ofKind(events, 'dodge').some(e => e.skill === skill.name)).toBe(true);
      expect(target.currentHp).toBe(target.maxHp);
      expect([target.dots, target.debuffs, target.sunderMark, target.stunRemainingMs]).toEqual([[], [], null, 0]);
    });

    it('sets off a revive when it kills', () => {
      const saviour = makePlayer('Saviour', 3, {
        className: 'Priest', hp: 1e6, baseDamage: 1, skills: [passiveSkill({ id: 'res', passiveEffects: [{ kind: 'resurrection', flatValue: 0.5 }] })],
      });
      const { duel, target } = landed({}, steady, [saviour]);
      target.currentHp = 1;
      const { events } = runDuel(duel, steady, () => target.currentHp > 1, 4000);
      const revive = ofKind(events, 'revive')[0];
      expect(revive).toMatchObject({ amount: 5000 });
      expect(ofKind(events, 'death')).toEqual([]);
    });
  });

  it.each([[1, 50], [0.5, 25], [0, 1]])('writes the health a revive really gives at a healing scale of %d', (healingScale, percent) => {
    const saviour = makePlayer('Saviour', 3, { className: 'Priest', hp: 1e6, baseDamage: 1, skills: [passiveSkill({ id: 'res', passiveEffects: [{ kind: 'resurrection', flatValue: 0.5 }] })] });
    const duel = duelFrom(side, [hero()], [foe(), saviour], { healingScale });
    fighterOf(duel, 'Foe').currentHp = 1;
    const { events, log } = runDuel(duel, steady, () => fighterOf(duel, 'Foe').currentHp > 1 || !!fighterOf(duel, 'Saviour').hasResurrected);
    expect(ofKind(events, 'revive')[0].amount).toBe(Math.max(1, 5000 * healingScale));
    expect(log.find(line => line.includes('revives'))).toContain(`revives Foe at ${percent}% HP!`);
  });

  it('puts riders on whoever stepped in', () => {
    for (const kind of ['stun_single', 'stacking_mark', 'dot_attack', 'debuff_attack'] as const) {
      const guard = hero({ hp: 50_000, skills: [activeSkill({ id: 'intercept', trigger: 'ally_targeted', cooldown: 60, activeEffects: [{ kind: 'redirect_hit' }] })] }, 'Guard');
      const duel = duelFrom(side, [hero({ skills: [strike({ kind, stunChance: 1 })] })], [{ ...guard, gridPosition: 3 }, foe()]);
      const { events } = runDuel(duel, steady, () => fighterOf(duel, 'Guard').currentHp < 50_000);
      const [guarded, spared] = ['Guard', 'Foe'].map(name => fighterOf(duel, name));
      const marks = (f: typeof guarded) => f.dots.length + f.debuffs.length + f.stunRemainingMs + (f.sunderMark?.stacks ?? 0);
      expect(ofKind(events, 'redirect')).toHaveLength(1);
      expect(marks(guarded), kind).toBeGreaterThan(0);
      expect(marks(spared), kind).toBe(0);
      expect(spared.currentHp).toBe(spared.maxHp);
    }
  });

  it('reflects without setting off another reflection', () => {
    const slam = activeSkill({ id: 'slam', trigger: 'self_hit', cooldown: 1, activeEffects: [{ kind: 'brace_reflect', reflectPercent: 1 }] });
    const duel = duelFrom(side, [hero({ hp: 1e6, skills: [slam] })], [foe({ hp: 1e6, className: 'Knight', baseDamage: 50, damageType: 'physical', skills: [slam] })]);
    const { events } = runDuel(duel, steady, () => false, 1000);
    expect(ofKind(events, 'attack')).toHaveLength(2);
    expect(ofKind(events, 'reaction')).toHaveLength(2);
  });

  it('pulses a poison once a second, for its count', () => {
    const duel = duelFrom(side, [hero({ skills: [strike({ kind: 'dot_attack', dotPercent: 0.3, dotTicks: 3 })] })], [foe()]);
    const { events } = runDuel(duel, steady, () => false, 6000);
    const pulses = events.filter(e => e.overTime);
    expect(pulses).toHaveLength(3);
    expect(pulses.map(e => e.t - pulses[0].t)).toEqual([0, 1000, 2000]);
  });

  it('can stun again only once the guard has run out', () => {
    const bash = activeSkill({ id: 'bash', cooldown: 1, warmup: 0, activeEffects: [{ kind: 'stun_single', stunChance: 1 }] });
    const duel = duelFrom(side, [hero({ baseDamage: 1, skills: [bash] })], [foe({ hp: NEVER })], { stunGuardSeconds: 2 });
    const { events, log } = runDuel(duel, steady, () => false, 8000);
    const stuns = ofKind(events, 'stun').map(e => e.t);
    expect(stuns.length).toBeGreaterThan(1);
    for (let i = 1; i < stuns.length; i++) expect(stuns[i] - stuns[i - 1]).toBeGreaterThanOrEqual(3000);
    expect(ofKind(events, 'resist').length).toBeGreaterThan(0);
    expect(log).toContain('Foe is stunned!');
  });

  it('pauses a cast with a stun and cancels it with an interrupt', () => {
    const spell = activeSkill({ id: 'spell', cooldown: 20, warmup: 0, castTime: 3, activeEffects: [{ kind: 'high_damage_single' }] });
    const bash = activeSkill({ id: 'bash', cooldown: 60, warmup: 1.5, activeEffects: [{ kind: 'stun_single', stunChance: 1 }] });
    const stunned = runDuel(duelFrom(side, [hero({ hp: NEVER, skills: [bash] })], [foe({ hp: NEVER, skills: [spell] })]), steady, () => false, 8000).events;
    expect(ofKind(stunned, 'stun')).toHaveLength(1);
    expect(ofKind(stunned, 'interrupt')).toEqual([]);
    expect(ofKind(stunned, 'cast_end')[0].t - ofKind(stunned, 'cast_start')[0].t).toBe(4000);

    const dispel = activeSkill({ id: 'dispel', trigger: 'enemy_cast', cooldown: 60, warmup: 0, activeEffects: [{ kind: 'remove_buffs' }] });
    const countered = runDuel(duelFrom(side, [hero({ hp: NEVER, skills: [dispel] })], [foe({ hp: NEVER, skills: [spell] })]), steady, () => false, 8000).events;
    expect(ofKind(countered, 'interrupt')).toMatchObject([{ skill: 'spell', countered: true }]);
    expect(ofKind(countered, 'cast_end')).toEqual([]);
  });

  it('turns one blow on its own side under Chaos', () => {
    const duel = duelFrom(side, [hero({ baseDamage: 1, skills: [strike({ kind: 'chaos' })] })], [foe({ baseDamage: 500 }), foe({ baseDamage: 500 }, 'Mate')].map((f, i) => ({ ...f, gridPosition: i ? 2 : 5 })));
    const { events, log } = runDuel(duel, steady, () => false, 6000);
    const own = events.filter(e => e.kind === 'damage' && e.src?.side === e.dst?.side);
    expect(own).toHaveLength(2);
    expect(own.every(e => e.src?.side === (other === 'a' ? 'player' : 'monster'))).toBe(true);
    expect(log.filter(line => line.includes('in confusion'))).toHaveLength(2);
  });

  it('hits softer under Lullaby, Crippling Shot and Unnerve', () => {
    const damageTaken = (skills: SkillDefinition[]) => {
      const duel = duelFrom(side, [hero({ hp: 1e6, className: 'Bard', baseDamage: 1, skills })], [foe({ baseDamage: 1000 })]);
      return ofKind(runDuel(duel, steady, () => false, 2000).events, 'damage').filter(e => e.dst?.side === (side === 'a' ? 'player' : 'monster')).at(-1)!.amount!;
    };
    const full = damageTaken([]);
    expect(damageTaken([strike({ kind: 'enemy_debuff_aoe', debuffPercent: 0.2, debuffDuration: 30 })])).toBe(full * 0.8);
    expect(damageTaken([strike({ kind: 'debuff_attack', debuffPercent: 0.3, debuffDuration: 30 })])).toBe(full * 0.7);
    expect(damageTaken([passiveSkill({ id: 'unnerve', passiveEffects: [{ kind: 'enemy_damage_reduction_party', flatValue: 0.1, perPartyMember: true }] })])).toBe(full * 0.9);
  });

  it('gives and takes no more than its health shows', () => {
    for (let seed = 0; seed < 60; seed++) {
      const rng = createRng(seed);
      const level = 50;
      const duel = createDuel(seedTeam('a', randomClasses(rng), level, rng), seedTeam('b', randomClasses(rng), level, rng));
      const views = { player: duel.a, monster: duel.b };
      const hp = new Map([...duel.a.players, ...duel.b.players].map(p => [p.username, p.currentHp]));
      const at = (ref: CombatEvent['dst']) => views[ref!.side].players.find(p => p.gridPosition === ref!.pos)!;
      while (!duel.result) {
        for (const e of stepDuel(duel, rng).events) {
          if (e.kind !== 'damage' && e.kind !== 'heal' && e.kind !== 'revive') continue;
          const { username, maxHp } = at(e.dst);
          const before = hp.get(username)!;
          hp.set(username, e.kind === 'damage' ? Math.max(0, before - e.amount!) : e.kind === 'heal' ? Math.min(maxHp, before + e.amount!) : e.amount!);
        }
        for (const p of [...duel.a.players, ...duel.b.players]) expect(hp.get(p.username)).toBe(p.currentHp);
      }
    }
  });
});


/** What side A's first hit does. */
const firstBlow = (duel: Duel) => ofKind(runDuel(duel, steady, () => false, 1500).events, 'damage').find(e => e.src?.side === 'player')!.amount;

describe('a whole duel', () => {
  it('uses every seed skill from both sides', () => {
    const used = { player: new Set<string>(), monster: new Set<string>() };
    for (let seed = 0; seed < 150; seed++) {
      const rng = createRng(seed);
      const duel = createDuel(seedTeam('a', randomClasses(rng), 50, rng), seedTeam('b', randomClasses(rng), 50, rng));
      while (!duel.result) for (const e of stepDuel(duel, rng).events) if (e.skillId && e.src) used[e.src.side].add(e.skillId);
    }
    const usable = Object.values(SEED_SKILLS).filter(s => s.type !== 'passive').map(s => s.id);
    for (const side of ['player', 'monster'] as const) expect(usable.filter(id => !used[side].has(id)), side).toEqual([]);
  });

  it('plays the same from the same seed and leaves its teams as they were', () => {
    const teams = () => [seedTeam('a', randomClasses(createRng(1)), 40, createRng(2)), seedTeam('b', randomClasses(createRng(3)), 40, createRng(4))] as const;
    const [a, b] = teams();
    const play = (seed: number) => {
      const duel = createDuel(a, b);
      const { events, log } = runDuel(duel, createRng(seed), () => false, NEVER);
      return { events, log, result: duel.result };
    };
    expect(play(7)).toEqual(play(7));
    expect(play(8).log).not.toEqual(play(7).log);
    expect([a, b]).toEqual(teams());
  });

  it('is a draw when both sides fall together', () => {
    const poison = { sourceUsername: 'x', name: 'poison', damagePerTick: 500, ticksRemaining: 1, damageType: 'physical' as const };
    const duel = duelFrom('a', [hero({ hp: 100 })], [foe({ hp: 100 })]);
    for (const name of ['Hero', 'Foe']) fighterOf(duel, name).dots.push({ ...poison });
    runDuel(duel, steady);
    expect(duel.result).toMatchObject({ winner: null, reason: 'draw', hpA: 0, hpB: 0 });
  });

  it('goes to the healthier side at the time limit, or to nobody', () => {
    const limited = (hurt: number) => {
      const duel = duelFrom('a', [foe({ hp: 1e6 }, 'Hero')], [foe({ hp: 1e6 })], { timeLimitSeconds: 10 });
      fighterOf(duel, 'Hero').currentHp -= hurt;
      runDuel(duel, steady);
      return duel.result;
    };
    expect(limited(100_000)).toMatchObject({ winner: 'b', reason: 'time', hpA: 9000, hpB: 10_000, durationMs: 10_000 });
    expect(limited(0)).toMatchObject({ winner: null, reason: 'time' });
  });

  it('hits harder and harder in sudden death', () => {
    const duel = duelFrom('a', [hero({ hp: 1e6 })], [foe({ hp: 1e6 })], { suddenDeathSeconds: 10 });
    const { events, log } = runDuel(duel, steady, () => false, 20_000);
    const dealt = ofKind(events, 'damage').filter(e => e.src?.side === 'player');
    expect(dealt.filter(e => e.t < 10_000).every(e => e.amount === 100)).toBe(true);
    expect(dealt.find(e => e.t >= 10_000)!.amount).toBe(110);
    expect(dealt.at(-1)!.amount).toBe(140);
    expect(log.filter(line => line.startsWith('Sudden death'))).toHaveLength(1);
  });

  it('scales health, damage and healing by its rules', () => {
    const duel = duelFrom('a', [hero({ hp: 100 })], [foe({ hp: 100 })], { healthScale: 4, damageScale: 0.5 });
    expect(fighterOf(duel, 'Foe').maxHp).toBe(400);
    expect(firstBlow(duel)).toBe(50);

    const healed = (healingScale: number) => {
      const mend = activeSkill({ id: 'mend', cooldown: 60, warmup: 0, activeEffects: [{ kind: 'heal_lowest', healMultiplier: 100 }, { kind: 'shield_non_knight', shieldMultiplier: 100 }] });
      const fight = duelFrom('a', [foe({ level: 10, skills: [mend] }, 'Hero')], [foe()], { healingScale });
      fighterOf(fight, 'Hero').currentHp = 1000;
      const { events } = runDuel(fight, steady, () => false, 1500);
      return [ofKind(events, 'heal')[0].amount, ofKind(events, 'shield')[0].amount];
    };
    expect(healed(1)).toEqual([1000, 1000]);
    expect(healed(0.5)).toEqual([500, 500]);
  });

  it('counts a repeated party-wide passive as its rules say', () => {
    const arms = passiveSkill({ id: 'arms', passiveEffects: [{ kind: 'holy_damage_party', valuePerLevel: 1 }] });
    const priests = () => [0, 3, 6].map(pos => ({ ...foe({ level: 10, skills: [arms] }, `P${pos}`), gridPosition: pos as 0 | 3 | 6 }));
    expect(duelFrom('a', priests(), [hero()], { buffCopyShare: 0 }).a.blessedArmsDamage).toBe(10);
    expect(duelFrom('a', priests(), [hero()], { buffCopyShare: 0.5 }).a.blessedArmsDamage).toBe(17.5);
    expect(duelFrom('b', priests(), [hero()], { buffCopyShare: 1 }).b.blessedArmsDamage).toBe(30);
  });

  it('counts a level gap only when its rules do', () => {
    const first = (levelGap: boolean) => firstBlow(duelFrom('a', [hero({ level: 20 })], [foe({ level: 10 })], { levelGap }));
    expect(first(false)).toBe(100);
    expect(first(true)).toBeGreaterThan(100);
  });

  it('holds back only the first action of side B', () => {
    const pair = (tag: string) => [hero({ hp: 1e6 }, `${tag}1`), { ...hero({ hp: 1e6 }, `${tag}2`), gridPosition: 2 as const }];
    const duel = duelFrom('a', pair('a'), pair('b'), { headStartSeconds: 0.5 });
    const { events } = runDuel(duel, steady, () => false, 1900);
    const first = (side: string, pos: number) => ofKind(events, 'attack').find(e => e.src?.side === side && e.src.pos === pos)!.t;
    const lag = [2, 5].map(pos => first('monster', pos) - first('player', pos)).sort((x, y) => x - y);
    expect(lag).toEqual([0, 500]);
  });

  it('leaves potions, boosters and mastery out', () => {
    const armed: PartyCombatantInit = {
      ...hero({ mastery: { Foe: 5 } }),
      potions: [{ itemId: 'brew', name: 'Brew', uses: 2, effect: { kind: 'heal', amount: 500 } }],
      rewards: { xpPercent: 50 } as PartyCombatantInit['rewards'],
    };
    const duel = duelFrom('a', [armed], [foe({ baseDamage: 100, hp: 1e6 })]);
    expect(fighterOf(duel, 'Hero')).toMatchObject({ potions: undefined, rewards: undefined, mastery: undefined });
    const { events } = runDuel(duel, steady);
    expect(ofKind(events, 'heal')).toEqual([]);
    expect(duel.result?.winner).toBe('b');
  });

  it('runs at the game pace on whole steps by default', () => {
    const { match } = createDuel([hero()], [foe()]);
    expect([match.stunGuardMs, match.suddenAtMs, match.suddenStepMs, match.limitMs]).toEqual([2000, 25_000, 1700, 100_000]);
    expect(createDuel([hero()], [foe()]).b.duel!.openingDelayMs).toBe(100);
    expect(COMBAT_PACE.clock * 100).toBe(180);
    expect(DEFAULT_DUEL_RULES.headStartSeconds).toBeGreaterThan(0);
  });
});
