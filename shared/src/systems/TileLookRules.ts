import {
  MAX_PROBLEMS, SCATTER_FIELDS, bool, color, colorPair, cropShares, describeFields, leavesPicture, list, may, need, num, object, oneOf, oneSpread, scatterDraws, typeId, whole,
} from './ContentRules.js';
import type { Dict, Fields, Rule } from './ContentRules.js';
import type { SceneryScatter } from './MapSceneryTypes.js';
import type { TileTypeLook } from './TileLookTypes.js';

export const TILE_LOOK_LIMITS = { lookBytes: 4 * 1024, /** Shapes, not items. */ specks: 150, cuts: 4, shoreTypes: 20 } as const;

const crop: Rule = {
  ...cropShares,
  check(value, path, problems) {
    if (!cropShares.check(value, path, problems)) return false;
    if (!leavesPicture(value)) return true;
    problems.push(`${path} leaves the picture.`);
    return false;
  },
};

/** A field on another field's picture draws the specks of both. */
function specksFit(specks: Dict): string | null {
  const draws = scatterDraws(specks as unknown as SceneryScatter);
  return draws > TILE_LOOK_LIMITS.specks ? `draws ${draws} shapes a room; the limit is ${TILE_LOOK_LIMITS.specks}. A brick or crack counts twice.` : oneSpread(specks);
}

const LOOK_FIELDS: Fields = {
  as: may(oneOf('field', 'stamp'), 'field runs on into neighbouring rooms without seams, stamp is a small picture with soft edges on other ground; without it the picture fills its own room'),
  ground: may(typeId, 'another tile type, which has to be a field. A stamp stands on it; without one it takes the commonest walkable field beside it. A field takes its picture, crop, mixing and finish in place of its own'),
  crop: may(crop, 'field only: the part of the picture that is used, as shares of it'),
  mixed: may(bool, 'field only: lays the picture a second time, smaller and turned, so that repeats don\'t show'),
  wash: may(color, 'field only: tint over the picture'),
  specks: may(object({ ...SCATTER_FIELDS, count: need(whole(1, TILE_LOOK_LIMITS.specks), 'how many; a brick or crack counts twice towards the limit') }, specksFit), 'field only: scattered over the wash'),
  scraps: may(object({
    chance: need(num(0.01, 1), 'share of rooms that get one'),
    size: need(num(4, 40), 'across'),
    cuts: need(list(crop, 1, TILE_LOOK_LIMITS.cuts), 'parts of the type\'s ground picture, picked at random'),
  }), 'field only: a small round cutting of the picture'),
  light: may(object({
    tint: need(color, 'recolours the picture'),
    shade: need(color, 'laid over it'),
    streaks: may(colorPair, 'blown marks: most of them, and every third'),
  }), 'not for a stamp: weather light'),
  shore: may(object({
    types: need(list(typeId, 1, TILE_LOOK_LIMITS.shoreTypes), 'sides that touch these tile types get one'),
    color: may(color, 'at the very edge'),
    surf: may(bool, 'deeper, with waves'),
  }), 'field only'),
  varied: may(bool, 'not for a field: size, place and mirroring differ from room to room'),
  size: may(num(16, 80), 'stamp only, without varied: width; default 52, and a room is 80 wide'),
  turn: may(oneOf('along', 'across'), 'not for a stamp: how the way across lies in the picture, sideways (along) or up and down (across). It is turned between two walkable neighbours that are opposite each other'),
};

const FIELD_ONLY = ['crop', 'mixed', 'wash', 'specks', 'scraps', 'shore'];

function fitsTogether(look: Dict): string | null {
  const given = (names: string[]) => names.find(name => look[name] !== undefined);
  if (look.ground !== undefined && look.as === undefined) return 'has ground, which needs as: \'field\' or \'stamp\'.';
  const onlyField = look.as === 'field' ? undefined : given(FIELD_ONLY);
  if (onlyField) return `has ${onlyField}, which only as: 'field' can have.`;
  const notStamp = look.as === 'stamp' ? given(['light', 'turn']) : undefined;
  if (notStamp) return `has ${notStamp}, which a stamp can't have.`;
  if (look.as === 'field' && look.varied !== undefined) return 'has varied, which a field can\'t have.';
  if (look.size !== undefined && look.as !== 'stamp') return 'has size, which only as: \'stamp\' can have.';
  return look.size !== undefined && look.varied ? 'has size and varied; a varied stamp has a random size.' : null;
}

const LOOK = object(LOOK_FIELDS, fitsTogether);

/** What is wrong with the look of a tile type by itself. Empty when it can be saved. */
export function tileLookProblems(typeOf: string, look: TileTypeLook): string[] {
  let size: number;
  try {
    size = JSON.stringify(look)?.length ?? 0;
  } catch {
    return ['look must be plain data.'];
  }
  if (size > TILE_LOOK_LIMITS.lookBytes) return [`look is ${Math.ceil(size / 1024)} KB; the limit is ${TILE_LOOK_LIMITS.lookBytes / 1024} KB.`];
  const problems: string[] = [];
  if (LOOK.check(look, 'look', problems) && look.ground === typeOf) problems.push('look.ground must be another tile type.');
  return problems.slice(0, MAX_PROBLEMS);
}

/** Every field with its limits and meaning, for the MCP cheat sheet. */
export function describeTileLook() {
  return { fields: describeFields(LOOK_FIELDS), limits: TILE_LOOK_LIMITS };
}
