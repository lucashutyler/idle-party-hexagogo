/**
 * Deterministic procedural generator for an expanded dev world.
 *
 * Produces 20 zones / ~1000 rooms placed in disjoint coordinate regions
 * far from the production starting area (col 0..13, row 0..13), so the
 * dev content never accidentally connects to the player's starting
 * island. Each zone uses a `style` generator (path, delta, dense,
 * scattered, archipelago, gridded) so the map reads as a mix of
 * meandering jungle/river layouts, sprawling deserts, dense forests,
 * and ruined grids — useful for stress-testing the renderer and
 * visualising at scale.
 *
 * Pure module: no fs / no server deps. Server-side seeding (player
 * accounts + persisted saves) lives in server/src/game/DevSeed.ts.
 *
 * Versioning: bump DEV_SEED_VERSION when you change generator output.
 * The server gates re-seeding on the presence of the marker zone, so
 * deleting the marker zone (or wiping data/zones.json) re-runs the
 * generator on next boot.
 */

import { TileType } from '../hex/HexTile.js';
import { DEFAULT_MAP_ID } from '../hex/MapSchema.js';
import type { WorldTileDefinition } from '../hex/MapSchema.js';
import type { EncounterTableEntry, ZoneDefinition } from '../systems/ZoneTypes.js';
import type { EncounterDefinition } from '../systems/EncounterTypes.js';
import type { MonsterDefinition, MonsterSkillEntry, MonsterTier } from '../systems/MonsterTypes.js';
import type { DungeonDefinition } from '../systems/DungeonTypes.js';
import type { CutsceneDefinition } from '../systems/CutsceneTypes.js';
import type { DamageType } from '../systems/CharacterStats.js';
import { suggestMonsterStats } from '../systems/MonsterTemplates.js';
import type { MonsterRole } from '../systems/MonsterTemplates.js';
import {
  type CubeCoord,
  cubeDistance,
  cubeRound,
  cubeToOffset,
  getNeighbors,
  offsetToCube,
} from '../hex/HexUtils.js';

/** Bumped when the generator's output structure changes. */
export const DEV_SEED_VERSION = 4;

/** Prefix shared by every generated zone id; lets server-side code
 *  recognise + skip already-seeded content idempotently. */
export const DEV_ZONE_PREFIX = 'dev_';

/** First zone in the generated output; presence of this id in the
 *  ContentStore indicates the dev seed has already been applied. */
export const DEV_SEED_MARKER_ZONE_ID = `${DEV_ZONE_PREFIX}sunscar_plains`;

/** The single encounter every dev zone used before v3; an untouched v2 zone table is exactly `[{ this, weight 1 }]`. */
export const DEV_MIXED_ENCOUNTER_ID = `${DEV_ZONE_PREFIX}mixed`;

/** The v3 raid dungeon; its presence marks a dev world that already has v3 content. */
export const DEV_RAID_DUNGEON_ID = `${DEV_ZONE_PREFIX}sunken_throne`;
const DEV_RAID_LEVEL = 25;
const DEV_RAID_ENTRANCE_ZONE_ID = `${DEV_ZONE_PREFIX}forgotten_vale`;

// ─── PRNG ────────────────────────────────────────────────────────
// mulberry32 — small, fast, well-distributed, fine for layout
// determinism. Don't use for crypto.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

function pickWeighted<T>(rng: () => number, options: readonly { value: T; weight: number }[]): T {
  const total = options.reduce((s, o) => s + o.weight, 0);
  let r = rng() * total;
  for (const o of options) {
    r -= o.weight;
    if (r <= 0) return o.value;
  }
  return options[options.length - 1].value;
}

// ─── Zone style + theme data ──────────────────────────────────────

type ZoneStyle = 'path' | 'delta' | 'dense' | 'scattered' | 'archipelago' | 'gridded';

/** Tile type weights drive both the primary terrain feel and a sprinkle
 *  of secondary / non-traversable variation. */
interface ZoneTheme {
  /** Stable id suffix; final id is `dev_<key>`. */
  key: string;
  displayName: string;
  style: ZoneStyle;
  levelRange: [number, number];
  /** Tile-type weights for traversable cells. */
  traversable: readonly { value: TileType; weight: number }[];
  /** Tile-type weights for the small fraction of non-traversable cells.
   *  When empty, the generator omits those cells entirely (creating a
   *  gap) rather than placing a wall. */
  nontraversable: readonly { value: TileType; weight: number }[];
  /** Words mixed into procedurally-generated room names. */
  nouns: readonly string[];
  /** Adjectives mixed into procedurally-generated room names. */
  adjectives: readonly string[];
  /** Target tile count for this zone. The generator will get within ±10%. */
  targetTiles: number;
}

