import { TileType } from './HexTile.js';
import type { EncounterTableEntry } from '../systems/ZoneTypes.js';
import type { RoomEntryRequirements } from '../systems/RoomRequirements.js';
import type { RoomEffectsOverride } from '../systems/FightModifiers.js';
import type { HarvestOverride } from '../systems/HarvestTypes.js';
import type { GuildWarSettings } from '../systems/GuildWarSettings.js';
import type { DefendableRoom } from './DefendableRoom.js';
import type { RoomInn } from './Inn.js';
import type { RoomWaypoint } from './Waypoint.js';

/**
 * Schema for defining a map.
 * Instead of filling a rectangular grid, tiles are explicitly defined.
 */
export interface MapSchema {
  name: string;
  startPosition: { col: number; row: number };
  tiles: TileDefinition[];
}

export interface TileDefinition {
  col: number;
  row: number;
  type: string;
}

/**
 * World tile definition — extends TileDefinition with zone and room name.
 * Used in data/world.json for the data-driven world map.
 */
export interface WorldTileDefinition {
  /** Stable GUID — survives admin saves, only changes when a tile is deleted & re-created. */
  id: string;
  /** Which map this tile belongs to. Legacy data is normalized to DEFAULT_MAP_ID on load. */
  mapId: string;
  col: number;
  row: number;
  type: string;
  zone: string;
  name: string;
  /** Zone display name — populated by server when sending to clients, not stored in world.json. */
  zoneName?: string;
  /** No pack this room can roll pays anyone XP — populated by server when sending to clients. */
  noXp?: boolean;
  /** Authored monster levels of this room's own encounter table, [min, max] — populated by server when sending to clients. */
  levels?: [number, number];
  /** Optional per-room encounter table — overrides the zone's default encounters. */
  encounterTable?: EncounterTableEntry[];
  /** Optional shop assigned to this room. */
  shopId?: string;
  /** Optional NPC assigned to this room. */
  npcId?: string;
  /** Optional dungeon entry assigned to this room. Admin link only — entry runtime not yet wired. */
  dungeonId?: string;
  /**
   * Item ID required to traverse.
   * @deprecated Author new gates via `entryRequirements`. Still honoured — it is
   * folded into the resolved gate at read time, so existing content and the
   * existing admin/MCP fields keep working.
   */
  requiredItemId?: string;
  /**
   * Entry gate for this room. Overrides the tile type's gate field by field —
   * an unset field falls through to the type's value.
   */
  entryRequirements?: RoomEntryRequirements;
  /**
   * Rooms this room can travel to (e.g. a manhole into the sewers, plus stairs to
   * a tower). Each target is identified by stable GUID so it survives col/row
   * edits; a room may have several exits.
   */
  transitions?: MapTransitionLink[];
  /** Makes the room a fast-travel stop for parties that have visited it. */
  waypoint?: RoomWaypoint;
  /** Makes the room an inn, which players can choose as their town. */
  inn?: RoomInn;
  /** Players can visit linked worlds from here. See docs/architecture/worlds.md. */
  worldGate?: true;
  /** Homes players can move into here. */
  homePlanIds?: string[];
  /** Replaces the tile type's effects on fights here; 'none' only takes them away. */
  effects?: RoomEffectsOverride;
  /** Replaces the tile type's harvest node; 'none' only takes it away. */
  harvest?: HarvestOverride;
  /** Guilds fight over this room once a day. Never sent with the world: the server tells who may know. */
  defendable?: DefendableRoom;
}

/**
 * A one-way exit from a room to a room on another (or the same) map.
 * Optionally gated: the gate on the link is enforced *in addition to* the
 * destination room's own gate — a door and the room behind it can lock
 * independently.
 */
export interface MapTransitionLink {
  mapId: string;
  tileId: string;
  /** Gate on taking this exit. */
  entryRequirements?: RoomEntryRequirements;
}

/**
 * Metadata for a single map in a multi-map world.
 */
export interface WorldMapMeta {
  id: string;
  name: string;
  /** Default centering / fallback arrival tile for this map. */
  startTile: { col: number; row: number };
  /** Cell on the world view, which places a map without one itself. See MapPlacement.ts. */
  worldPosition?: { col: number; row: number };
  /** The map this one is inside, such as a cave under an island: the world view lists it there. */
  parentMapId?: string;
}

