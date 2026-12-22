import type { SceneryScatter } from './MapSceneryTypes.js';

export const MAX_PROBLEMS = 20;
const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export interface Rule {
  /** What the value has to be, for messages. */
  text: string;
  /** The same in short, for the MCP cheat sheet. */
  doc: string;
  /** Adds a message per problem. Returns whether the value can be used. */
  check(value: unknown, path: string, problems: string[]): boolean;
}
export interface Field { rule: Rule; note: string; required: boolean }
export type Fields = Record<string, Field>;
export type Dict = Record<string, unknown>;

export const isDict = (value: unknown): value is Dict => typeof value === 'object' && value !== null && !Array.isArray(value);

export function rule(text: string, fits: (value: unknown) => boolean, doc = text): Rule {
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

export const num = (min: number, max: number): Rule =>
  rule(`a number from ${min} to ${max}`, v => typeof v === 'number' && v >= min && v <= max, `${min} to ${max}`);
export const whole = (min: number, max: number): Rule =>
  rule(`a whole number from ${min} to ${max}`, v => Number.isInteger(v) && (v as number) >= min && (v as number) <= max, `whole ${min} to ${max}`);
export const oneOf = (...values: string[]): Rule => rule(values.map(v => `'${v}'`).join(' or '), v => values.includes(v as string), values.map(v => `'${v}'`).join('|'));
export const matching = (text: string, pattern: RegExp, doc: string): Rule => rule(text, v => typeof v === 'string' && pattern.test(v), doc);

export const bool = rule('true or false', v => typeof v === 'boolean');
export const color = matching('a color such as #a08040 or #a0804080', COLOR, 'color');
export const typeId = rule('a tile type id', v => typeof v === 'string' && v.length > 0 && v.length <= 100 && !(v in Object.prototype));
export const angle = num(-7, 7);
export const fraction = num(0, 1);
export const offsetUnit = num(-80, 80);

export function list(item: Rule, min: number, max: number): Rule {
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

export function tuple(...parts: [label: string, rule: Rule][]): Rule {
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

export const need = (fieldRule: Rule, note: string): Field => ({ rule: fieldRule, note, required: true });
export const may = (fieldRule: Rule, note: string): Field => ({ rule: fieldRule, note, required: false });

/** `also` looks at fields together, once each is fine by itself. */
export function object(fields: Fields, also?: (value: Dict) => string | null): Rule {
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

export function range(min: number, max: number, unit = num(min, max)): Rule {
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

export const offset = tuple(['x', offsetUnit], ['y', offsetUnit]);
export const colorPair = tuple(['color', color], ['color', color]);
export const colors = list(color, 1, 4);
export const types = list(typeId, 1, 60);

export const SCATTER_FIELDS: Fields = {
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
export const oneSpread = (v: Dict): string | null => {
  if ((v.reach === undefined) === (v.box === undefined)) return 'must give reach or box, not both.';
  return v.height !== undefined && v.aspect !== undefined ? 'must give height or aspect, not both.' : null;
};

export function scatterDraws({ shape, count }: Pick<SceneryScatter, 'shape' | 'count'>): number {
  return count * (shape === 'brick' || shape === 'crack' ? 2 : 1);
}

export const cropShares = tuple(['x', fraction], ['y', fraction], ['width', num(0.01, 1)], ['height', num(0.01, 1)]);
/** Shares can each be fine and still add up to more than the picture. */
export const leavesPicture = (crop: unknown): boolean => Array.isArray(crop) && (crop[0] + crop[2] > 1 || crop[1] + crop[3] > 1);

/** Fields as text for the MCP cheat sheet. `instead` replaces the shape of a field. */
export const describeFields = (fields: Fields, instead: Record<string, string> = {}): Record<string, string> => Object.fromEntries(Object.entries(fields).map(([key, field]) =>
  [key, `${field.required ? '' : 'optional, '}${instead[key] ?? field.rule.doc}: ${field.note}`]));
