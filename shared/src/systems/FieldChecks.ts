/** Checks for content that may be anything at all, as from an import or a hand-edited file. */
export type Fields = Record<string, unknown>;

export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasKey(table: object, key: unknown): key is string {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
}

export function isTextUpTo(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max;
}

export function isBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function isWhole(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && isBetween(value, min, max);
}

export interface WholeRuleInfo {
  label: string;
  description: string;
  min: number;
  max: number;
  /** What counts while the field is left out. Without it the field is needed. */
  whenAbsent?: number;
}

/** Problems of an object whose fields are all whole numbers. */
export function wholeRuleProblems(raw: unknown, info: Readonly<Record<string, WholeRuleInfo>>): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  const wrong = Object.entries(info).filter(([key, { min, max, whenAbsent }]) => !isWhole(raw[key] === undefined ? whenAbsent : raw[key], min, max));
  return [...unknownFields(raw, Object.keys(info), 'It'), ...wrong.map(([key, { min, max }]) => `${key} must be a whole number from ${min} to ${max}.`)];
}

export function unknownFields(value: Fields, known: readonly string[], label: string): string[] {
  const extra = Object.keys(value).filter(key => !known.includes(key));
  return extra.length > 0 ? [`${label} has unknown field(s): ${extra.join(', ')}.`] : [];
}

/** Problems of each entry of a list, or of the list itself. */
export function listProblems(value: unknown, label: string, min: number, max: number, check: (entry: Fields, index: number) => string[]): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    return [`${label} must be a list of ${min} to ${max}.`];
  }
  return value.flatMap((entry, index) => (isFields(entry) ? check(entry, index) : [`${label} entry ${index} must be an object.`]));
}

export const MAX_EMOJI_LENGTH = 16;

/** The emoji pattern of Unicode UTS #51, without bare digits, # and *. */
const EMOJI = String.raw`(?:\p{RI}\p{RI}|(?![0-9#*](?!\uFE0F?\u20E3))\p{Emoji}(?:\p{EMod}|\uFE0F?\u20E3|\uFE0F|[\u{E0020}-\u{E007E}]+\u{E007F})?)`;
const ONE_EMOJI = new RegExp(`^${EMOJI}(?:\\u200D${EMOJI})*$`, 'u');

export function isOneEmoji(value: unknown): value is string {
  return isTextUpTo(value, MAX_EMOJI_LENGTH) && ONE_EMOJI.test(value);
}

/** The objects of a list, or none when it isn't one. */
export function entriesOf(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter(isFields) : [];
}
