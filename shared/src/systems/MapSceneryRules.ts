import { isValidAssetId } from '../assets/AssetKinds.js';
import { HEX_HEIGHT, HEX_SIZE } from '../hex/HexUtils.js';
import { pixelOf } from '../hex/RoomCells.js';
import { RIVER_DETAIL_STEP, columnsNear, riverReach, riverSteps, spriteReach } from './MapSceneryReach.js';
import { SCENERY_NAME_LENGTH } from './MapSceneryTypes.js';
import type {
  MapPoint, MapSceneryDefinition, PlacedPainter, RoomPainter, SceneryFeature, SceneryScatter, SceneryStyle,
} from './MapSceneryTypes.js';

export const SCENERY_LIMITS = {
  /** The JSON of one entry. The admin API reads bodies of up to 100 KB. */
  entryBytes: 64 * 1024,
  sheetSide: 8,
  sprites: 32,
  styles: 80,
  paintersPerStyle: 12,
  scatterPerStyle: 300,
  drawsPerStyle: 600,
  features: 200,
  featuresPerRoom: 40,
  placed: 40,
  placedPoints: 600,
  placedDraws: 1000,
  riverRooms: 400,
  riverDetailPerRoom: 600,
} as const;

const POSITION_MIN = -4;
const POSITION_MAX = 512;
const NEIGHBORS = 6;
const MAX_PROBLEMS = 20;
const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NAME = new RegExp(`^[a-z0-9][a-z0-9_-]{0,${SCENERY_NAME_LENGTH - 1}}$`, 'i');
/** One glint and seven reeds. */
const SHAPES_PER_RIVER_DETAIL = 8;

interface Rule {
  /** What the value has to be, for messages. */
  text: string;
  /** The same in short, for the MCP cheat sheet. */
  doc: string;
  /** Adds a message per problem. Returns whether the value can be used. */
  check(value: unknown, path: string, problems: string[]): boolean;
}
interface Field { rule: Rule; note: string; required: boolean }
type Fields = Record<string, Field>;
type Dict = Record<string, unknown>;

const isDict = (value: unknown): value is Dict => typeof value === 'object' && value !== null && !Array.isArray(value);

function rule(text: string, fits: (value: unknown) => boolean, doc = text): Rule {
  return {
    text,
    doc,
    check(value, path, problems) {
      if (fits(value)) return true;
      problems.push(`${path} must be ${text}.`);
      return false;
    },
  };
}

const num = (min: number, max: number): Rule =>
  rule(`a number from ${min} to ${max}`, v => typeof v === 'number' && v >= min && v <= max, `${min} to ${max}`);
const whole = (min: number, max: number): Rule =>
  rule(`a whole number from ${min} to ${max}`, v => Number.isInteger(v) && (v as number) >= min && (v as number) <= max, `whole ${min} to ${max}`);
const oneOf = (...values: string[]): Rule => rule(values.map(v => `'${v}'`).join(' or '), v => values.includes(v as string), values.map(v => `'${v}'`).join('|'));
const matching = (text: string, pattern: RegExp, doc: string): Rule => rule(text, v => typeof v === 'string' && pattern.test(v), doc);

const bool = rule('true or false', v => typeof v === 'boolean');
const color = matching('a color such as #a08040 or #a0804080', COLOR, 'color');
const name = matching(`1 to ${SCENERY_NAME_LENGTH} letters, digits, _ or -, starting with a letter or digit`, NAME, 'name');
const typeId = rule('a tile type id', v => typeof v === 'string' && v.length > 0 && v.length <= 100 && !(v in Object.prototype));
const angle = num(-7, 7);
const fraction = num(0, 1);
const offsetUnit = num(-80, 80);

function list(item: Rule, min: number, max: number): Rule {
  return {
    text: `a list of ${min} to ${max}`,
    doc: `list of ${min} to ${max}: ${item.doc}`,
    check(value, path, problems) {
      if (!Array.isArray(value) || value.length < min || value.length > max) {
        problems.push(`${path} must be a list of ${min} to ${max}.`);
        return false;
      }
      return checkAll(value, i => item.check(value[i], `${path}[${i}]`, problems), problems);
    },
  };
}