/**
 * World data — the full world definition loaded from data/world.json.
 *
 * A world is a collection of independent hex maps. Each tile is tagged with a
 * `mapId`; the `maps` registry holds per-map metadata. `startTile` is the global
 * spawn point (a room on `defaultMapId`). Legacy single-map worlds are migrated
 * by {@link migrateWorldData} into a one-entry (`overworld`) registry.
 */
export interface WorldData {
  startTile: { col: number; row: number };
  /** Registry of maps. Always populated after migration. */
  maps: WorldMapMeta[];
  /** Map new players spawn on. Defaults to DEFAULT_MAP_ID. */
  defaultMapId: string;
  tiles: WorldTileDefinition[];
  /** Only what differs from `GUILD_WAR_DEFAULTS`. */
  guildWar?: Partial<GuildWarSettings>;
}

/** Canonical id for the single map every legacy world is normalized into. */
export const DEFAULT_MAP_ID = 'overworld';

/**
 * Normalize a (possibly legacy) WorldData in place so multi-map invariants hold:
 *  - every tile gets a `mapId` (default {@link DEFAULT_MAP_ID})
 *  - `defaultMapId` defaults to {@link DEFAULT_MAP_ID}
 *  - `maps` is synthesized to cover every mapId present on tiles (plus the
 *    default map), seeding the default map's `startTile` from `world.startTile`
 *    and other maps' from their first tile
 *
 * Idempotent. Returns true if anything changed, so callers can re-persist.
 */
export function migrateWorldData(world: WorldData): boolean {
  let changed = false;

  // 1. Every tile must carry a mapId; legacy single `transitionsTo` → `transitions[]`.
  for (const tile of world.tiles) {
    if (!tile.mapId) {
      tile.mapId = DEFAULT_MAP_ID;
      changed = true;
    }
    const legacy = (tile as { transitionsTo?: MapTransitionLink }).transitionsTo;
    if (legacy) {
      if (!tile.transitions) tile.transitions = [];
      if (!tile.transitions.some(t => t.tileId === legacy.tileId && t.mapId === legacy.mapId)) {
        tile.transitions.push(legacy);
      }
      delete (tile as { transitionsTo?: unknown }).transitionsTo;
      changed = true;
    }
  }

  // 2. Default spawn map.
  if (!world.defaultMapId) {
    world.defaultMapId = DEFAULT_MAP_ID;
    changed = true;
  }

  // 3. Maps registry must cover the default map and every mapId seen on a tile.
  if (!Array.isArray(world.maps)) {
    world.maps = [];
    changed = true;
  }
  const known = new Set(world.maps.map(m => m.id));
  const needed = new Set<string>([world.defaultMapId]);
  for (const tile of world.tiles) needed.add(tile.mapId);

  for (const mapId of needed) {
    if (known.has(mapId)) continue;
    let startTile = { col: world.startTile.col, row: world.startTile.row };
    if (mapId !== world.defaultMapId) {
      const first = world.tiles.find(t => t.mapId === mapId);
      startTile = first ? { col: first.col, row: first.row } : { col: 0, row: 0 };
    }
    world.maps.push({ id: mapId, name: defaultMapName(mapId), startTile });
    known.add(mapId);
    changed = true;
  }

  return changed;
}

/** Turn a map id into a human display name: 'crystal_caves' → 'Crystal Caves'. */
function defaultMapName(mapId: string): string {
  const titled = mapId
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return titled || mapId;
}

/**
 * Helper to create tile definitions more concisely.
 */
function t(col: number, row: number, type: TileType): TileDefinition {
  return { col, row, type };
}

/**
 * Guards the rule that a zone belongs to exactly one map. See docs/architecture/content.md.
 * Non-retroactive: only a write ADDING a map to a zone is refused, so pre-existing cross-map zones stay editable.
 *
 * @param tiles every world tile, in their state BEFORE the write
 * @returns a player-facing error, or null when the write is allowed
 */
export function zoneMapConflict(
  tiles: readonly WorldTileDefinition[],
  incoming: { mapId: string; zone: string },
): string | null {
  const mapsUsingZone = new Set<string>();
  for (const t of tiles) {
    if (t.zone === incoming.zone) mapsUsingZone.add(t.mapId);
  }
  if (mapsUsingZone.size === 0 || mapsUsingZone.has(incoming.mapId)) return null;

  const other = Array.from(mapsUsingZone).sort().join(', ');
  return `Zone "${incoming.zone}" already belongs to map "${other}". A zone cannot span maps — use a different zone for rooms on map "${incoming.mapId}".`;
}

