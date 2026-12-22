import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeEquipmentBonuses, getItemEffectText, resolveItemVariant } from '../src/index';
import type { DamageType, ItemDefinition, SetDefinition } from '../src/index';
import { createPartyCombatState } from '../src/systems/CombatEngine';
import type { PartyCombatantInit } from '../src/systems/CombatEngine';
import { applyMonsterResistance } from '../src/systems/combat/CombatPassives';
import type { CombatEvent } from '../src/systems/CombatEvents';
import { addBonuses, describeElixirBonuses } from '../src/systems/ConsumableTypes';
import {
  DAMAGE_TYPES, ELEMENTS, ELEMENT_RESIST_FIELDS, MAX_ELEMENT_RESIST_PERCENT, damageFamily, elementResistFactor, resistanceMatrix, resistanceText,
} from '../src/systems/Elements';
import type { Element, ElementResistBonuses } from '../src/systems/Elements';
import { partyKey } from '../src/systems/Forecast';
import type { MonsterDefinition, Resistance } from '../src/systems/MonsterTypes';
import { computeActiveSetBonuses, getSetBonusText, mergeSetBonusesIntoEquip } from '../src/systems/SetTypes';
import { ALL_ACTIVE_EFFECT_KINDS, TYPED_DAMAGE_EFFECT_KINDS, ignoresResistances, validateSkillDefinition } from '../src/systems/SkillOptionCatalog';
import type { ActiveEffect, SkillDefinition } from '../src/systems/SkillTypes';
import { migrateLegacySkill } from '../src/systems/SkillTypes';
import { activeSkill, makeMonster, makePlayer, ofKind, passiveSkill, pinRandom, runTo } from './combatTestUtils';
import type { PlayerOptions } from './combatTestUtils';
import { SIDES, duelFrom, runDuel } from './duelTestUtils';
import type { Side } from './duelTestUtils';

afterEach(() => { vi.restoreAllMocks(); });

const cloak: ItemDefinition = { id: 'cloak', name: 'Cloak', rarity: 'common', equipSlot: 'back', magicReductionMax: 4, fireResistPercent: 8 };
const gem: ItemDefinition = { id: 'gem', name: 'Gem', rarity: 'common', socketable: true, fireResistPercent: 3, darkResistPercent: 2 };
const ITEMS: Record<string, ItemDefinition> = { cloak, gem };
const NO_GEAR = computeEquipmentBonuses({}, {});
const MAGIC_ARMOR = { magicReductionMin: 6, magicReductionMax: 6 };
const field = (element: Element) => `${element}ResistPercent` as const;