function tuple(...parts: [label: string, rule: Rule][]): Rule {
  const text = `[${parts.map(([label]) => label).join(', ')}]`;
  return {
    text,
    doc: `[${parts.map(([label, part]) => (label === part.doc ? label : `${label} ${part.doc}`)).join(', ')}]`,
    check(value, path, problems) {
      if (!Array.isArray(value) || value.length !== parts.length) {
        problems.push(`${path} must be ${text}.`);
        return false;
      }
      return checkAll(parts, i => parts[i][1].check(value[i], `${path}[${i}]`, problems), problems);
    },
  };
}

function checkAll(items: readonly unknown[], checkOne: (index: number) => boolean, problems: string[]): boolean {
  let fine = true;
  for (let i = 0; i < items.length && problems.length < MAX_PROBLEMS; i++) fine = checkOne(i) && fine;
  return fine;
}

const need = (fieldRule: Rule, note: string): Field => ({ rule: fieldRule, note, required: true });
const may = (fieldRule: Rule, note: string): Field => ({ rule: fieldRule, note, required: false });

/** `also` looks at fields together, once each is fine by itself. */
function object(fields: Fields, also?: (value: Dict) => string | null): Rule {
  const known = new Map(Object.entries(fields));
  const doc = `{${[...known].map(([key, field]) => `${key}${field.required ? '' : '?'}: ${field.rule.doc} (${field.note})`).join('; ')}}`;
  return {
    text: 'an object',
    doc,
    check(value, path, problems) {
      if (!isDict(value)) {
        problems.push(`${path || 'The entry'} must be an object.`);
        return false;
      }
      const at = (key: string) => (path ? `${path}.${key}` : key);
      let fine = true;
      for (const key of Object.keys(value)) {
        if (known.has(key)) continue;
        problems.push(`${at(key.slice(0, 40))} is not a field here. Fields: ${[...known.keys()].join(', ')}.`);
        fine = false;
      }
      for (const [key, field] of known) {
        if (problems.length >= MAX_PROBLEMS) return false;
        if (value[key] === undefined) {
          if (!field.required) continue;
          problems.push(`${at(key)} is missing: ${field.rule.text}.`);
          fine = false;
        } else if (!field.rule.check(value[key], at(key), problems)) fine = false;
      }
      const together = fine ? also?.(value) : null;
      if (together) problems.push(`${path || 'The entry'} ${together}`);
      return fine && !together;
    },
  };
}

function painters(kinds: Record<string, Rule>): Rule {
  const byKind = new Map(Object.entries(kinds));
  const names = [...byKind.keys()].join(', ');
  return {
    text: 'a painter',
    doc: `painter, {kind: ${names}} and that kind's fields`,
    check(value, path, problems) {
      const painter = isDict(value) ? byKind.get(value.kind as string) : undefined;
      if (!painter) {
        problems.push(`${path}.kind must be one of ${names}.`);
        return false;
      }
      const { kind: _kind, ...fields } = value as Dict;
      return painter.check(fields, path, problems);
    },
  };
}

function range(min: number, max: number, unit = num(min, max)): Rule {
  const pair = tuple(['min', unit], ['max', unit]);
  return {
    text: pair.text,
    doc: pair.doc,
    check(value, path, problems) {
      if (!pair.check(value, path, problems)) return false;
      const [low, high] = value as [number, number];
      if (low <= high) return true;
      problems.push(`${path} must go from low to high.`);
      return false;
    },
  };
}

const point = tuple(['column', num(POSITION_MIN, POSITION_MAX)], ['row', num(POSITION_MIN, POSITION_MAX)]);
const room = tuple(['column', whole(POSITION_MIN, POSITION_MAX)], ['row', whole(POSITION_MIN, POSITION_MAX)]);
const offset = tuple(['x', offsetUnit], ['y', offsetUnit]);
const colorPair = tuple(['color', color], ['color', color]);
const colors = list(color, 1, 4);
const types = list(typeId, 1, 60);
const atPoints = list(point, 1, SCENERY_LIMITS.placedPoints);