const THEMES: readonly ZoneTheme[] = [
  {
    key: 'sunscar_plains', displayName: 'Sunscar Plains', style: 'dense', levelRange: [1, 3],
    traversable: [{ value: TileType.Plains, weight: 8 }, { value: TileType.Forest, weight: 1 }, { value: TileType.Town, weight: 1 }],
    nontraversable: [{ value: TileType.Mountain, weight: 1 }],
    nouns: ['Field', 'Meadow', 'Cairn', 'Stretch', 'Hollow', 'Run', 'Crossing', 'Gate'],
    adjectives: ['Sunscar', 'Golden', 'Open', 'Lark', 'Quiet', 'Wide', 'Wheatpale'],
    targetTiles: 70,
  },
  {
    key: 'whispering_pines', displayName: 'Whispering Pines', style: 'path', levelRange: [2, 4],
    traversable: [{ value: TileType.Forest, weight: 9 }, { value: TileType.Plains, weight: 1 }],
    nontraversable: [{ value: TileType.Hedge, weight: 2 }, { value: TileType.Mountain, weight: 1 }],
    nouns: ['Path', 'Glade', 'Trail', 'Hollow', 'Brook', 'Stand', 'Grove'],
    adjectives: ['Whisper', 'Pine', 'Silent', 'Cedar', 'Moss', 'Owl'],
    targetTiles: 38,
  },
  {
    key: 'bramblewood_hedge', displayName: 'Bramblewood Hedge', style: 'dense', levelRange: [3, 5],
    traversable: [{ value: TileType.Forest, weight: 6 }, { value: TileType.Plains, weight: 2 }],
    nontraversable: [{ value: TileType.Hedge, weight: 4 }],
    nouns: ['Thicket', 'Snarl', 'Bramble', 'Knot', 'Burrow', 'Tangle'],
    adjectives: ['Bramble', 'Thorn', 'Yew', 'Ivy', 'Dusk', 'Briar'],
    targetTiles: 55,
  },
  {
    key: 'ashen_dunes', displayName: 'Ashen Dunes', style: 'scattered', levelRange: [4, 6],
    traversable: [{ value: TileType.Desert, weight: 9 }, { value: TileType.Plains, weight: 1 }],
    nontraversable: [{ value: TileType.Mountain, weight: 2 }],
    nouns: ['Dune', 'Wash', 'Pan', 'Sands', 'Drift', 'Bowl', 'Spire'],
    adjectives: ['Ashen', 'Bleached', 'Cracked', 'Hot', 'Salt', 'Bone'],
    targetTiles: 60,
  },
  {
    key: 'saltmarsh_delta', displayName: 'Saltmarsh Delta', style: 'delta', levelRange: [5, 7],
    traversable: [{ value: TileType.Beach, weight: 7 }, { value: TileType.Plains, weight: 2 }],
    nontraversable: [{ value: TileType.Water, weight: 6 }],
    nouns: ['Channel', 'Bank', 'Reach', 'Bend', 'Bar', 'Outlet', 'Wade'],
    adjectives: ['Salt', 'Brackish', 'Reed', 'Heron', 'Lowtide', 'Marsh'],
    targetTiles: 50,
  },
  {
    key: 'cinder_range', displayName: 'Cinder Range', style: 'archipelago', levelRange: [6, 8],
    traversable: [{ value: TileType.LavaField, weight: 5 }, { value: TileType.Plains, weight: 2 }, { value: TileType.Desert, weight: 1 }],
    nontraversable: [{ value: TileType.Mountain, weight: 4 }, { value: TileType.Volcano, weight: 1 }],
    nouns: ['Crag', 'Ridge', 'Vent', 'Ledge', 'Spire', 'Saddle'],
    adjectives: ['Cinder', 'Ash', 'Smoulder', 'Black', 'Soot', 'Ember'],
    targetTiles: 45,
  },
  {
    key: 'hollow_mire', displayName: 'Hollow Mire', style: 'scattered', levelRange: [7, 9],
    traversable: [{ value: TileType.Forest, weight: 5 }, { value: TileType.Plains, weight: 2 }],
    nontraversable: [{ value: TileType.Water, weight: 4 }, { value: TileType.Hedge, weight: 1 }],
    nouns: ['Bog', 'Pool', 'Knoll', 'Stump', 'Hummock', 'Drowned Tree'],
    adjectives: ['Hollow', 'Sunken', 'Croaking', 'Murk', 'Reed', 'Foxfire'],
    targetTiles: 55,
  },
  {
    key: 'glassreach_desert', displayName: 'Glassreach Desert', style: 'scattered', levelRange: [8, 10],
    traversable: [{ value: TileType.Desert, weight: 9 }],
    nontraversable: [{ value: TileType.Mountain, weight: 1 }],
    nouns: ['Reach', 'Shard', 'Glare', 'Mirror', 'Scour', 'Vista'],
    adjectives: ['Glass', 'Shard', 'Silver', 'Brittle', 'Mirage'],
    targetTiles: 80,
  },
  {
    key: 'tideforge_coast', displayName: 'Tideforge Coast', style: 'path', levelRange: [9, 11],
    traversable: [{ value: TileType.Beach, weight: 7 }, { value: TileType.Plains, weight: 2 }, { value: TileType.Town, weight: 1 }],
    nontraversable: [{ value: TileType.Water, weight: 5 }],
    nouns: ['Cove', 'Spit', 'Cliff', 'Shoal', 'Wharf', 'Anchorage'],
    adjectives: ['Tide', 'Salt', 'Gale', 'Forge', 'Stormwatch', 'Anchor'],
    targetTiles: 42,
  },
  {
    key: 'embergrave_volcano', displayName: 'Embergrave Volcano', style: 'archipelago', levelRange: [10, 12],
    traversable: [{ value: TileType.LavaField, weight: 7 }, { value: TileType.Desert, weight: 1 }],
    nontraversable: [{ value: TileType.Volcano, weight: 3 }, { value: TileType.Mountain, weight: 2 }],
    nouns: ['Vent', 'Caldera', 'Pyre', 'Maw', 'Brink'],
    adjectives: ['Ember', 'Magma', 'Choking', 'Pyric', 'Sunken'],
    targetTiles: 40,
  },
  {
    key: 'verdant_trail', displayName: 'Verdant Trail', style: 'path', levelRange: [11, 13],
    traversable: [{ value: TileType.Plains, weight: 5 }, { value: TileType.Forest, weight: 4 }],
    nontraversable: [{ value: TileType.Hedge, weight: 1 }, { value: TileType.Mountain, weight: 1 }],
    nouns: ['Trail', 'Crossing', 'Bridge', 'Bend', 'Lane', 'Stage'],
    adjectives: ['Verdant', 'Sunlit', 'Heron', 'Sparrow', 'Twin Oak', 'Foxglove'],
    targetTiles: 36,
  },
  {
    key: 'riftstone_ruins', displayName: 'Riftstone Ruins', style: 'gridded', levelRange: [12, 14],
    traversable: [{ value: TileType.Town, weight: 5 }, { value: TileType.Plains, weight: 3 }, { value: TileType.Dungeon, weight: 2 }],
    nontraversable: [{ value: TileType.Mountain, weight: 1 }],
    nouns: ['Plaza', 'Court', 'Stair', 'Wall', 'Vault', 'Atrium', 'Lintel'],
    adjectives: ['Riftstone', 'Toppled', 'Carved', 'Sigil', 'Lost'],
    targetTiles: 50,
  },
  {
    key: 'bone_atoll', displayName: 'Bone Atoll', style: 'archipelago', levelRange: [13, 15],
    traversable: [{ value: TileType.Beach, weight: 6 }, { value: TileType.Plains, weight: 2 }],
    nontraversable: [{ value: TileType.Water, weight: 6 }],
    nouns: ['Atoll', 'Reef', 'Spit', 'Ring', 'Bar', 'Lagoon'],
    adjectives: ['Bone', 'Coral', 'Pale', 'Whalebone', 'Drift'],
    targetTiles: 38,
  },
  {
    key: 'sable_canyon', displayName: 'Sable Canyon', style: 'path', levelRange: [14, 16],
    traversable: [{ value: TileType.Plains, weight: 4 }, { value: TileType.Desert, weight: 4 }],
    nontraversable: [{ value: TileType.Mountain, weight: 5 }],
    nouns: ['Pass', 'Rim', 'Wash', 'Floor', 'Narrows', 'Stair'],
    adjectives: ['Sable', 'Iron', 'Ochre', 'Hawk', 'Echo', 'Wind'],
    targetTiles: 40,
  },
  {
    key: 'mire_of_yore', displayName: 'Mire of Yore', style: 'dense', levelRange: [15, 17],
    traversable: [{ value: TileType.Forest, weight: 5 }, { value: TileType.Plains, weight: 2 }],
    nontraversable: [{ value: TileType.Water, weight: 3 }, { value: TileType.Hedge, weight: 2 }],
    nouns: ['Bog', 'Tarn', 'Stump', 'Marsh', 'Quag', 'Hummock'],
    adjectives: ['Old', 'Yore', 'Ancient', 'Witch', 'Crone', 'Lichgate'],
    targetTiles: 55,
  },
  {
    key: 'ironvein_hills', displayName: 'Ironvein Hills', style: 'dense', levelRange: [16, 18],
    traversable: [{ value: TileType.Plains, weight: 4 }, { value: TileType.Dungeon, weight: 2 }, { value: TileType.Town, weight: 1 }],
    nontraversable: [{ value: TileType.Mountain, weight: 4 }],
    nouns: ['Adit', 'Shaft', 'Crest', 'Knob', 'Outcrop', 'Vein'],
    adjectives: ['Ironvein', 'Cinder', 'Rusted', 'Lodestone', 'Slag'],
    targetTiles: 50,
  },
  {
    key: 'sapphire_reach', displayName: 'Sapphire Reach', style: 'archipelago', levelRange: [17, 19],
    traversable: [{ value: TileType.Beach, weight: 5 }, { value: TileType.Plains, weight: 2 }, { value: TileType.Town, weight: 1 }],
    nontraversable: [{ value: TileType.Water, weight: 7 }],
    nouns: ['Strand', 'Cay', 'Reef', 'Bight', 'Reach', 'Sandbar'],
    adjectives: ['Sapphire', 'Azure', 'Pearl', 'Coral', 'Glasswater'],
    targetTiles: 42,
  },
  {
    key: 'thornwall_maze', displayName: 'Thornwall Maze', style: 'gridded', levelRange: [18, 20],
    traversable: [{ value: TileType.Plains, weight: 4 }, { value: TileType.Forest, weight: 2 }],
    nontraversable: [{ value: TileType.Hedge, weight: 5 }],
    nouns: ['Junction', 'Corridor', 'Garden', 'Cul-de-sac', 'Niche', 'Court'],
    adjectives: ['Thorn', 'Maze', 'Twisting', 'Walled', 'Briar'],
    targetTiles: 48,
  },
  {
    key: 'skybound_peaks', displayName: 'Skybound Peaks', style: 'scattered', levelRange: [19, 21],
    traversable: [{ value: TileType.Plains, weight: 3 }, { value: TileType.Dungeon, weight: 1 }],
    nontraversable: [{ value: TileType.Mountain, weight: 5 }],
    nouns: ['Pinnacle', 'Cirque', 'Spur', 'Crest', 'Saddle', 'Eyrie'],
    adjectives: ['Skybound', 'Frostspar', 'Cloud', 'Eagle', 'Argent'],
    targetTiles: 35,
  },
  {
    key: 'forgotten_vale', displayName: 'Forgotten Vale', style: 'dense', levelRange: [20, 22],
    traversable: [{ value: TileType.Plains, weight: 5 }, { value: TileType.Forest, weight: 3 }, { value: TileType.Town, weight: 2 }],
    nontraversable: [{ value: TileType.Mountain, weight: 1 }],
    nouns: ['Vale', 'Holt', 'Mere', 'Ford', 'Hamlet', 'Glen'],
    adjectives: ['Forgotten', 'Misted', 'Hollow', 'Quiet', 'Whisper', 'Lichen'],
    targetTiles: 70,
  },
];