describe('resistance to elements', () => {
  it('adds every source, stops at the cap and leaves the other types alone', () => {
    expect(elementResistFactor('fire', { fireResistPercent: 10 }, undefined, { fireResistPercent: 15 })).toBe(0.75);
    expect(elementResistFactor('fire', { fireResistPercent: 90 })).toBe(1 - MAX_ELEMENT_RESIST_PERCENT / 100);
    expect(elementResistFactor('fire', { fireResistPercent: -20 })).toBe(1);
    expect(elementResistFactor('fire', { fireResistPercent: Number.NaN, coldResistPercent: 30 })).toBe(1);
    for (const type of ['physical', 'magical', 'holy'] as const) {
      expect(damageFamily(type)).toBe(type);
      expect(elementResistFactor(type, { fireResistPercent: 40 })).toBe(1);
    }
    expect(ELEMENTS.map(damageFamily)).toEqual(ELEMENTS.map(() => 'magical'));
  });

  it('comes from worn gear, gems, sets and elixirs, each counted once', () => {
    const upgraded = resolveItemVariant('cloak~u3~sgem', id => ITEMS[id])!;
    expect(upgraded).toMatchObject({ fireResistPercent: 11, darkResistPercent: 2 });
    const gear = computeEquipmentBonuses({ back: 'cloak' }, ITEMS);
    expect(gear.fireResistPercent).toBe(8);
    const set: SetDefinition = { id: 's', name: 'S', itemIds: ['cloak'], breakpoints: [{ piecesRequired: 1, bonuses: { fireResistPercent: 7 } }] };
    const { bonuses } = computeActiveSetBonuses({ back: 'cloak' }, { s: set }, 'Knight');
    expect(bonuses.fireResistPercent).toBe(7);
    expect(addBonuses(bonuses, { fireResistPercent: 5 }).fireResistPercent).toBe(12);
    expect(mergeSetBonusesIntoEquip(gear, bonuses).fireResistPercent).toBe(8);
  });

  it('adds no field to gear and sets without one', () => {
    const set: SetDefinition = { id: 's', name: 'S', itemIds: ['cloak'], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 7 } }] };
    const { bonuses } = computeActiveSetBonuses({ back: 'cloak' }, { s: set }, 'Knight');
    for (const name of ELEMENT_RESIST_FIELDS) {
      expect(bonuses).not.toHaveProperty(name);
      expect(NO_GEAR).not.toHaveProperty(name);
    }
  });

  it('reads out on items, sets and elixirs', () => {
    expect(getItemEffectText(cloak)).toContain('+8% Fire resistance');
    expect(getItemEffectText(gem)).toBe('In a socket: +3% Fire resistance, +2% Dark resistance');
    expect(getSetBonusText({ natureResistPercent: 5 })).toBe('+5% Nature resistance');
    expect(describeElixirBonuses({ coldResistPercent: 6 })).toBe('+6% Cold resistance');
  });
});

describe('monsters against elements', () => {
  const magical: Resistance = { damageType: 'magical', flatReduction: 0, percentReduction: 25 };
  const fire: Resistance = { damageType: 'fire', flatReduction: 0, percentReduction: -100 };

  it('meets an element with its own entry alone, else with the magical one', () => {
    expect(applyMonsterResistance(100, 'cold', [magical])).toBe(75);
    expect(applyMonsterResistance(100, 'fire', [magical, fire])).toBe(200);
    expect(applyMonsterResistance(100, 'magical', [fire, magical])).toBe(75);
    expect(applyMonsterResistance(100, 'magical', [fire])).toBe(100);
    expect(applyMonsterResistance(100, 'fire', [{ damageType: 'holy', flatReduction: 0, percentReduction: 50 }])).toBe(100);
  });

  it('shows in the matrix as it counts in a fight', () => {
    const [plain, wolf] = resistanceMatrix([{ id: 'plain', resistances: null }, { id: 'wolf', resistances: [magical, fire, { damageType: 'physical', flatReduction: 9, percentReduction: 100 }] }]);
    expect(plain.cells.map(c => c.type)).toEqual([...DAMAGE_TYPES]);
    expect(plain.cells.every(c => c.percent === 0 && c.flat === 0 && !c.fromMagical)).toBe(true);
    const cell = (type: DamageType) => wolf.cells.find(c => c.type === type);
    expect(cell('fire')).toEqual({ type: 'fire', percent: -100, flat: 0, fromMagical: false });
    expect(cell('dark')).toEqual({ type: 'dark', percent: 25, flat: 0, fromMagical: true });
    expect(cell('physical')).toEqual({ type: 'physical', percent: 75, flat: 9, fromMagical: false });
    expect([-30, 25, 0].map(resistanceText)).toEqual(['takes 30% more', 'takes 25% less', '']);
  });
});

const hits = (events: CombatEvent[]) => ofKind(events, 'damage');

function hitOnPlayer(monster: Partial<MonsterDefinition>, target: PlayerOptions = {}, allies: PartyCombatantInit[] = []): CombatEvent {
  pinRandom();
  const state = createPartyCombatState([makePlayer('A', 2, target), ...allies], [makeMonster(0, { damage: 100, ...monster })]);
  return hits(runTo(state, 8000).events).find(e => e.dst?.side === 'player')!;
}

