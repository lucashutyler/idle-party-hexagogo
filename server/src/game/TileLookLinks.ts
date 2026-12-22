import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import { tileLookProblems } from '@idle-party-rpg/shared';

export interface UnknownLookType { path: string; type: string }

/** A look without the tile types that don't exist, and where they were. A shore left without types goes too. */
export function withoutUnknownLookTypes(look: TileTypeLook, known: Pick<ReadonlySet<string>, 'has'>): { look: TileTypeLook; unknown: UnknownLookType[] } {
  const unknown: UnknownLookType[] = [];
  const next: TileTypeLook = { ...look };
  if (look.ground !== undefined && !known.has(look.ground)) {
    unknown.push({ path: 'look.ground', type: look.ground });
    delete next.ground;
  }
  look.shore?.types.forEach((type, i) => {
    if (!known.has(type)) unknown.push({ path: `look.shore.types[${i}]`, type });
  });
  if (look.shore) {
    const types = look.shore.types.filter(type => known.has(type));
    if (types.length > 0) next.shore = { ...look.shore, types };
    else delete next.shore;
  }
  return { look: next, unknown };
}

/** Why a tile type can't be deleted, or null when no other type's look names it. */
export function lookNeedsType(tileTypes: Iterable<TileTypeDefinition>, type: string): string | null {
  for (const { id, name, look } of tileTypes) {
    if (id === type || !look || tileLookProblems(id, look).length > 0) continue;
    const [use] = withoutUnknownLookTypes(look, { has: other => other !== type }).unknown;
    if (use) return `Cannot delete: tile type is used by the map look of tile type "${name}" at ${use.path}.`;
  }
  return null;
}
