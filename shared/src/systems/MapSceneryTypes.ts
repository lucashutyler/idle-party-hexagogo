/**
 * Pictures and patterns drawn on one map, kept as content. Every field and limit is listed in MapSceneryRules.ts.
 * See docs/architecture/content.md → Map scenery.
 */

/** Column and row, fractions allowed. An odd column's room centre is at row + 0.5. */
export type MapPoint = [col: number, row: number];
/** Longest sprite name or feature id. */
export const SCENERY_NAME_LENGTH = 40;
/** #rgb, #rgba, #rrggbb or #rrggbbaa. */
export type SceneryColor = string;
export type SceneryBand = [width: number, color: SceneryColor];
export type SceneryRange = [min: number, max: number];
/** World units from the middle of the room, or of the placed point. */
export type SceneryOffset = [x: number, y: number];

export interface MapSceneryDefinition {
  /** The map's id. */
  id: string;
  sheet?: ScenerySheet;
  shadow?: SceneryShadow;
  /** False leaves out the drawn shore between land and water. */
  shores?: boolean;
  softWaterEdges?: boolean;
  /** Tile types whose own picture is still drawn, under or over the scenery. */
  keepArt?: { types: string[]; layer: 'under' | 'over' };
  /** The first style that fits a room is the one it gets. Only the last may lack `where`. */
  styles: SceneryStyle[];
  /** Tile type a landmark stands on where neither its type nor a room beside it gives a ground. */
  usualGround?: string;
  /** Laid over rooms without a style, those out of the player's sight too. The first that fits counts. */
  tints?: SceneryTint[];
  placed?: PlacedPainter[];
  /** Drawn in list order. */
  features?: SceneryFeature[];
}

export interface SceneryTint { types: string[]; color: SceneryColor }

export interface ScenerySheet {
  /** A `map-sheet` asset id. */
  art: string;
  columns: number;
  rows: number;
  /** In reading order. */
  sprites: ScenerySprite[];
}

export interface ScenerySprite {
  name: string;
  glow?: { color: SceneryColor; fadeTo?: SceneryColor; radius: number; dy?: number };
  ripples?: { color: SceneryColor; width: number; dy: number; radii: number[]; squash: number; tilt: number };
  pad?: { color: SceneryColor; dy: number; rx: number; ry: number; tilt: number };
  shadowDy?: number;
}

export interface SceneryShadow { color: SceneryColor; dx: number; dy: number; rx: number; ry: number; tilt: number }

export interface SceneryFeature {
  id: string;
  sprite: string;
  at: MapPoint;
  /** Its width, and its height too unless that is given. */
  size: number;
  height?: number;
  /** Also stays hidden until this room has been found. */
  revealAt?: MapPoint;
}

export interface SceneryStyle {
  where?: RoomSelector;
  ground?: SceneryGround;
  paint?: RoomPainter[];
  over?: RoomPainter[];
}

/** `crop` is x, y, width and height as fractions of the picture. */
export interface SceneryGround { type: string; wash?: SceneryColor; crop?: [number, number, number, number] }

/** Every part given has to fit. */
export interface RoomSelector {
  types?: string[];
  walkable?: boolean;
  area?: { cols?: SceneryRange; rows?: SceneryRange };
  rooms?: MapPoint[];
}

export interface SceneryScatter {
  shape: 'dash' | 'pebble' | 'ring' | 'brick' | 'crack';
  count: number;
  reach?: number;
  box?: [width: number, height: number];
  origin?: SceneryOffset;
  width: SceneryRange;
  height?: SceneryRange;
  aspect?: number;
  tilt?: number;
  colors: SceneryColor[];
  rim?: { beyond: number; color: SceneryColor };
}

export interface SceneryBars {
  angle?: number;
  count: number;
  step: number;
  offset?: SceneryOffset;
  length: number;
  width: number;
  colors: SceneryColor[];
}

export type SceneryBlot = [x: number, y: number, rx: number, ry: number, tilt: number];

export interface SceneryRope {
  from: SceneryOffset;
  to: SceneryOffset;
  bend: SceneryOffset;
  strands: SceneryBand[];
  posts?: 'short' | 'tall';
  postColors?: [SceneryColor, SceneryColor];
}

export interface SceneryPath {
  look: 'trail' | 'boards' | 'planks' | 'bridge';
  bands: SceneryBand[];
  joins?: { types?: string[]; notTypes?: string[]; grow: number };
  square?: boolean;
  boards?: { colors: SceneryColor[]; highlight?: SceneryColor; nail?: SceneryColor; rail?: [SceneryColor, SceneryColor] };
  posts?: { color: SceneryColor; cap: SceneryColor };
  paving?: { spacing: number; color: SceneryColor };
  specks?: SceneryScatter;
  roots?: { colors: [SceneryColor, SceneryColor] };
}