describe('players against elements', () => {
  const bless = passiveSkill({ id: 'bless', className: 'Priest', passiveEffects: [{ kind: 'magical_reduction_party', valuePerLevel: 1 }] });
  const priest = makePlayer('P', 0, { className: 'Priest', skills: [bless] });

  it.each([...ELEMENTS])('softens %s with magic armor and Bless, then with its own resistance', element => {
    const equipBonuses = { ...NO_GEAR, ...MAGIC_ARMOR };
    const bare = hitOnPlayer({ damageType: element });
    expect(bare).toMatchObject({ dmgType: element, amount: 100 });
    const armored = hitOnPlayer({ damageType: element }, { equipBonuses }, [priest]).amount!;
    expect(armored).toBe(hitOnPlayer({ damageType: 'magical' }, { equipBonuses }, [priest]).amount);
    expect(armored).toBeLessThan(hitOnPlayer({ damageType: element }, { equipBonuses }).amount!);

    const resisting = (own: ElementResistBonuses, set?: ElementResistBonuses) =>
      hitOnPlayer({ damageType: element }, { equipBonuses: { ...NO_GEAR, ...own }, setBonuses: set }).amount;
    expect(resisting({ [field(element)]: 10 }, { [field(element)]: 15 })).toBe(75);
    expect(resisting({ [field(element)]: 40 }, { [field(element)]: 40 })).toBe(60);
    const others = Object.fromEntries(ELEMENTS.filter(e => e !== element).map(e => [field(e), 40]));
    expect(resisting(others)).toBe(100);
  });

  it('ignores physical armor, and leaves physical, magical and holy hits as they were', () => {
    expect(hitOnPlayer({ damageType: 'fire' }, { equipBonuses: { ...NO_GEAR, damageReductionMin: 50, damageReductionMax: 50 } }).amount).toBe(100);
    const equipBonuses = { ...NO_GEAR, fireResistPercent: 40, coldResistPercent: 40, natureResistPercent: 40, darkResistPercent: 40 };
    for (const damageType of ['physical', 'magical', 'holy'] as const) expect(hitOnPlayer({ damageType }, { equipBonuses }).amount).toBe(100);
  });

  it.each([['fireball', false], ['rot', true]])('lets a monster\'s %s deal another type', (skillId, overTime) => {
    const using = (damageType?: DamageType) => {
      pinRandom();
      const monster = makeMonster(0, { damage: 0, skills: [{ skillId, value: 100, cooldown: 1, ...(damageType ? { damageType } : {}) }] });
      const { events } = runTo(createPartyCombatState([makePlayer('A', 2, { equipBonuses: { ...NO_GEAR, coldResistPercent: 40 } })], [monster]), 8000);
      return hits(events).find(e => e.dst?.side === 'player' && !!e.overTime === overTime && e.skill)!;
    };
    expect(using()).toMatchObject({ dmgType: 'magical', amount: 100 });
    expect(using('cold')).toMatchObject({ dmgType: 'cold', amount: 60 });
  });
});

const ATTACK: SkillDefinition = { id: 'swing', name: 'Swing', description: '', className: 'Archer', type: 'attack', unlockLevel: 1, sortOrder: 0, charge: 0, recovery: 1 };
const FIRE_WEAK: Resistance[] = [{ damageType: 'fire', flatReduction: 0, percentReduction: -100 }];

function strikes(fighter: PartyCombatantInit, resistances?: Resistance[]): CombatEvent[] {
  pinRandom();
  const state = createPartyCombatState([fighter], [makeMonster(0, { resistances }), makeMonster(1, { resistances }), makeMonster(2, { resistances })]);
  return hits(runTo(state, 6000).events).filter(e => e.dst?.side === 'monster');
}

