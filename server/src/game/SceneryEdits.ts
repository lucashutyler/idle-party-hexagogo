import type { MapSceneryDefinition, SceneryFeature, SceneryStyle } from '@idle-party-rpg/shared';

/** Null clears `revealAt` and `height`. `before` puts the picture under the one named, null on top of all. */
export type FeatureChange = Partial<Pick<SceneryFeature, 'sprite' | 'at' | 'size'>> & {
  revealAt?: SceneryFeature['revealAt'] | null;
  height?: number | null;
  before?: string | null;
};

/** The edited entry, or why it can't be edited. */
type Edited = MapSceneryDefinition | string;

export function addFeature(def: MapSceneryDefinition, feature: Omit<SceneryFeature, 'id'> & { id?: string }, before?: string | null): Edited {
  const features = def.features ?? [];
  if (feature.id !== undefined && features.some(other => other.id === feature.id)) return `This map already has a feature '${feature.id}'.`;
  return withFeatures(def, features, feature as SceneryFeature, before ?? null);
}

export function changeFeature(def: MapSceneryDefinition, id: string, { before, revealAt, height, ...change }: FeatureChange): Edited {
  const features = def.features ?? [];
  const index = features.findIndex(feature => feature.id === id);
  if (index < 0) return noFeature(id);
  const next: SceneryFeature = { ...features[index], ...definedOnly(change) };
  if (revealAt) next.revealAt = revealAt;
  else if (revealAt === null) delete next.revealAt;
  if (height === null) delete next.height;
  else if (height !== undefined) next.height = height;
  if (before === undefined) return { ...def, features: features.map((feature, i) => (i === index ? next : feature)) };
  if (before === id) return 'A feature can\'t go under itself.';
  return withFeatures(def, features.filter((_, i) => i !== index), next, before);
}

export function removeFeature(def: MapSceneryDefinition, id: string): Edited {
  const features = def.features ?? [];
  if (!features.some(feature => feature.id === id)) return noFeature(id);
  return { ...def, features: features.filter(feature => feature.id !== id) };
}

/**
 * Gives one tile type a style of its own, or takes it away with null. Styles for an area or for named rooms are left as
 * they are; those before the new style still come first.
 */
export function setTypeStyle(def: MapSceneryDefinition, type: string, style: Omit<SceneryStyle, 'where'> | null): Edited {
  const names = ({ where }: SceneryStyle) => !!where?.types?.includes(type) && isWholeMap({ where });
  if (style === null && !def.styles.some(names)) return `Tile type '${type}' has no style of its own on this map.`;
  const next: SceneryStyle[] = [];
  let toPlace: SceneryStyle | null = style && { where: { types: [type] }, ...style };
  for (const old of def.styles) {
    if (toPlace && isWholeMap(old) && (!old.where?.types || names(old))) {
      next.push(toPlace);
      toPlace = null;
    }
    if (!names(old)) {
      next.push(old);
      continue;
    }
    const types = old.where!.types!.filter(other => other !== type);
    if (types.length > 0) next.push({ ...old, where: { ...old.where, types } });
  }
  if (toPlace) next.push(toPlace);
  return { ...def, styles: next };
}

function isWholeMap({ where }: Pick<SceneryStyle, 'where'>): boolean {
  return !where?.area && !where?.rooms;
}

function noFeature(id: string): string {
  return `This map has no feature '${id}'.`;
}

function withFeatures(def: MapSceneryDefinition, others: readonly SceneryFeature[], feature: SceneryFeature, before: string | null): Edited {
  const index = before === null ? others.length : others.findIndex(other => other.id === before);
  if (index < 0) return noFeature(before!);
  return { ...def, features: [...others.slice(0, index), feature, ...others.slice(index)] };
}

function definedOnly<T extends object>(change: T): Partial<T> {
  return Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as Partial<T>;
}