// Validate target tile counts sum to ~1000 (sanity check at module load).
// 70+38+55+60+50+45+55+80+42+40+36+50+38+40+55+50+42+48+35+70 = 999.

// ─── Region placement ─────────────────────────────────────────────
//
// Production seed lives at col 0..13, row 0..13. Dev zones start at
// col 30 so there's a gap of ~16 empty cells that visually separates
// the two regions on the map. Zones are laid out in a 5-wide × 4-tall
// grid; each cell of the grid is a 42×42 region inside which the
// zone's generator places its tiles. Adjacent dev zones therefore
// have a comfortable buffer of empty cells between them too.

// Dev zones radiate from the production starting town in a hub-and-
// spoke layout. Hub center matches the production start tile
// (col 2, row 2 = "Town Square" in hatchetmill). RING_RADIUS is the
// hex-cell distance from the hub to each zone's center; with 20
// zones spaced 18° apart, this puts zone centers ~9 cells apart on
// the ring (zones may overlap slightly — mergeSeedContent skips
// colliding cells, so it's first-write-wins). Smaller radius would
// crowd the ring; larger pushes the perimeter past the bake cap.
const HUB_COL = 2;
const HUB_ROW = 2;
const RING_RADIUS_CELLS = 30;
// REGION_WIDTH/HEIGHT now govern only the *internal* extent each
// style generator works inside — the box around a zone's center
// within which its cells are placed.
const REGION_WIDTH = 20;
const REGION_HEIGHT = 25;

