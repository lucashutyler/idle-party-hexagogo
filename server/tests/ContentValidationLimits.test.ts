import { describe, expect, it } from 'vitest';
import type { DungeonDefinition, QuestDefinition } from '@idle-party-rpg/shared';
import { findContentAdvice } from '../src/game/ContentLint.js';
import { findContentIssues, findContentProblems } from '../src/game/ContentValidation.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

const COUNT = 5_000;

function snapshot(parts: Partial<ContentSnapshot>): ContentSnapshot {
  return {
    monsters: [], items: [{ id: 'gem', name: 'Gem', rarity: 'common' }], zones: [], encounters: [], sets: [], shops: [], recipes: [], npcs: [], quests: [], dungeons: [],
    world: { startTile: { col: 0, row: 0 }, defaultMapId: 'main', maps: [], tiles: [] },
    ...parts,
  } as unknown as ContentSnapshot;
}

const quest = (i: number, extra: Partial<QuestDefinition>): QuestDefinition => ({
  id: `q${i}`, name: `Progress: ${i}`, description: '', scope: 'solo', objectives: [], rewards: [], ...extra,
});
const quests = (extra: (i: number) => Partial<QuestDefinition>) => snapshot({ quests: Array.from({ length: COUNT }, (_, i) => quest(i, extra(i))) });
const before = (i: number, count: number) => Array.from({ length: Math.min(i, count) }, (_, n) => `q${i - 1 - n}`);

describe('checks on content made to be slow', () => {
  it.each([['a chain', 1], ['shared prerequisites', 50]])('names one prerequisite per quest in %s', (_what, width) => {
    const content = quests(i => ({ levelCap: 2, requiredLevel: i === 0 ? 9 : 1, prerequisiteQuestIds: before(i, width) }));
    content.quests!.splice(400);
    const levels = findContentProblems(content).filter(p => p.includes('could never finish'));
    expect(levels).toHaveLength(400);
    expect(levels.at(-1)).toContain('needs quest \'q0\', which requires level 9');
  });

  it('gets through thousands of linked quests, and stops listing at a thousand', () => {
    const started = performance.now();
    const issues = findContentIssues(quests(i => ({ levelCap: 2, requiredLevel: 9, prerequisiteQuestIds: before(i, 50) })));
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(issues).toHaveLength(1001);
    expect(issues.at(-1)!.message).toContain('first 1000 problems');
  });

  it('reports a circle of thousands of quests once', () => {
    const problems = findContentProblems(quests(i => ({ prerequisiteQuestIds: [`q${(i + 1) % COUNT}`] })));
    expect(problems.filter(p => p.includes('circular'))).toHaveLength(1);
  });

  it('reports separate circles each', () => {
    const problems = findContentProblems(quests(i => ({ prerequisiteQuestIds: i < 6 ? [`q${i % 2 ? i - 1 : i + 1}`] : [] })));
    expect(problems.filter(p => p.includes('circular'))).toHaveLength(3);
  });

  it('does not count up to a far away quest step', () => {
    const problems = findContentProblems(snapshot({ quests: [quest(0, { objectives: [{ kind: 'collect', itemId: 'gem', count: 1, stage: 1e12 }] })] }));
    expect(problems.filter(p => p.includes('has no objective for step'))).toHaveLength(5);
  });

  it('gives advice on thousands of shops and rooms quickly', async () => {
    const tiles = Array.from({ length: 50_000 }, (_, i) => ({ id: `t${i}`, mapId: 'main', col: i, row: 0, type: 'plains', zone: 'z', name: 'R' }));
    const shops = Array.from({ length: COUNT }, (_, i) => ({ id: `s${i}`, name: 'S', inventory: [] }));
    const started = performance.now();
    const advice = await findContentAdvice(snapshot({ shops, world: { startTile: { col: 0, row: 0 }, defaultMapId: 'main', maps: [], tiles } }));
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(advice.find(a => a.rule === 'shop-unplaced')!.ids).toHaveLength(COUNT);
  });
});

describe('reward quantities', () => {
  const rewards = (reward: object) => {
    const dungeon = { id: 'd', name: 'D', firstClearRewards: [{ itemId: 'gem', chance: 1, ...reward }], floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [], rewards: [{ itemId: 'gem', chance: 1, ...reward }] }] };
    return findContentProblems(snapshot({ dungeons: [dungeon as DungeonDefinition] })).filter(p => p.includes('Qty'));
  };

  it('refuses a dungeon reward that is not a stack', () => {
    expect(rewards({ minQty: 0, maxQty: 99 })).toEqual([]);
    expect(rewards({})).toEqual([]);
    for (const bad of [{ minQty: 1e12 }, { minQty: -1 }, { maxQty: 0 }, { maxQty: 1.5 }]) expect(rewards(bad)).toHaveLength(2);
  });

  it('refuses a quest reward that is not a stack', () => {
    const problems = (quantity: number) => findContentProblems(snapshot({ quests: [quest(0, { rewards: [{ kind: 'item', itemId: 'gem', quantity }] })] })).filter(p => p.includes('quantity'));
    expect(problems(99)).toEqual([]);
    for (const bad of [0, 100, 2.5, 1e12]) expect(problems(bad)).toEqual(['Quest \'q0\' reward 0 (item) quantity must be a whole number from 1 to 99.']);
  });
});