/** Every zone that currently sits on more than one map, most maps first. */
export function findZonesSpanningMaps(
  tiles: readonly WorldTileDefinition[],
): { zone: string; mapIds: string[] }[] {
  const byZone = new Map<string, Set<string>>();
  for (const t of tiles) {
    let maps = byZone.get(t.zone);
    if (!maps) { maps = new Set(); byZone.set(t.zone, maps); }
    maps.add(t.mapId);
  }

  const spanning: { zone: string; mapIds: string[] }[] = [];
  for (const [zone, maps] of byZone) {
    if (maps.size > 1) spanning.push({ zone, mapIds: Array.from(maps).sort() });
  }
  return spanning.sort((a, b) => b.mapIds.length - a.mapIds.length || a.zone.localeCompare(b.zone));
}

/**
 * The main world map schema.
 * Features:
 * - Central starting area
 * - Mountain range running north-south (with a pass)
 * - River running east-west (with bridge crossings)
 * - Multiple towns and dungeons
 */
export const WORLD_MAP: MapSchema = {
  name: 'Overworld',
  startPosition: { col: 4, row: 6 },
  tiles: [
    // ==========================================
    // CENTRAL AREA - Starting Town
    // ==========================================
    t(4, 6, TileType.Town),      // Starting town
    t(3, 6, TileType.Plains),
    t(5, 6, TileType.Plains),
    t(4, 5, TileType.Plains),
    t(4, 7, TileType.Plains),
    t(3, 5, TileType.Plains),
    t(5, 5, TileType.Plains),
    t(3, 7, TileType.Forest),
    t(5, 7, TileType.Forest),

    // ==========================================
    // WESTERN AREA (before mountains)
    // ==========================================
    t(2, 6, TileType.Plains),
    t(2, 5, TileType.Plains),
    t(2, 7, TileType.Plains),
    t(1, 6, TileType.Forest),
    t(1, 5, TileType.Forest),
    t(1, 7, TileType.Plains),
    t(0, 6, TileType.Plains),
    t(0, 5, TileType.Plains),
    t(0, 7, TileType.Town),      // Western town

    // Western area - north section
    t(2, 4, TileType.Plains),
    t(1, 4, TileType.Plains),
    t(0, 4, TileType.Plains),
    t(2, 3, TileType.Plains),
    t(1, 3, TileType.Forest),
    t(0, 3, TileType.Dungeon),   // Western dungeon

    // Western area - south section
    t(2, 8, TileType.Plains),
    t(1, 8, TileType.Plains),
    t(0, 8, TileType.Plains),
    t(2, 9, TileType.Forest),
    t(1, 9, TileType.Forest),
    t(0, 9, TileType.Plains),

    // ==========================================
    // MOUNTAIN RANGE (north-south barrier)
    // ==========================================
    // Northern mountains
    t(6, 1, TileType.Mountain),
    t(6, 2, TileType.Mountain),
    t(6, 3, TileType.Mountain),

    // Mountain pass (traversable gap)
    t(6, 4, TileType.Plains),    // Mountain pass!
    t(6, 5, TileType.Plains),    // Mountain pass continues

    // Southern mountains
    t(6, 6, TileType.Mountain),
    t(6, 7, TileType.Mountain),
    t(6, 8, TileType.Mountain),
    t(6, 9, TileType.Mountain),
    t(6, 10, TileType.Mountain),

    // ==========================================
    // EASTERN AREA (after mountains)
    // ==========================================
    // East of the pass
    t(7, 4, TileType.Plains),
    t(7, 5, TileType.Plains),
    t(7, 3, TileType.Plains),
    t(8, 4, TileType.Plains),
    t(8, 5, TileType.Plains),
    t(8, 3, TileType.Forest),
    t(9, 4, TileType.Plains),
    t(9, 5, TileType.Plains),
    t(9, 3, TileType.Plains),

    // Eastern town area
    t(10, 4, TileType.Plains),
    t(10, 5, TileType.Town),     // Eastern town
    t(10, 3, TileType.Plains),
    t(11, 4, TileType.Plains),
    t(11, 5, TileType.Plains),
    t(11, 3, TileType.Forest),

    // Far east - dungeon area
    t(12, 4, TileType.Plains),
    t(12, 5, TileType.Plains),
    t(12, 3, TileType.Plains),
    t(13, 4, TileType.Dungeon),  // Eastern dungeon
    t(13, 5, TileType.Mountain),
    t(13, 3, TileType.Mountain),

    // ==========================================
    // RIVER (east-west barrier)
    // ==========================================
    // River runs along row 10-11
    t(0, 10, TileType.Water),
    t(1, 10, TileType.Water),
    t(2, 10, TileType.Water),
    t(3, 10, TileType.Plains),   // Bridge crossing!
    t(4, 10, TileType.Water),
    t(5, 10, TileType.Water),
    // River meets mountain at col 6
    t(7, 10, TileType.Water),
    t(8, 10, TileType.Water),
    t(9, 10, TileType.Plains),   // Eastern bridge!
    t(10, 10, TileType.Water),
    t(11, 10, TileType.Water),
    t(12, 10, TileType.Water),

    // ==========================================
    // NORTHERN REGION
    // ==========================================
    // North of starting area
    t(4, 4, TileType.Plains),
    t(3, 4, TileType.Plains),
    t(5, 4, TileType.Plains),
    t(4, 3, TileType.Plains),
    t(3, 3, TileType.Plains),
    t(5, 3, TileType.Forest),
    t(4, 2, TileType.Plains),
    t(3, 2, TileType.Plains),
    t(5, 2, TileType.Plains),
    t(4, 1, TileType.Town),      // Northern town
    t(3, 1, TileType.Plains),
    t(5, 1, TileType.Mountain),

    // Far north
    t(4, 0, TileType.Plains),
    t(3, 0, TileType.Plains),
    t(2, 0, TileType.Plains),
    t(2, 1, TileType.Plains),
    t(2, 2, TileType.Forest),
    t(1, 0, TileType.Dungeon),   // Northern dungeon
    t(1, 1, TileType.Plains),
    t(1, 2, TileType.Plains),
    t(0, 0, TileType.Mountain),
    t(0, 1, TileType.Mountain),
    t(0, 2, TileType.Plains),

    // ==========================================
    // SOUTHERN REGION (below starting area)
    // ==========================================
    t(4, 8, TileType.Plains),
    t(3, 8, TileType.Plains),
    t(5, 8, TileType.Plains),
    t(4, 9, TileType.Plains),
    t(3, 9, TileType.Plains),
    t(5, 9, TileType.Forest),

    // ==========================================
    // SOUTH OF RIVER
    // ==========================================
    // Southwest region
    t(0, 11, TileType.Plains),
    t(1, 11, TileType.Plains),
    t(2, 11, TileType.Plains),
    t(3, 11, TileType.Plains),
    t(0, 12, TileType.Forest),
    t(1, 12, TileType.Plains),
    t(2, 12, TileType.Plains),
    t(3, 12, TileType.Plains),
    t(0, 13, TileType.Plains),
    t(1, 13, TileType.Plains),
    t(2, 13, TileType.Town),     // Southern town
    t(3, 13, TileType.Forest),

    // South central (blocked by mountains from river)
    t(4, 11, TileType.Plains),
    t(5, 11, TileType.Plains),
    t(4, 12, TileType.Plains),
    t(5, 12, TileType.Forest),
    t(4, 13, TileType.Plains),
    t(5, 13, TileType.Dungeon),  // Southern dungeon

    // Mountain extension south of river
    t(6, 11, TileType.Mountain),
    t(6, 12, TileType.Mountain),
    t(6, 13, TileType.Mountain),

    // Southeast region (across eastern bridge)
    t(7, 11, TileType.Plains),
    t(8, 11, TileType.Plains),
    t(9, 11, TileType.Plains),
    t(10, 11, TileType.Plains),
    t(7, 12, TileType.Forest),
    t(8, 12, TileType.Plains),
    t(9, 12, TileType.Plains),
    t(10, 12, TileType.Forest),
    t(7, 13, TileType.Plains),
    t(8, 13, TileType.Plains),
    t(9, 13, TileType.Town),     // Southeast town
    t(10, 13, TileType.Plains),
    t(11, 11, TileType.Plains),
    t(11, 12, TileType.Plains),
    t(11, 13, TileType.Dungeon), // Southeast dungeon

    // ==========================================
    // CONNECTION PATHS
    // ==========================================
    // Path to mountain pass from west
    t(5, 4, TileType.Plains),

    // Path east of mountains to river
    t(7, 6, TileType.Plains),
    t(7, 7, TileType.Plains),
    t(7, 8, TileType.Plains),
    t(7, 9, TileType.Plains),
    t(8, 6, TileType.Forest),
    t(8, 7, TileType.Plains),
    t(8, 8, TileType.Plains),
    t(8, 9, TileType.Plains),
    t(9, 6, TileType.Plains),
    t(9, 7, TileType.Plains),
    t(9, 8, TileType.Plains),
    t(9, 9, TileType.Plains),
  ],
};
