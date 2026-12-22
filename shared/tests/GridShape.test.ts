import { describe, expect, it } from 'vitest';
import { buildClientCombatSnapshot, createPartyCombatState, findTarget, processCombatStep } from '../src/systems/CombatEngine';
import { COMBAT_PACE } from '../src/systems/CombatPace';
import { createRng } from '../src/systems/combat/CombatRng';
import { SEED_DUNGEONS } from '../src/systems/DungeonTypes';
import { createPack, resolveEncounter } from '../src/systems/EncounterTypes';
import type { EncounterDefinition } from '../src/systems/EncounterTypes';
import { runForecast } from '../src/systems/Forecast';
import { PARTY_GRID, facingRow, gridCells, isGridShape, monsterGridOf } from '../src/systems/GridShape';
import type { GridShape } from '../src/systems/GridShape';
import { SEED_MONSTERS, createMonsterInstance } from '../src/systems/MonsterTypes';
import { makePlayer } from './combatTestUtils';
import { GRID_ENCOUNTERS, gridFightDigests, gridForecastDigest, gridParty } from './gridFights';
import type { RollPack } from './gridFights';

/** Wins and a digest of 30 seeded fights each, taken from the engine before it knew any other grid. */
const BEFORE = {
  fallback: '30:2451a3f8',
  hatchetmill_goblins: '30:13dad854',
  darkwood_goblins: '30:b7799c2c',
  darkwood_wolves: '30:29906fc',
  darkwood_bandits: '30:c6814af7',
  crystal_caves_goblins: '30:de20abb1',
  crystal_caves_wolves: '30:74d7bfdd',
  goblin_chieftain_court: '6:c34a8d83',
  crowd: '30:f329b90e',
  corners: '6:12012d97',
};
const FORECAST_BEFORE = 'fd28165';

const onFloor = (floorGrid: unknown): RollPack => (table, rng) => {
  const { monsters, monsterGrid } = createPack(undefined, SEED_MONSTERS, {}, GRID_ENCOUNTERS, table, rng, floorGrid as GridShape);
  return { monsters, setup: { monsterGrid } };
};

const UNUSABLE = [undefined, null, 'wide', {}, { cols: 3 }, { cols: 0, rows: 2 }, { cols: 2.5, rows: 2 }, { cols: -1, rows: 3 }, { cols: 6, rows: 3 }, { cols: 9, rows: 9 }, { cols: NaN, rows: 3 }, { cols: '2', rows: 3 }];

describe('fights on the usual grid', () => {
  it('play out as they did before other grids existed', () => {
    expect(gridFightDigests()).toEqual(BEFORE);
  }, 60_000);

  it('play out the same on a floor marked 3x3, or with a shape that cannot be used', () => {
    expect(gridFightDigests(onFloor({ cols: 3, rows: 3 }))).toEqual(BEFORE);
    expect(gridFightDigests(onFloor({ cols: 9, rows: 9 }))).toEqual(BEFORE);
  }, 120_000);

  it('are forecast as they were before', () => {
    expect(gridForecastDigest(SEED_DUNGEONS.crystal_caves_trial)).toBe(FORECAST_BEFORE);
  }, 60_000);
});

describe('grid shapes', () => {
  it('reads anything unusable as 3x3', () => {
    for (const shape of UNUSABLE) {
      expect(isGridShape(shape)).toBe(false);
      expect(monsterGridOf(shape)).toBeUndefined();
    }
    expect(monsterGridOf({ cols: 3, rows: 3 })).toBeUndefined();
    expect(monsterGridOf({ cols: 5, rows: 1, extra: true })).toEqual({ cols: 5, rows: 1 });
  });

  it('faces rows across grids of different heights without skipping an end', () => {
    const facing = (from: number, to: number) => Array.from({ length: from }, (_, row) => facingRow(row, from, to));
    expect(facing(3, 3)).toEqual([0, 1, 2]);
    expect(facing(3, 5)).toEqual([0, 2, 4]);
    expect(facing(5, 3)).toEqual([0, 0, 1, 2, 2]);
    expect(facing(3, 1)).toEqual([0, 0, 0]);
    expect(facing(1, 3)).toEqual([1]);
    expect(facing(3, 2)).toEqual([0, 1, 1]);
  });
});

