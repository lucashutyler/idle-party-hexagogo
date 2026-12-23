import { describe, expect, it } from 'vitest';
import { applyReputation, factionProblems, factionTierAt, monsterReputationProblems, reputationRefusal, reputationRequirementProblems, titlesEarned } from '../src/systems/FactionTypes.js';
import type { FactionDefinition, ReputationChange, ReputationContext, ReputationSource } from '../src/systems/FactionTypes.js';
import { canAcceptQuest } from '../src/systems/QuestTypes.js';
import type { QuestDefinition } from '../src/systems/QuestTypes.js';
import { pricedShop, shopGateProblems, shopPriceProblems, shopStandingRefusal } from '../src/systems/ShopTypes.js';
import type { ShopDefinition } from '../src/systems/ShopTypes.js';

const faction = (id: string, changes: object = {}): FactionDefinition => ({
  id, name: `The ${id}`, description: 'Probe.', min: -100, max: 100, killFloor: -30, killCap: 40,
  tiers: [{ name: 'Low', at: -100 }, { name: 'Mid', at: 0 }, { name: 'High', at: 50, cosmeticId: 'early' }], ...changes,
}) as FactionDefinition;
const FACTIONS: Record<string, FactionDefinition> = {
  owls: faction('owls', { opposes: [{ factionId: 'rats', percent: 50 }] }),
  rats: faction('rats', { opposes: [{ factionId: 'owls', percent: 100 }, { factionId: 'gone', percent: 100 }] }),
};
const factionOf = (id: string) => FACTIONS[id];
const after = (standings: Record<string, number>, source: ReputationSource, ...changes: [string, number][]) =>
  Object.fromEntries(applyReputation(standings, changes.map(([factionId, amount]): ReputationChange => ({ factionId, amount })), factionOf, source).map(m => [m.factionId, m.after]));

describe('applyReputation', () => {
  it.each<[string, Record<string, number>, ReputationSource, [string, number][], Record<string, number>]>([
    ['a kill stops at killCap', { owls: 39 }, 'kill', [['owls', 5]], { owls: 40, rats: -2 }],
    ['a quest goes past it, to max', { owls: 39 }, 'quest', [['owls', 500]], { owls: 100, rats: -100 }],
    ['a kill stops at killFloor', { owls: -29 }, 'kill', [['owls', -5]], { owls: -30 }],
    ['a quest goes past that, to min', { owls: -29 }, 'quest', [['owls', -500]], { owls: -100 }],
    ['a kill takes nothing below the floor', { owls: -60 }, 'kill', [['owls', -5]], {}],
    ['a kill can climb back from below the floor', { owls: -60 }, 'kill', [['owls', 2]], { owls: -58, rats: -1 }],
    ['a kill adds nothing over the cap', { owls: 60, rats: -30 }, 'kill', [['owls', 5]], {}],
    ['a rival loses a share, rounded down', {}, 'kill', [['owls', 3]], { owls: 3, rats: -1 }],
    ['a share under 1 costs nothing', {}, 'kill', [['owls', 1]], { owls: 1 }],
    ['a loss gives a rival nothing', {}, 'kill', [['owls', -4]], { owls: -4 }],
    ['one step only', { rats: 0 }, 'quest', [['rats', 10]], { rats: 10, owls: -10 }],
    ['a faction gone from content is passed over', {}, 'quest', [['gone', 10]], {}],
    ['changes that cancel out move nothing', {}, 'kill', [['owls', 4], ['owls', -4]], {}],
  ])('%s', (_what, standings, source, changes, expected) => {
    expect(after(standings, source, ...changes)).toEqual(expected);
  });

  it('counts an event as one sum, whatever the order', () => {
    const changes: [string, number][] = [['owls', 1], ['rats', 6], ['owls', 1], ['owls', 1]];
    expect(after({}, 'kill', ...changes)).toEqual({ owls: -3, rats: 5 });
    expect(after({}, 'kill', ...changes.reverse())).toEqual({ owls: -3, rats: 5 });
  });

  it('says which tiers it moved between', () => {
    expect(applyReputation({}, [{ factionId: 'owls', amount: 50 }], factionOf, 'quest')).toEqual([
      { factionId: 'owls', before: 0, after: 50, tierBefore: 1, tierAfter: 2 }, { factionId: 'rats', before: 0, after: -25, tierBefore: 1, tierAfter: 0 },
    ]);
  });

  it('is not fooled by a faction named like a built-in', () => {
    const odd = faction('constructor');
    expect(applyReputation({}, [{ factionId: 'constructor', amount: 5 }], () => odd, 'quest')).toMatchObject([{ before: 0, after: 5 }]);
  });
});

