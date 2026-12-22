import { describe, expect, it } from 'vitest';
import { MONSTER_SKILL_CATALOG } from '../src/systems/MonsterSkills';
import { SEED_SKILLS } from '../src/systems/SkillTypes';
import { runGoldenFights } from './combatGoldenFights';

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