describe('a skill with a damage type', () => {
  const effects: ActiveEffect[] = [...ALL_ACTIVE_EFFECT_KINDS.map(kind => ({ kind })), { kind: 'damage_aoe_all', damagePerLevel: 20 }];

  it.each(effects)('deals it from $kind if that deals damage of its own', effect => {
    const cast = (damageType?: DamageType) => strikes(makePlayer('A', 2, { skills: [activeSkill({ id: 'spell', activeEffects: [effect], damageType })] })).filter(e => e.skill === 'spell');
    expect(cast('fire').some(e => e.dmgType === 'fire')).toBe(TYPED_DAMAGE_EFFECT_KINDS.includes(effect.kind));
    expect(cast('fire').every(e => e.dmgType === 'fire')).toBe(true);
    expect(cast().some(e => e.dmgType === 'fire')).toBe(false);
  });

  it('meets the enemy\'s weakness, and its damage over time does too', () => {
    const skills = [activeSkill({ id: 'burn', damageType: 'fire', activeEffects: [{ kind: 'dot_attack', dotPercent: 3, dotTicks: 3 }] })];
    const first = (resistances: Resistance[] | undefined, overTime: boolean) =>
      strikes(makePlayer('A', 2, { skills }), resistances).find(e => e.skill === 'burn' && !!e.overTime === overTime)!;
    expect(first(undefined, false)).toMatchObject({ dmgType: 'fire', amount: 10 });
    expect(first(FIRE_WEAK, false).amount).toBe(20);
    expect(first(undefined, true)).toMatchObject({ dmgType: 'fire', amount: 10 });
    expect(first(FIRE_WEAK, true).amount).toBe(20);
  });

  it.each(effects.filter(e => TYPED_DAMAGE_EFFECT_KINDS.includes(e.kind)))('gains from a weakness with $kind (per level: $damagePerLevel) unless told to ignore resistances', effect => {
    const skill = activeSkill({ id: 'spell', activeEffects: [effect], damageType: 'fire' });
    const first = (resistances?: Resistance[]) => strikes(makePlayer('A', 2, { baseDamage: 20, skills: [skill] }), resistances).find(e => e.skill === 'spell')!.amount!;
    expect(first(FIRE_WEAK) === first()).toBe(ignoresResistances(skill));
  });

  it('counts as ignoring resistances only if none of its damage meets them', () => {
    const flat: ActiveEffect = { kind: 'damage_aoe_all', damagePerLevel: 2 };
    expect(ignoresResistances({ activeEffects: [flat, { kind: 'heal_lowest' }] })).toBe(true);
    expect(ignoresResistances({ activeEffects: [flat, { kind: 'smite' }] })).toBe(false);
    expect(ignoresResistances({ activeEffects: [flat], passiveEffects: [{ kind: 'dot_on_auto' }] })).toBe(false);
    expect(ignoresResistances({ activeEffects: [{ kind: 'heal_lowest' }] })).toBe(false);
    expect(ignoresResistances({})).toBe(false);
  });

  it.each<[string, ActiveEffect, RegExp, RegExp]>([
    ['a snipe', { kind: 'ignore_dr_single' }, /for \d+ damage \(ignores DR\)/, /for \d+ cold damage \(ignores DR\)/],
    ['flat damage to all', { kind: 'damage_aoe_all', damagePerLevel: 2 }, /'s spell hits .* for \d+ damage$/, /'s spell hits .* for \d+ cold damage$/],
  ])('names the element of %s in the log, and leaves other lines as they were', (_name, effect, plain, cold) => {
    const log = (damageType?: DamageType) => {
      pinRandom();
      const skill = activeSkill({ id: 'spell', activeEffects: [effect], damageType });
      return runTo(createPartyCombatState([makePlayer('A', 2, { skills: [skill] })], [makeMonster(0)]), 6000).log;
    };
    expect(log().some(line => plain.test(line))).toBe(true);
    expect(log('magical').some(line => plain.test(line))).toBe(true);
    expect(log('cold').some(line => cold.test(line))).toBe(true);
    expect(log('cold').some(line => plain.test(line))).toBe(false);
  });

  it('names the element of a confused monster\'s blow in the log', () => {
    pinRandom();
    const skill = activeSkill({ id: 'spell', activeEffects: [{ kind: 'chaos' }] });
    const { log } = runTo(createPartyCombatState([makePlayer('A', 2, { skills: [skill] })], [makeMonster(0, { damageType: 'dark' }), makeMonster(1, { damageType: 'dark' })]), 9000);
    expect(log.filter(line => line.includes('in confusion')).every(line => /for \d+ dark damage!/.test(line))).toBe(true);
    expect(log.some(line => line.includes('in confusion'))).toBe(true);
  });

  it('sets the type of basic attacks and of the damage that spills over', () => {
    const spill = passiveSkill({ id: 'spill', passiveEffects: [{ kind: 'overflow' }] });
    pinRandom();
    const archer = { ...makePlayer('A', 2, { baseDamage: 100, skills: [spill] }), attack: { ...ATTACK, damageType: 'nature' as const } };
    const state = createPartyCombatState([archer], [makeMonster(0, { hp: 10 }), makeMonster(1)]);
    const { events, log } = runTo(state, 3000);
    const dealt = hits(events).filter(e => e.dst?.side === 'monster');
    expect(dealt.length).toBeGreaterThan(1);
    expect(dealt.some(e => e.skill === 'spill')).toBe(true);
    expect(dealt.every(e => e.dmgType === 'nature')).toBe(true);
    expect(log.some(line => /^Overflow! \d+ nature damage splashes/.test(line))).toBe(true);
  });

  it('sets the type of Ignite-like stacks, magical without one', () => {
    const stacks = (damageType?: DamageType) => strikes(makePlayer('A', 2, {
      baseDamage: 100, skills: [passiveSkill({ id: 'embers', damageType, passiveEffects: [{ kind: 'dot_on_auto', dotPercent: 0.1 }] })],
    })).find(e => e.overTime)!.dmgType;
    expect(stacks()).toBe('magical');
    expect(stacks('dark')).toBe('dark');
  });

  it('gains from Scorch by what the hit is, not by who deals it', () => {
    const scorch = passiveSkill({ id: 'scorch', passiveEffects: [{ kind: 'scorch', flatValue: 0.5 }] });
    const later = (className: 'Archer' | 'Mage', damageType?: DamageType) => {
      const dealt = strikes(makePlayer('A', 2, { className, baseDamage: 100, skills: [scorch, activeSkill({ id: 'bolt', cooldown: 1, damageType })] })).filter(e => e.skill === 'bolt');
      return dealt[dealt.length - 1].amount;
    };
    expect(later('Archer')).toBe(100);
    expect(later('Archer', 'fire')).toBe(150);
    expect(later('Mage')).toBe(150);
    expect(later('Mage', 'physical')).toBe(100);
  });

  it('keeps stacks of one name but two elements apart', () => {
    const state = createPartyCombatState([makePlayer('A', 2)], [makeMonster(0)]);
    for (const damageType of ['fire', 'cold'] as const) state.players[0].dots.push({ sourceUsername: 'm', name: 'rot', damagePerTick: 10, ticksRemaining: 1, damageType });
    expect(hits(runTo(state, 1500).events).filter(e => e.overTime).map(e => e.dmgType).sort()).toEqual(['cold', 'fire']);
  });
});

