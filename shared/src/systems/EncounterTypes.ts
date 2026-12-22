import { PARTY_GRID, gridCells, monsterGridOf } from './GridShape.js';
import type { GridShape } from './GridShape.js';
import type { MonsterDefinition, MonsterInstance } from './MonsterTypes.js';
import { createMonsterInstance } from './MonsterTypes.js';
import type { EncounterTableEntry, ZoneDefinition } from './ZoneTypes.js';

// --- Types ---

export interface RandomMonsterEntry {
  monsterId: string;
  min: number;
  max: number;
}

export interface ExplicitPlacement {
  monsterId: string;
  /** `row * cols + col` on the encounter's grid. */
  gridPosition: number;
}

export interface EncounterDefinition {
  id: string;
  name: string;
  type: 'random' | 'explicit';
  monsterPool?: RandomMonsterEntry[];
  roomMax?: number;
  placements?: ExplicitPlacement[];
  /** The grid `placements` are numbered on, and the one they fight on. Absent is 3x3. Explicit only. */
  gridShape?: GridShape;
}

// --- Seed data ---

export const SEED_ENCOUNTERS: Record<string, EncounterDefinition> = {
  hatchetmill_goblins: {
    id: 'hatchetmill_goblins',
    name: 'Hatchetmill Goblins',
    type: 'random',
    monsterPool: [{ monsterId: 'goblin', min: 1, max: 2 }],
    roomMax: 9,
  },
  darkwood_goblins: {
    id: 'darkwood_goblins',
    name: 'Darkwood Goblins',
    type: 'random',
    monsterPool: [
      { monsterId: 'goblin', min: 2, max: 3 },
      { monsterId: 'goblin_shaman', min: 0, max: 1 },
    ],
    roomMax: 9,
  },
  darkwood_wolves: {
    id: 'darkwood_wolves',
    name: 'Darkwood Wolves',
    type: 'random',
    monsterPool: [{ monsterId: 'wolf', min: 1, max: 3 }],
    roomMax: 9,
  },
  darkwood_bandits: {
    id: 'darkwood_bandits',
    name: 'Darkwood Bandits',
    type: 'random',
    monsterPool: [
      { monsterId: 'bandit', min: 1, max: 2 },
      { monsterId: 'bandit_cutthroat', min: 0, max: 1 },
    ],
    roomMax: 9,
  },
  crystal_caves_goblins: {
    id: 'crystal_caves_goblins',
    name: 'Crystal Caves Goblins',
    type: 'random',
    monsterPool: [
      { monsterId: 'goblin', min: 1, max: 2 },
      { monsterId: 'goblin_shaman', min: 0, max: 1 },
    ],
    roomMax: 9,
  },
  crystal_caves_wolves: {
    id: 'crystal_caves_wolves',
    name: 'Crystal Caves Wolves',
    type: 'random',
    monsterPool: [{ monsterId: 'wolf', min: 1, max: 2 }],
    roomMax: 9,
  },
  goblin_chieftain_court: {
    id: 'goblin_chieftain_court',
    name: "Goblin Chieftain's Court",
    type: 'explicit',
    placements: [
      { monsterId: 'goblin_chieftain', gridPosition: 4 },
      { monsterId: 'goblin', gridPosition: 1 },
      { monsterId: 'goblin', gridPosition: 7 },
    ],
  },
};

// --- Functions ---

/**
 * Resolve an encounter definition into concrete monster instances.
 * Handles both 'random' (pool with min/max + roomMax cap) and 'explicit' (fixed placements).
 */
export function resolveEncounter(
  encounter: EncounterDefinition,
  monsters: Record<string, MonsterDefinition>,
  rng: () => number = Math.random,
  randomGrid?: GridShape,
): MonsterInstance[] {
  if (encounter.type === 'explicit') {
    return resolveExplicit(encounter, monsters);
  }
  return resolveRandom(encounter, monsters, rng, monsterGridOf(randomGrid));
}

function resolveExplicit(
  encounter: EncounterDefinition,
  monsters: Record<string, MonsterDefinition>,
): MonsterInstance[] {
  if (!encounter.placements?.length) return [];

  const grid = monsterGridOf(encounter.gridShape);
  const placements = encounter.gridShape === undefined ? encounter.placements : seatOnGrid(encounter.placements, gridCells(grid ?? PARTY_GRID));
  const result: MonsterInstance[] = [];
  for (const placement of placements) {
    const def = monsters[placement.monsterId];
    if (def) {
      result.push(createMonsterInstance(def, placement.gridPosition));
    }
  }
  return result;
}

/** A placement off the grid, or on a taken cell, moves to the first free one. With none left it is dropped. */
function seatOnGrid(placements: readonly ExplicitPlacement[], cells: number): ExplicitPlacement[] {
  const taken = new Set<number>();
  const onGrid = placements.filter(({ gridPosition: pos }) => {
    const fits = Number.isInteger(pos) && pos >= 0 && pos < cells && !taken.has(pos);
    if (fits) taken.add(pos);
    return fits;
  });
  const free = Array.from({ length: cells }, (_, pos) => pos).filter(pos => !taken.has(pos));
  const moved = placements.filter(p => !onGrid.includes(p)).slice(0, free.length);
  return [...onGrid, ...moved.map((p, i) => ({ ...p, gridPosition: free[i] }))];
}