export type RoomPainter =
  | { kind: 'fill'; color: SceneryColor }
  | ({ kind: 'path' } & SceneryPath)
  | ({ kind: 'scatter'; chance?: number; toward?: 'blocked' } & SceneryScatter)
  | ({ kind: 'bars' } & SceneryBars)
  | { kind: 'blots'; items: SceneryBlot[]; color: SceneryColor; turnByRoom?: boolean }
  | {
    kind: 'edge';
    toward: 'walkable' | 'blocked' | { notTypes: string[] };
    bands: [depth: number, width: number, color: SceneryColor][];
    length: number;
    fade?: boolean;
  }
  | ({ kind: 'rope' } & SceneryRope)
  | {
    kind: 'masonry';
    brick: [width: number, height: number];
    gap: number;
    mortar: SceneryColor;
    colors: SceneryColor[];
    light?: SceneryColor;
    shade?: SceneryColor;
  }
  | {
    kind: 'sprite';
    names: string[];
    x: number;
    y: number;
    size: number;
    sizeJitter?: number;
    jitter?: number;
    chance?: number;
    toward?: 'blocked';
  };

export type SceneryRiver = {
  kind: 'river';
  bands: SceneryBand[];
  texture?: { type: string; width: number; alpha: number };
  banks?: { glint: SceneryColor; reeds: [SceneryColor, SceneryColor] };
};

export type SceneryMark =
  | { kind: 'glow'; at: MapPoint[]; radius: number; stops: [offset: number, color: SceneryColor][] }
  | { kind: 'rings'; at: MapPoint[]; radii: number[]; squash: number; color: SceneryColor; width: number }
  | { kind: 'gusts'; at: MapPoint[]; colors: [SceneryColor, SceneryColor] }
  | ({ kind: 'bars'; at: MapPoint[] } & SceneryBars)
  | { kind: 'blots'; at: MapPoint[]; angle?: number; items: SceneryBlot[]; color: SceneryColor }
  | ({ kind: 'rope'; at: MapPoint[]; angle?: number } & SceneryRope);

/** `on` limits the rooms it shows in; `over` draws it above the features. */
export type PlacedPainter = ((SceneryRiver & { lines: MapPoint[][] }) | SceneryMark) & { on?: RoomSelector; over?: boolean };

/** What a player gets: only rooms they can see, and nothing that names or places the rest. */
export interface MapSceneryView {
  mapId: string;
  sheet?: { url: string; columns: number; rows: number; sprites: (ScenerySprite & { cell: number })[] };
  shadow?: SceneryShadow;
  shores?: boolean;
  softWaterEdges?: boolean;
  keepArt?: { types: string[]; layer: 'under' | 'over' };
  usualGround?: string;
  /** Only types that some room of the map has. */
  tints?: SceneryTint[];
  /** Column, row and index into `styles`, or -1 for a room with no style. A room not listed gets no scenery at all. */
  rooms: [col: number, row: number, style: number][];
  styles: Omit<SceneryStyle, 'where'>[];
  placed: PlacedView[];
  features: Pick<SceneryFeature, 'sprite' | 'at' | 'size' | 'height'>[];
}

/** `on` lists indices into the view's `rooms`. */
export type PlacedView = ((SceneryRiver & { lines: RiverPiece[] }) | SceneryMark) & { on?: number[]; over?: boolean };

/** `from` is how far along the whole river `points[0]` is, in world units, so detail stays put as more is found. */
export interface RiverPiece { from: number; points: MapPoint[] }

export interface SceneryRoom { col: number; row: number; type: string; walkable: boolean }

/** A test for many rooms: a map can have 100,000 of them, and a selector 60 types. */
export function sceneryRoomTest(where: RoomSelector | undefined): (room: SceneryRoom) => boolean {
  if (!where) return () => true;
  const { walkable, area } = where;
  const types = where.types && new Set(where.types);
  const rowsOf = where.rooms && new Map<number, Set<number>>();
  for (const [col, row] of where.rooms ?? []) rowsOf!.set(col, (rowsOf!.get(col) ?? new Set()).add(row));
  const within = (range: SceneryRange | undefined, value: number) => !range || (value >= range[0] && value <= range[1]);
  return room => (!types || types.has(room.type))
    && (walkable === undefined || walkable === room.walkable)
    && within(area?.cols, room.col) && within(area?.rows, room.row)
    && (!rowsOf || !!rowsOf.get(room.col)?.has(room.row));
}

/** Index of the style each room gets, or -1. */
export function sceneryStyleIndexes(styles: readonly SceneryStyle[], rooms: readonly SceneryRoom[]): number[] {
  const tests = styles.map(style => sceneryRoomTest(style.where));
  return rooms.map(room => tests.findIndex(fits => fits(room)));
}

function numberedId(sprite: string, n: number): string {
  const ending = `_${n}`;
  return sprite.slice(0, SCENERY_NAME_LENGTH - ending.length) + ending;
}

/** Gives each feature without an id one made of its sprite and a number. */
export function withFeatureIds<T>(definition: T): T {
  const features = (definition as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return definition;
  const taken = new Set(features.map(feature => (feature as Partial<SceneryFeature> | null)?.id));
  const nextNumber = new Map<string, number>();
  const named = features.map(feature => {
    if (typeof feature !== 'object' || feature === null || (feature as Partial<SceneryFeature>).id !== undefined) return feature;
    const { sprite } = feature as Partial<SceneryFeature>;
    if (typeof sprite !== 'string') return feature;
    let n = nextNumber.get(sprite) ?? 1;
    while (taken.has(numberedId(sprite, n))) n++;
    nextNumber.set(sprite, n + 1);
    const id = numberedId(sprite, n);
    taken.add(id);
    return { id, ...feature };
  });
  return { ...definition, features: named };
}
