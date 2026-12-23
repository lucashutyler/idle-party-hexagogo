import { describe, expect, it } from 'vitest';
import { MONSTER_SKILL_CATALOG } from '../src/systems/MonsterSkills';
import { SEED_SKILLS } from '../src/systems/SkillTypes';
import { goldenDuelDigests, goldenEncounterDigests, runGoldenFights } from './combatGoldenFights';

// A change here means fights against monsters play differently. Seed skill edits do that on purpose; a duel edit never may.
const GOLDEN = [
  '697457dfe56a17ff', 'eb6a80c01ddeb9b3', 'd77646ce79a3a0a6', '40961ebd71476384',
  'ed603bf8db174ad4', 'aaee355f87bba707', '493ed07dad827093', 'd07d1920bc8ad9e9',
];

describe('fights against monsters', () => {
  const run = runGoldenFights();

  it('play out exactly as recorded', () => {
    expect(run.digests).toEqual(GOLDEN);
  });

  it('cover every seed skill and every monster skill', () => {
    const slotted = Object.values(SEED_SKILLS).filter(s => s.type !== 'attack');
    expect(slotted.filter(s => !run.equipped.has(s.id)).map(s => s.id)).toEqual([]);
    expect(Object.values(SEED_SKILLS).filter(s => s.type !== 'passive' && !run.skillsUsed.has(s.id)).map(s => s.id)).toEqual([]);
    expect(Object.keys(MONSTER_SKILL_CATALOG).filter(id => !run.monsterSkillsUsed.has(id))).toEqual([]);
  });

  it('end every way a fight can', () => {
    expect(run.results.victory).toBeGreaterThan(50);
    expect(run.results.defeat).toBeGreaterThan(50);
  });
});

// Recorded before fire, cold, nature and dark damage existed: content that uses none of them must never notice.
describe('content with no elements', () => {
  it('plays every seed encounter exactly as recorded', () => {
    expect(goldenEncounterDigests()).toEqual({
      crystal_caves_goblins: 'd93bc6efd2a3bda5',
      'crystal_caves_goblins resisting': '8d0758d216f77af8',
      crystal_caves_wolves: '3ed6c8bcd2289e52',
      'crystal_caves_wolves resisting': '283925c71fdd986b',
      darkwood_bandits: '8a1742c41febecbe',
      'darkwood_bandits resisting': '28a14e7c1d1df45b',
      darkwood_goblins: 'dac19c98639cf984',
      'darkwood_goblins resisting': '217373109347c360',
      darkwood_wolves: '54079970293e2c39',
      'darkwood_wolves resisting': 'a1369e4e131d1652',
      goblin_chieftain_court: '27ea4b42dc6e3546',
      'goblin_chieftain_court resisting': 'ba0951ff1cb2c626',
      hatchetmill_goblins: 'c6d0069aafada04c',
      'hatchetmill_goblins resisting': 'de28b656b15f2448',
    });
  });

  it('plays duels exactly as recorded', () => {
    expect(goldenDuelDigests()).toEqual(['d027989eec7b0c96', '78ad4017807110b7', '930b1ebe864852b0', '55400cf9c3195bff']);
  });
});