const selector = object({
  types: may(types, 'the room has one of these tile types'),
  walkable: may(bool, 'whether the room can be walked into'),
  area: may(object({
    cols: may(range(POSITION_MIN, POSITION_MAX, whole(POSITION_MIN, POSITION_MAX)), 'first and last column'),
    rows: may(range(POSITION_MIN, POSITION_MAX, whole(POSITION_MIN, POSITION_MAX)), 'first and last row'),
  }, v => (v.cols || v.rows ? null : 'must give cols, rows or both.')), 'the room lies inside, edges included'),
  rooms: may(list(room, 1, 60), 'the room is one of these'),
}, v => (Object.keys(v).length > 0 ? null : 'must name at least one of types, walkable, area and rooms.'));

const SCATTER_FIELDS: Fields = {
  shape: need(oneOf('dash', 'pebble', 'ring', 'brick', 'crack'), 'dash is a small bar, pebble a filled oval, ring an open oval, brick a block whose top half is lit, crack a jagged split'),
  count: need(whole(1, 200), 'how many'),
  reach: may(num(1, 60), 'spread over a circle of this radius; give reach or box'),
  box: may(tuple(['width', num(1, 82)], ['height', num(1, 82)]), 'spread over a box; give reach or box'),
  origin: may(offset, 'middle of the circle or box, from the room\'s middle; default [0, 0]'),
  width: need(range(0.1, 60), 'random width of each'),
  height: may(range(0.1, 60), 'random height of each; without height and aspect it equals the width'),
  aspect: may(num(0.05, 4), 'height as a share of the same random width, in place of height'),
  tilt: may(angle, 'turn of each, in radians; without it a crack turns at random and the rest lie flat'),
  colors: need(colors, 'used in turn; a brick takes the first for its shaded side and a crack the second for its outline'),
  rim: may(object({
    beyond: need(num(1, 60), 'distance from the middle'),
    color: need(color, 'colour out there'),
  }), 'another colour for those far from the middle'),
};
const oneSpread = (v: Dict): string | null => {
  if ((v.reach === undefined) === (v.box === undefined)) return 'must give reach or box, not both.';
  return v.height !== undefined && v.aspect !== undefined ? 'must give height or aspect, not both.' : null;
};

const BARS_FIELDS: Fields = {
  angle: may(angle, 'turn of the whole set, in radians; without it bars lie flat and stack downwards'),
  count: need(whole(1, 60), 'how many'),
  step: need(num(2, 80), 'distance from one to the next; the set is centred'),
  offset: may(offset, 'moves the set; default [0, 0]'),
  length: need(num(0.5, 100), 'long side'),
  width: need(num(0.5, 60), 'short side'),
  colors: need(colors, 'used in turn'),
};

const blotItems = list(tuple(
  ['x', offsetUnit], ['y', offsetUnit], ['rx', num(0.1, 60)], ['ry', num(0.1, 60)], ['tilt', angle],
), 1, 40);

const ROPE_FIELDS: Fields = {
  from: need(offset, 'one end'),
  to: need(offset, 'the other end'),
  bend: need(offset, 'point that pulls the curve'),
  strands: need(list(tuple(['width', num(0.2, 40)], ['color', color]), 1, 4), 'lines on top of each other, widest first'),
  posts: may(oneOf('short', 'tall'), 'a post at each end'),
  postColors: may(colorPair, 'post and its cap; greys by default'),
};

const chance = may(num(0.01, 1), 'share of rooms that get it; default all');
const towardBlocked = may(oneOf('blocked'), 'draws it once towards each blocked neighbour, x pointing at it');

