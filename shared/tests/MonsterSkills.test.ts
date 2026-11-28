import { describe, it, expect, afterEach, vi } from 'vitest';
import { createPartyCombatState, applyMonsterResistance } from '../src/systems/CombatEngine';
import type { MonsterSkillEntry, Resistance } from '../src/systems/MonsterTypes';
import type { CombatEvent } from '../src/systems/CombatEvents';
import { createMonsterInstance, SEED_MONSTERS } from '../src/systems/MonsterTypes';
import { MONSTER_BUFF_MAX_STACKS, MONSTER_SKILL_CATALOG, getMonsterSkillCastTimeMs } from '../src/systems/MonsterSkills';
import { SEED_SKILLS } from '../src/systems/SkillTypes';
import type { SkillDefinition } from '../src/systems/SkillTypes';
import { activeSkill, makeMonster, makePlayer, monsterAt, ofKind, pinRandom, player, runTo, runUntilEvent } from './combatTestUtils';
import type { PlayerOptions } from './combatTestUtils';

afterEach(() => { vi.restoreAllMocks(); });

function knight(username: string, pos: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, opts: PlayerOptions = {}) {
  return makePlayer(username, pos, { className: 'Knight', level: 10, hp: 100, ...opts });
}

function seed(...ids: string[]): SkillDefinition[] {
  return ids.map(id => SEED_SKILLS[id]);
}

describe('Monster Resistances', () => {
  describe('applyMonsterResistance', () => {
    it('flat is a rating against the attacker\'s level; percent multiplies', () => {
      const resistances: Resistance[] = [
        { damageType: 'physical', flatReduction: 5, percentReduction: 50 },
      ];
      // L1: 100 × (1 − 5/9) × 0.5 = 22.2; L5: 100 × (1 − 5/25) × 0.5 = 40
      expect(applyMonsterResistance(100, 'physical', resistances)).toBe(22);
      expect(applyMonsterResistance(100, 'physical', resistances, 5)).toBe(40);
    });

    it('returns damage unchanged for non-matching type', () => {
      const resistances: Resistance[] = [
        { damageType: 'magical', flatReduction: 10, percentReduction: 50 },
      ];
      const result = applyMonsterResistance(100, 'physical', resistances);
      expect(result).toBe(100);
    });

    it('handles negative percent (vulnerability)', () => {
      const resistances: Resistance[] = [
        { damageType: 'magical', flatReduction: 0, percentReduction: -100 },
      ];
      // 50 damage → -100% = 50 * (1 - (-100/100)) = 50 * 2 = 100
      const result = applyMonsterResistance(50, 'magical', resistances);
      expect(result).toBe(100);
    });

    it('a negative flat rating counts as 0 (weaknesses use a negative percent)', () => {
      const resistances: Resistance[] = [
        { damageType: 'physical', flatReduction: -20, percentReduction: 0 },
      ];
      expect(applyMonsterResistance(50, 'physical', resistances)).toBe(50);
    });

    it('caps mitigation and never blocks a hit completely', () => {
      const resistances: Resistance[] = [
        { damageType: 'physical', flatReduction: 1000, percentReduction: 99 },
      ];
      // 10 × (1 − 0.8) × (1 − 0.75) = 0.5 → floor 1
      expect(applyMonsterResistance(10, 'physical', resistances)).toBe(1);
      expect(applyMonsterResistance(0, 'physical', resistances)).toBe(0);
    });

    it('handles holy damage type', () => {
      const resistances: Resistance[] = [
        { damageType: 'holy', flatReduction: 5, percentReduction: 0 },
      ];
      // 20 × (1 − 5/9) = 8.9
      expect(applyMonsterResistance(20, 'holy', resistances)).toBe(8);
    });
  });


  describe('resistance in combat', () => {
    it('reduces player damage to a resistant monster', () => {
      pinRandom();
      const monster = makeMonster(4, {
        name: 'Resistant Goblin', hp: 1000, damage: 1,
        resistances: [{ damageType: 'physical', flatReduction: 0, percentReduction: 50 }],
      });
      const state = createPartyCombatState([knight('Alice', 4, { baseDamage: 100, damageType: 'physical' })], [monster]);
      const { log } = runTo(state, 1000);
      expect(state.monsters[0].currentHp).toBe(950);
      expect(log).toContain('Alice hits Resistant Goblin for 50 physical damage');
    });
  });
});