// ─── Connectivity ─────────────────────────────────────────────────
//
// The per-zone style generators produce visually pleasing layouts but
// don't guarantee that every traversable tile is reachable from every
// other one — `scattered` zones often produce isolated clusters,
// `archipelago` zones are disconnected by design, and adjacent zones
// sit in disjoint coord regions with empty cells between them. Since
// players can't fly across gaps (no teleport yet), we run a post-
// generation pass that BFS-walks from a known anchor and bridges any
// disconnected traversable tile back to the main component via a
// hex-line of plains tiles.

/** Tile types a player can stand on / walk through. */
const TRAVERSABLE_TYPES = new Set<string>([
  TileType.Plains, TileType.Forest, TileType.Town,
  TileType.Dungeon, TileType.Desert, TileType.LavaField, TileType.Beach,
]);

/** Sits hex-adjacent to the production map's easternmost tile (Crystal
 *  Chamber at col 6, row 2 in the seeded prod world), so once we
 *  ensure every dev tile is reachable from this anchor, the whole
 *  world reads as one connected component. */
const BRIDGE_ANCHOR = { col: 7, row: 2 };

/** Bridge tiles (and the anchor) live in a dedicated "approach" zone
 *  so they don't intrude on the themed zones they pass through. */
const BRIDGE_ZONE_ID = `${DEV_ZONE_PREFIX}approach`;
const DEV_GUILD_ROOM_ZONE_IDS = [DEV_SEED_MARKER_ZONE_ID, BRIDGE_ZONE_ID, DEV_RAID_ENTRANCE_ZONE_ID];
const BRIDGE_ZONE_NAME = 'Old Roads';

const BRIDGE_TILE_NAMES = [
  'Worn Trail', 'Old Path', 'Wayward Road', 'Dusty Track',
  'Forgotten Way', 'Lonely Mile', 'Caravan Stretch', 'Pilgrim Step',
];

/** Hex-line: returns the chain of cube coords from a to b inclusive. */
function hexLine(a: CubeCoord, b: CubeCoord): CubeCoord[] {
  const N = cubeDistance(a, b);
  if (N === 0) return [a];
  const out: CubeCoord[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    out.push(cubeRound({
      q: a.q + (b.q - a.q) * t,
      r: a.r + (b.r - a.r) * t,
      s: a.s + (b.s - a.s) * t,
    }));
  }
  return out;
}

function regionCenter(zoneIndex: number, totalZones: number): { col: number; row: number } {
  const angle = (zoneIndex / totalZones) * 2 * Math.PI;
  return {
    col: Math.round(HUB_COL + Math.cos(angle) * RING_RADIUS_CELLS),
    row: Math.round(HUB_ROW + Math.sin(angle) * RING_RADIUS_CELLS),
  };
}

// ─── Per-style generators ─────────────────────────────────────────
//
// Each generator returns a Set of "col,row" cell keys that the zone
// occupies. The caller then assigns tile types (mostly the theme's
// `traversable` distribution; a small fraction gets nontraversable
// types if the theme has any). For sparse styles, cells the generator
// chose not to include simply don't get tiles — visible as gaps in
// the rendered map.

function genPathCells(rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  // Random-walk a 2-3 wide ribbon from one edge of the region to roughly
  // the opposite edge. The path bends but trends in a chosen direction.
  const cells = new Set<string>();
  const dirX = rng() < 0.5 ? 1 : -1;
  const dirY = rng() < 0.5 ? 1 : -1;
  let cx = center.col - dirX * Math.floor(REGION_WIDTH / 3);
  let cy = center.row - dirY * Math.floor(REGION_HEIGHT / 3);
  const steps = target * 2; // each step adds ~0.5 cells on average
  for (let i = 0; i < steps; i++) {
    // Brush a 1-2 wide perpendicular band around the head.
    const band = Math.floor(rng() * 2) + 1;
    for (let bx = -band; bx <= band; bx++) {
      for (let by = -band; by <= band; by++) {
        if (Math.abs(bx) + Math.abs(by) > band) continue;
        cells.add(`${Math.round(cx + bx)},${Math.round(cy + by)}`);
        if (cells.size >= target) return cells;
      }
    }
    // Wander: mostly trend forward, occasionally sidestep.
    if (rng() < 0.7) cx += dirX;
    else cx += rng() < 0.5 ? 1 : -1;
    if (rng() < 0.55) cy += dirY;
    else cy += rng() < 0.5 ? 1 : -1;
  }
  return cells;
}

function genDeltaCells(rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  // Trunk + 3-5 branches, each a thinner random walk. Mimics a river
  // delta or fork in a road.
  const cells = new Set<string>();
  const dirX = rng() < 0.5 ? 1 : -1;
  // Trunk grows from one edge toward center.
  let cx = center.col - dirX * Math.floor(REGION_WIDTH / 3);
  let cy = center.row + (Math.floor(rng() * 6) - 3);
  const trunkLen = Math.floor(target * 0.4);
  for (let i = 0; i < trunkLen; i++) {
    for (let by = -1; by <= 1; by++) cells.add(`${cx},${cy + by}`);
    cx += dirX;
    if (rng() < 0.3) cy += rng() < 0.5 ? 1 : -1;
    if (cells.size >= target) return cells;
  }
  // Branches fan out.
  const branchCount = 3 + Math.floor(rng() * 3);
  for (let b = 0; b < branchCount; b++) {
    let bx = cx;
    let by = cy + (b - branchCount / 2) * 3;
    const len = Math.floor((target - cells.size) / Math.max(1, branchCount - b));
    for (let i = 0; i < len; i++) {
      cells.add(`${bx},${by}`);
      if (rng() < 0.6) bx += dirX;
      if (rng() < 0.55) by += b % 2 === 0 ? 1 : -1;
      if (cells.size >= target) return cells;
    }
  }
  return cells;
}

