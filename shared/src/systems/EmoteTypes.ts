import { ALL_CLASS_NAMES } from './CharacterStats.js';
import type { ClassName } from './CharacterStats.js';
import { idProblems, textProblems } from './CosmeticTypes.js';
import { MAX_EMOJI_LENGTH, hasKey, isFields, isOneEmoji, isWhole, unknownFields } from './FieldChecks.js';

export const EMOTE_MOTIONS = ['wave', 'hop', 'spin', 'bow', 'shake', 'pump', 'flex', 'cheer'] as const;
export type EmoteMotion = typeof EMOTE_MOTIONS[number];

/** For whoever makes an emote. */
export const EMOTE_MOTION_INFO: Readonly<Record<EmoteMotion, { label: string; description: string }>> = {
  wave: { label: 'Wave', description: 'Rocks from side to side.' },
  hop: { label: 'Hop', description: 'One small jump. What everyone does after a win with no pose of their own.' },
  spin: { label: 'Spin', description: 'Turns around once.' },
  bow: { label: 'Bow', description: 'Leans forward and comes back up.' },
  shake: { label: 'Shake', description: 'Quick small shakes, as for no or for laughter.' },
  pump: { label: 'Pump', description: 'Two short lifts, as of a raised fist.' },
  flex: { label: 'Flex', description: 'Swells and settles.' },
  cheer: { label: 'Cheer', description: 'Two hops with a tilt each way.' },
};

export const EMOTE_USES = ['emote', 'victory'] as const;
export type EmoteUse = typeof EMOTE_USES[number];

/** A short move of a fighter's portrait. See docs/architecture/content.md → Emotes and victory poses. */
export interface EmoteDefinition {
  id: string;
  /** On its button. */
  name: string;
  /** One emoji, shown on the button and in the bubble. */
  icon: string;
  motion: EmoteMotion;
  /** 'emote': players do it in their room. 'victory': players can pick it for after a win. */
  uses: EmoteUse[];
  /** Emotes only: the room chat line, after the player's name. */
  line?: string;
  /** Lower comes first; without one it comes last. Then by name. */
  order?: number;
  /** Poses only: classes that do it after a win unless the player picks another. */
  defaultFor?: ClassName[];
  /** Poses only: classes with a picture for it, uploaded as `class-pose` under `classPoseArtId`. */
  classArt?: ClassName[];
}

export interface ClientUseEmoteMessage {
  type: 'use_emote';
  emoteId: string;
}

/** `null` goes back to the class's own pose. */
export interface ClientSetVictoryPoseMessage {
  type: 'set_victory_pose';
  emoteId: string | null;
}

export const MAX_EMOTES = 60;
/** How many of them players can use in a room. */
export const MAX_ROOM_EMOTES = 24;
export const MAX_EMOTE_NAME = 24;
export const MAX_EMOTE_LINE = 80;
export const MAX_EMOTE_ORDER = 999;

const FIELDS: readonly (keyof EmoteDefinition)[] = ['id', 'name', 'icon', 'motion', 'uses', 'line', 'order', 'defaultFor', 'classArt'];

function isListOf(value: unknown, allowed: readonly string[]): value is string[] {
  return Array.isArray(value) && value.length > 0 && new Set(value).size === value.length && value.every(entry => allowed.includes(entry));
}

function has(list: unknown, value: string): boolean {
  return Array.isArray(list) && list.includes(value);
}

export function canUseEmote(emote: EmoteDefinition | undefined, use: EmoteUse): emote is EmoteDefinition {
  return has(emote?.uses, use);
}

function usesProblems(emote: Record<string, unknown>): string[] {
  const { uses, line } = emote;
  if (!isListOf(uses, EMOTE_USES)) return [`uses must list one or both of ${EMOTE_USES.join(', ')}.`];
  const problems = uses.includes('emote')
    ? textProblems(line, 'line', MAX_EMOTE_LINE)
    : line === undefined ? [] : ['line does nothing without \'emote\' in uses: leave it out.'];
  for (const field of ['defaultFor', 'classArt'] as const) {
    const classes = emote[field];
    if (classes === undefined) continue;
    if (!uses.includes('victory')) problems.push(`${field} does nothing without 'victory' in uses: leave it out.`);
    else if (!isListOf(classes, ALL_CLASS_NAMES)) problems.push(`${field} must list one or more of ${ALL_CLASS_NAMES.join(', ')}, each once.`);
  }
  return problems;
}

/** What is wrong with an emote on its own, whatever it is handed. Empty when it can be saved. */
export function emoteProblems(emote: unknown): string[] {
  if (!isFields(emote)) return ['must be an object.'];
  return [
    ...unknownFields(emote, FIELDS, 'the emote'),
    ...idProblems(emote.id),
    ...textProblems(emote.name, 'name', MAX_EMOTE_NAME),
    ...(isOneEmoji(emote.icon) ? [] : [`icon must be one emoji, at most ${MAX_EMOJI_LENGTH} characters.`]),
    ...(hasKey(EMOTE_MOTION_INFO, emote.motion) ? [] : [`motion must be one of ${EMOTE_MOTIONS.join(', ')}.`]),
    ...usesProblems(emote),
    ...(emote.order === undefined || isWhole(emote.order, 0, MAX_EMOTE_ORDER) ? [] : [`order must be a whole number from 0 to ${MAX_EMOTE_ORDER}.`]),
  ];
}

/** Why it can't join these others, or null: there are too many, or a class would have two poses of its own. */
export function emoteFitProblem(emote: EmoteDefinition, others: readonly EmoteDefinition[]): string | null {
  if (others.length >= MAX_EMOTES) return `There can be at most ${MAX_EMOTES} emotes.`;
  if (canUseEmote(emote, 'emote') && others.filter(other => canUseEmote(other, 'emote')).length >= MAX_ROOM_EMOTES) {
    return `At most ${MAX_ROOM_EMOTES} emotes can have 'emote' in uses.`;
  }
  for (const className of ALL_CLASS_NAMES) {
    const taken = has(emote?.defaultFor, className) && others.find(other => has(other?.defaultFor, className));
    if (taken) return `defaultFor: ${className} already has '${taken.name}' (${taken.id}). Take it off that one first.`;
  }
  return null;
}

/** The emotes with this use, in the order players see them. */
export function emotesFor(emotes: Iterable<EmoteDefinition>, use: EmoteUse): EmoteDefinition[] {
  const place = ({ order }: EmoteDefinition): number => order ?? MAX_EMOTE_ORDER + 1;
  return [...emotes].filter(emote => canUseEmote(emote, use)).sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
}

/** What a class does after a win when the player picked nothing. */
export function classPose(emotes: Iterable<EmoteDefinition>, className: string): EmoteDefinition | undefined {
  for (const emote of emotes) if (canUseEmote(emote, 'victory') && has(emote.defaultFor, className)) return emote;
  return undefined;
}

/** The id of a class's picture for a pose, under the asset kind `class-pose`. */
export function classPoseArtId(className: string, emoteId: string): string {
  return `${className.toLowerCase()}-${emoteId}`;
}