describe('MONSTER_SKILL_CATALOG timing', () => {
  it('has the telegraphed cast times from the spec', () => {
    const castTimes = Object.fromEntries(Object.values(MONSTER_SKILL_CATALOG).map(d => [d.id, d.castTime ?? 0]));
    expect(castTimes).toEqual({
      fireball: 1.5, fear: 1.0, rot: 0, heal: 1.0, assassinate: 1.0,
      cleave: 1.5, holy_nova: 1.5, arcane_bolt: 1.0, crush: 1.5, bleed: 0, venom: 0, plague: 1.0,
      silence: 1.0, shackle: 1.0, thunderclap: 2.0, mass_heal: 1.5, frenzy: 1.0,
    });
    expect(MONSTER_SKILL_CATALOG.fear.description).toBe('Stuns all archers and mages for 1 second');
  });

  it('getMonsterSkillCastTimeMs prefers the entry override, then the catalog default', () => {
    expect(getMonsterSkillCastTimeMs({ skillId: 'fireball', value: 1, cooldown: 3 })).toBe(1500);
    expect(getMonsterSkillCastTimeMs({ skillId: 'fireball', value: 1, cooldown: 3, castTime: 0.4 })).toBe(400);
    expect(getMonsterSkillCastTimeMs({ skillId: 'fireball', value: 1, cooldown: 3, castTime: 0 })).toBe(0);
    expect(getMonsterSkillCastTimeMs({ skillId: 'rot', value: 1, cooldown: 3 })).toBe(0);
    expect(getMonsterSkillCastTimeMs({ skillId: 'nope', value: 1, cooldown: 3 })).toBe(0);
    expect(getMonsterSkillCastTimeMs({ skillId: 'heal', value: 1, cooldown: 3, castTime: -2 })).toBe(0);
  });
});

