import { describe, expect, it } from 'vitest';
import { SEED_MONSTERS, monsterTraits } from '../src/index';
import type { MonsterDefinition, Resistance } from '../src/index';

const resist = (damageType: Resistance['damageType'], percentReduction: number, flatReduction = 0): Resistance => ({ damageType, percentReduction, flatReduction });
const monster = (extra: Partial<MonsterDefinition>): MonsterDefinition => ({ ...SEED_MONSTERS.goblin, level: 10, resistances: undefined, skills: undefined, ...extra });

describe('monsterTraits', () => {
  it('says nothing about a plain monster', () => {
    expect(monsterTraits(monster({}))).toBeUndefined();
    expect(monsterTraits(monster({ resistances: [resist('fire', 0)] }))).toBeUndefined();
  });

  it('reads a stored null as nothing there', () => {
    const empty = { resistances: null, skills: null, level: null } as unknown as Partial<MonsterDefinition>;
    expect(monsterTraits(monster(empty))).toBeUndefined();
    expect(monsterTraits(monster({ ...empty, damageType: 'cold' }))).toEqual({ deals: ['cold'] });
  });

  it('lists the elements it attacks with, once each, and none for a monster that never attacks', () => {
    const skills = [{ skillId: 'fireball', value: 1, cooldown: 3, damageType: 'fire' as const }, { skillId: 'fireball', value: 1, cooldown: 3 }];
    expect(monsterTraits(monster({ damageType: 'cold', skills }))).toEqual({ deals: ['fire', 'cold'] });
    expect(monsterTraits(monster({ damageType: 'fire', skills, passive: true }))).toBeUndefined();
  });

  it('tells weaknesses from resistances', () => {
    expect(monsterTraits(monster({ resistances: [resist('fire', -30), resist('cold', 50), resist('physical', 0, 40), resist('holy', -5)] })))
      .toEqual({ weakTo: ['holy', 'fire'], resists: ['physical', 'cold'] });
  });

  it('weighs a flat rating against a percentage at the monster\'s own level', () => {
    expect(monsterTraits(monster({ resistances: [resist('fire', -10, 1000)] }))).toEqual({ resists: ['fire'] });
    expect(monsterTraits(monster({ resistances: [resist('fire', -90, 1)] }))).toEqual({ weakTo: ['fire'] });
  });

  it('leaves out elements that follow the magical entry, and names those that don\'t', () => {
    expect(monsterTraits(monster({ resistances: [resist('magical', 20)] }))).toEqual({ resists: ['magical'] });
    expect(monsterTraits(monster({ resistances: [resist('magical', 20), resist('cold', 0), resist('fire', -10)] })))
      .toEqual({ weakTo: ['fire'], resists: ['magical'], unaffectedBy: ['cold'] });
  });

  it('counts the first of two entries for one type, as a fight does', () => {
    expect(monsterTraits(monster({ resistances: [resist('fire', 20), resist('fire', -80)] }))).toEqual({ resists: ['fire'] });
  });
});