describe.each(SIDES)('a duel, attacking from side %s', (side: Side) => {
  function firstHit(attacker: PartyCombatantInit, victim: PlayerOptions): CombatEvent {
    const duel = duelFrom(side, [attacker], [makePlayer('V', 2, { baseDamage: 1, ...victim })]);
    return hits(runDuel(duel, () => 0.4, undefined, 6000).events).find(e => e.src?.side === (side === 'a' ? 'player' : 'monster') && !e.overTime)!;
  }
  const spell = (damageType?: DamageType) => makePlayer('M', 2, { className: 'Mage', baseDamage: 100, skills: [activeSkill({ id: 'bolt', className: 'Mage', cooldown: 1, damageType })] });
  const swing = (damageType?: DamageType) => ({ ...makePlayer('M', 2, { className: 'Mage', baseDamage: 100 }), attack: { ...ATTACK, damageType } });

  it.each([['a skill', spell], ['a basic attack', swing]])('%s of an element meets magic armor, then the resistance to it', (_name, attacker) => {
    const equipBonuses = { ...NO_GEAR, ...MAGIC_ARMOR };
    const magical = firstHit(attacker(), { equipBonuses: { ...equipBonuses, coldResistPercent: 40 } });
    expect(magical.dmgType).toBe('magical');
    expect(firstHit(attacker('cold'), { equipBonuses })).toMatchObject({ dmgType: 'cold', amount: magical.amount });
    expect(firstHit(attacker('cold'), { equipBonuses: { ...equipBonuses, fireResistPercent: 40 } }).amount).toBe(magical.amount);

    const bare = firstHit(attacker('cold'), {}).amount!;
    expect(bare).toBeGreaterThan(50);
    expect(firstHit(attacker('cold'), { equipBonuses: { ...NO_GEAR, coldResistPercent: 10 }, setBonuses: { coldResistPercent: 15 } }).amount).toBe(Math.floor(bare * 0.75));
    expect(firstHit(attacker('cold'), { equipBonuses: { ...NO_GEAR, coldResistPercent: 100 } }).amount).toBe(Math.floor(bare * 0.6));
  });

  it('burns the other side with an element too', () => {
    const ticking = (coldResistPercent: number) => {
      const caster = makePlayer('M', 2, { className: 'Mage', baseDamage: 100, skills: [activeSkill({ id: 'chill', damageType: 'cold', activeEffects: [{ kind: 'dot_attack', dotPercent: 3, dotTicks: 3 }] })] });
      const duel = duelFrom(side, [caster], [makePlayer('V', 2, { baseDamage: 1, equipBonuses: { ...NO_GEAR, coldResistPercent } })]);
      return hits(runDuel(duel, () => 0.4, undefined, 8000).events).find(e => e.overTime)!;
    };
    expect(ticking(0)).toMatchObject({ dmgType: 'cold' });
    expect(ticking(40).amount).toBe(Math.floor(ticking(0).amount! * 0.6));
  });
});

