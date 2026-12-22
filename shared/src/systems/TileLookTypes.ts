import type { SceneryColor, SceneryScatter } from './MapSceneryTypes.js';

/** x, y, width and height as shares of a picture. */
export type PictureCrop = [x: number, y: number, width: number, height: number];

/** How rooms of a type are drawn. Every field and limit is listed in TileLookRules.ts. See docs/architecture/content.md → Tile looks. */
export interface TileTypeLook {
  /** `field` runs on into neighbouring rooms, `stamp` is a small picture on other ground. Absent: the picture fills its own room. */
  as?: 'field' | 'stamp';
  /** The tile type a stamp stands on, or whose picture and finish a field takes in place of its own. */
  ground?: string;
  crop?: PictureCrop;
  mixed?: boolean;
  wash?: SceneryColor;
  specks?: SceneryScatter;
  scraps?: { chance: number; size: number; cuts: PictureCrop[] };
  light?: { tint: SceneryColor; shade: SceneryColor; streaks?: [SceneryColor, SceneryColor] };
  shore?: { types: string[]; color?: SceneryColor; surf?: boolean };
  varied?: boolean;
  size?: number;
  turn?: 'along' | 'across';
}
