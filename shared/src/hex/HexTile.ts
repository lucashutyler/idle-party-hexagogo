import { CubeCoord, cubeToPixel, cubeToKey } from './HexUtils.js';
import { resolveTileRequirements } from '../systems/RoomRequirements.js';
import type { RoomEntryRequirements, RoomGate } from '../systems/RoomRequirements.js';
import type { RoomEffect } from '../systems/FightModifiers.js';
import type { TileTypeLook } from '../systems/TileLookTypes.js';
import type { HarvestNode } from '../systems/HarvestTypes.js';

export enum TileType {
  Plains = 'plains',
  Forest = 'forest',
  Mountain = 'mountain',
  Water = 'water',
  Town = 'town',
  Dungeon = 'dungeon',
  Void = 'void',
  Desert = 'desert',
  LavaField = 'lava_field',
  Beach = 'beach',
  Hedge = 'hedge',
  Volcano = 'volcano',
}

export interface TileConfig {
  type: TileType;
  color: number;
  traversable: boolean;
}

/** Data-driven tile type definition — stored in ContentStore, editable via admin. */
export interface TileTypeDefinition {
  id: string;
  name: string;
  icon: string;
  color: string;
  traversable: boolean;
  /**
   * @deprecated Author new gates via `entryRequirements`. Still honoured — it is
   * folded into the resolved gate at read time.
   */
  requiredItemId?: string;
  /** Default entry gate for every room of this type. Rooms override it field by field. */
  entryRequirements?: RoomEntryRequirements;
  /** What fights in every room of this type run under, unless the room says otherwise. */
  effects?: RoomEffect[];
  /** How its rooms are drawn. Absent leaves a built-in type its built-in look; `{}` is the plain picture. */
  look?: TileTypeLook;
  /** What players can gather in every room of this type, unless the room says otherwise. */
  harvest?: HarvestNode;
  /** Makes every room of this type a guild hall. See GuildHall.ts. */
  guildHall?: true;
}

export const TILE_CONFIGS: Record<TileType, TileConfig> = {
  [TileType.Plains]: {
    type: TileType.Plains,
    color: 0x7ec850,
    traversable: true,
  },
  [TileType.Forest]: {
    type: TileType.Forest,
    color: 0x3d8c40,
    traversable: true,
  },
  [TileType.Mountain]: {
    type: TileType.Mountain,
    color: 0x8b7355,
    traversable: false,
  },
  [TileType.Water]: {
    type: TileType.Water,
    color: 0x4a90d9,
    traversable: false,
  },
  [TileType.Town]: {
    type: TileType.Town,
    color: 0xd4a574,
    traversable: true,
  },
  [TileType.Dungeon]: {
    type: TileType.Dungeon,
    color: 0x6b4c6b,
    traversable: true,
  },
  [TileType.Void]: {
    type: TileType.Void,
    color: 0x000000,
    traversable: false,
  },
  [TileType.Desert]: {
    type: TileType.Desert,
    color: 0xc2b280,
    traversable: true,
  },
  [TileType.LavaField]: {
    type: TileType.LavaField,
    color: 0xd44000,
    traversable: true,
  },
  [TileType.Beach]: {
    type: TileType.Beach,
    color: 0xf5deb3,
    traversable: true,
  },
  [TileType.Hedge]: {
    type: TileType.Hedge,
    color: 0x2d5a27,
    traversable: false,
  },
  [TileType.Volcano]: {
    type: TileType.Volcano,
    color: 0x4a1a1a,
    traversable: false,
  },
};

const BEACH_LOOK: TileTypeLook = {
  as: 'field',
  mixed: true,
  crop: [74 / 256, 128 / 256, 94 / 256, 67 / 256],
  specks: { shape: 'dash', count: 45, box: [80, 70], width: [0.5, 1.5], height: [0.6, 0.6], colors: ['#93592755', '#fdf4dcaa'] },
  scraps: { chance: 0.28, size: 10, cuts: [[191 / 256, 178 / 256, 40 / 256, 40 / 256], [29 / 256, 76 / 256, 56 / 256, 56 / 256]] },
  shore: { types: ['water'], surf: true },
};