const ROOM_PAINTERS: Record<string, Fields> = {
  fill: { color: need(color, 'covers the room') },
  path: {
    look: need(oneOf('trail', 'boards', 'planks', 'bridge'), 'trail is smooth, boards one deck across all arms, planks a deck per arm, bridge arms with rails'),
    bands: need(list(tuple(['radius', num(1, 60)], ['color', color]), 1, 8), 'outermost first: a disc in the middle and an arm to each walkable neighbour'),
    joins: may(object({
      types: may(types, 'only towards these tile types'),
      notTypes: may(types, 'only towards other tile types'),
      grow: need(num(-20, 20), 'added to the arm\'s radius where it meets the neighbour'),
    }, v => (v.types && v.notTypes ? 'must give types or notTypes, not both.' : null)), 'arms that widen or narrow'),
    square: may(bool, 'a square middle, not a disc'),
    boards: may(object({
      colors: need(colors, 'boards, in turn'),
      highlight: may(color, 'lit edge of each'),
      nail: may(color, 'nails'),
      rail: may(colorPair, 'bridge rail and its lit edge'),
    }), 'colours of boards, planks or bridge; greys by default'),
    posts: may(object({ color: need(color, 'post'), cap: need(color, 'its top') }), 'posts at the corners of the middle'),
    paving: may(object({ spacing: need(num(2, 80), 'height of a course'), color: need(color, 'joints') }), 'brick joints, lined up from room to room'),
    specks: may(object(SCATTER_FIELDS, oneSpread), 'scatter clipped to the path'),
    roots: may(object({ colors: need(colorPair, 'root and its lit edge') }), 'twisted roots along each arm, in place of boards'),
  },
  scatter: { ...SCATTER_FIELDS, chance, toward: towardBlocked },
  bars: BARS_FIELDS,
  blots: {
    items: need(blotItems, 'ovals'),
    color: need(color, 'of them all'),
    turnByRoom: may(bool, 'turns the group differently in each room'),
  },
  edge: {
    toward: need({
      text: "'walkable', 'blocked' or {notTypes: [tile type ids]}",
      doc: "'walkable'|'blocked'|{notTypes: list of 0 to 60 tile type ids}",
      check(value, path, problems) {
        if (value === 'walkable' || value === 'blocked') return true;
        return object({ notTypes: need(list(typeId, 0, 60), 'every neighbour of another type') }).check(value, path, problems);
      },
    }, 'the sides it is drawn on'),
    bands: need(list(tuple(['depth', num(0, 60)], ['width', num(0.1, 60)], ['color', color]), 1, 8), 'how far in from the side each strip starts, and how thick it is'),
    length: need(num(0.5, 60), 'along the side; a side is 40 long'),
    fade: may(bool, 'fades out away from the side'),
  },
  rope: ROPE_FIELDS,
  sprite: {
    names: need(list(name, 1, 8), 'sprites on the sheet; each room takes number (column + 2 x row) mod how many there are'),
    x: need(offsetUnit, 'from the room\'s middle'),
    y: need(offsetUnit, 'from the room\'s middle'),
    size: need(num(8, 256), 'width and height'),
    sizeJitter: may(num(0, 100), 'adds a random size of up to this'),
    jitter: may(num(0, 40), 'moves it sideways by up to this'),
    chance,
    toward: may(oneOf('blocked'), 'moves it towards the first blocked neighbour, and leaves it out without one; x is then the distance'),
  },
};

const PLACED_COMMON: Fields = {
  on: may(selector, 'only the rooms this fits'),
  over: may(bool, 'above the features; default under them'),
};
const at = need(atPoints, 'where, as [column, row]');

const PLACED_PAINTERS: Record<string, Fields> = {
  river: {
    lines: need(list(list(point, 2, SCENERY_LIMITS.placedPoints), 1, 12), 'courses, each a list of [column, row]'),
    bands: need(list(tuple(['width', num(1, 400)], ['color', color]), 1, 8), 'widest first'),
    texture: may(object({
      type: need(typeId, 'its picture is laid over the water'),
      width: need(num(1, 400), 'of the strip'),
      alpha: need(fraction, 'strength'),
    }), 'a tile type\'s picture on the water'),
    banks: may(object({ glint: need(color, 'glints on the water'), reeds: need(colorPair, 'dark and light reeds') }), 'glints and reeds'),
    ...PLACED_COMMON,
  },
  glow: {
    at,
    radius: need(num(4, 400), 'of the light'),
    stops: need(list(tuple(['offset', fraction], ['color', color]), 2, 4), 'colours from the middle (0) to the rim (1)'),
    ...PLACED_COMMON,
  },
  rings: {
    at,
    radii: need(list(num(1, 400), 1, 32), 'one ring each'),
    squash: need(num(0.1, 2), 'height as a share of the width'),
    color: need(color, 'of the lines'),
    width: need(num(0.2, 40), 'of the lines'),
    ...PLACED_COMMON,
  },
  gusts: { at, colors: need(colorPair, 'outer and middle streaks'), ...PLACED_COMMON },
  bars: { at, ...BARS_FIELDS, ...PLACED_COMMON },
  blots: { at, angle: may(angle, 'turn of the group'), items: need(blotItems, 'ovals'), color: need(color, 'of them all'), ...PLACED_COMMON },
  rope: { at, angle: may(angle, 'turn of the rope'), ...ROPE_FIELDS, ...PLACED_COMMON },
};

