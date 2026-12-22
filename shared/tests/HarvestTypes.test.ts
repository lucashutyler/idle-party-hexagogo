import { describe, expect, it } from 'vitest';
import { harvestLoot, harvestProblems, harvestSpotOf, withoutHarvestLoot } from '../src/systems/HarvestTypes';
import type { HarvestNode } from '../src/systems/HarvestTypes';

const node = (extra: Record<string, unknown> = {}): HarvestNode =>
  ({ name: 'Iron vein', waitMinutes: 60, loot: [{ itemId: 'ore', chance: 1 }], ...extra }) as HarvestNode;
const loot = (extra: Record<string, unknown>) => node({ loot: [{ itemId: 'ore', chance: 1, ...extra }] });

describe('harvestProblems', () => {
  it('accepts no node, a plain one and one that uses every field', () => {
    expect(harvestProblems(undefined)).toEqual([]);
    expect(harvestProblems(node())).toEqual([]);
    expect(harvestProblems(node({
      icon: '⛏️', verb: 'Mine', minLevel: 5, waitMinutes: 10_080,
      loot: [{ itemId: 'ore', chance: 0.01, minQty: 2, maxQty: 99, classRestriction: ['Knight'] }],
    }))).toEqual([]);
  });

  it.each([
    ['not an object', 'vein', 'object'],
    ['null', null, 'object'],
    ['no name', node({ name: ' ' }), 'name'],
    ['a long name', node({ name: 'x'.repeat(41) }), 'name'],
    ['a long verb', node({ verb: 'x'.repeat(17) }), 'verb'],
    ['an empty icon', node({ icon: '' }), 'icon'],
    ['a short wait', node({ waitMinutes: 4 }), 'waitMinutes'],
    ['a long wait', node({ waitMinutes: 10_081 }), 'waitMinutes'],
    ['a broken wait', node({ waitMinutes: 7.5 }), 'waitMinutes'],
    ['level 0', node({ minLevel: 0 }), 'minLevel'],
    ['a misspelled field', node({ wait: 5 }), "'wait'"],
    ['no loot', node({ loot: [] }), 'loot'],
    ['too much loot', node({ loot: Array(13).fill({ itemId: 'ore', chance: 1 }) }), 'loot'],
    ['loot that is no object', node({ loot: [null] }), 'loot 1'],
    ['no item', loot({ itemId: '' }), 'itemId'],
    ['chance 0', loot({ chance: 0 }), 'chance'],
    ['chance above 1', loot({ chance: 1.1 }), 'chance'],
    ['no quantity', loot({ minQty: 0 }), 'minQty'],
    ['more than a stack', loot({ maxQty: 100 }), 'maxQty'],
    ['a least above the most', loot({ minQty: 3, maxQty: 2 }), 'above maxQty'],
    ['an unknown class', loot({ classRestriction: ['Pirate'] }), 'classRestriction'],
    ['an unknown loot field', loot({ qty: 2 }), "'qty'"],
  ])('refuses %s', (_what, raw, part) => {
    const problems = harvestProblems(raw);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(part);
  });
});

describe('harvestSpotOf', () => {
  const type = { id: 'mine', harvest: node({ name: 'Type vein' }) };

  it('takes the room\'s own node, then the type\'s, and none where the room says so', () => {
    expect(harvestSpotOf({ id: 'r', harvest: node() }, type)).toMatchObject({ key: 'room:r', node: { name: 'Iron vein' } });
    expect(harvestSpotOf({ id: 'r' }, type)).toMatchObject({ key: 'type:mine', node: { name: 'Type vein' } });
    expect(harvestSpotOf({ id: 'r', harvest: 'none' }, type)).toBeNull();
    expect(harvestSpotOf({ id: 'r' }, { id: 'road' })).toBeNull();
    expect(harvestSpotOf({ id: 'r' }, undefined)).toBeNull();
    expect(harvestSpotOf(undefined, type)).toBeNull();
  });

  it('treats a malformed node as none', () => {
    expect(harvestSpotOf({ id: 'r', harvest: node({ waitMinutes: 0 }) }, type)).toBeNull();
  });
});

it('keeps the loot out of what clients see, and changes nothing else', () => {
  const room = { id: 'r', name: 'Pit', harvest: node({ verb: 'Mine', minLevel: 3 }) };
  const seen = JSON.parse(JSON.stringify(withoutHarvestLoot(room)));
  expect(seen).toEqual({ id: 'r', name: 'Pit', harvest: { name: 'Iron vein', verb: 'Mine', waitMinutes: 60, minLevel: 3 } });
  expect(room.harvest.loot).toHaveLength(1);
  const plain = { id: 'q' };
  expect(withoutHarvestLoot(plain)).toBe(plain);
  expect(withoutHarvestLoot({ harvest: 'none' as const })).toEqual({ harvest: 'none' });
});

it('lists the loot of a node, and nothing without one', () => {
  expect(harvestLoot({ harvest: node() })).toHaveLength(1);
  expect(harvestLoot({ harvest: 'none' })).toEqual([]);
  expect(harvestLoot({})).toEqual([]);
});
