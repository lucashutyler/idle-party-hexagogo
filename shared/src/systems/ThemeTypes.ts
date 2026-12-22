import { hasTextDirectionControls } from './TextControls.js';
import { themeColorProblems } from './ThemeTokens.js';

export const THEME_COLORS = ['background', 'panel', 'text', 'mutedText', 'accent', 'action'] as const;
export type ThemeColor = typeof THEME_COLORS[number];
/** Each `#rrggbb`. */
export type ThemeColors = Record<ThemeColor, string>;

export const THEME_CORNERS = ['round', 'soft', 'square'] as const;
export const THEME_BUTTONS = ['raised', 'flat'] as const;
export const THEME_CHAT_SIDES = ['right', 'left'] as const;

export const MAX_THEMES = 60;
export const MAX_THEME_ID = 40;
export const MAX_THEME_NAME = 30;
export const MAX_THEME_DESCRIPTION = 140;
export const MAX_THEME_CREDIT = 20;
/** Names a device's saved choice uses for something other than a theme from the server. */
export const RESERVED_THEME_IDS: readonly string[] = ['default', 'custom', 'off'];

/** What a theme may change. Colours with a meaning, sizes, fonts and artwork are not here on purpose. */
export interface ThemeDesign {
  name: string;
  description?: string;
  colors: ThemeColors;
  /** Absent = round. */
  corners?: typeof THEME_CORNERS[number];
  /** Absent = raised. */
  buttons?: typeof THEME_BUTTONS[number];
  /** Where the docked chat sits. Absent = right. No effect on phones. */
  chatSide?: typeof THEME_CHAT_SIDES[number];
}

export interface ThemeDefinition extends ThemeDesign {
  id: string;
  /** A player name, shown as "by …". */
  credit?: string;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/i;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const HTML_TAG = /<[a-z/!?]/i;
const CHOICES = { corners: THEME_CORNERS, buttons: THEME_BUTTONS, chatSide: THEME_CHAT_SIDES } as const;
const DESIGN_FIELDS = ['name', 'description', 'colors', ...Object.keys(CHOICES)];

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Hangul fillers count as letters and the blank braille cell as a symbol, yet neither shows. */
const VISIBLE_CHARACTER = /[^\s\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\u{2800}]/u;

export type ThemeTextIssue = 'invisible' | 'long' | 'hidden' | 'html';

/** What is wrong with a theme's name, description or credit. */
export function themeTextIssue(text: string, max: number): ThemeTextIssue | null {
  if (!VISIBLE_CHARACTER.test(text)) return 'invisible';
  if (text.length > max) return 'long';
  if (/\p{Cc}/u.test(text) || hasTextDirectionControls(text)) return 'hidden';
  return HTML_TAG.test(text) ? 'html' : null;
}

function textProblem(label: string, value: unknown, max: number): string[] {
  if (typeof value !== 'string' || !value.trim()) return [`${label} must be text.`];
  const issue = themeTextIssue(value, max);
  return issue ? [`${label} ${{
    invisible: 'needs at least one character that can be seen',
    long: `can have at most ${max} characters`,
    hidden: 'holds hidden characters',
    html: 'can\'t hold HTML',
  }[issue]}.`] : [];
}

function unknownFields(value: Fields, known: readonly string[], where: string): string[] {
  return Object.keys(value).filter(key => !known.includes(key)).map(key => `Unknown field '${key.slice(0, 40)}'${where}.`);
}

function designProblems(raw: Fields, extraFields: readonly string[]): string[] {
  const problems = [...unknownFields(raw, [...DESIGN_FIELDS, ...extraFields], ''), ...textProblem('name', raw.name, MAX_THEME_NAME)];
  if (raw.description !== undefined) problems.push(...textProblem('description', raw.description, MAX_THEME_DESCRIPTION));
  for (const [field, allowed] of Object.entries(CHOICES)) {
    const value = raw[field];
    if (value !== undefined && !(allowed as readonly unknown[]).includes(value)) problems.push(`${field} must be one of ${allowed.join(', ')}.`);
  }
  const { colors } = raw;
  if (!isFields(colors)) return [...problems, `colors must hold ${THEME_COLORS.join(', ')}.`];
  problems.push(...unknownFields(colors, THEME_COLORS, ' in colors'));
  const malformed = THEME_COLORS.filter(name => typeof colors[name] !== 'string' || !COLOR_PATTERN.test(colors[name]));
  if (malformed.length > 0) return [...problems, ...malformed.map(name => `colors.${name} must be a colour like #1c2656.`)];
  return [...problems, ...themeColorProblems(colors as ThemeColors)];
}

/** What is wrong with a theme, in words; empty when it can be saved. */
export function themeProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['A theme must be an object.'];
  const problems: string[] = [];
  const { id } = raw;
  if (typeof id !== 'string' || !ID_PATTERN.test(id) || id.length > MAX_THEME_ID) {
    problems.push(`id must be up to ${MAX_THEME_ID} letters, numbers, - and _, starting with a letter or number.`);
  } else if (RESERVED_THEME_IDS.includes(id) || id in Object.prototype) problems.push(`id '${id}' is reserved.`);
  if (raw.credit !== undefined) problems.push(...textProblem('credit', raw.credit, MAX_THEME_CREDIT));
  return [...problems, ...designProblems(raw, ['id', 'credit'])];
}

/** `themeProblems` for a theme that has no id yet: a player's own, or one sent in. */
export function themeDesignProblems(raw: unknown): string[] {
  return isFields(raw) ? designProblems(raw, []) : ['A theme must be an object.'];
}

export function themeCountProblem(count: number): string | null {
  return count > MAX_THEMES ? `There can be at most ${MAX_THEMES} themes; this would make ${count}.` : null;
}

// --- Themes sent in by players ---

export type ThemeSubmissionStatus = 'waiting' | 'accepted' | 'declined' | 'withdrawn';

export const MAX_WAITING_THEMES = 3;
export const MAX_THEME_DECLINE_REASON = 300;

export interface ThemeSubmission {
  id: string;
  author: string;
  theme: ThemeDesign;
  /** The author asked to be named with the theme. */
  showName: boolean;
  status: ThemeSubmissionStatus;
  createdAt: number;
  decision?: {
    at: number;
    /** Absent when the author withdrew it. */
    by?: string;
    /** What the author was told, with `declined`. */
    reason?: string;
    /** The theme it became, with `accepted`. */
    themeId?: string;
  };
}

/** A submission as its author sees it. */
export type OwnThemeSubmission = Pick<ThemeSubmission, 'id' | 'theme' | 'showName' | 'status' | 'createdAt'> & { reason?: string };

export interface ClientSubmitThemeMessage {
  type: 'submit_theme';
  theme: ThemeDesign;
  showName: boolean;
}

export interface ClientWithdrawThemeMessage {
  type: 'withdraw_theme';
  id: string;
}

export interface ClientRequestThemeSubmissionsMessage {
  type: 'request_theme_submissions';
}

/** Answers each of the three messages above. */
export interface ServerThemeSubmissionsMessage {
  type: 'theme_submissions';
  /** Whether staff let this player send themes in. */
  canSubmit: boolean;
  submissions: OwnThemeSubmission[];
  /** Why the last request was refused. */
  error?: string;
}
