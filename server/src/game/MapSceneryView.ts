import { HEX_HEIGHT, assetPublicPath, computeFogLevels, isTileTraversable, sceneryRoomMatches, sceneryStyleIndex } from '@idle-party-rpg/shared';
import type {
  FogRoom, MapPoint, MapSceneryDefinition, MapSceneryView, PlacedPainter, PlacedView, RiverPiece, SceneryFeature, SceneryRoom, SceneryStyle,
} from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { cellIndex, nearestRoom, neighborsOf, pixelOf, roomAt } from './RoomCells.js';

const RIVER_STEP = HEX_HEIGHT / 2;
/** Blocked rooms with fog up to this thick are drawn. */
const THICKEST_SHOWN = 2;

type SceneryContent = Pick<ContentStore, 'contentEpoch' | 'getWorld' | 'getTileType' | 'getMapScenery'>;
interface Placed<T> { value: T; room: number | undefined }
interface RiverStep extends Placed<MapPoint> { from: number }

interface PreparedPainter {
  painter: PlacedPainter;
  /** Rooms `on` fits, or undefined for all. */
  on?: readonly number[];
  at: readonly Placed<MapPoint>[];
  lines: readonly RiverStep[][];
}

/** One map with everything worked out that is the same for every player. */
interface PreparedMap {
  rooms: readonly (SceneryRoom & { id: string })[];
  neighbors: readonly (readonly number[])[];
  scenery?: PreparedScenery;
}

interface PreparedScenery {
  def: MapSceneryDefinition;
  styleOfRoom: readonly number[];
  features: readonly (Placed<SceneryFeature> & { waitsFor?: number | null })[];
  placed: readonly PreparedPainter[];
}

const preparedMaps = new WeakMap<SceneryContent, { epoch: number; maps: Map<string, PreparedMap> }>();

/**
 * What one player may see of a map's scenery: undefined when they have found no room there, null when the map has none.
 * See docs/architecture/content.md → What players get.
 */
export function mapSceneryView(content: SceneryContent, mapId: string, isFound: (roomId: string) => boolean): MapSceneryView | null | undefined {
  const map = preparedMap(content, mapId);
  if (!map) return undefined;
  const found = map.rooms.map(room => isFound(room.id));
  if (!found.includes(true)) return undefined;
  return map.scenery ? buildView(mapId, map, map.scenery, found) : null;
}

function preparedMap(content: SceneryContent, mapId: string): PreparedMap | undefined {
  let known = preparedMaps.get(content);
  if (!known || known.epoch !== content.contentEpoch) {
    known = { epoch: content.contentEpoch, maps: new Map() };
    preparedMaps.set(content, known);
  }
  let map = known.maps.get(mapId);
  if (!map) {
    map = prepareMap(content, mapId);
    if (map) known.maps.set(mapId, map);
  }
  return map;
}

function prepareMap(content: SceneryContent, mapId: string): PreparedMap | undefined {
  const rooms = content.getWorld().tiles.filter(tile => tile.mapId === mapId).map(({ id, col, row, type }) => (
    { id, col, row, type, walkable: isTileTraversable(type, content.getTileType(type)) }
  ));
  if (rooms.length === 0) return undefined;
  const cells = cellIndex(rooms);
  const neighbors = rooms.map(room => neighborsOf(cells, room));
  const def = content.getMapScenery(mapId);
  if (!def) return { rooms, neighbors };

  const placedAt = <T>(value: T, at: MapPoint): Placed<T> => ({ value, room: nearestRoom(cells, at) });
  const scenery: PreparedScenery = {
    def,
    styleOfRoom: rooms.map(room => sceneryStyleIndex(def.styles, room)),
    features: (def.features ?? []).map(feature => ({
      ...placedAt(feature, feature.at),
      ...(feature.revealAt ? { waitsFor: roomAt(cells, ...feature.revealAt) ?? null } : {}),
    })),
    placed: (def.placed ?? []).map(painter => ({
      painter,
      ...(painter.on ? { on: rooms.flatMap((room, i) => (sceneryRoomMatches(painter.on, room) ? [i] : [])) } : {}),
      at: painter.kind === 'river' ? [] : painter.at.map(point => placedAt(point, point)),
      lines: painter.kind === 'river' ? painter.lines.map(line => riverSteps(line).map(({ from, point }) => ({ from, ...placedAt(point, point) }))) : [],
    })),
  };
  return { rooms, neighbors, scenery };
}