function genDenseCells(rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  // Rectangular blob with a few small omissions for variety. Fills
  // ~85% of a region sized to hit `target`.
  const cells = new Set<string>();
  const side = Math.ceil(Math.sqrt(target / 0.85));
  const half = Math.floor(side / 2);
  for (let dx = -half; dx <= half; dx++) {
    for (let dy = -half; dy <= half; dy++) {
      // 15% chance of skipping a cell to create internal gaps.
      if (rng() < 0.15) continue;
      cells.add(`${center.col + dx},${center.row + dy}`);
      if (cells.size >= target) return cells;
    }
  }
  return cells;
}

function genScatteredCells(rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  // Random points within a wide region — sparse, no clumping. Models
  // a desert dotted with rocks or a plain dotted with cairns.
  const cells = new Set<string>();
  const half = Math.floor(REGION_WIDTH / 2) - 2;
  let attempts = 0;
  while (cells.size < target && attempts < target * 8) {
    attempts++;
    const dx = Math.floor((rng() - 0.5) * 2 * half);
    const dy = Math.floor((rng() - 0.5) * 2 * half);
    cells.add(`${center.col + dx},${center.row + dy}`);
  }
  return cells;
}

function genArchipelagoCells(rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  // 3-6 small dense clusters spread over the region. Gaps between
  // clusters dominate, so the rendered zone looks like islands.
  const cells = new Set<string>();
  const clusterCount = 3 + Math.floor(rng() * 4);
  const perCluster = Math.ceil(target / clusterCount);
  const half = Math.floor(REGION_WIDTH / 2) - 4;
  for (let c = 0; c < clusterCount && cells.size < target; c++) {
    const cx = center.col + Math.floor((rng() - 0.5) * 2 * half);
    const cy = center.row + Math.floor((rng() - 0.5) * 2 * half);
    const r = 2 + Math.floor(rng() * 2);
    for (let dx = -r; dx <= r && cells.size < target; dx++) {
      for (let dy = -r; dy <= r && cells.size < target; dy++) {
        if (Math.abs(dx) + Math.abs(dy) > r + 1) continue;
        if (rng() < 0.2) continue;
        cells.add(`${cx + dx},${cy + dy}`);
        if (cells.size >= (c + 1) * perCluster) break;
      }
    }
  }
  return cells;
}

function genGriddedCells(rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  // Every-other-cell checkerboard pattern within a rectangle, with
  // some cells omitted. Reads as ruins or a hedge maze.
  const cells = new Set<string>();
  const side = Math.ceil(Math.sqrt(target * 2));
  const half = Math.floor(side / 2);
  for (let dx = -half; dx <= half; dx++) {
    for (let dy = -half; dy <= half; dy++) {
      // Checkerboard with a 25% chance of dropping a chosen cell.
      if ((dx + dy) % 2 !== 0) continue;
      if (rng() < 0.25) continue;
      cells.add(`${center.col + dx},${center.row + dy}`);
      if (cells.size >= target) return cells;
    }
  }
  return cells;
}

function genCellsForStyle(style: ZoneStyle, rng: () => number, center: { col: number; row: number }, target: number): Set<string> {
  switch (style) {
    case 'path': return genPathCells(rng, center, target);
    case 'delta': return genDeltaCells(rng, center, target);
    case 'dense': return genDenseCells(rng, center, target);
    case 'scattered': return genScatteredCells(rng, center, target);
    case 'archipelago': return genArchipelagoCells(rng, center, target);
    case 'gridded': return genGriddedCells(rng, center, target);
  }
}

// ─── Name generator ───────────────────────────────────────────────

function generateRoomName(rng: () => number, theme: ZoneTheme, usedNames: Set<string>): string {
  // Try adjective + noun; if collision, append a small numeric suffix
  // so every name in a zone is unique.
  for (let tries = 0; tries < 8; tries++) {
    const adj = pick(rng, theme.adjectives);
    const noun = pick(rng, theme.nouns);
    const candidate = `${adj} ${noun}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
  // Suffix with a roman numeral to guarantee uniqueness.
  for (let n = 2; n < 50; n++) {
    const adj = pick(rng, theme.adjectives);
    const noun = pick(rng, theme.nouns);
    const candidate = `${adj} ${noun} ${toRoman(n)}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
  }
  // Last-ditch — should be unreachable for our theme/target sizes.
  return `${theme.displayName} Outpost ${usedNames.size}`;
}

