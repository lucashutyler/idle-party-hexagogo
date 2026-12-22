import { describe, it, expect } from 'vitest';
import type { DungeonDefinition, QuestDefinition, QuestObjective, ZoneDefinition } from '@idle-party-rpg/shared';
import { findContentProblems, formatPublishRefusal } from '../src/game/ContentValidation.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { fakeWorldMeta } from './testGrids.js';

describe('formatPublishRefusal', () => {
  it('lists every problem when there are only a few', () => {
    expect(formatPublishRefusal(['A is broken.', 'B is broken.'])).toBe(
      "Can't publish: the draft has 2 problem(s). A is broken. B is broken.",
    );
  });

  it('shows the first five problems and counts the rest', () => {
    const problems = Array.from({ length: 8 }, (_, i) => `P${i}.`);
    expect(formatPublishRefusal(problems)).toBe(
      "Can't publish: the draft has 8 problem(s). P0. P1. P2. P3. P4. (+3 more)",
    );
  });
});

describe('zone and floor pay fields', () => {
  const zone = (extra: object) => ({ id: 'isle', displayName: 'Isle', levelRange: [1, 2], encounterTable: [], ...extra }) as ZoneDefinition;
  const dungeon = (extra: object) => ({
    id: 'den',
    name: 'Den',
    floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [], ...extra }],
  }) as unknown as DungeonDefinition;
  const problems = (zones: ZoneDefinition[], dungeons: DungeonDefinition[]) => findContentProblems({
    monsters: [], items: [], zones, encounters: [], skills: [], dungeons,
    world: { tiles: [], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
  } as unknown as ContentSnapshot).filter(p => /starterZone|Factor/.test(p));

  it('accepts absent and valid values', () => {
    expect(problems([zone({}), zone({ starterZone: true }), zone({ starterZone: false })], [dungeon({}), dungeon({ xpFactor: 0, coinFactor: 1 }), dungeon({ xpFactor: 0.03 })])).toEqual([]);
  });

  it.each([1.5, -0.1, 'half', null, Number.NaN])('calls a floor factor of %s a problem', (bad) => {
    expect(problems([], [dungeon({ xpFactor: bad })]).join()).toMatch(/xpFactor must be a number from 0 to 1/);
    expect(problems([], [dungeon({ coinFactor: bad })]).join()).toMatch(/coinFactor must be a number from 0 to 1/);
  });

  it('calls a starter zone flag that is not a boolean a problem', () => {
    expect(problems([zone({ starterZone: 1 })], []).join()).toMatch(/starterZone must be true or false/);
  });
});