describe('targeting on another grid', () => {
  const at = (gridPosition: number) => ({ currentHp: 1, gridPosition });

  it('reaches every cell of the largest grid', () => {
    const grid = { cols: 5, rows: 5 };
    for (let pos = 0; pos < gridCells(grid); pos++) {
      for (const seat of [0, 4, 8]) expect(findTarget(seat, [at(pos)], false, PARTY_GRID, grid)?.gridPosition).toBe(pos);
    }
  });

  it('takes the front of the facing row, then the rows above, then below', () => {
    const grid = { cols: 4, rows: 2 };
    expect(findTarget(0, [at(3), at(1), at(4)], false, PARTY_GRID, grid)?.gridPosition).toBe(1);
    expect(findTarget(8, [at(3), at(1), at(7)], false, PARTY_GRID, grid)?.gridPosition).toBe(7);
    expect(findTarget(8, [at(3), at(1)], false, PARTY_GRID, grid)?.gridPosition).toBe(1);
    expect(findTarget(0, [at(7), at(6)], false, PARTY_GRID, grid)?.gridPosition).toBe(6);
  });

  it('aims a monster at the party row its own row faces', () => {
    const grid = { cols: 1, rows: 5 };
    expect(findTarget(4, [at(2), at(8)], true, grid, PARTY_GRID)?.gridPosition).toBe(8);
    expect(findTarget(0, [at(2), at(8)], true, grid, PARTY_GRID)?.gridPosition).toBe(2);
  });
});

describe('packs on another grid', () => {
  const tableOf = (encounterId: string) => [{ encounterId, weight: 1 }];
  const roll = (encounter: EncounterDefinition, floorGrid?: GridShape, seed = 1) =>
    createPack(undefined, SEED_MONSTERS, {}, { [encounter.id]: encounter }, tableOf(encounter.id), createRng(seed), floorGrid);
  const placed = (gridShape: unknown, ...cells: number[]): EncounterDefinition => ({
    id: 'placed', name: 'Placed', type: 'explicit', gridShape: gridShape as GridShape,
    placements: cells.map(gridPosition => ({ monsterId: 'goblin', gridPosition })),
  });
  const cellsOf = (encounter: EncounterDefinition) => resolveEncounter(encounter, SEED_MONSTERS).map(m => m.gridPosition);

  it('spreads a random pack over the floor\'s cells, one each, and fields no more than fit', () => {
    const crowd = { ...GRID_ENCOUNTERS.crowd, monsterPool: [{ monsterId: 'goblin', min: 9, max: 9 }] };
    for (let seed = 1; seed <= 20; seed++) {
      const small = roll(crowd, { cols: 2, rows: 3 }, seed);
      expect(small.monsterGrid).toEqual({ cols: 2, rows: 3 });
      expect(small.monsters.map(m => m.gridPosition).sort()).toEqual([0, 1, 2, 3, 4, 5]);
      const wide = roll(crowd, { cols: 5, rows: 5 }, seed).monsters.map(m => m.gridPosition);
      expect(new Set(wide).size).toBe(9);
      expect(Math.max(...wide)).toBeLessThan(25);
    }
  });

  it('keeps a placed encounter on its own grid, whatever floor it is on', () => {
    expect(roll(GRID_ENCOUNTERS.corners, { cols: 5, rows: 5 })).not.toHaveProperty('monsterGrid');
    expect(roll(placed({ cols: 5, rows: 2 }, 0, 9), { cols: 3, rows: 3 }).monsterGrid).toEqual({ cols: 5, rows: 2 });
  });

  it('keeps the fallback pack on 3x3', () => {
    const pack = createPack(undefined, SEED_MONSTERS, {}, {}, tableOf('gone'), createRng(1), { cols: 1, rows: 1 });
    expect(pack).not.toHaveProperty('monsterGrid');
    expect(pack.monsters.map(m => m.gridPosition)).toEqual([4, 1]);
  });

  it('seats placements that miss their grid in its free cells, and drops what is left', () => {
    expect(cellsOf(placed({ cols: 2, rows: 2 }, 3, 7, 3))).toEqual([3, 0, 1]);
    expect(cellsOf(placed({ cols: 1, rows: 2 }, 0, 8, 8, 8))).toEqual([0, 1]);
    expect(cellsOf(placed({ cols: 9, rows: 9 }, 40, 4))).toEqual([4, 0]);
    expect(cellsOf(placed({ cols: 3, rows: 3 }, -1, NaN))).toEqual([0, 1]);
  });
});