describe('Monster Skills', () => {
  describe('skill execution in combat', () => {
    it('Fireball is telegraphed for 1.5 s, then hits every player', () => {
      const monster = makeMonster(4, { name: 'Mage Goblin', damage: 0, damageType: 'magical', skills: [{ skillId: 'fireball', value: 20, cooldown: 3 }] });
      const state = createPartyCombatState([knight('Alice', 4), knight('Bob', 1)], [monster]);
      const r = runTo(state, 2800);
      expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({
        t: 1400, src: { side: 'monster', pos: 4 }, skill: 'Fireball', skillId: 'fireball', durationMs: 1500,
      })]);
      expect(r.log).toContain('Mage Goblin begins casting Fireball!');
      expect(player(state, 'Alice').currentHp).toBe(100);

      runTo(state, 2900, r);
      const at2900 = r.events.filter(e => e.t === 2900 && e.src?.side === 'monster').map(e => e.kind);
      expect(at2900).toEqual(['cast_end', 'attack', 'damage', 'damage', 'attack', 'damage']);
      expect(r.log).toContain('Mage Goblin casts Fireball!');
      expect(r.log).toContain('Fireball hits Alice for 20 magical damage');
      expect(player(state, 'Alice').currentHp).toBe(80);
      expect(player(state, 'Bob').currentHp).toBe(80);
    });

    it('an entry castTime of 0 makes the skill instant', () => {
      const monster = makeMonster(4, { skills: [{ skillId: 'fireball', value: 20, cooldown: 3, castTime: 0 }] });
      const state = createPartyCombatState([knight('Alice', 4)], [monster]);
      const r = runTo(state, 1400);
      expect(ofKind(r.events, 'cast_start')).toHaveLength(0);
      expect(ofKind(r.events, 'attack').filter(e => e.skillId === 'fireball').map(e => e.t)).toEqual([1400]);
      expect(state.players[0].currentHp).toBe(80);
    });

    it('a monster heals its most wounded other ally after a 1 s cast', () => {
      const wounded = makeMonster(1, { name: 'Wounded', hp: 100, damage: 1 });
      wounded.currentHp = 10;
      const healer = makeMonster(4, { name: 'Healer', damage: 1, damageType: 'magical', skills: [{ skillId: 'heal', value: 50, cooldown: 2 }] });
      const state = createPartyCombatState([knight('Alice', 4, { baseDamage: 1 })], [healer, wounded]);
      const r = runTo(state, 2500);
      expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ t: 1500, dst: { side: 'monster', pos: 1 }, skill: 'Heal' })]);
      expect(ofKind(r.events, 'heal')).toEqual([expect.objectContaining({ t: 2500, src: { side: 'monster', pos: 4 }, dst: { side: 'monster', pos: 1 }, amount: 50 })]);
      expect(r.log).toContain('Healer casts Heal on Wounded for 50 HP!');
    });

    it('a monster cast with nothing left to do at resolution fizzles', () => {
      const wounded = makeMonster(1, { name: 'Wounded', hp: 100 });
      wounded.currentHp = 10;
      const healer = makeMonster(4, { name: 'Healer', skills: [{ skillId: 'heal', value: 50, cooldown: 2 }] });
      const state = createPartyCombatState([knight('Alice', 4, { baseDamage: 1 })], [healer, wounded]);
      state.players[0].actionRemainingMs = Infinity;
      runTo(state, 1500);
      monsterAt(state, 1).currentHp = 100;
      const r = runTo(state, 2500);
      expect(ofKind(r.events, 'fizzle')).toEqual([expect.objectContaining({ t: 2500, src: { side: 'monster', pos: 4 }, skill: 'Heal', skillId: 'heal' })]);
      expect(r.log).toContain('Healer\'s Heal fizzles!');
      expect(ofKind(r.events, 'heal')).toHaveLength(0);
      expect(monsterAt(state, 4).skillCooldowns.heal).toBeGreaterThan(0);
    });

    it('never heals a wall, and a skill with nothing to do keeps its cooldown', () => {
      const healer = makeMonster(0, { skills: [{ skillId: 'heal', value: 50, cooldown: 2 }] });
      const wall = createMonsterInstance(SEED_MONSTERS.stone_wall, 3);
      wall.currentHp = 1;
      const state = createPartyCombatState([knight('Alice', 1)], [healer, wall]);
      state.players[0].actionRemainingMs = Infinity;
      const r = runTo(state, 3000);
      expect(monsterAt(state, 3).currentHp).toBe(1);
      expect(ofKind(r.events, 'cast_start')).toHaveLength(0);
      expect(ofKind(r.events, 'heal')).toHaveLength(0);
      expect(ofKind(r.events, 'attack').filter(e => e.src?.side === 'monster').map(e => e.t)).toEqual([1400, 2400]);
      expect(monsterAt(state, 0).skillCooldowns.heal).toBe(0);
    });

    it('a lone wounded monster heals itself', () => {
      const boss = makeMonster(4, {
        name: 'Boss', hp: 200, skills: [{ skillId: 'heal', value: 50, cooldown: 2 }],
      });
      const state = createPartyCombatState([knight('Alice', 4)], [boss]);
      state.players[0].actionRemainingMs = Infinity;
      state.monsters[0].currentHp = 100;
      const r = runTo(state, 2400);
      expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ t: 1400, src: { side: 'monster', pos: 4 }, dst: { side: 'monster', pos: 4 }, skill: 'Heal' })]);
      expect(ofKind(r.events, 'heal')).toEqual([expect.objectContaining({ t: 2400, src: { side: 'monster', pos: 4 }, dst: { side: 'monster', pos: 4 }, amount: 50 })]);
      expect(r.log).toContain('Boss casts Heal on Boss for 50 HP!');
      expect(monsterAt(state, 4).currentHp).toBe(150);
    });

    it('Fear is held while no Archer or Mage is in reach, then fires as soon as one is', () => {
      const monster = makeMonster(4, { name: 'Horror', skills: [{ skillId: 'fear', value: 1, cooldown: 3 }] });
      const state = createPartyCombatState([knight('K', 4)], [monster]);
      const r = runTo(state, 2400);
      expect(ofKind(r.events, 'cast_start')).toHaveLength(0);
      expect(state.monsters[0].skillCooldowns.fear).toBe(0);
      state.players[0].className = 'Mage';
      runTo(state, 3400, r);
      expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ t: 3400, skill: 'Fear' })]);
    });

    it('cooldowns are seconds after use', () => {
      const state = createPartyCombatState([knight('A', 4, { hp: 10000 })], [
        makeMonster(4, { skills: [{ skillId: 'rot', value: 1, cooldown: 2 }] }),
        makeMonster(1, { skills: [{ skillId: 'rot', value: 1, cooldown: 0 }] }),
      ]);
      const { events } = runTo(state, 5500);
      const rotTimes = (pos: number) => ofKind(events, 'attack').filter(e => e.skillId === 'rot' && e.src!.pos === pos).map(e => e.t);
      expect(rotTimes(1)).toEqual([1400, 2400, 3400, 4400, 5400]);
      expect(rotTimes(4)).toEqual([1500, 3500, 5500]);
    });

    it('uses the first skill in array order that is ready and needed; unknown ids are skipped', () => {
      const monster = makeMonster(4, {
        skills: [
          { skillId: 'nope', value: 1, cooldown: 0 },
          { skillId: 'heal', value: 5, cooldown: 0 },
          { skillId: 'rot', value: 2, cooldown: 5 },
        ],
      });
      const state = createPartyCombatState([knight('A', 4)], [monster]);
      state.players[0].actionRemainingMs = Infinity;
      const r = runTo(state, 2400);
      const monsterAttacks = ofKind(r.events, 'attack').filter(e => e.src?.side === 'monster');
      expect(monsterAttacks.map(e => [e.t, e.skillId])).toEqual([[1400, 'rot'], [2400, undefined]]);
    });
  });

  describe('player defenses against monster skills', () => {
    it('Fireball is reduced by Priest Bless (party-wide MR)', () => {
      const monster = makeMonster(4, { name: 'Mage', damage: 0, damageType: 'magical', skills: [{ skillId: 'fireball', value: 50, cooldown: 3 }] });
      const state = createPartyCombatState([
        knight('K', 4, { hp: 1000 }),
        makePlayer('P', 1, { className: 'Priest', level: 10, hp: 1000, skills: seed('priest_bless') }),
      ], [monster]);
      runTo(state, 2900);
      // Bless L10 = rating 40 vs a same-level attacker: 50 %.
      expect(player(state, 'K').currentHp).toBe(1000 - 25);
    });

    it('Assassinate is reduced by Knight Guard (physical reduction)', () => {
      const monster = makeMonster(4, { name: 'Rogue', skills: [{ skillId: 'assassinate', value: 50, cooldown: 5 }] });
      const state = createPartyCombatState([knight('K', 4, { hp: 1000, skills: seed('knight_guard') })], [monster]);
      const r = runTo(state, 2400);
      expect(ofKind(r.events, 'damage').filter(e => e.skill === 'Assassinate').map(e => [e.t, e.amount])).toEqual([[2400, 25]]);
      expect(r.log).toContain('Rogue\'s Assassinate hits K for 25 physical damage');
      expect(state.players[0].currentHp).toBe(1000 - 25);
    });

    it('Assassinate aims at the lowest-HP player and a Knight\'s Intercept takes it', () => {
      const monster = makeMonster(0, { name: 'Rogue', skills: [{ skillId: 'assassinate', value: 30, cooldown: 5 }] });
      const state = createPartyCombatState([
        knight('K', 0, { baseDamage: 0, hp: 200, skills: seed('knight_guard', 'knight_intercept') }),
        makePlayer('A', 4, { className: 'Archer', baseDamage: 0, hp: 50 }),
      ], [monster]);
      const r = runTo(state, 2400);
      expect(ofKind(r.events, 'cast_start')[0].dst).toEqual({ side: 'player', pos: 4 });
      expect(r.log.some(l => l.includes('intercepts'))).toBe(true);
      expect(player(state, 'A').currentHp).toBe(50);
      expect(player(state, 'K').currentHp).toBe(200 - 15);
    });

    it('Martyr triggers from DoT damage to a Knight (capped at single stack)', () => {
      const monster = makeMonster(4, { name: 'Rotter', damageType: 'magical', skills: [{ skillId: 'rot', value: 5, cooldown: 2 }] });
      const state = createPartyCombatState([
        knight('K', 4, { hp: 1000 }),
        makePlayer('P', 1, { className: 'Priest', level: 1, hp: 100, skills: seed('priest_martyr') }),
      ], [monster]);
      const r = runTo(state, 6000);
      expect(ofKind(r.events, 'damage').filter(e => e.overTime && e.dst?.pos === 4).length).toBeGreaterThanOrEqual(3);
      expect(player(state, 'P').martyrBonus).toBe(0.25);
    });
  });

  describe('fear skill', () => {
    it('stuns archers and mages for 1 second, never knights', () => {
      const monster = makeMonster(4, { name: 'Scary', damage: 1, damageType: 'magical', skills: [{ skillId: 'fear', value: 1, cooldown: 3 }] });
      const state = createPartyCombatState([
        makePlayer('Archer', 4, { className: 'Archer' }),
        knight('Knight', 1),
      ], [monster]);
      const r = runTo(state, 2400);
      expect(ofKind(r.events, 'stun')).toEqual([expect.objectContaining({
        t: 2400, src: { side: 'monster', pos: 4 }, dst: { side: 'player', pos: 4 }, durationMs: 1000,
      })]);
      expect(r.log).toContain('Scary casts Fear! Archer is stunned!');
      expect(player(state, 'Archer').stunRemainingMs).toBe(1000);
      expect(player(state, 'Knight').stunRemainingMs).toBe(0);
      runTo(state, 3400, r);
      expect(player(state, 'Archer').stunRemainingMs).toBe(0);
    });
  });
});