describe('dungeon distinct-class rule', () => {
  const problems = (entryRequirements: object) => findContentProblems({
    monsters: [], items: [], zones: [], encounters: [], skills: [],
    dungeons: [{ id: 'den', name: 'Den', floors: [], entryRequirements }],
    world: { tiles: [], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
  } as unknown as ContentSnapshot).filter(p => p.includes('DistinctClasses'));

  it('accepts whole numbers 1-5 with min <= max', () => {
    expect(problems({ minDistinctClasses: 1, maxDistinctClasses: 5 })).toEqual([]);
    expect(problems({ maxDistinctClasses: 1 })).toEqual([]);
  });

  it('flags out-of-range values and min above max', () => {
    expect(problems({ minDistinctClasses: 7 })).toEqual([
      "Dungeon 'den' entryRequirements.minDistinctClasses must be a whole number from 1 to 5, or omitted (got 7).",
    ]);
    expect(problems({ minDistinctClasses: 3, maxDistinctClasses: 2 }).join()).toMatch(/must not be above maxDistinctClasses/);
  });
});

describe('quest objectives', () => {
  const problems = (objectives: object[], extra: Partial<QuestDefinition> = {}) => findContentProblems({
    monsters: [{ id: 'goblin' }],
    items: [],
    zones: [{ id: 'wood', displayName: 'Wood', levelRange: [1, 2], encounterTable: [] }],
    encounters: [],
    skills: [],
    dungeons: [{ id: 'crypt', name: 'Crypt', floors: [] }],
    quests: [{ id: 'q', name: 'Q', description: '', scope: 'party_shared', objectives: objectives as QuestObjective[], rewards: [], ...extra }],
    world: { tiles: [{ id: 'well', mapId: 'main', col: 0, row: 0, type: 'plains', zone: 'wood', name: 'Well' }], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
  } as unknown as ContentSnapshot).filter(p => p.startsWith("Quest 'q'"));

  it('accepts hunts, clears, party rules and gapless stages', () => {
    expect(problems([
      { kind: 'hunt', count: 50, monsterIds: ['goblin'], zoneId: 'wood', party: { minPlayers: 3, noHires: true } },
      { kind: 'hunt', count: 5, tier: 'elite', stage: 2 },
      { kind: 'clear', dungeonId: 'crypt', count: 1, stage: 3 },
      { kind: 'kill', monsterId: 'goblin', count: 1, stage: 3, party: { noHires: true } },
    ], { stageTexts: ['Thin them out.', 'Now the big ones.', 'Finish it.'] })).toEqual([]);
  });

  it('leaves a quest with no objectives alone', () => {
    expect(problems([])).toEqual([]);
  });

  it('flags unknown monsters, zones and dungeons', () => {
    expect(problems([
      { kind: 'hunt', count: 1, monsterIds: ['goblin', 'ghost'] },
      { kind: 'hunt', count: 1, zoneId: 'nowhere' },
      { kind: 'clear', dungeonId: 'vault', count: 1 },
    ])).toEqual([
      "Quest 'q' objective 0 (hunt) references unknown monster 'ghost'.",
      "Quest 'q' objective 1 (hunt) references unknown zone 'nowhere'.",
      "Quest 'q' objective 2 (clear) references unknown dungeon 'vault'.",
    ]);
  });

  it('flags a hunt with no filter, a bad tier and bad counts', () => {
    expect(problems([{ kind: 'hunt', count: 1 }]).join()).toMatch(/needs monsterIds, tier or zoneId/);
    expect(problems([{ kind: 'hunt', count: 1, tier: 'huge' }]).join()).toMatch(/tier must be one of trash, elite, boss, raid/);
    expect(problems([{ kind: 'hunt', count: 0, tier: 'boss' }]).join()).toMatch(/count must be a whole number of 1 or more/);
    expect(problems([{ kind: 'clear', dungeonId: 'crypt' }]).join()).toMatch(/count must be a whole number of 1 or more/);
  });

  it.each([0, 6, 2.5, 'two'])('flags party.minPlayers of %s', (minPlayers) => {
    expect(problems([{ kind: 'kill', monsterId: 'goblin', count: 1, party: { minPlayers } }]).join()).toMatch(/party\.minPlayers must be a whole number from 1 to 5/);
  });

  it('flags a bad stage, a gap in the stages and too many stage texts', () => {
    expect(problems([{ kind: 'visit', tileId: 'well', stage: 1.5 }]).join()).toMatch(/stage must be a whole number of 1 or more/);
    expect(problems([{ kind: 'visit', tileId: 'well' }, { kind: 'visit', tileId: 'well', stage: 3 }])).toEqual([
      "Quest 'q' has no objective for step 2 of 3; number stages 1, 2, 3 without gaps.",
    ]);
    expect(problems([{ kind: 'visit', tileId: 'well' }], { stageTexts: ['One.', 'Two.'] })).toEqual([
      "Quest 'q' has 2 stageTexts for 1 step(s).",
    ]);
  });
});

describe('crafting content', () => {
  const problems = (parts: Partial<ContentSnapshot>) => findContentProblems({
    monsters: [], items: [], zones: [], encounters: [], skills: [], dungeons: [], recipes: [], shops: [],
    world: { tiles: [], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
    ...parts,
  } as unknown as ContentSnapshot).filter(p => !p.includes('start tile'));
  const upgrade = { id: 'up', name: 'Up', durationSeconds: 5, ingredients: [], enhance: { action: 'upgrade', toLevel: 1 } };

  it('accepts a making recipe, an enhancement and a shop service', () => {
    expect(problems({
      items: [{ id: 'bar', name: 'Bar', rarity: 'common', material: 'metal' }],
      recipes: [upgrade, { id: 'smelt', name: 'Smelt', durationSeconds: 5, ingredients: [], result: { itemId: 'bar', quantity: 1 } }],
      shops: [{ id: 'smithy', name: 'Smithy', inventory: [], services: [{ recipeId: 'up', price: 5 }] }],
    } as unknown as Partial<ContentSnapshot>)).toEqual([]);
  });

  it('flags a recipe with neither or both outcomes, and a bad upgrade level', () => {
    const found = problems({
      items: [{ id: 'bar', name: 'Bar', rarity: 'common' }],
      recipes: [
        { id: 'none', name: 'None', durationSeconds: 5, ingredients: [] },
        { ...upgrade, id: 'both', result: { itemId: 'bar', quantity: 1 } },
        { ...upgrade, id: 'high', enhance: { action: 'upgrade', toLevel: 4 } },
      ],
    } as unknown as Partial<ContentSnapshot>).join(' ');
    expect(found).toMatch(/'none' needs a result item or an enhancement/);
    expect(found).toMatch(/'both' has both/);
    expect(found).toMatch(/'high' upgrade needs a target level from 1 to 3/);
  });

  it('flags reserved characters in item ids and a service that makes items', () => {
    const found = problems({
      items: [{ id: 'bad~id', name: 'Bad', rarity: 'common' }, { id: 'bar', name: 'Bar', rarity: 'common' }],
      recipes: [{ id: 'smelt', name: 'Smelt', durationSeconds: 5, ingredients: [], result: { itemId: 'bar', quantity: 1 } }],
      shops: [{ id: 'smithy', name: 'Smithy', inventory: [], services: [{ recipeId: 'smelt', price: 5 }, { recipeId: 'gone', price: 1 }] }],
    } as unknown as Partial<ContentSnapshot>).join(' ');
    expect(found).toMatch(/Item id 'bad~id' can't contain '~'/);
    expect(found).toMatch(/needs an enhancement recipe, not 'smelt'/);
    expect(found).toMatch(/unknown recipe 'gone'/);
  });
});

describe('grids and records', () => {
  const problems = (encounters: object[], dungeons: object[]) => findContentProblems({
    monsters: [{ id: 'm', name: 'M' }], items: [], zones: [], skills: [], encounters, dungeons,
    world: { tiles: [], startTile: { col: 0, row: 0 }, ...fakeWorldMeta() },
  } as unknown as ContentSnapshot).filter(p => /grid|records/i.test(p));
  const placed = (extra: object) => ({ id: 'e', name: 'E', type: 'explicit', placements: [{ monsterId: 'm', gridPosition: 9 }], ...extra });

  it('hold a placed encounter to its own grid', () => {
    expect(problems([placed({ gridShape: { cols: 5, rows: 2 } })], [])).toEqual([]);
    expect(problems([placed({ gridShape: { cols: 3, rows: 2 } })], []).join()).toContain('from 0 to 5');
    expect(problems([placed({ gridShape: { cols: 0, rows: 2 } })], []).join()).toContain('from 1 to 5');
    const twice = [0, 0].map(gridPosition => ({ monsterId: 'm', gridPosition }));
    expect(problems([placed({ gridShape: { cols: 1, rows: 1 }, placements: twice })], []).join()).toContain('shares');
    expect(problems([placed({ type: 'random', gridShape: { cols: 1, rows: 1 } })], []).join()).toContain('random');
  });

  it('do not stop a publish over a floor shape stored before shapes did anything', () => {
    const den = { id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 9, rows: 9 }, encounterTable: [] }] };
    expect(problems([], [den])).toEqual([]);
    expect(problems([], [{ ...den, records: ['jumps'] }]).join()).toContain('records must be');
  });
});