/** The line in steps of half a room or less, with how far along each one is. */
function riverSteps(line: readonly MapPoint[]): { from: number; point: MapPoint }[] {
  const steps = [{ from: 0, point: line[0] }];
  let from = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const [start, end] = [pixelOf(a), pixelOf(b)];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const count = Math.ceil(length / RIVER_STEP);
    for (let s = 1; s <= count; s++) {
      const share = s / count;
      steps.push({ from: round(from + length * share), point: [round(a[0] + (b[0] - a[0]) * share), round(a[1] + (b[1] - a[1]) * share)] });
    }
    from += length;
  }
  return steps;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function buildView(mapId: string, map: PreparedMap, scenery: PreparedScenery, found: readonly boolean[]): MapSceneryView {
  const { def } = scenery;
  const visible = visibleRooms(map, found);
  const isVisible = (room: number | undefined) => room !== undefined && visible[room];

  const usedStyles: number[] = [];
  const roomNumbers = new Map<number, number>();
  const rooms: MapSceneryView['rooms'] = [];
  map.rooms.forEach(({ col, row }, i) => {
    if (!visible[i]) return;
    const style = scenery.styleOfRoom[i];
    if (style >= 0 && !usedStyles.includes(style)) usedStyles.push(style);
    roomNumbers.set(i, rooms.length);
    rooms.push([col, row, usedStyles.indexOf(style)]);
  });

  const styles = usedStyles.map(index => withoutWhere(def.styles[index]));
  const features = scenery.features
    .filter(({ room, waitsFor }) => isVisible(room) && (waitsFor === undefined || (waitsFor !== null && found[waitsFor])))
    .map(({ value: { sprite, at, size } }) => ({ sprite, at, size }));
  const sheet = usedSheet(def, styles, features);
  const keptArt = def.keepArt?.types.filter(type => map.rooms.some((room, i) => visible[i] && room.type === type)) ?? [];
  return {
    mapId,
    ...(sheet ? { sheet } : {}),
    ...(def.shadow ? { shadow: def.shadow } : {}),
    ...(def.shores !== undefined ? { shores: def.shores } : {}),
    ...(def.softWaterEdges !== undefined ? { softWaterEdges: def.softWaterEdges } : {}),
    ...(def.keepArt && keptArt.length > 0 ? { keepArt: { types: keptArt, layer: def.keepArt.layer } } : {}),
    rooms,
    styles,
    placed: scenery.placed.flatMap(painter => visiblePainter(painter, isVisible, roomNumbers) ?? []),
    features,
  };
}

/** Zones play no part, so the answer changes only when a room is found. */
function visibleRooms({ rooms, neighbors }: PreparedMap, found: readonly boolean[]): boolean[] {
  const fogRooms: FogRoom[] = rooms.map((room, i) => ({ traversable: room.walkable, explored: found[i], zone: '', neighbors: neighbors[i] }));
  const fog = computeFogLevels(fogRooms, '', () => false);
  return rooms.map((room, i) => (room.walkable ? found[i] : fog[i] <= THICKEST_SHOWN));
}

function withoutWhere({ where: _where, ...style }: SceneryStyle): Omit<SceneryStyle, 'where'> {
  return style;
}

function usedSheet({ sheet }: MapSceneryDefinition, styles: MapSceneryView['styles'], features: MapSceneryView['features']): MapSceneryView['sheet'] {
  if (!sheet) return undefined;
  const used = new Set(features.map(feature => feature.sprite));
  for (const { paint = [], over = [] } of styles) {
    for (const painter of [...paint, ...over]) if (painter.kind === 'sprite') painter.names.forEach(name => used.add(name));
  }
  const sprites = sheet.sprites.flatMap((sprite, cell) => (used.has(sprite.name) ? [{ ...sprite, cell }] : []));
  if (sprites.length === 0) return undefined;
  return { url: assetPublicPath('map-sheet', sheet.art), columns: sheet.columns, rows: sheet.rows, sprites };
}

function visiblePainter(
  { painter, on, at, lines }: PreparedPainter, isVisible: (room: number | undefined) => boolean, roomNumbers: ReadonlyMap<number, number>,
): PlacedView | undefined {
  const onRooms = on?.flatMap(room => roomNumbers.get(room) ?? []);
  if (onRooms?.length === 0) return undefined;
  const { on: _on, ...rest } = painter;
  const limits = onRooms ? { on: onRooms } : {};
  if (rest.kind === 'river') {
    const pieces = lines.flatMap(line => visiblePieces(line, isVisible));
    return pieces.length > 0 ? { ...rest, ...limits, lines: pieces } : undefined;
  }
  const points = at.filter(({ room }) => isVisible(room)).map(({ value }) => value);
  return points.length > 0 ? { ...rest, ...limits, at: points } : undefined;
}

/** The visible stretches, one step longer at each end so the water runs on under the fog. */
function visiblePieces(line: readonly RiverStep[], isVisible: (room: number | undefined) => boolean): RiverPiece[] {
  const shown = line.map(step => isVisible(step.room));
  const pieces: RiverPiece[] = [];
  let piece: RiverPiece | undefined;
  line.forEach(({ from, value }, i) => {
    if (!shown[i - 1] && !shown[i] && !shown[i + 1]) {
      piece = undefined;
      return;
    }
    if (!piece) pieces.push(piece = { from, points: [] });
    piece.points.push(value);
  });
  return pieces;
}
