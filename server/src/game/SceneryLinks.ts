import type { MapSceneryDefinition, PlacedPainter, RoomPainter, RoomSelector, SceneryStyle, WorldData } from '@idle-party-rpg/shared';

/** Scenery of a map that is gone would fail every later publish, so it goes with the map. */
export function sceneryOfMaps(scenery: readonly MapSceneryDefinition[], world: Pick<WorldData, 'maps'>): MapSceneryDefinition[] {
  const maps = new Set(world.maps.map(map => map.id));
  return scenery.filter(entry => maps.has(entry.id));
}

export interface UnknownSceneryType { path: string; type: string }

/**
 * An entry without the tile types that don't exist, and where they were. What only fitted unknown types goes too: a
 * selector left empty would fit every room.
 */
export function withoutUnknownTypes(def: MapSceneryDefinition, known: ReadonlySet<string>): { def: MapSceneryDefinition; unknown: UnknownSceneryType[] } {
  const unknown: UnknownSceneryType[] = [];
  const isKnown = (type: string, path: string): boolean => {
    if (known.has(type)) return true;
    unknown.push({ path, type });
    return false;
  };
  const knownOf = (types: string[], path: string) => types.filter((type, i) => isKnown(type, `${path}[${i}]`));

  /** Null when no known type is left to fit. */
  const selector = (where: RoomSelector, path: string): RoomSelector | null => {
    if (!where.types) return where;
    const types = knownOf(where.types, `${path}.types`);
    return types.length > 0 ? { ...where, types } : null;
  };

  const roomPainter = (painter: RoomPainter, path: string): RoomPainter => {
    if (painter.kind === 'edge' && typeof painter.toward === 'object') {
      return { ...painter, toward: { notTypes: knownOf(painter.toward.notTypes, `${path}.toward.notTypes`) } };
    }
    if (painter.kind !== 'path' || !painter.joins) return painter;
    const { joins, ...rest } = painter;
    const { types, notTypes, grow } = joins;
    if (types) {
      const left = knownOf(types, `${path}.joins.types`);
      return left.length > 0 ? { ...rest, joins: { types: left, grow } } : rest;
    }
    const left = notTypes && knownOf(notTypes, `${path}.joins.notTypes`);
    return { ...rest, joins: left?.length ? { notTypes: left, grow } : { grow } };
  };

  const style = (from: SceneryStyle, path: string): SceneryStyle | null => {
    const where = from.where && selector(from.where, `${path}.where`);
    const { ground, paint, over } = from;
    const keepsGround = !ground || isKnown(ground.type, `${path}.ground.type`);
    const next: SceneryStyle = {
      ...from,
      ...(where ? { where } : {}),
      ...(paint ? { paint: paint.map((p, i) => roomPainter(p, `${path}.paint[${i}]`)) } : {}),
      ...(over ? { over: over.map((p, i) => roomPainter(p, `${path}.over[${i}]`)) } : {}),
    };
    if (!keepsGround) delete next.ground;
    return where === null ? null : next;
  };

  const placed = (from: PlacedPainter, path: string): PlacedPainter | null => {
    const on = from.on && selector(from.on, `${path}.on`);
    const next: PlacedPainter = { ...from, ...(on ? { on } : {}) };
    if (next.kind === 'river' && next.texture && !isKnown(next.texture.type, `${path}.texture.type`)) delete next.texture;
    return on === null ? null : next;
  };

  const kept = <T>(list: (T | null)[]) => list.filter((entry): entry is T => entry !== null);
  const next: MapSceneryDefinition = { ...def, styles: kept(def.styles.map((entry, i) => style(entry, `styles[${i}]`))) };
  if (def.placed) next.placed = kept(def.placed.map((entry, i) => placed(entry, `placed[${i}]`)));
  if (def.keepArt) {
    const types = knownOf(def.keepArt.types, 'keepArt.types');
    if (types.length > 0) next.keepArt = { ...def.keepArt, types };
    else delete next.keepArt;
  }
  return { def: next, unknown };
}
