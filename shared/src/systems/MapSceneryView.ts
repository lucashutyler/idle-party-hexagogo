import { assetPublicPath } from '../assets/AssetKinds.js';
import { computeFogLevels } from '../hex/FogLevels.js';
import type { FogRoom } from '../hex/FogLevels.js';
import { cellIndex, nearestRoom, neighborsOf, roomAt } from '../hex/RoomCells.js';
import { riverSteps } from './MapSceneryReach.js';
import { sceneryRoomTest, sceneryStyleIndexes } from './MapSceneryTypes.js';
import type {
  MapPoint, MapSceneryDefinition, MapSceneryView, PlacedPainter, PlacedView, RiverPiece, RoomSelector, SceneryFeature, SceneryRoom, SceneryStyle, SceneryTint,
} from './MapSceneryTypes.js';

/** Blocked rooms with fog up to this thick are drawn. */
const THICKEST_SHOWN = 2;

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
export interface PreparedScenery {
  rooms: readonly SceneryRoom[];
  neighbors: readonly (readonly number[])[];
  def: MapSceneryDefinition;
  styleOfRoom: readonly number[];
  tints?: readonly SceneryTint[];
  features: readonly (Placed<SceneryFeature> & { waitsFor?: number | null })[];
  placed: readonly PreparedPainter[];
}

export function prepareScenery(def: MapSceneryDefinition, rooms: readonly SceneryRoom[]): PreparedScenery {
  const cells = cellIndex(rooms);
  const placedAt = <T>(value: T, at: MapPoint): Placed<T> => ({ value, room: nearestRoom(cells, at) });
  return {
    rooms,
    neighbors: rooms.map(room => neighborsOf(cells, room)),
    def,
    styleOfRoom: sceneryStyleIndexes(def.styles, rooms),
    ...(def.tints ? { tints: tintsOnMap(def.tints, rooms) } : {}),
    features: (def.features ?? []).map(feature => ({
      ...placedAt(feature, feature.at),
      ...(feature.revealAt ? { waitsFor: roomAt(cells, ...feature.revealAt) ?? null } : {}),
    })),
    placed: (def.placed ?? []).map(painter => ({
      painter,
      ...(painter.on ? { on: roomsFitting(painter.on, rooms) } : {}),
      at: painter.kind === 'river' ? [] : painter.at.map(point => placedAt(point, point)),
      lines: painter.kind === 'river' ? painter.lines.map(line => riverSteps(line).map(({ from, point }) => ({ from, ...placedAt(point, point) }))) : [],
    })),
  };
}

function tintsOnMap(tints: readonly SceneryTint[], rooms: readonly SceneryRoom[]): SceneryTint[] {
  const onMap = new Set(rooms.map(room => room.type));
  return tints.map(tint => ({ ...tint, types: tint.types.filter(type => onMap.has(type)) })).filter(tint => tint.types.length > 0);
}

function roomsFitting(where: RoomSelector, rooms: readonly SceneryRoom[]): number[] {
  const fits = sceneryRoomTest(where);
  return rooms.flatMap((room, i) => (fits(room) ? [i] : []));
}

/**
 * What a player who has found these rooms may see. `found` goes by the order of the rooms.
 * See docs/architecture/content.md → What players get.
 */
export function visibleScenery(scenery: PreparedScenery, found: readonly boolean[]): MapSceneryView {
  const { def } = scenery;
  const visible = visibleRooms(scenery, found);
  const isVisible = (room: number | undefined) => room !== undefined && visible[room];

  const usedStyles: number[] = [];
  const roomNumbers = new Map<number, number>();
  const rooms: MapSceneryView['rooms'] = [];
  scenery.rooms.forEach(({ col, row }, i) => {
    if (!visible[i]) return;
    const style = scenery.styleOfRoom[i];
    if (style >= 0 && !usedStyles.includes(style)) usedStyles.push(style);
    roomNumbers.set(i, rooms.length);
    rooms.push([col, row, usedStyles.indexOf(style)]);
  });

  const styles = usedStyles.map(index => withoutWhere(def.styles[index]));
  const features = scenery.features
    .filter(({ room, waitsFor }) => isVisible(room) && (waitsFor === undefined || (waitsFor !== null && found[waitsFor])))
    .map(({ value: { sprite, at, size, height } }) => ({ sprite, at, size, ...(height !== undefined ? { height } : {}) }));
  const sheet = usedSheet(def, styles, features);
  const keptArt = def.keepArt?.types.filter(type => scenery.rooms.some((room, i) => visible[i] && room.type === type)) ?? [];
  return {
    mapId: def.id,
    ...(sheet ? { sheet } : {}),
    ...(def.shadow ? { shadow: def.shadow } : {}),
    ...(def.shores !== undefined ? { shores: def.shores } : {}),
    ...(def.softWaterEdges !== undefined ? { softWaterEdges: def.softWaterEdges } : {}),
    ...(def.keepArt && keptArt.length > 0 ? { keepArt: { types: keptArt, layer: def.keepArt.layer } } : {}),
    ...(def.usualGround !== undefined ? { usualGround: def.usualGround } : {}),
    ...(scenery.tints ? { tints: [...scenery.tints] } : {}),
    rooms,
    styles,
    placed: scenery.placed.flatMap(painter => visiblePainter(painter, isVisible, roomNumbers) ?? []),
    features,
  };
}

export interface UnseenScenery { features: string[]; styles: number[]; placed: string[] }

/** What stays hidden even from a player who has found every room, `revealAt` aside. */
export function unseenScenery(scenery: PreparedScenery): UnseenScenery {
  const visible = visibleRooms(scenery, scenery.rooms.map(room => room.walkable));
  const isHidden = ({ room }: Placed<unknown>) => room === undefined || !visible[room];
  const seenStyles = new Set(scenery.styleOfRoom.filter((_, i) => visible[i]));
  return {
    features: scenery.features.filter(isHidden).map(({ value }) => value.id),
    styles: scenery.def.styles.flatMap((_, i) => (seenStyles.has(i) ? [] : [i])),
    placed: scenery.placed.flatMap(({ on, at, lines }, i) => {
      const parts = [...at.map(point => [point]), ...lines].map(steps => steps.every(isHidden));
      if (on?.some(room => visible[room]) === false || !parts.includes(false)) return [`placed[${i}]`];
      return parts.flatMap((hidden, n) => (hidden ? [`placed[${i}].${at.length > 0 ? 'at' : 'lines'}[${n}]`] : []));
    }),
  };
}

/** Zones play no part, so the answer changes only when a room is found. */
function visibleRooms({ rooms, neighbors }: PreparedScenery, found: readonly boolean[]): boolean[] {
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
