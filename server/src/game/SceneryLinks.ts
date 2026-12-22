import type { MapSceneryDefinition, PlacedPainter, RoomPainter, RoomSelector, SceneryStyle, WorldData } from '@idle-party-rpg/shared';
import { sceneryProblems } from './SceneryChecks.js';

type TypeSet = Pick<ReadonlySet<string>, 'has'>;

export function sceneryOfMaps(scenery: readonly MapSceneryDefinition[], world: Pick<WorldData, 'maps'>): MapSceneryDefinition[] {
  const maps = new Set(world.maps.map(map => map.id));
  return scenery.filter(entry => maps.has(entry.id));
}

/**
 * Live scenery as it stays after a deploy that brings none. What names a map or tile type that is gone goes with it,
 * or it would fail every later publish.
 */
export function sceneryToKeep(
  live: readonly MapSceneryDefinition[], world: Pick<WorldData, 'maps'>, tileTypes: Iterable<{ id: string }>,
): MapSceneryDefinition[] {
  const known = new Set(Array.from(tileTypes, type => type.id));
  return sceneryOfMaps(live, world).map(entry => {
    if (sceneryProblems(entry).length > 0) return entry;
    const { def, unknown } = withoutUnknownTypes(entry, known);
    return unknown.length > 0 ? def : entry;
  });
}

/** Why a tile type can't be deleted, or null when no scenery names it. */
export function sceneryNeedsType(scenery: readonly MapSceneryDefinition[], type: string, { maps }: Pick<WorldData, 'maps'>): string | null {
  for (const entry of scenery) {
    if (sceneryProblems(entry).length > 0) continue;
    const [use] = withoutUnknownTypes(entry, { has: id => id !== type }).unknown;
    if (use) return `Cannot delete: tile type is used by the scenery of map "${maps.find(map => map.id === entry.id)?.name ?? entry.id}" at ${use.path}.`;
  }
  return null;
}

export interface UnknownSceneryType { path: string; type: string }

/**
 * An entry without the tile types that don't exist, and where they were. What only fitted unknown types goes too: a
 * selector left empty would fit every room.
 */
export function withoutUnknownTypes(def: MapSceneryDefinition, known: TypeSet): { def: MapSceneryDefinition; unknown: UnknownSceneryType[] } {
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
  if (def.usualGround !== undefined && !isKnown(def.usualGround, 'usualGround')) delete next.usualGround;
  if (def.tints) {
    next.tints = def.tints.map((tint, i) => ({ ...tint, types: knownOf(tint.types, `tints[${i}].types`) })).filter(tint => tint.types.length > 0);
  }
  return { def: next, unknown };
}