function toRoman(n: number): string {
  const lookup: [number, string][] = [
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let out = '';
  for (const [v, s] of lookup) {
    while (n >= v) { out += s; n -= v; }
  }
  return out;
}

// ─── Zone content (monsters + encounters) ────────────────────────

type DevRole = 'brute' | 'skirmisher' | 'caster' | 'elite';

const DEV_ROLE_NOUNS: Record<DevRole, readonly string[]> = {
  brute: ['Brute', 'Ogre', 'Crusher', 'Bulwark', 'Hulk'],
  skirmisher: ['Raider', 'Stalker', 'Skulker', 'Prowler', 'Cutpurse'],
  caster: ['Hexer', 'Shaman', 'Mystic', 'Oracle', 'Warlock'],
  elite: ['Warlord', 'Champion', 'Matriarch', 'Warden', 'Tyrant'],
};

/** Encounter-table weights: two-monster packs are the zone's typical fight, the warband is party content. */
const DEV_ENCOUNTER_WEIGHTS = { pack: 4, casters: 3, lone: 2, warband: 1 } as const;

interface DevMonsterSpec {
  id: string;
  name: string;
  level: number;
  tier: MonsterTier;
  role?: MonsterRole;
  damageType: DamageType;
  /** Auto-attack damage multiplier, for monsters whose skills carry part of their damage. */
  autoShare?: number;
  skills?: (autoDamage: number) => MonsterSkillEntry[];
  description?: string;
}

function devMonster(spec: DevMonsterSpec): MonsterDefinition {
  const stats = suggestMonsterStats(spec.level, spec.tier, spec.role);
  const def: MonsterDefinition = {
    id: spec.id,
    name: spec.name,
    hp: stats.hp,
    damage: Math.max(1, Math.round(stats.damage * (spec.autoShare ?? 1))),
    damageType: spec.damageType,
    attackInterval: stats.attackInterval,
    xp: stats.xp,
    goldMin: stats.goldMin,
    goldMax: stats.goldMax,
    level: spec.level,
  };
  if (spec.tier !== 'trash') def.tier = spec.tier;
  if (spec.skills) def.skills = spec.skills(stats.damage);
  if (spec.description) def.description = spec.description;
  return def;
}

function randomEncounter(id: string, name: string, pool: [string, number, number][], roomMax = 9): EncounterDefinition {
  return { id, name, type: 'random', monsterPool: pool.map(([monsterId, min, max]) => ({ monsterId, min, max })), roomMax };
}

interface DevZoneContent {
  monsters: MonsterDefinition[];
  encounters: EncounterDefinition[];
  table: EncounterTableEntry[];
}

/** Four authored-level monsters per zone (brute at the low end of the range, caster and elite at the top). */
function devZoneContent(theme: ZoneTheme, zoneId: string, index: number): DevZoneContent {
  const [lo, hi] = theme.levelRange;
  const mid = Math.round((lo + hi) / 2);
  const word = theme.adjectives[0];
  const noun = (role: DevRole) => DEV_ROLE_NOUNS[role][index % DEV_ROLE_NOUNS[role].length];
  const id = (role: DevRole) => `${zoneId}_${role}`;
  const monsters = [
    devMonster({ id: id('brute'), name: `${word} ${noun('brute')}`, level: lo, tier: 'trash', role: 'bruiser', damageType: 'physical' }),
    devMonster({ id: id('skirmisher'), name: `${word} ${noun('skirmisher')}`, level: mid, tier: 'trash', role: 'skirmisher', damageType: 'physical' }),
    devMonster({
      id: id('caster'), name: `${word} ${noun('caster')}`, level: hi, tier: 'trash', role: 'caster', damageType: 'magical', autoShare: 0.75,
      skills: dmg => [{ skillId: 'fireball', value: Math.max(1, Math.round(dmg * 1.2)), cooldown: 8 }],
    }),
    devMonster({
      id: id('elite'), name: `${word} ${noun('elite')}`, level: hi, tier: 'elite', damageType: 'physical',
      skills: dmg => [{ skillId: 'assassinate', value: Math.max(1, dmg * 2), cooldown: 8 }],
    }),
  ];
  const encounters = [
    randomEncounter(`${zoneId}_pack`, `${theme.displayName} Pack`, [[id('brute'), 1, 1], [id('skirmisher'), 1, 1]]),
    randomEncounter(`${zoneId}_casters`, `${theme.displayName} Casters`, [[id('skirmisher'), 1, 1], [id('caster'), 1, 1]]),
    randomEncounter(`${zoneId}_lone`, `Lone ${word} ${noun('brute')}`, [[id('brute'), 1, 1]]),
    randomEncounter(`${zoneId}_warband`, `${theme.displayName} Warband`, [[id('brute'), 1, 2], [id('skirmisher'), 1, 2], [id('caster'), 0, 1], [id('elite'), 1, 1]], 5),
  ];
  const table: EncounterTableEntry[] = [
    { encounterId: `${zoneId}_pack`, weight: DEV_ENCOUNTER_WEIGHTS.pack },
    { encounterId: `${zoneId}_casters`, weight: DEV_ENCOUNTER_WEIGHTS.casters },
    { encounterId: `${zoneId}_lone`, weight: DEV_ENCOUNTER_WEIGHTS.lone },
    { encounterId: `${zoneId}_warband`, weight: DEV_ENCOUNTER_WEIGHTS.warband },
  ];
  return { monsters, encounters, table };
}

interface DevRaidContent {
  monsters: MonsterDefinition[];
  encounters: EncounterDefinition[];
  dungeon: DungeonDefinition;
}

/** A raid for a full party of 5 at level 25: a short antechamber, then a ~45-minute boss. */
function devRaidContent(): DevRaidContent {
  const king = devMonster({
    id: `${DEV_ZONE_PREFIX}drowned_king`, name: 'The Drowned King', level: DEV_RAID_LEVEL, tier: 'raid', damageType: 'physical', autoShare: 0.66,
    skills: () => [{ skillId: 'fireball', value: 32, cooldown: 12 }, { skillId: 'fear', value: 0, cooldown: 20 }],
    description: 'A crowned corpse on a throne of coral, still holding court beneath the tide. A raid for a full party.',
  });
  king.enrage = { afterSeconds: 3600 };
  const sentinel = devMonster({
    id: `${DEV_ZONE_PREFIX}tidebound_sentinel`, name: 'Tidebound Sentinel', level: DEV_RAID_LEVEL, tier: 'elite', damageType: 'physical',
    skills: dmg => [{ skillId: 'assassinate', value: dmg * 2, cooldown: 8 }],
  });
  const thrall = devMonster({ id: `${DEV_ZONE_PREFIX}drowned_thrall`, name: 'Drowned Thrall', level: DEV_RAID_LEVEL, tier: 'trash', role: 'skirmisher', damageType: 'physical' });
  const antechamber: EncounterDefinition = {
    id: `${DEV_ZONE_PREFIX}sunken_antechamber`, name: 'Sunken Antechamber', type: 'explicit',
    placements: [{ monsterId: sentinel.id, gridPosition: 4 }, { monsterId: thrall.id, gridPosition: 1 }, { monsterId: thrall.id, gridPosition: 7 }],
  };
  const throneRoom: EncounterDefinition = {
    id: `${DEV_ZONE_PREFIX}sunken_throne_room`, name: 'The Sunken Throne', type: 'explicit',
    placements: [{ monsterId: king.id, gridPosition: 4 }],
  };
  const dungeon: DungeonDefinition = {
    id: DEV_RAID_DUNGEON_ID,
    name: 'The Sunken Throne',
    description: 'A drowned hall beneath the Forgotten Vale. Built for a full party of five around level 25.',
    floors: [
      { floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: antechamber.id, weight: 1 }] },
      { floorNumber: 2, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: throneRoom.id, weight: 1 }], isBoss: true },
    ],
    entryRequirements: { minLevel: 20, maxPartySize: 5 },
  };
  return { monsters: [king, sentinel, thrall], encounters: [antechamber, throneRoom], dungeon };
}

