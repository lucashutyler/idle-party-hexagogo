import { describe, expect, it } from 'vitest';
import {
  ROGUELIKE_LIMITS, addToPot, boonBonusesFor, buildPlayerCombatant, createRng, describeBoon, dungeonFloors, floorSources, indexItemSources, fightModifiers, NO_CONDITIONS, runForecast, potItemCount, potOf,
  roguelikeProblems, rollFloors, rollOffer, runFloors, sanitizeRoguelikeRun, tallyVotes, validateDungeonEntry,
} from '../src/index.js';
import type { DungeonDefinition, EncounterDefinition, MonsterDefinition, RoguelikeBand, RoguelikeBoon, RoguelikeRules } from '../src/index.js';

const GRID = { cols: 3, rows: 3 };

function boon(id: string, extra: Partial<RoguelikeBoon> = {}): RoguelikeBoon {
  return { id, name: id, icon: '*', weight: 1, target: { kind: 'party' }, bonuses: { damagePercent: 10 }, ...extra };
}

function makeRules(extra: Partial<RoguelikeRules> = {}): RoguelikeRules {
  return {
    floorCount: 6,
    bands: [
      { fromFloor: 5, toFloor: 6, gridShape: { cols: 2, rows: 4 }, encounterTable: [{ encounterId: 'king', weight: 1 }], isBoss: true, rewards: [{ itemId: 'crown', chance: 1 }], coinFactor: 0.5 },
      {
        fromFloor: 1, toFloor: 4, gridShape: GRID, encounterTable: [{ encounterId: 'rats', weight: 1 }, { encounterId: 'bats', weight: 1 }],
        twistChance: 0.5, twists: [{ name: 'Mist', weight: 1, effects: [{ target: { kind: 'party' }, damagePercent: -10 }] }],
      },
    ],
    boons: [boon('might'), boon('hide', { bonuses: { percentHp: 10 } }), boon('wall', { target: { kind: 'class', className: 'Knight' }, maxPicks: 2 })],
    ...extra,
  };
}

function makeDungeon(rules = makeRules(), extra: Partial<DungeonDefinition> = {}): DungeonDefinition {
  return { id: 'vault', name: 'Vault', floors: [], roguelike: rules, ...extra };
}

const problemsOf = (extra: Partial<RoguelikeRules>): string => roguelikeProblems(makeDungeon(makeRules(extra))).join(' ');

describe('drawing floors', () => {
  it('draws every floor from its own band', () => {
    const seen = new Set<string>();
    let twisted = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const floors = rollFloors(makeRules(), createRng(seed));
      expect(floors).toHaveLength(6);
      floors.forEach((floor, index) => {
        const low = index < 4;
        expect(low ? ['rats', 'bats'] : ['king']).toContain(floor.encounterId);
        expect(floor.gridShape).toEqual(low ? GRID : { cols: 2, rows: 4 });
        expect(floor.isBoss).toBe(low ? undefined : true);
        expect(floor.coinFactor).toBe(low ? undefined : 0.5);
        expect(floor.rewards?.[0].itemId).toBe(low ? undefined : 'crown');
        if (!low) expect(floor.twist).toBeUndefined();
        if (floor.twist) twisted++;
        seen.add(floor.encounterId);
      });
    }
    expect([...seen].sort()).toEqual(['bats', 'king', 'rats']);
    expect(twisted / 240).toBeGreaterThan(0.35);
    expect(twisted / 240).toBeLessThan(0.65);
  });

  it('draws the same floors from the same seed', () => {
    expect(rollFloors(makeRules(), createRng(9))).toEqual(rollFloors(makeRules(), createRng(9)));
  });

  it('keeps no reference to the content it was drawn from', () => {
    const rules = makeRules();
    const floors = rollFloors(rules, () => 0);
    rules.bands[0].rewards![0].itemId = 'changed';
    rules.bands[1].twists![0].effects[0].damagePercent = 99;
    expect(floors[5].rewards![0].itemId).toBe('crown');
    expect(floors[0].twist!.effects[0].damagePercent).toBe(-10);
  });
});