const ruleOf = (fields: Fields): Rule => object(fields, fields === ROOM_PAINTERS.scatter ? oneSpread : undefined);
const asRules = (kinds: Record<string, Fields>) => Object.fromEntries(Object.entries(kinds).map(([kind, fields]) => [kind, ruleOf(fields)]));
const roomPainterList = list(painters(asRules(ROOM_PAINTERS)), 0, SCENERY_LIMITS.paintersPerStyle);

const SPRITE_FIELDS: Fields = {
  name: need(name, 'unique on the sheet'),
  glow: may(object({
    color: need(color, 'in the middle'),
    fadeTo: may(color, 'at the rim; default fully clear'),
    radius: need(num(0.1, 2), 'as a share of the size'),
  }), 'light behind it'),
  pad: may(object({
    color: need(color, 'of the oval'),
    dy: need(num(-2, 2), 'below the middle'),
    rx: need(num(0, 2), 'half its width'),
    ry: need(num(0, 2), 'half its height'),
    tilt: need(angle, 'in radians'),
  }), 'a patch of ground under it; lengths are shares of the size'),
  shadowDy: may(num(-2, 2), 'replaces shadow.dy for this sprite'),
};

const SHEET_FIELDS: Fields = {
  art: need(rule('a map-sheet asset id', v => typeof v === 'string' && isValidAssetId(v)), 'upload the picture first, as a map-sheet asset under a new id'),
  columns: need(whole(1, SCENERY_LIMITS.sheetSide), 'cells across'),
  rows: need(whole(1, SCENERY_LIMITS.sheetSide), 'cells down'),
  sprites: need(list(object(SPRITE_FIELDS), 1, SCENERY_LIMITS.sprites), 'one per cell, in reading order'),
};

const STYLE_FIELDS: Fields = {
  where: may(selector, 'the rooms it is for; every part given has to fit'),
  ground: may(object({
    type: need(typeId, 'its picture covers the ground without seams'),
    wash: may(color, 'tint on the picture'),
    crop: may(tuple(['x', fraction], ['y', fraction], ['width', num(0.01, 1)], ['height', num(0.01, 1)]), 'part of the picture to use, as shares of it'),
  }, ({ crop }) => (Array.isArray(crop) && (crop[0] + crop[2] > 1 || crop[1] + crop[3] > 1) ? 'has a crop that leaves the picture.' : null)), 'ground picture; without it the room keeps its usual ground'),
  paint: may(roomPainterList, 'drawn in order, under the features'),
  over: may(roomPainterList, 'drawn in order, over the features'),
};

const FEATURE_FIELDS: Fields = {
  id: need(name, 'unique on the map; made from the sprite when left out'),
  sprite: need(name, 'on the sheet'),
  at: need(point, 'middle of the picture'),
  size: need(num(8, 256), 'width and height; a room is 80 wide'),
  revealAt: may(room, 'also stays hidden until this room has been found; set it where the picture would give a secret away'),
};

const ENTRY_FIELDS: Fields = {
  id: need(typeIdNamed('a map id'), 'one entry per map'),
  sheet: may(object(SHEET_FIELDS), 'the picture the sprites are cut from'),
  shadow: may(object({
    color: need(color, 'of the oval'),
    dx: need(num(-100, 100), 'to the right, in world units'),
    dy: need(num(-2, 2), 'below the middle'),
    rx: need(num(0, 2), 'half its width'),
    ry: need(num(0, 2), 'half its height'),
    tilt: need(angle, 'in radians'),
  }), 'under every sprite; dy, rx and ry are shares of its size'),
  shores: may(bool, 'false leaves out the drawn shore between land and water; default true'),
  softWaterEdges: may(bool, 'true leaves out the bank and foam where rooms meet water; default false'),
  keepArt: may(object({
    types: need(types, 'tile types'),
    layer: need(oneOf('under', 'over'), 'under the features or above everything'),
  }), 'rooms of these types keep their own picture on top of their style'),
  styles: need(list(object(STYLE_FIELDS), 0, SCENERY_LIMITS.styles), 'the first that fits a room is the one it gets; only the last may lack where'),
  placed: may(list(painters(asRules(PLACED_PAINTERS)), 0, SCENERY_LIMITS.placed), 'patterns at map positions'),
  features: may(list(object(FEATURE_FIELDS), 0, SCENERY_LIMITS.features), 'sprites at map positions, drawn in list order'),
};
const ENTRY = object(ENTRY_FIELDS);