describe('seed monsters', () => {
  it('wolf and bandit carry their attack speeds', () => {
    expect(SEED_MONSTERS.wolf).toMatchObject({ attackInterval: 0.8, damage: 5 });
    expect(SEED_MONSTERS.bandit).toMatchObject({ attackInterval: 1.25, damage: 6 });
  });

  it('adds the goblin shaman and bandit cutthroat casters', () => {
    const skillIds = (id: string) => (SEED_MONSTERS[id].skills ?? []).map(s => s.skillId);
    expect(SEED_MONSTERS.goblin_shaman.damageType).toBe('magical');
    expect(skillIds('goblin_shaman')).toEqual(['fireball', 'heal']);
    expect(SEED_MONSTERS.goblin_shaman.description).toBeTruthy();
    expect(SEED_MONSTERS.bandit_cutthroat.damageType).toBe('physical');
    expect(skillIds('bandit_cutthroat')).toEqual(['assassinate']);
    for (const id of ['goblin_shaman', 'bandit_cutthroat']) {
      const m = SEED_MONSTERS[id];
      expect(m.hp).toBeGreaterThan(0);
      expect(m.xp).toBeGreaterThan(0);
      expect(m.goldMax).toBeGreaterThanOrEqual(m.goldMin);
      for (const s of m.skills ?? []) expect(s.value).toBeGreaterThan(0);
    }
    for (const m of Object.values(SEED_MONSTERS)) {
      for (const s of m.skills ?? []) expect(MONSTER_SKILL_CATALOG[s.skillId], `${m.id} ${s.skillId}`).toBeDefined();
    }
  });

  it('createMonsterInstance copies attackInterval and clones skills and resistances', () => {
    const def = { ...SEED_MONSTERS.goblin_shaman, resistances: [{ damageType: 'holy' as const, flatReduction: 1, percentReduction: 0 }] };
    const a = createMonsterInstance(SEED_MONSTERS.wolf, 0);
    expect(a.attackInterval).toBe(0.8);
    const b = createMonsterInstance(def, 1);
    b.skills![0].value = 99;
    b.resistances![0].flatReduction = 99;
    expect(def.skills![0].value).toBe(4);
    expect(def.resistances[0].flatReduction).toBe(1);
    expect(b.skillCooldowns).toEqual({ fireball: 0, heal: 0 });
    expect(b).not.toHaveProperty('stunTurns');
  });
});

