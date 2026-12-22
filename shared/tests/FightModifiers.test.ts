import { describe, expect, it } from 'vitest';
import {
  MAX_BOOSTER_REWARD_PERCENT, MAX_EVENT_REWARD_PERCENT, NO_CONDITIONS, boosterRewards, boundRoomEffects, cleanRoomEffects, combatFactors,
  combineEventModifiers, describeRoomEffect, effectsOfRoom, factoredMaxHp, fightModifiers, isWindowOpen, partyDropFactor, rewardFactor,
  rewardPercentProblems, roomEffectProblems,
} from '../src/systems/FightModifiers';
import type { RoomEffect } from '../src/systems/FightModifiers';
import { ELIXIR_BONUS_FIELDS, describeElixirBonuses } from '../src/systems/ConsumableTypes';

const party: RoomEffect['target'] = { kind: 'party' };
const monsters: RoomEffect['target'] = { kind: 'monsters' };
const knight = { side: 'player', className: 'Knight' } as const;
const mage = { side: 'player', className: 'Mage' } as const;
const rat = { side: 'monster', id: 'rat' } as const;

describe('rewards', () => {
  it('pays exactly 1 without anything', () => {
    expect(rewardFactor('xpPercent', undefined)).toBe(1);
    expect(partyDropFactor(undefined, [{}])).toBe(1);
    expect(boosterRewards(undefined)).toBeUndefined();
    expect(boosterRewards({ xpPercent: 0 })).toBeUndefined();
  });

  it('caps the sum of every event at once, and each booster, wherever they are used', () => {
    const wild = { xpPercent: 900, goldPercent: 900, dropPercent: 900, monsterHpPercent: 900, monsterDamagePercent: 900 };
    const events = combineEventModifiers([wild, wild]);
    expect(events).toEqual({ ...MAX_EVENT_REWARD_PERCENT, monsterHpPercent: 100, monsterDamagePercent: 100 });
    expect(boosterRewards(wild)).toEqual(MAX_BOOSTER_REWARD_PERCENT);
    expect(rewardFactor('xpPercent', wild, wild)).toBe(1.75);
    expect(rewardFactor('goldPercent', wild, wild)).toBe(1.75);
    expect(rewardFactor('dropPercent', wild, wild)).toBe(2.25);
  });

  it('reads damaged and negative numbers as nothing', () => {
    expect(rewardFactor('xpPercent', { xpPercent: -50 }, { xpPercent: Number.NaN })).toBe(1);
    expect(combineEventModifiers([{ monsterHpPercent: -90 }])).toEqual({});
  });

  it('counts only the best drop booster in the party', () => {
    expect(partyDropFactor({ dropPercent: 50 }, [{ rewards: { dropPercent: 10 } }, { rewards: { dropPercent: 20 } }, {}])).toBe(1.7);
  });

  it('refuses percents outside the caps', () => {
    expect(rewardPercentProblems({ xpPercent: 25 }, MAX_BOOSTER_REWARD_PERCENT)).toEqual([]);
    expect(rewardPercentProblems(undefined, MAX_BOOSTER_REWARD_PERCENT)).toEqual([]);
    for (const xpPercent of [26, -1, 1.5]) expect(rewardPercentProblems({ xpPercent }, MAX_BOOSTER_REWARD_PERCENT)).toHaveLength(1);
  });
});

describe('fight modifiers', () => {
  it('is nothing at all when nothing is authored', () => {
    expect(fightModifiers(NO_CONDITIONS)).toBeUndefined();
    expect(combatFactors(undefined, rat)).toBeUndefined();
    expect(combatFactors({ monsterHpPercent: 50 }, knight)).toBeUndefined();
  });

  it('opens a window at its first hour, closes it at its last, and runs past midnight', () => {
    const night = { fromHour: 20, toHour: 6 };
    expect([19, 20, 23, 0, 5, 6].map(hour => isWindowOpen(night, hour))).toEqual([false, true, true, true, true, false]);
    const effects: RoomEffect[] = [{ target: party, damagePercent: 5, window: night }];
    expect(fightModifiers({ ...NO_CONDITIONS, utcHour: 12 }, effects)).toBeUndefined();
    expect(fightModifiers({ ...NO_CONDITIONS, utcHour: 21 }, effects)?.effects).toHaveLength(1);
  });

  it('lets a room replace or drop what its type does', () => {
    const own: RoomEffect[] = [{ target: party, hpPercent: 5 }];
    const type: RoomEffect[] = [{ target: monsters, hpPercent: 5 }];
    expect(effectsOfRoom({}, { effects: type })).toBe(type);
    expect(effectsOfRoom({ effects: own }, { effects: type })).toBe(own);
    expect(effectsOfRoom({ effects: 'none' }, { effects: type })).toEqual([]);
    expect(effectsOfRoom(undefined, undefined)).toEqual([]);
  });

  it('reaches only its target', () => {
    const modifiers = fightModifiers(NO_CONDITIONS, [
      { target: { kind: 'class', className: 'Mage' }, damagePercent: 5 },
      { target: { kind: 'monster_ids', monsterIds: ['rat'] }, speedPercent: 10 },
    ]);
    expect(combatFactors(modifiers, knight)).toBeUndefined();
    expect(combatFactors(modifiers, mage)?.damage).toBeCloseTo(1.05);
    expect(combatFactors(modifiers, rat)?.speed).toBeCloseTo(1.1);
    expect(combatFactors(modifiers, { side: 'monster', id: 'ogre' })).toBeUndefined();
  });

  it('holds unvalidated effects to every cap in the fight itself', () => {
    const wild: RoomEffect[] = Array.from({ length: 20 }, () => ({ target: party, damagePercent: 500, hpPercent: 500, speedPercent: 500 }));
    const total = boundRoomEffects(wild).reduce((sum, e) => sum + (e.damagePercent ?? 0) + (e.hpPercent ?? 0) + (e.speedPercent ?? 0), 0);
    expect(total).toBe(30);
    const hostile: RoomEffect[] = Array.from({ length: 6 }, () => ({ target: { kind: 'class', className: 'Mage' }, damagePercent: -100, hpPercent: -100 }));
    const factors = combatFactors(fightModifiers(NO_CONDITIONS, hostile), mage)!;
    expect((1 - factors.damage) + (1 - factors.hp)).toBeCloseTo(0.1);
    const monstersUp = fightModifiers({ ...NO_CONDITIONS, events: { monsterHpPercent: 100 } }, Array.from({ length: 6 }, () => ({ target: monsters, hpPercent: 15 })));
    expect(combatFactors(monstersUp, rat)?.hp).toBeCloseTo(2 * 1.2);
  });

  it('never turns a monster harmless or a harmless one into a target', () => {
    const weaker = { damage: 1, damageTaken: 1, hp: 0.8, speed: 1 };
    expect(factoredMaxHp(1, { ...weaker, hp: 2 })).toBe(1);
    expect(factoredMaxHp(2, weaker)).toBe(2);
    expect(factoredMaxHp(100, weaker)).toBe(80);
  });
});

