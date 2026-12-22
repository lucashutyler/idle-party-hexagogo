import { SEED_TILE_TYPES } from '@idle-party-rpg/shared';
import type { TileTypeDefinition, TileTypeLook } from '@idle-party-rpg/shared';
import { legacyLookOf } from './legacyLooks';

export interface LookBook {
  lookOf(type: string): TileTypeLook;
  isField(type: string): boolean;
  /** The type whose picture covers a room of this one: a field may take another's. */
  pictureOf(type: string): string;
  /** Whether the content itself says how the type is drawn. */
  isAuthored(type: string): boolean;
}

const seedLooks = new Map(SEED_TILE_TYPES.map(type => [type.id, type.look]));
const PLAIN: TileTypeLook = {};

/** Looks from content, else the old ones, else the built-in ones. They are never merged. See docs/architecture/client.md → Tile looks. */
export function lookBookOf(typeDef: (type: string) => TileTypeDefinition | undefined = () => undefined): LookBook {
  const lookOf = (type: string) => typeDef(type)?.look ?? legacyLookOf(type) ?? seedLooks.get(type) ?? PLAIN;
  return {
    lookOf,
    isField: type => lookOf(type).as === 'field',
    pictureOf: type => {
      const { as, ground } = lookOf(type);
      return as === 'field' && ground ? ground : type;
    },
    isAuthored: type => typeDef(type)?.look !== undefined,
  };
}