describe('a whole fight on another grid', () => {
  const pack = (cols: number, rows: number) => Array.from({ length: cols * rows }, (_, pos) => createMonsterInstance(SEED_MONSTERS.goblin, pos));

  it.each([[2, 3], [5, 5], [4, 2], [1, 1], [1, 5], [5, 1]])('ends, with the monsters nearest the party acting on it: %i by %i', (cols, rows) => {
    const rng = createRng(cols * 10 + rows);
    const state = createPartyCombatState(gridParty(4), pack(cols, rows), { pace: COMBAT_PACE, monsterGrid: { cols, rows } });
    let steps = 0;
    while (!state.finished && steps++ < 20_000) processCombatStep(state, 100, rng);
    expect(state.result).toMatch(/victory|defeat/);
  });

  it('orders monsters by how close their column is', () => {
    const state = createPartyCombatState([makePlayer('A', 4)], pack(2, 3), { monsterGrid: { cols: 2, rows: 3 } });
    expect(state.monsters.map(m => m.gridPosition)).toEqual([0, 2, 4, 1, 3, 5]);
  });

  it('names its grid in full snapshots only, and never for 3x3', () => {
    const shaped = createPartyCombatState([makePlayer('A', 4)], pack(2, 3), { monsterGrid: { cols: 2, rows: 3 } });
    expect(buildClientCombatSnapshot(shaped, 1, true).monsterGrid).toEqual({ cols: 2, rows: 3 });
    expect(buildClientCombatSnapshot(shaped, 1, false)).not.toHaveProperty('monsterGrid');
    const usual = createPartyCombatState([makePlayer('A', 4)], pack(3, 3), { monsterGrid: { cols: 3, rows: 3 } });
    expect(usual).not.toHaveProperty('monsterGrid');
    expect(buildClientCombatSnapshot(usual, 1, true)).not.toHaveProperty('monsterGrid');
  });

  it('forecasts a floor on its own shape', () => {
    const floors = (gridShape: GridShape) => [{ floorNumber: 1, gridShape, encounterTable: [{ encounterId: 'mob', weight: 1 }], rewards: [] }];
    const forecast = (gridShape: GridShape) => runForecast({
      kind: 'dungeon', players: gridParty(1), monsters: { brute: { ...SEED_MONSTERS.goblin, id: 'brute', hp: 60, damage: 12 } }, pace: COMBAT_PACE,
      encounters: { mob: { id: 'mob', name: 'Mob', type: 'random', monsterPool: [{ monsterId: 'brute', min: 9, max: 9 }] } },
      dungeon: { id: 'd', name: 'D', floors: floors(gridShape) },
    }, { key: 'k', maxSims: 12 });
    expect(forecast({ cols: 3, rows: 3 }).medianMs!).toBeGreaterThan(2 * forecast({ cols: 1, rows: 1 }).medianMs!);
  });
});