/** Turns the vale's first walkable room into the raid entrance. */
function placeRaidEntrance(tiles: WorldTileDefinition[]): void {
  const entrance = tiles.find(t => t.zone === DEV_RAID_ENTRANCE_ZONE_ID && TRAVERSABLE_TYPES.has(t.type));
  if (!entrance) return;
  entrance.type = TileType.Dungeon;
  entrance.name = 'Sunken Stair';
  entrance.dungeonId = DEV_RAID_DUNGEON_ID;
}

/** Every picture falls back to generated art, so the scene needs no files. */
function devCutscene(): CutsceneDefinition {
  return {
    id: `${DEV_ZONE_PREFIX}arrival`,
    name: 'Arrival',
    triggers: [{ kind: 'enter_zone', zoneId: DEV_SEED_MARKER_ZONE_ID }],
    cast: [{ id: 'guide', name: 'Guide', portrait: { kind: 'class', id: 'Knight' } }],
    steps: [
      { id: 's1', kind: 'backdrop', layers: [{ art: { kind: 'room-bg', id: DEV_SEED_MARKER_ZONE_ID } }] },
      { id: 's2', kind: 'camera', x: 60, y: 60, zoom: 1.3 },
      { id: 's3', kind: 'enter', actorId: 'guide', at: 'left' },
      { id: 's4', kind: 'say', actorId: 'guide', text: 'This is a test scene.' },
      { id: 's5', kind: 'leave', actorId: 'guide' },
    ],
  };
}

// ─── Main generator ───────────────────────────────────────────────

export interface DevWorldOutput {
  zones: ZoneDefinition[];
  tiles: WorldTileDefinition[];
  /** Encounters the dev zones and the raid reference; merge them alongside the zones. */
  encounters: EncounterDefinition[];
  /** Zone-scaled monsters (authored levels) plus the raid's; merge only when missing. */
  monsters: MonsterDefinition[];
  /** The dev raid; one room in the Forgotten Vale links to it. */
  dungeons: DungeonDefinition[];
  /** One small scene to try the player and the editor with. */
  cutscenes: CutsceneDefinition[];
}

export interface GenerateOptions {
  /** Seed for the PRNG. Same seed → identical output. */
  seed?: number;
  /** Optional GUID factory; defaults to deterministic counter ids
   *  (`dev_tile_0000` etc.) so the seed output is reproducible
   *  byte-for-byte. */
  idFactory?: () => string;
}

/**
 * Generate the full dev world (20 zones, ~1000 rooms). Deterministic
 * for a given seed; defaults to seed=1.
 */