function typeIdNamed(text: string): Rule {
  return { ...typeId, text, doc: text, check: (value, path, problems) => rule(text, v => typeId.check(v, path, [])).check(value, path, problems) };
}

function scatterItems(painter: RoomPainter): number {
  if (painter.kind === 'path') return painter.specks?.count ?? 0;
  return painter.kind === 'scatter' ? painter.count * (painter.toward ? NEIGHBORS : 1) : 0;
}

function scatterDraws({ shape, count }: Pick<SceneryScatter, 'shape' | 'count'>): number {
  return count * (shape === 'brick' || shape === 'crack' ? 2 : 1);
}

/** About how many shapes one room draws. */
function roomDraws(painter: RoomPainter): number {
  switch (painter.kind) {
    case 'fill': return 1;
    case 'path': {
      const { bands, look, boards, posts, paving, specks, roots } = painter;
      const deck = look === 'trail' && !boards ? 0 : 120;
      const courses = paving ? Math.ceil(HEX_SIZE * 2 / paving.spacing) + 1 : 0;
      const joints = paving ? courses * (2 + Math.ceil(HEX_SIZE / paving.spacing)) : 0;
      return bands.length * (NEIGHBORS + 1) + deck + (posts ? 8 : 0) + joints + (specks ? scatterDraws(specks) : 0) + (roots ? 60 : 0);
    }
    case 'scatter': return scatterDraws(painter) * (painter.toward ? NEIGHBORS : 1);
    case 'bars': return painter.count;
    case 'blots': return painter.items.length;
    case 'edge': return painter.bands.length * NEIGHBORS;
    case 'rope': return painter.strands.length + (painter.posts ? 6 : 0);
    case 'sprite': return 3;
  }
}

function placedDraws(painter: PlacedPainter): number {
  switch (painter.kind) {
    case 'river': return 0;
    case 'glow': return painter.at.length;
    case 'rings': return painter.at.length * painter.radii.length;
    case 'gusts': return painter.at.length * 3;
    case 'bars': return painter.at.length * painter.count;
    case 'blots': return painter.at.length * painter.items.length;
    case 'rope': return painter.at.length * (painter.strands.length + (painter.posts ? 6 : 0));
  }
}

const COLUMN_WIDTH = HEX_SIZE * 1.5;

function distance(a: MapPoint, b: MapPoint): number {
  return Math.hypot((a[0] - b[0]) * COLUMN_WIDTH, (a[1] - b[1]) * HEX_HEIGHT);
}

function duplicates(values: readonly string[]): string[] {
  return [...new Set(values.filter((value, i) => values.indexOf(value) !== i))];
}

function styleProblems(style: SceneryStyle, path: string, isLast: boolean): string[] {
  const problems: string[] = [];
  if (!style.where && !isLast) problems.push(`${path} has no where, so the styles after it are never used. Only the last style may lack one.`);
  const all = [...(style.paint ?? []), ...(style.over ?? [])];
  const sum = (count: (painter: RoomPainter) => number) => all.reduce((total, painter) => total + count(painter), 0);
  const { paintersPerStyle, scatterPerStyle, drawsPerStyle } = SCENERY_LIMITS;
  if (all.length > paintersPerStyle) problems.push(`${path} has ${all.length} painters in paint and over; the limit is ${paintersPerStyle}.`);
  const items = sum(scatterItems);
  if (items > scatterPerStyle) problems.push(`${path} scatters ${items} items a room; the limit is ${scatterPerStyle}. One with toward counts six times.`);
  const draws = sum(roomDraws);
  if (draws > drawsPerStyle) problems.push(`${path} draws about ${draws} shapes a room; the limit is ${drawsPerStyle}.`);
  return problems;
}