describe('monster skill catalog additions', () => {
  const skill = (skillId: string, value = 10, extra: Partial<MonsterSkillEntry> = {}): MonsterSkillEntry => ({ skillId, value, cooldown: 100, ...extra });
  const hitsBy = (events: CombatEvent[], name: string) =>
    ofKind(events, 'damage').filter(e => e.skill === name).map(e => [e.dst!.pos, e.dmgType]);
  const stunnedBy = (events: CombatEvent[]) => ofKind(events, 'stun').map(e => e.dst!.pos).sort();

  it('Cleave and Holy Nova are telegraphed hits on every player in their damage type', () => {
    for (const [id, name, type] of [['cleave', 'Cleave', 'physical'], ['holy_nova', 'Holy Nova', 'holy']] as const) {
      const state = createPartyCombatState([knight('A', 4), knight('B', 1)], [makeMonster(4, { skills: [skill(id, 20)] })]);
      const r = runTo(state, 2900);
      expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ t: 1400, skillId: id, durationMs: 1500 })]);
      expect(hitsBy(r.events, name)).toEqual([[1, type], [4, type]]);
    }
  });

  it('Arcane Bolt aims at the lowest-HP player and deals magical damage to them', () => {
    const state = createPartyCombatState([knight('A', 4), knight('B', 1, { hp: 50 })], [makeMonster(4, { skills: [skill('arcane_bolt', 20)] })]);
    const r = runTo(state, 2400);
    expect(ofKind(r.events, 'cast_start')[0].dst).toEqual({ side: 'player', pos: 1 });
    expect(hitsBy(r.events, 'Arcane Bolt')).toEqual([[1, 'magical']]);
  });

  it('Crush locks onto the grid target at cast start, and Intercept takes it', () => {
    const state = createPartyCombatState([
      makePlayer('R', 4, { className: 'Archer', baseDamage: 0, hp: 50 }),
      knight('K', 1, { baseDamage: 0, hp: 200, skills: seed('knight_intercept') }),
    ], [makeMonster(4, { skills: [skill('crush', 30)] })]);
    const r = runTo(state, 2900);
    expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ t: 1400, dst: { side: 'player', pos: 4 }, skillId: 'crush' })]);
    expect(r.log.some(l => l.includes('intercepts'))).toBe(true);
    expect(hitsBy(r.events, 'Crush')).toEqual([[1, 'physical']]);
    expect(player(state, 'R').currentHp).toBe(50);
  });

  it('Bleed puts a physical DoT on the grid target only', () => {
    const state = createPartyCombatState([knight('A', 4), knight('B', 1)], [makeMonster(4, { skills: [skill('bleed', 5)] })]);
    runTo(state, 1400);
    expect(player(state, 'A').dots).toEqual([expect.objectContaining({ label: 'Bleed', damageType: 'physical', ticksRemaining: 3, damagePerTick: 5 })]);
    expect(player(state, 'B').dots).toEqual([]);
  });

  it('Venom puts a long magical DoT on the lowest-HP player', () => {
    const state = createPartyCombatState([knight('A', 4), knight('B', 1, { hp: 50 })], [makeMonster(4, { skills: [skill('venom', 5)] })]);
    runTo(state, 1400);
    expect(player(state, 'B').dots).toEqual([expect.objectContaining({ label: 'Venom', damageType: 'magical', ticksRemaining: 6 })]);
    expect(player(state, 'A').dots).toEqual([]);
  });

  it('Plague is telegraphed, then afflicts every player, each rolling dodge', () => {
    const state = createPartyCombatState([knight('A', 4), knight('B', 1)], [makeMonster(4, { skills: [skill('plague', 5)] })]);
    const r = runTo(state, 2400);
    expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ t: 1400, skillId: 'plague' })]);
    for (const name of ['A', 'B']) {
      expect(player(state, name).dots).toEqual([expect.objectContaining({ label: 'Plague', damageType: 'magical' })]);
    }
    pinRandom(0);
    const dodgy = createPartyCombatState([knight('A', 4), knight('B', 1)], [makeMonster(4, { skills: [skill('plague', 5)] })]);
    dodgy.nimbleDodge = 1;
    const d = runTo(dodgy, 2400);
    expect(ofKind(d.events, 'dodge').filter(e => e.skill === 'Plague')).toHaveLength(2);
    expect(player(dodgy, 'A').dots).toEqual([]);
  });

  it('Silence stuns Priests and Bards, Shackle stuns Knights, Thunderclap stuns everyone', () => {
    const party = () => [
      knight('K', 4),
      makePlayer('P', 1, { className: 'Priest' }),
      makePlayer('B', 7, { className: 'Bard' }),
      makePlayer('M', 3, { className: 'Mage' }),
    ];
    const stuns = (id: string, untilMs: number) => {
      const state = createPartyCombatState(party(), [makeMonster(4, { skills: [skill(id, 0)] })]);
      return stunnedBy(runTo(state, untilMs).events);
    };
    expect(stuns('silence', 2400)).toEqual([1, 7]);
    expect(stuns('shackle', 2400)).toEqual([4]);
    expect(stuns('thunderclap', 3400)).toEqual([1, 3, 4, 7]);
  });

  it('Mass Heal heals every wounded monster after its cast', () => {
    const healer = makeMonster(4, { name: 'Healer', hp: 100, skills: [skill('mass_heal', 30)] });
    const a = makeMonster(1, { name: 'Ally A', hp: 100 });
    const b = makeMonster(7, { name: 'Ally B', hp: 100 });
    const state = createPartyCombatState([knight('K', 4, { baseDamage: 0 })], [healer, a, b]);
    monsterAt(state, 4).currentHp = 20;
    monsterAt(state, 1).currentHp = 50;
    monsterAt(state, 7).currentHp = 50;
    const r = runTo(state, 3000);
    expect(ofKind(r.events, 'cast_start')).toEqual([expect.objectContaining({ skillId: 'mass_heal', durationMs: 1500 })]);
    expect(ofKind(r.events, 'heal').map(e => [e.dst!.pos, e.amount])).toEqual([[1, 30], [4, 30], [7, 30]]);
    expect(r.log).toContain('Mass Heal heals Ally A for 30 HP');
  });

  it('Frenzy raises the monster\'s damage per stack, up to the cap', () => {
    const state = createPartyCombatState([knight('K', 4, { baseDamage: 0, hp: 100000 })], [
      makeMonster(4, { damage: 10, skills: [skill('frenzy', 50, { cooldown: 0, castTime: 0 })] }),
    ]);
    const r = runTo(state, 2400);
    expect(ofKind(r.events, 'damage').filter(e => e.src?.side === 'monster')).toHaveLength(0);
    expect(monsterAt(state, 4).buffs).toEqual([expect.objectContaining({ name: 'Frenzy', stacks: 2, value: 1, remainingMs: -1 })]);
    runTo(state, 20000, r);
    expect(monsterAt(state, 4).buffs[0].stacks).toBe(MONSTER_BUFF_MAX_STACKS);
    const autos = ofKind(r.events, 'damage').filter(e => e.src?.side === 'monster' && !e.skill);
    expect(autos.length).toBeGreaterThan(0);
    expect(autos.every(e => e.amount === 10 * (1 + 0.5 * MONSTER_BUFF_MAX_STACKS))).toBe(true);
  });

  it('a buff-stripping skill removes Frenzy', () => {
    const dispel = { ...SEED_SKILLS.knight_dispel, warmup: 0 };
    const state = createPartyCombatState([knight('K', 4, { baseDamage: 1, skills: [dispel] })], [
      makeMonster(4, { damage: 10, skills: [skill('frenzy', 50, { castTime: 0 }), skill('fireball', 5)] }),
    ]);
    const r = runTo(state, 1400);
    expect(monsterAt(state, 4).buffs).toHaveLength(1);
    runUntilEvent(state, e => e.kind === 'cleanse', 10000, r);
    expect(monsterAt(state, 4).buffs).toEqual([]);
    expect(ofKind(r.events, 'cleanse')).toEqual([expect.objectContaining({ dst: { side: 'monster', pos: 4 } })]);
  });

  it.each(['cleave', 'holy_nova', 'arcane_bolt', 'crush', 'plague', 'silence', 'shackle', 'thunderclap', 'mass_heal', 'frenzy'])(
    'a telegraphed %s can be interrupted',
    id => {
      expect(getMonsterSkillCastTimeMs(skill(id))).toBeGreaterThan(0);
      const interrupter = activeSkill({
        id: 'stop', name: 'Stop', trigger: 'enemy_cast', cooldown: 100, warmup: 0, activeEffects: [{ kind: 'remove_buffs' }],
      });
      const state = createPartyCombatState([
        knight('K', 4, { baseDamage: 1, skills: [interrupter] }),
        makePlayer('P', 1, { className: 'Priest' }),
      ], [makeMonster(4, { skills: [skill(id)] }), makeMonster(1, { name: 'Wounded', hp: 100 })]);
      monsterAt(state, 1).currentHp = 50;
      const r = runTo(state, 4000);
      expect(ofKind(r.events, 'interrupt')).toEqual([expect.objectContaining({ skillId: id, countered: true })]);
      expect(ofKind(r.events, 'cast_end')).toHaveLength(0);
    },
  );
});