describe('skill checks', () => {
  const errorsOf = (changes: Partial<SkillDefinition>) => validateSkillDefinition(activeSkill({ id: 'spell', ...changes })).join(' ');

  it('takes a damage type wherever it does something', () => {
    for (const damageType of DAMAGE_TYPES) expect(errorsOf({ damageType })).toBe('');
    expect(validateSkillDefinition({ ...ATTACK, damageType: 'fire' })).toEqual([]);
    expect(validateSkillDefinition(passiveSkill({ id: 'embers', damageType: 'fire', passiveEffects: [{ kind: 'dot_on_auto', dotPercent: 0.1 }] }))).toEqual([]);
  });

  it('refuses an unknown type, and one that would do nothing', () => {
    expect(errorsOf({ damageType: 'ice' as never })).toContain('Unknown damage type "ice"');
    expect(errorsOf({ damageType: 'fire', activeEffects: [{ kind: 'heal_lowest', healMultiplier: 1 }] })).toContain('does nothing');
    expect(validateSkillDefinition(passiveSkill({ id: 'calm', damageType: 'fire', passiveEffects: [{ kind: 'stun_immune' }] })).join(' ')).toContain('does nothing');
  });

  it('keeps the type through the shape every skill is loaded in, and adds none', () => {
    expect(migrateLegacySkill(activeSkill({ id: 'spell', damageType: 'dark' })).damageType).toBe('dark');
    expect(migrateLegacySkill(activeSkill({ id: 'spell' }))).not.toHaveProperty('damageType');
  });
});

describe('forecasts', () => {
  it('tells apart parties that differ only in an element or a resistance', () => {
    const party = (damageType?: DamageType, fireResistPercent?: number) => partyKey([makePlayer('A', 2, {
      skills: [activeSkill({ id: 'bolt', ...(damageType ? { damageType } : {}) })],
      equipBonuses: { ...NO_GEAR, ...(fireResistPercent ? { fireResistPercent } : {}) },
    })]);
    expect(new Set([party(), party('fire'), party('cold'), party('fire', 5)]).size).toBe(4);
    expect(party('fire')).toBe(party('fire'));
  });
});