/** Seed data for tile type definitions. Used to populate data/tile-types.json on first run. */
export const SEED_TILE_TYPES: TileTypeDefinition[] = [
  { id: 'plains', name: 'Plains', icon: '', color: '#7ec850', traversable: true, look: { as: 'field', mixed: true } },
  { id: 'forest', name: 'Forest', icon: '\uD83C\uDF32', color: '#3d8c40', traversable: true },
  { id: 'mountain', name: 'Mountain', icon: '\u26F0\uFE0F', color: '#8b7355', traversable: false, look: { varied: true } },
  { id: 'water', name: 'Water', icon: '\uD83C\uDF0A', color: '#4a90d9', traversable: false, look: { as: 'field', mixed: true } },
  { id: 'town', name: 'Town', icon: '\uD83C\uDFE0', color: '#d4a574', traversable: true },
  { id: 'dungeon', name: 'Dungeon', icon: '\uD83D\uDD73\uFE0F', color: '#6b4c6b', traversable: true, look: { as: 'stamp', size: 42 } },
  { id: 'void', name: 'Void', icon: '', color: '#000000', traversable: false },
  { id: 'desert', name: 'Desert', icon: '\uD83C\uDFDC\uFE0F', color: '#c2b280', traversable: true },
  { id: 'lava_field', name: 'Lava Field', icon: '\uD83D\uDD25', color: '#d44000', traversable: true },
  { id: 'beach', name: 'Beach', icon: '\uD83C\uDFD6\uFE0F', color: '#f5deb3', traversable: true, look: BEACH_LOOK },
  { id: 'hedge', name: 'Hedge', icon: '\uD83C\uDF3F', color: '#2d5a27', traversable: false, look: { as: 'field', mixed: true, crop: [5 / 256, 63 / 256, 236 / 256, 108 / 256] } },
  { id: 'volcano', name: 'Volcano', icon: '\uD83C\uDF0B', color: '#4a1a1a', traversable: false },
];

/** Whether a room of this type can be walked into: its definition decides, else the built-in config, else yes. */
export function isTileTraversable(type: string, typeDef?: TileTypeDefinition): boolean {
  if (typeDef) return typeDef.traversable;
  return TILE_CONFIGS[type as TileType]?.traversable ?? true;
}

export class HexTile {
  readonly coord: CubeCoord;
  readonly type: string;
  readonly key: string;
  readonly zone: string;
  /** Stable GUID from WorldTileDefinition — used as unlock key. */
  readonly id: string;
  /** Per-tile override for required item (legacy scalar gate). */
  private readonly _requiredItemId?: string;

  /** Per-tile entry gate. Overrides the tile type's gate field by field. */
  private readonly _entryRequirements?: RoomEntryRequirements;

  /** Data-driven tile type definition from ContentStore. */
  private readonly _tileTypeDef?: TileTypeDefinition;

  constructor(
    coord: CubeCoord,
    type: string,
    zone: string = 'friendly_forest',
    id?: string,
    requiredItemId?: string,
    tileTypeDef?: TileTypeDefinition,
    entryRequirements?: RoomEntryRequirements,
  ) {
    this.coord = coord;
    this.type = type;
    this.key = cubeToKey(coord);
    this.zone = zone;
    this.id = id ?? this.key; // Fallback to cube key for legacy/test usage
    this._requiredItemId = requiredItemId;
    this._entryRequirements = entryRequirements;
    this._tileTypeDef = tileTypeDef;
  }

  get isTraversable(): boolean {
    return isTileTraversable(this.type, this._tileTypeDef);
  }

  /**
   * The gate a party must satisfy to enter this room: the tile type's gate,
   * overridden field by field by this room's own. Legacy `requiredItemId` is
   * folded in at both levels. Undefined when the room is ungated.
   */
  get entryRequirements(): RoomGate | undefined {
    return resolveTileRequirements(
      { entryRequirements: this._entryRequirements, requiredItemId: this._requiredItemId },
      this._tileTypeDef,
    );
  }

  get isGuildHall(): boolean {
    return this._tileTypeDef?.guildHall === true;
  }

  /** Item that must be equipped to traverse, resolved through the full gate. */
  get requiredItemId(): string | undefined {
    return this.entryRequirements?.requiredItemId;
  }

  get color(): number {
    if (this._tileTypeDef) return parseInt(this._tileTypeDef.color.replace('#', ''), 16);
    const config = TILE_CONFIGS[this.type as TileType];
    return config?.color ?? 0x888888;
  }

  get pixelPosition(): { x: number; y: number } {
    return cubeToPixel(this.coord);
  }
}