function sheetProblems(def: MapSceneryDefinition): string[] {
  const { sheet, styles, features = [] } = def;
  const used: [path: string, sprite: string][] = features.map((feature, i) => [`features[${i}].sprite`, feature.sprite]);
  styles.forEach((style, s) => {
    for (const layer of ['paint', 'over'] as const) {
      style[layer]?.forEach((painter, p) => {
        if (painter.kind === 'sprite') painter.names.forEach((sprite, n) => used.push([`styles[${s}].${layer}[${p}].names[${n}]`, sprite]));
      });
    }
  });
  if (!sheet) return used.length > 0 ? ['needs a sheet, because it uses sprites.'] : [];
  const names = sheet.sprites.map(sprite => sprite.name);
  const known = new Set(names);
  const cells = sheet.columns * sheet.rows;
  return [
    ...(names.length > cells ? [`sheet.sprites names ${names.length} sprites for ${cells} cells.`] : []),
    ...duplicates(names).map(sprite => `sheet.sprites has '${sprite}' twice.`),
    ...used.filter(([, sprite]) => !known.has(sprite)).map(([path, sprite]) => `${path} '${sprite}' is not on the sheet.`),
  ];
}

interface Drawn { from: MapPoint; to: MapPoint; reach: number; amount: number }

/** The largest sum of amounts that reach one place a room could be, or 0 when none is over the limit. */
function mostInOneRoom(drawn: readonly Drawn[], limit: number): number {
  const columns = new Map<number, { top: number; bottom: number; amount: number }[]>();
  for (const { from, to, reach, amount } of drawn) {
    for (const { col, top, bottom } of columnsNear(pixelOf(from), pixelOf(to), { x: reach, y: reach })) {
      const spans = columns.get(col);
      if (spans) spans.push({ top, bottom, amount });
      else columns.set(col, [{ top, bottom, amount }]);
    }
  }
  let most = 0;
  for (const spans of columns.values()) {
    if (spans.reduce((sum, { amount }) => sum + amount, 0) <= limit) continue;
    let first = Infinity;
    let last = -Infinity;
    for (const { top, bottom } of spans) {
      first = Math.min(first, top);
      last = Math.max(last, bottom);
    }
    const changes = new Float64Array(last - first + 2);
    for (const { top, bottom, amount } of spans) {
      changes[top - first] += amount;
      changes[bottom - first + 1] -= amount;
    }
    let sum = 0;
    for (let row = 0; row < changes.length; row++) {
      sum += changes[row];
      if (sum > most) most = sum;
    }
  }
  return most > limit ? most : 0;
}

/** The most shapes that glints and reeds add to one room, or 0 when that is within the limit. */
function riverDetail(placed: readonly PlacedPainter[]): number {
  const details: Drawn[] = [];
  for (const painter of placed) {
    if (painter.kind !== 'river' || !painter.banks) continue;
    const reach = riverReach(painter);
    for (const line of painter.lines) {
      const steps = riverSteps(line);
      for (let i = 1; i < steps.length; i++) {
        const amount = (steps[i].from - steps[i - 1].from) / RIVER_DETAIL_STEP * SHAPES_PER_RIVER_DETAIL;
        details.push({ from: steps[i - 1].point, to: steps[i].point, reach, amount });
      }
    }
  }
  return Math.round(mostInOneRoom(details, SCENERY_LIMITS.riverDetailPerRoom));
}

/** The first picture that is one too many in some room. */
function crowdingFeature({ features = [], sheet, shadow }: MapSceneryDefinition): SceneryFeature | undefined {
  const sprites = new Map(sheet?.sprites.map(sprite => [sprite.name, sprite]));
  const drawn = features.map(({ sprite, at: spot, size }): Drawn =>
    ({ from: spot, to: spot, reach: spriteReach(sprites.get(sprite) ?? {}, shadow, size), amount: 1 }));
  const isCrowded = (count: number) => mostInOneRoom(drawn.slice(0, count), SCENERY_LIMITS.featuresPerRoom) > 0;
  if (!isCrowded(features.length)) return undefined;
  let fits: number = SCENERY_LIMITS.featuresPerRoom;
  let crowded = features.length;
  while (crowded - fits > 1) {
    const middle = Math.floor((fits + crowded) / 2);
    if (isCrowded(middle)) crowded = middle;
    else fits = middle;
  }
  return features[crowded - 1];
}