describe('room effect checks', () => {
  const problems = (effects: unknown) => roomEffectProblems(effects);

  it('accepts what the caps allow', () => {
    expect(problems(undefined)).toEqual([]);
    expect(problems([])).toEqual([]);
    expect(problems([
      { name: 'Mist', target: party, speedPercent: -15 },
      { target: { kind: 'class', className: 'Priest' }, damagePercent: -10 },
      { target: { kind: 'monster_ids', monsterIds: ['rat'], groupName: 'Vermin' }, hpPercent: 15, window: { fromHour: 22, toHour: 4 } },
    ])).toEqual([]);
  });

  it.each([
    ['a non-list', 'none'],
    ['a non-object', [null]],
    ['no target', [{ damagePercent: 5 }]],
    ['an unknown class', [{ target: { kind: 'class', className: 'Bishop' }, damagePercent: 5 }]],
    ['no monsters', [{ target: { kind: 'monster_ids', monsterIds: [] }, damagePercent: 5 }]],
    ['too large a change', [{ target: party, damagePercent: 16 }]],
    ['a fraction', [{ target: party, damagePercent: 1.5 }]],
    ['no change', [{ target: party }]],
    ['an empty window', [{ target: party, damagePercent: 5, window: { fromHour: 3, toHour: 3 } }]],
    ['an hour past 23', [{ target: party, damagePercent: 5, window: { fromHour: 3, toHour: 24 } }]],
    ['a long name', [{ name: 'x'.repeat(41), target: party, damagePercent: 5 }]],
    ['too many', Array.from({ length: 7 }, () => ({ target: party, damagePercent: 1 }))],
    ['too much for one fighter', [{ target: party, damagePercent: -15 }, { target: { kind: 'class', className: 'Mage' }, damagePercent: -10 }]],
    ['too much against one class', [{ target: { kind: 'class', className: 'Bard' }, damagePercent: -6, hpPercent: -6 }]],
    ['too much in the party\'s favor', [{ target: party, damagePercent: 15, hpPercent: 10 }, { target: monsters, hpPercent: -10 }]],
  ])('refuses %s', (_label, effects) => expect(problems(effects)).not.toEqual([]));

  it('keeps only known fields', () => {
    expect(cleanRoomEffects([{ target: { kind: 'party', junk: 1 }, damagePercent: 5, hpPercent: 0, junk: 2 } as unknown as RoomEffect]))
      .toEqual([{ target: { kind: 'party' }, damagePercent: 5 }]);
  });

  it('reads as a sentence', () => {
    expect(describeRoomEffect({ name: 'Mist', target: { kind: 'class', className: 'Mage' }, damagePercent: 5, speedPercent: -3 })).toBe('Mist: Mages +5% damage, −3% speed');
    expect(describeRoomEffect({ target: { kind: 'monster_ids', monsterIds: ['a'], groupName: 'Undead' }, damageTakenPercent: 5 })).toBe('Undead +5% damage taken');
  });
});

it('describes a booster elixir, and keeps its percents out of the set bonuses', () => {
  const bonuses = { flatHp: 5, xpPercent: 25, dropPercent: 10 };
  const text = describeElixirBonuses(bonuses).toString();
  expect(text).toContain('+25% XP');
  expect(text).toContain('+10% item drops');
  expect(describeElixirBonuses({ xpPercent: 500 })).toBe('+25% XP');
  expect(ELIXIR_BONUS_FIELDS).not.toContain('xpPercent');
});