describe('tiers, titles and gates', () => {
  it('finds the tier on both sides of a border', () => {
    expect([-100, -1, 0, 49, 50, 100].map(standing => factionTierAt(FACTIONS.owls, standing))).toEqual([0, 0, 1, 1, 2, 2]);
    expect([49, 50].map(standing => titlesEarned(FACTIONS.owls, standing))).toEqual([[], ['early']]);
  });

  it('opens a gate at the tier and keeps a broken one shut', () => {
    const at = (owls: number, required = { factionId: 'owls', tier: 2 }) => reputationRefusal(required, { standings: { owls }, factionOf });
    expect(at(49)).toBe('Needs High with The owls.');
    expect(at(50)).toBeNull();
    expect(at(100, { factionId: 'gone', tier: 0 })).toBe('Nobody can get this right now.');
    expect(at(100, { factionId: 'owls', tier: 7 })).toBe('Nobody can get this right now.');
    expect(reputationRefusal(undefined, { standings: {}, factionOf })).toBeNull();
  });

  it('holds back a quest, also where no standing is known', () => {
    const quest = { id: 'q', name: 'Q', description: '', scope: 'party_shared', objectives: [], rewards: [], requiredReputation: { factionId: 'owls', tier: 2 } } as QuestDefinition;
    const can = (reputation?: ReputationContext) => canAcceptQuest(quest, { playerLevel: 1, activeQuestIds: new Set(), completedQuestIds: new Set(), reputation });
    expect([can({ standings: { owls: 50 }, factionOf }), can({ standings: { owls: 49 }, factionOf })]).toEqual([null, 'Needs High with The owls.']);
    expect(can()).toEqual(expect.any(String));
  });

  it('holds back a shop as a whole, and single goods in it', () => {
    const gate = (tier: number) => ({ factionId: 'owls', tier });
    const shop: ShopDefinition = {
      id: 's', name: 'S', requiredReputation: gate(1), inventory: [{ itemId: 'lamp', price: 1, requiredReputation: gate(2) }, { itemId: 'rope', price: 1 }],
      cosmetics: [{ cosmeticId: 'moss', price: 1, requiredReputation: gate(9) }],
      diceTable: { stakes: [5], dailyStakeLimit: 5, evenPays: 2, sevenPays: 5, requiredReputation: gate(2) },
    };
    const refusal = (owls: number, line?: object) => shopStandingRefusal(shop, line, { standings: { owls }, factionOf });
    expect(shopPriceProblems(shop)).toEqual([]);
    expect(refusal(-1, shop.inventory[1])).toBe('Needs Mid with The owls.');
    expect([refusal(0, shop.inventory[1]), refusal(0)]).toEqual([null, null]);
    expect([refusal(0, shop.inventory[0]), refusal(0, shop.diceTable)]).toEqual(Array(2).fill('Needs High with The owls.'));
    expect(shopGateProblems(shop, factionOf).join()).toMatch(/moss.*tier 9/);
    const priced = pricedShop(shop, { lamp: { id: 'lamp', value: 1 }, rope: { id: 'rope', value: 1 } } as never, () => ({ id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] }));
    expect(priced).toMatchObject({ requiredReputation: gate(1), inventory: [{ requiredReputation: gate(2) }, {}], cosmetics: [{ requiredReputation: gate(9) }], diceTable: { requiredReputation: gate(2) } });
    expect(shopPriceProblems({ ...shop, requiredReputation: { factionId: 'owls' } } as never).join()).toContain('requiredReputation must be');
  });
});

describe('factionProblems', () => {
  it('accepts sound ones', () => {
    expect(Object.values(FACTIONS).flatMap(factionProblems)).toEqual([]);
    expect(factionProblems(faction('a', { min: 0, killFloor: 0, tiers: [{ name: 'A', at: 0 }, { name: 'B', at: 100 }], icon: '🦉' }))).toEqual([]);
  });

  it.each([
    [{ colour: 1 }, 'colour'], [{ name: '' }, 'name'], [{ icon: 'owl' }, 'icon'], [{ min: 5 }, 'min and max'], [{ min: 0, max: 0 }, 'min and max'], [{ max: 1.5 }, 'min and max'],
    [{ killFloor: -101 }, 'killFloor'], [{ killCap: 101 }, 'killCap'], [{ tiers: 'x' }, 'tiers'], [{ tiers: [{ name: 'A', at: -100 }] }, 'tiers'],
    [{ tiers: [{ name: 'A', at: -50 }, { name: 'B', at: 0 }] }, 'start at min'], [{ tiers: [{ name: 'A', at: -100 }, { name: 'B', at: -100 }] }, 'higher'],
    [{ tiers: [{ name: 'A', at: -100 }, { name: 'B', at: 101 }] }, 'above max'], [{ tiers: [{ name: 'A', at: -100 }, { name: 'B', at: 0, cosmeticId: 'early' }] }, 'title'],
    [{ tiers: [{ name: 'A', at: -100 }, null] }, 'tier'], [{ opposes: [{ factionId: 'a', percent: 5 }] }, 'itself'], [{ opposes: [{ factionId: 'b', percent: 0 }] }, 'percent'],
    [{ opposes: [{ factionId: 'b', percent: 5 }, { factionId: 'b', percent: 5 }] }, 'more than once'],
  ])('refuses %j', (changes, problem) => {
    expect(factionProblems(faction('a', changes)).join()).toContain(problem);
  });

  it.each([[null], [5], [[]], [{}]])('survives %j', (raw) => {
    expect(factionProblems(raw)).not.toEqual([]);
  });
});

describe('what names a faction', () => {
  it('checks a monster\'s changes', () => {
    const change = (factionId: unknown, amount: unknown) => ({ factionId, amount });
    expect(monsterReputationProblems([change('a', 1), change('b', -2)])).toEqual([]);
    for (const bad of ['x', [change('a', 0)], [change('a', 0.5)], [change('', 1)], [change('a', 1), change('a', 2)], Array.from({ length: 5 }, (_, i) => change(`f${i}`, 1)), [null]]) {
      expect(monsterReputationProblems(bad)).not.toEqual([]);
    }
  });

  it('checks a gate', () => {
    expect(reputationRequirementProblems({ factionId: 'a', tier: 0 })).toEqual([]);
    for (const bad of [null, 5, {}, { factionId: 'a' }, { factionId: 'a', tier: -1 }, { factionId: 'a', tier: 1.5 }, { factionId: 'a', tier: 1, extra: 1 }]) {
      expect(reputationRequirementProblems(bad)).not.toEqual([]);
    }
  });
});