function placementProblems(def: MapSceneryDefinition): string[] {
  const { placed = [], features = [] } = def;
  const problems = duplicates(features.map(feature => feature.id)).map(id => `features has the id '${id}' twice.`);
  const { placedPoints, placedDraws: maxDraws, riverRooms, riverDetailPerRoom, featuresPerRoom } = SCENERY_LIMITS;
  let points = 0;
  let draws = 0;
  let river = 0;
  for (const painter of placed) {
    draws += placedDraws(painter);
    if (painter.kind !== 'river') {
      points += painter.at.length;
      continue;
    }
    for (const line of painter.lines) {
      points += line.length;
      for (let i = 1; i < line.length; i++) river += distance(line[i - 1], line[i]) / HEX_HEIGHT;
    }
  }
  if (points > placedPoints) problems.push(`placed has ${points} points in all; the limit is ${placedPoints}.`);
  if (draws > maxDraws) problems.push(`placed draws about ${draws} shapes in all; the limit is ${maxDraws}.`);
  if (river > riverRooms) problems.push(`placed has rivers ${Math.round(river)} rooms long in all; the limit is ${riverRooms}.`);
  const detail = river > riverRooms ? 0 : riverDetail(placed);
  if (detail > riverDetailPerRoom) problems.push(`placed draws about ${detail} glints and reeds in one room; the limit is ${riverDetailPerRoom}. Spread the rivers with banks out, or leave banks off.`);
  const crowding = crowdingFeature(def);
  if (crowding) problems.push(`features puts more than ${featuresPerRoom} pictures on top of each other in a room near '${crowding.id}'. Light, ground and shadow count too.`);
  return problems;
}

/** What is wrong with an entry by itself. Empty when it can be saved. */
export function mapSceneryProblems(def: MapSceneryDefinition): string[] {
  let size: number;
  try {
    size = JSON.stringify(def)?.length ?? 0;
  } catch {
    return ['must be plain data.'];
  }
  if (size > SCENERY_LIMITS.entryBytes) return [`is ${Math.ceil(size / 1024)} KB; the limit is ${SCENERY_LIMITS.entryBytes / 1024} KB.`];
  const problems: string[] = [];
  if (!ENTRY.check(def, '', problems)) return problems.slice(0, MAX_PROBLEMS);
  const { styles } = def;
  problems.push(...styles.flatMap((style, i) => styleProblems(style, `styles[${i}]`, i === styles.length - 1)));
  problems.push(...sheetProblems(def), ...placementProblems(def));
  return problems.slice(0, MAX_PROBLEMS);
}

/** Every field with its limits and meaning, for the MCP cheat sheet. */
export function describeMapScenery() {
  const describe = (fields: Fields, skip: Record<string, string> = {}) => Object.fromEntries(Object.entries(fields).map(([key, field]) =>
    [key, `${field.required ? '' : 'optional, '}${skip[key] ?? field.rule.doc}: ${field.note}`]));
  const kinds = (byKind: Record<string, Fields>) => Object.fromEntries(Object.entries(byKind).map(([kind, fields]) => [kind, describe(fields)]));
  return {
    entry: describe(ENTRY_FIELDS, {
      sheet: 'see sheet',
      styles: `list of up to ${SCENERY_LIMITS.styles}, see style`,
      features: `list of up to ${SCENERY_LIMITS.features}, see feature`,
    }),
    sheet: describe(SHEET_FIELDS, { sprites: `list of 1 to ${SCENERY_LIMITS.sprites}, see sprite` }),
    sprite: describe(SPRITE_FIELDS),
    style: describe(STYLE_FIELDS),
    feature: describe(FEATURE_FIELDS),
    roomPainters: kinds(ROOM_PAINTERS),
    placedPainters: Object.fromEntries(Object.entries(PLACED_PAINTERS).map(([kind, fields]) =>
      [kind, describe(fields, { on: 'fields as in a style\'s where' })])),
    limits: SCENERY_LIMITS,
  };
}