describe('reading floors', () => {
  it('gives each floor its band\'s table, in order', () => {
    expect(dungeonFloors(makeDungeon()).map(f => [f.floorNumber, f.encounterTable.length, !!f.isBoss])).toEqual([[1, 2, false], [2, 2, false], [3, 2, false], [4, 2, false], [5, 1, true], [6, 1, true]]);
  });

  it('leaves a dungeon with fixed floors as it is', () => {
    const floors = [{ floorNumber: 1, gridShape: GRID, encounterTable: [] }];
    const fixed: DungeonDefinition = { id: 'd', name: 'D', floors };
    expect(dungeonFloors(fixed)).toBe(floors);
    expect(runFloors(fixed, {})).toBe(floors);
    expect(floorSources(fixed)).toEqual(floors);
    expect(roguelikeProblems(fixed)).toEqual([]);
  });

  it('gives a run the floors it drew', () => {
    const floors = rollFloors(makeRules(), () => 0);
    const run = runFloors(makeDungeon(), { roguelike: { id: 'r', floors, boonIds: [], pot: {} } });
    expect(run[0]).toMatchObject({ floorNumber: 1, encounterTable: [{ encounterId: 'rats', weight: 1 }], twist: { name: 'Mist' } });
    expect(run[5]).toMatchObject({ floorNumber: 6, encounterTable: [{ encounterId: 'king', weight: 1 }], isBoss: true });
  });

  it('lists a band\'s rewards once, with the floors that pay them', () => {
    const none = { monsters: [], shops: [], recipes: [], quests: [], items: [], tileTypes: [], rooms: [] };
    const index = indexItemSources({ ...none, dungeons: [makeDungeon()] });
    expect(index.get('crown')).toEqual([expect.objectContaining({ kind: 'dungeon', id: 'vault', floor: 5, toFloor: 6 })]);
  });

  it('lets a party into a roguelike dungeon, and not into a broken one', () => {
    const members = [{ username: 'a', level: 1, className: 'Knight', hasRequiredItem: true }];
    expect(validateDungeonEntry(makeDungeon(), members)).toBeNull();
    expect(validateDungeonEntry(makeDungeon(makeRules({ bands: [] })), members)).not.toBeNull();
  });

  it('forecasts every floor from its band, and a floor\'s own changes when given them', () => {
    const monsters: Record<string, MonsterDefinition> = { rat: { id: 'rat', name: 'Rat', hp: 40, damage: 1, damageType: 'physical', xp: 1, goldMin: 0, goldMax: 0 } };
    const pack = (id: string): EncounterDefinition => ({ id, name: id, type: 'random', monsterPool: [{ monsterId: 'rat', min: 1, max: 1 }] });
    const encounters = { rats: pack('rats'), bats: pack('bats'), king: pack('king') };
    const player = buildPlayerCombatant({ username: 'a', className: 'Knight', level: 5, equipment: {}, equippedSkills: [], gridPosition: 4 } as never, { items: {}, sets: {}, skills: {} } as never);
    const input = { kind: 'dungeon' as const, players: [player], dungeon: makeDungeon(), monsters, encounters };
    const usual = runForecast(input, { key: 'k', maxSims: 30 });
    expect(usual.floors!.map(floor => floor.floor)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(usual.winPct).toBe(100);

    const slowed = fightModifiers(NO_CONDITIONS, [{ target: { kind: 'monsters' }, hpPercent: 20 }]);
    const changed = runForecast({ ...input, floorModifiers: usual.floors!.map(() => slowed) }, { key: 'k', maxSims: 30 });
    expect(changed.medianMs).toBeGreaterThan(usual.medianMs!);
  });
});

describe('boons', () => {
  it('never offers a boon for an absent class, or one taken as often as allowed', () => {
    for (let seed = 1; seed <= 40; seed++) {
      expect(rollOffer(makeRules(), [], ['Mage'], createRng(seed)).sort()).toEqual(['hide', 'might']);
      expect(rollOffer(makeRules(), ['might', 'wall'], ['Knight'], createRng(seed)).sort()).toEqual(['hide', 'wall']);
      expect(rollOffer(makeRules({ choices: 2 }), [], ['Knight'], createRng(seed))).toHaveLength(2);
    }
    expect(rollOffer(makeRules(), ['might', 'hide', 'wall', 'wall'], ['Knight'], Math.random)).toEqual([]);
  });

  it('counts votes, breaking a tie by the owner and then by the order', () => {
    const boonIds = ['a', 'b', 'c'];
    expect(tallyVotes({ boonIds, votes: { x: 'c', y: 'c', o: 'a' } }, 'o')).toBe('c');
    expect(tallyVotes({ boonIds, votes: { x: 'b', o: 'c' } }, 'o')).toBe('c');
    expect(tallyVotes({ boonIds, votes: { x: 'c', y: 'b' } }, 'o')).toBe('b');
    expect(tallyVotes({ boonIds, votes: { x: 'c', y: 'c', z: 'b', w: 'b', o: 'a' } }, 'o')).toBe('b');
    expect(tallyVotes({ boonIds, votes: {} }, 'o')).toBe('a');
    expect(tallyVotes({ boonIds: [], votes: {} }, undefined)).toBeUndefined();
  });

  it('adds up what was taken, for the class it is for', () => {
    const rules = makeRules();
    const taken = ['might', 'wall', 'wall', 'gone'];
    expect(boonBonusesFor('Knight', taken, rules)).toMatchObject({ damagePercent: 30 });
    expect(boonBonusesFor('Mage', taken, rules)).toMatchObject({ damagePercent: 10 });
    expect(boonBonusesFor('Mage', ['wall'], rules)).toBeUndefined();
    expect(describeBoon(rules.boons[2])).toMatch(/^Knights: .*10%/);
  });

  it('reach the fighter as set bonuses do', () => {
    const source = { username: 'a', className: 'Knight', level: 5, equipment: {}, equippedSkills: [], gridPosition: 4 };
    const content = { items: {}, sets: {}, skills: {} };
    const plain = buildPlayerCombatant(source as never, content as never);
    const boosted = buildPlayerCombatant({ ...source, extraBonuses: { percentHp: 20, damagePercent: 5 } } as never, content as never);
    expect(boosted.maxHp).toBe(Math.floor(plain.maxHp * 1.2));
    expect(boosted.setBonuses?.damagePercent).toBe(5);
  });
});

describe('the pot', () => {
  it('adds up coins and items for each player', () => {
    const run = { pot: {} };
    addToPot(run, 'a', 5, [{ itemId: 'gem', quantity: 2, monsterId: 'rat' }]);
    addToPot(run, 'a', 3, [{ itemId: 'gem', quantity: 1 }]);
    expect(potOf(run, 'a')).toEqual({ gold: 8, items: { gem: 3 }, drops: { rat: { gem: 2 } } });
    expect(potItemCount(potOf(run, 'a'))).toBe(3);
    expect(potOf(run, 'constructor')).toEqual({ gold: 0, items: {} });
  });
});

describe('reading a run from a save', () => {
  const saved = () => ({
    id: 'r', floors: rollFloors(makeRules(), () => 0), boonIds: ['might', 'gone'],
    offer: { id: 'o', boonIds: ['hide', 'wall'], endsAt: 5, votes: { a: 'hide', b: 'gone' } },
    pot: { a: { gold: 4, items: { gem: 2, bad: -1 } } },
  });

  it('keeps a good run, without boons and votes that no longer exist', () => {
    const raw = saved();
    expect(sanitizeRoguelikeRun(JSON.parse(JSON.stringify(raw)), makeRules())).toEqual({
      ...raw, boonIds: ['might'], offer: { ...raw.offer, votes: { a: 'hide' } }, pot: { a: { gold: 4, items: { gem: 2 } } },
    });
  });

  it.each([null, 'x', { id: 'o' }, { id: 'o', boonIds: ['gone'], endsAt: 1, votes: {} }, { id: 'o', boonIds: 'hide', endsAt: 1 }])('drops the offer %j', (offer) => {
    expect(sanitizeRoguelikeRun({ ...saved(), offer }, makeRules())).not.toHaveProperty('offer');
  });

  it('keeps the pot of a run whose floors or rules are gone', () => {
    expect(sanitizeRoguelikeRun({ ...saved(), floors: [7] }, undefined)).toMatchObject({ floors: [], boonIds: [], pot: { a: { gold: 4 } } });
    expect(sanitizeRoguelikeRun('junk', makeRules())).toBeUndefined();
  });
});

describe('what a roguelike dungeon may be', () => {
  const band = (extra: Partial<RoguelikeBand>): RoguelikeBand => ({ fromFloor: 1, toFloor: 6, gridShape: GRID, encounterTable: [{ encounterId: 'rats', weight: 1 }], ...extra });

  it('accepts a sound one', () => {
    expect(roguelikeProblems(makeDungeon())).toEqual([]);
  });

  it('refuses floors and roguelike together', () => {
    expect(roguelikeProblems(makeDungeon(makeRules(), { floors: [{ floorNumber: 1, gridShape: GRID, encounterTable: [] }] })).join()).toContain('both floors and roguelike');
  });

  it.each([
    [{ floorCount: ROGUELIKE_LIMITS.floorCount.max + 1 }, 'floorCount'],
    [{ floorCount: 5 }, 'past the last floor'],
    [{ floorCount: 7 }, 'cover floor 7 once (0 do)'],
    [{ bands: [band({}), band({ fromFloor: 6 })] }, 'cover floor 6 once (2 do)'],
    [{ bands: [band({ fromFloor: 3, toFloor: 1 })] }, 'toFloor not below'],
    [{ bands: [] }, 'bands must be a list'],
    [{ bands: [band({ encounterTable: [] })] }, 'at least one encounter'],
    [{ bands: [band({ gridShape: { cols: 9, rows: 1 } })] }, 'gridShape'],
    [{ bands: [band({ xpFactor: 2 })] }, 'xpFactor'],
    [{ bands: [band({ twistChance: 0.5 })] }, 'no twists'],
    [{ bands: [band({ twists: [{ name: 'M', weight: 1, effects: [{ target: { kind: 'party' }, hpPercent: 5 }] }] })] }, 'never come up'],
    [{ bands: [band({ twistChance: 1, twists: [{ name: 'M', weight: 1, effects: [{ target: { kind: 'party' }, hpPercent: 5, window: { fromHour: 1, toHour: 2 } }] }] })] }, 'window'],
    [{ bands: [band({ twistChance: 1, twists: [{ name: 'M', weight: 1, effects: [{ target: { kind: 'party' }, hpPercent: 9999 }] }] })] }, 'twist 1'],
    [{ choices: 4 }, 'choices'],
    [{ boons: [boon('a')] }, 'boons must be a list'],
    [{ boons: [boon('a'), boon('a'), boon('b')] }, "two boons called 'a'"],
    [{ boons: [boon('a'), boon('b', { target: { kind: 'class', className: 'Mage' } })] }, 'lone Knight'],
    [{ boons: [boon('a'), boon('b', { bonuses: { damagePercent: 26 } })] }, 'at most 25'],
    [{ boons: [boon('a'), boon('b', { bonuses: { fireResistPercent: 26 } })] }, 'at most 25'],
    [{ boons: [boon('a'), boon('b', { bonuses: { cooldownReduction: 3 } })] }, 'at most 2'],
    [{ boons: [boon('a'), boon('b', { bonuses: { percentHp: 1.5 } })] }, 'whole number'],
    [{ boons: [boon('a'), boon('b', { bonuses: { bonusAttackMin: 5, bonusAttackMax: 2 } })] }, 'must not be above'],
    [{ boons: [boon('a'), boon('b', { bonuses: { grantedSkillIds: ['x'] } as never })] }, "can't grant skills"],
    [{ boons: [boon('a'), boon('b', { bonuses: {} })] }, 'gives nothing'],
    [{ boons: [boon('a'), boon('b', { maxPicks: 6 })] }, 'maxPicks'],
    [{ boons: [boon('a'), boon('b', { weight: 0 })] }, 'weight'],
    [{ boons: [boon('a'), boon('constructor')] }, 'id must be'],
    [{ boons: [boon('a'), null as never] }, 'must be an object'],
  ] as [Partial<RoguelikeRules>, string][])('refuses %j', (extra, reason) => {
    expect(problemsOf(extra)).toContain(reason);
  });

  it('only counts the classes that may enter', () => {
    const boons = [boon('a'), boon('b', { target: { kind: 'class', className: 'Knight' } })];
    expect(roguelikeProblems(makeDungeon(makeRules({ boons }), { entryRequirements: { requiredClasses: ['Knight'] } }))).toEqual([]);
  });
});