function resolveRandom(
  encounter: EncounterDefinition,
  monsters: Record<string, MonsterDefinition>,
  rng: () => number,
  grid: GridShape | undefined,
): MonsterInstance[] {
  if (!encounter.monsterPool?.length) return [];

  const cells = gridCells(grid ?? PARTY_GRID);
  const roomMax = Math.floor(Math.min(encounter.roomMax ?? 9, cells));

  // Roll counts for each entry
  const rolled: { monsterId: string; count: number }[] = [];
  for (const entry of encounter.monsterPool) {
    const def = monsters[entry.monsterId];
    if (!def) continue;
    // Capped here so the trim below stays short; it would cut a larger count to this anyway.
    const count = Math.min(entry.min + Math.floor(rng() * (entry.max - entry.min + 1)), roomMax);
    if (count > 0) {
      rolled.push({ monsterId: entry.monsterId, count });
    }
  }

  // Trim to roomMax (remove from entries with largest count first)
  let total = rolled.reduce((sum, r) => sum + r.count, 0);
  while (total > roomMax && rolled.length > 0) {
    let maxIdx = 0;
    for (let i = 1; i < rolled.length; i++) {
      if (rolled[i].count > rolled[maxIdx].count) maxIdx = i;
    }
    rolled[maxIdx].count--;
    total--;
    if (rolled[maxIdx].count <= 0) {
      rolled.splice(maxIdx, 1);
    }
  }

  if (total === 0) return [];

  // Flatten into individual monster IDs
  const pool: string[] = [];
  for (const entry of rolled) {
    for (let i = 0; i < entry.count; i++) {
      pool.push(entry.monsterId);
    }
  }

  // Shuffle (Fisher-Yates)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  // Generate random unique grid positions
  const allPositions = Array.from({ length: cells }, (_, pos) => pos);
  for (let i = allPositions.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [allPositions[i], allPositions[j]] = [allPositions[j], allPositions[i]];
  }

  // Create instances
  const result: MonsterInstance[] = [];
  for (let i = 0; i < pool.length; i++) {
    const def = monsters[pool[i]];
    if (def) {
      result.push(createMonsterInstance(def, allPositions[i]));
    }
  }
  return result;
}

// --- Encounter Table Resolution ---

/** Pick a random entry from a weighted encounter table. */
export function pickWeightedEncounter(table: EncounterTableEntry[], rng: () => number = Math.random): EncounterTableEntry {
  const totalWeight = table.reduce((sum, e) => sum + e.weight, 0);
  let roll = rng() * totalWeight;
  for (const entry of table) {
    roll -= entry.weight;
    if (roll <= 0) return entry;
  }
  return table[table.length - 1];
}

/** Default grid positions for fallback encounters. */
const FALLBACK_POSITIONS = [4, 1];

/** A rolled pack and the grid it stands on; no grid is 3x3. */
export interface RolledPack {
  monsters: MonsterInstance[];
  monsterGrid?: GridShape;
}

/** The monsters of {@link createPack}, for callers on a 3x3 grid or with no use for it. */
export function createEncounter(
  zoneId: string | undefined,
  monsters: Record<string, MonsterDefinition>,
  zones: Record<string, ZoneDefinition>,
  encounters: Record<string, EncounterDefinition>,
  roomEncounterTable?: EncounterTableEntry[],
  rng: () => number = Math.random,
): MonsterInstance[] {
  return createPack(zoneId, monsters, zones, encounters, roomEncounterTable, rng).monsters;
}

/**
 * Create an encounter for the given zone, with optional room-level override.
 * Priority: roomEncounterTable → zone's encounterTable → goblin fallback.
 * `floorGrid` is where a random pack stands. A placed encounter stands on its own grid, and the fallback on 3x3.
 */
export function createPack(
  zoneId: string | undefined,
  monsters: Record<string, MonsterDefinition>,
  zones: Record<string, ZoneDefinition>,
  encounters: Record<string, EncounterDefinition>,
  roomEncounterTable?: EncounterTableEntry[],
  rng: () => number = Math.random,
  floorGrid?: GridShape,
): RolledPack {
  const fallbackDef = monsters['goblin'] ?? Object.values(monsters)[0];
  if (!fallbackDef) return { monsters: [] };
  const fallback = (): RolledPack => ({ monsters: FALLBACK_POSITIONS.map(pos => createMonsterInstance(fallbackDef, pos)) });

  // Determine which encounter table to use: room override → zone default
  let encounterTable: EncounterTableEntry[] | undefined = roomEncounterTable?.length ? roomEncounterTable : undefined;

  if (!encounterTable && zoneId) {
    const zone = zones[zoneId];
    if (zone) {
      encounterTable = zone.encounterTable;
    }
  }

  if (!encounterTable || encounterTable.length === 0) {
    return fallback();
  }

  const entry = pickWeightedEncounter(encounterTable, rng);
  const encounterDef = encounters[entry.encounterId];
  if (!encounterDef) {
    return fallback();
  }

  const monsterGrid = monsterGridOf(encounterDef.type === 'explicit' ? encounterDef.gridShape : floorGrid);
  const result = resolveEncounter(encounterDef, monsters, rng, monsterGrid);
  if (result.length === 0) {
    return fallback();
  }

  return { monsters: result, ...(monsterGrid ? { monsterGrid } : {}) };
}