export function generateDevWorld(opts: GenerateOptions = {}): DevWorldOutput {
  const seed = opts.seed ?? 1;
  const rng = mulberry32(seed);

  let counter = 0;
  const idFactory = opts.idFactory ?? (() => `dev_tile_${String(counter++).padStart(5, '0')}`);

  const zones: ZoneDefinition[] = [];
  const tiles: WorldTileDefinition[] = [];
  const monsters: MonsterDefinition[] = [];
  const encounters: EncounterDefinition[] = [];

  for (let i = 0; i < THEMES.length; i++) {
    const theme = THEMES[i];
    const zoneId = `${DEV_ZONE_PREFIX}${theme.key}`;
    const content = devZoneContent(theme, zoneId, i);
    monsters.push(...content.monsters);
    encounters.push(...content.encounters);
    zones.push({
      id: zoneId,
      displayName: theme.displayName,
      encounterTable: content.table,
      levelRange: theme.levelRange,
    });

    const center = regionCenter(i, THEMES.length);
    const cellSet = genCellsForStyle(theme.style, rng, center, theme.targetTiles);

    const usedNames = new Set<string>();
    for (const key of cellSet) {
      const [colStr, rowStr] = key.split(',');
      const col = parseInt(colStr, 10);
      const row = parseInt(rowStr, 10);

      // Decide tile type: small chance to use a nontraversable from
      // the theme (if any), otherwise pick a traversable.
      const nontravWeight = theme.nontraversable.reduce((s, o) => s + o.weight, 0);
      const useNontrav = theme.nontraversable.length > 0 && rng() < nontravWeight / (nontravWeight + 20);
      const tileType = useNontrav
        ? pickWeighted(rng, theme.nontraversable)
        : pickWeighted(rng, theme.traversable);

      tiles.push({
        id: idFactory(),
        mapId: DEFAULT_MAP_ID,
        col,
        row,
        type: tileType,
        zone: zoneId,
        name: generateRoomName(rng, theme, usedNames),
      });
    }
  }

  // The "Old Roads" approach zone holds the anchor + all bridge tiles
  // that the connectivity pass adds below. Its empty table falls back
  // to the default goblin pair.
  zones.push({
    id: BRIDGE_ZONE_ID,
    displayName: BRIDGE_ZONE_NAME,
    encounterTable: [],
    levelRange: [1, 1],
  });

  // Ring-layout zones can overlap. ContentStore.mergeSeedContent is
  // first-write-wins on (col,row) collisions, so we dedupe here before
  // the connectivity pass — otherwise the pass would happily patch
  // tiles that the merge will silently drop, and the resulting world
  // would have disconnected pockets where a later-zone traversable
  // looked patched but the first-zone non-traversable actually lands.
  const seen = new Set<string>();
  const deduped: WorldTileDefinition[] = [];
  for (const t of tiles) {
    const k = `${t.col},${t.row}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(t);
  }
  tiles.length = 0;
  tiles.push(...deduped);

  ensureConnectivity(tiles, rng, idFactory);
  placeRaidEntrance(tiles);
  placeGuildRooms(tiles);
  placeInn(tiles);
  placeWorldGate(tiles);

  const raid = devRaidContent();
  return {
    zones,
    tiles,
    encounters: [...encounters, ...raid.encounters],
    monsters: [...monsters, ...raid.monsters],
    dungeons: [raid.dungeon],
    cutscenes: [devCutscene()],
  };
}

/** The first open room of a few zones, so a dev world has rooms for guilds to fight over. */
function placeGuildRooms(tiles: WorldTileDefinition[]): void {
  DEV_GUILD_ROOM_ZONE_IDS.forEach((zone, index) => {
    const room = tiles.find(t => t.zone === zone && !t.dungeonId && TRAVERSABLE_TYPES.has(t.type));
    if (room) room.defendable = { gold: 250 * (index + 1), to: index % 2 === 0 ? 'bank' : 'defenders' };
  });
}

function placeInn(tiles: WorldTileDefinition[]): void {
  const room = tiles.find(t => t.type === TileType.Town && t.zone !== BRIDGE_ZONE_ID && !t.dungeonId);
  if (room) room.inn = { open: true, name: 'The Dozing Lantern' };
}

/** Only shows on a server with linked worlds. */
function placeWorldGate(tiles: WorldTileDefinition[]): void {
  const room = tiles.find(t => t.type === TileType.Town && t.zone !== BRIDGE_ZONE_ID && !t.dungeonId && !t.inn);
  if (room) room.worldGate = true;
}

/**
 * Walk every traversable tile from the BRIDGE_ANCHOR via hex-adjacency
 * BFS; for each disconnected traversable tile found, draw a hex-line
 * of plains tiles back to the nearest reachable tile. Mutates `tiles`
 * in place. Idempotent if called twice — already-reachable tiles are
 * left alone.
 */
function ensureConnectivity(
  tiles: WorldTileDefinition[],
  rng: () => number,
  idFactory: () => string,
): void {
  const tileAt = new Map<string, WorldTileDefinition>();
  for (const t of tiles) tileAt.set(`${t.col},${t.row}`, t);

  const isTraversable = (t: WorldTileDefinition | undefined): boolean =>
    !!t && TRAVERSABLE_TYPES.has(t.type);

  // Plant the anchor if missing. The production world's eastern edge
  // (col 6, row 2 = Crystal Chamber) is hex-adjacent to col 7, row 2,
  // so once dev is connected through this anchor, prod ↔ dev is one
  // walkable component.
  const anchorKey = `${BRIDGE_ANCHOR.col},${BRIDGE_ANCHOR.row}`;
  if (!tileAt.has(anchorKey)) {
    const anchorTile: WorldTileDefinition = {
      id: idFactory(),
      mapId: DEFAULT_MAP_ID,
      col: BRIDGE_ANCHOR.col,
      row: BRIDGE_ANCHOR.row,
      type: TileType.Plains,
      zone: BRIDGE_ZONE_ID,
      name: 'Crossroads',
    };
    tiles.push(anchorTile);
    tileAt.set(anchorKey, anchorTile);
  }

  const bfs = (): Set<string> => {
    const reachable = new Set<string>();
    if (!isTraversable(tileAt.get(anchorKey))) return reachable;
    const queue: { col: number; row: number }[] = [
      { col: BRIDGE_ANCHOR.col, row: BRIDGE_ANCHOR.row },
    ];
    reachable.add(anchorKey);
    while (queue.length) {
      const cur = queue.shift()!;
      const cube = offsetToCube(cur);
      for (const ncube of getNeighbors(cube)) {
        const noff = cubeToOffset(ncube);
        const nkey = `${noff.col},${noff.row}`;
        if (reachable.has(nkey)) continue;
        if (!isTraversable(tileAt.get(nkey))) continue;
        reachable.add(nkey);
        queue.push(noff);
      }
    }
    return reachable;
  };

  let reachable = bfs();
  let bridgesMade = 0;
  // Safety cap: with ~1000 tiles and worst-case 20-ish components,
  // we shouldn't need more than 100 iterations. If we hit the cap,
  // something is very wrong with the data — fail loud in the log.
  const MAX_ITER = 200;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    // Find any disconnected traversable tile.
    let disconnected: WorldTileDefinition | undefined;
    for (const t of tiles) {
      if (!isTraversable(t)) continue;
      if (!reachable.has(`${t.col},${t.row}`)) { disconnected = t; break; }
    }
    if (!disconnected) break;

    // Find the closest reachable tile (in hex distance) to bridge from.
    const discCube = offsetToCube({ col: disconnected.col, row: disconnected.row });
    let nearestKey = '';
    let nearestDist = Infinity;
    for (const r of reachable) {
      const [rc, rr] = r.split(',').map(Number);
      const d = cubeDistance(offsetToCube({ col: rc, row: rr }), discCube);
      if (d < nearestDist) { nearestDist = d; nearestKey = r; }
    }
    if (!nearestKey) break;
    const [nc, nr] = nearestKey.split(',').map(Number);

    // Draw a hex line nearest → disconnected, filling missing cells
    // with plains tiles and overwriting any non-traversable tile in
    // the way (the road "cuts through" the wall — mountain becomes
    // plains, etc.). Tiles that are already traversable stay put,
    // their zone unchanged, so the bridge weaves naturally through
    // any zone interior it passes.
    const path = hexLine(offsetToCube({ col: nc, row: nr }), discCube);
    for (const cube of path) {
      const off = cubeToOffset(cube);
      const k = `${off.col},${off.row}`;
      const existing = tileAt.get(k);
      if (existing && TRAVERSABLE_TYPES.has(existing.type)) continue;
      if (existing) {
        existing.type = TileType.Plains;
        // Leave name + zone alone — preserves visual continuity inside
        // the zone the bridge is cutting through.
      } else {
        const newTile: WorldTileDefinition = {
          id: idFactory(),
          mapId: DEFAULT_MAP_ID,
          col: off.col,
          row: off.row,
          type: TileType.Plains,
          zone: BRIDGE_ZONE_ID,
          name: BRIDGE_TILE_NAMES[Math.floor(rng() * BRIDGE_TILE_NAMES.length)],
        };
        tiles.push(newTile);
        tileAt.set(k, newTile);
      }
    }
    bridgesMade++;
    reachable = bfs();
  }

  if (bridgesMade > 0) {
    // Useful diagnostic; the server prints zone/tile counts after this
    // returns, but bridge count is worth surfacing on its own.
    // eslint-disable-next-line no-console
    console.log(`[SeedDevWorld] Connectivity pass added ${bridgesMade} bridge(s).`);
  }
}
