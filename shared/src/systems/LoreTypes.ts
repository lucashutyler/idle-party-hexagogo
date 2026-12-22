import { isValidAssetId } from '../assets/AssetKinds.js';
import { entriesOf, hasKey, isFields, isTextUpTo, isWhole, listProblems, unknownFields } from './FieldChecks.js';
import type { Fields } from './FieldChecks.js';

/** Something the player has done that finds a page. What each one means: `LORE_TRIGGER_INFO`. */
export type LoreTrigger =
  | { kind: 'room'; roomId: string }
  /** Without `kills`, meeting it is enough. */
  | { kind: 'monster'; monsterId: string; kills?: number }
  | { kind: 'item'; itemId: string }
  | { kind: 'quest'; questId: string }
  | { kind: 'dungeon'; dungeonId: string };

export type LoreTriggerKind = LoreTrigger['kind'];

/** See docs/architecture/content.md → Lore. */
export interface LoreDefinition {
  id: string;
  title: string;
  /** Plain text; an empty line starts a new paragraph. */
  text: string;
  /** Pages with the same series are listed together. */
  series?: string;
  /** Place in the series. */
  order?: number;
  /** One emoji, shown where the page has no picture. */
  icon?: string;
  /** Any of them finds the page. */
  triggers: LoreTrigger[];
}

/** A page the player has found, as their Codex lists it. */
export type CodexLore = Pick<LoreDefinition, 'id' | 'title' | 'series' | 'order' | 'icon'>;

export type LorePage = Pick<LoreDefinition, 'id' | 'title' | 'text'>;

export interface ClientRequestLoreMessage {
  type: 'request_lore';
  loreId: string;
}

export interface ServerLorePageMessage {
  type: 'lore_page';
  loreId: string;
  /** Null for a page that is unknown, deleted or not found: the three can't be told apart. */
  page: LorePage | null;
}

export interface LoreTriggerInfo {
  label: string;
  /** When it finds the page, for whoever writes it. */
  when: string;
  /** Every field besides `kind`, and what it holds. */
  fields: Record<string, string>;
  /** The field that names other content. */
  target: string;
}

export const MAX_LORE_ID = 100;
export const MAX_LORE_TITLE = 80;
export const MAX_LORE_TEXT = 4000;
export const MAX_LORE_SERIES = 60;
export const MAX_LORE_ORDER = 1000;
export const MAX_LORE_ICON = 16;
export const MAX_LORE_TRIGGERS = 10;
export const MAX_LORE_KILLS = 100_000;
export const MAX_LORE_PAGES = 1000;

export const LORE_TRIGGER_INFO: Readonly<Record<LoreTriggerKind, LoreTriggerInfo>> = {
  room: {
    label: 'Finds a room', when: 'The room shows on the player\'s map, which is before they stand in it.', target: 'roomId',
    fields: { roomId: 'room id (get_world); it stays on the same room when a deploy gives rooms their live ids' },
  },
  monster: {
    label: 'Meets or defeats a monster', when: 'A fight against the monster starts, or with kills, the player has defeated that many.', target: 'monsterId',
    fields: { monsterId: 'monster id', kills: `optional whole number, 1 to ${MAX_LORE_KILLS}; absent = meeting it is enough` },
  },
  item: {
    label: 'Gets an item', when: 'The item has been in the player\'s bags. Items were not always recorded, so one a long-time player lost long ago doesn\'t count.', target: 'itemId',
    fields: { itemId: 'item id' },
  },
  quest: {
    label: 'Turns in a quest', when: 'The player has turned the quest in at least once.', target: 'questId',
    fields: { questId: 'quest id' },
  },
  dungeon: {
    label: 'Clears a dungeon', when: 'The player has cleared the dungeon at least once.', target: 'dungeonId',
    fields: { dungeonId: 'dungeon id' },
  },
};

export function loreTargetOf(trigger: LoreTrigger): string {
  return (trigger as unknown as Record<string, string>)[LORE_TRIGGER_INFO[trigger.kind].target];
}

function triggerProblems(trigger: Fields, index: number): string[] {
  const label = `trigger ${index}`;
  if (!hasKey(LORE_TRIGGER_INFO, trigger.kind)) return [`${label} kind must be one of ${Object.keys(LORE_TRIGGER_INFO).join(', ')}.`];
  const { fields, target } = LORE_TRIGGER_INFO[trigger.kind as LoreTriggerKind];
  const problems = unknownFields(trigger, ['kind', ...Object.keys(fields)], label);
  if (!isTextUpTo(trigger[target], 500)) problems.push(`${label} (${trigger.kind}) needs ${target}.`);
  if (trigger.kills !== undefined && fields.kills && !isWhole(trigger.kills, 1, MAX_LORE_KILLS)) {
    problems.push(`${label} kills must be a whole number from 1 to ${MAX_LORE_KILLS}, or left out.`);
  }
  return problems;
}

/** The emoji pattern of Unicode UTS #51, without bare digits, # and *. */
const EMOJI = String.raw`(?:\p{RI}\p{RI}|(?![0-9#*](?!\uFE0F?\u20E3))\p{Emoji}(?:\p{EMod}|\uFE0F?\u20E3|\uFE0F|[\u{E0020}-\u{E007E}]+\u{E007F})?)`;
const ONE_EMOJI = new RegExp(`^${EMOJI}(?:\\u200D${EMOJI})*$`, 'u');

function isOneEmoji(value: unknown): boolean {
  return isTextUpTo(value, MAX_LORE_ICON) && ONE_EMOJI.test(value);
}

function repeatedTriggers(value: unknown): string[] {
  const keys = entriesOf(value).filter(({ kind }) => hasKey(LORE_TRIGGER_INFO, kind))
    .map(trigger => `${String(trigger.kind)} '${String(trigger[LORE_TRIGGER_INFO[trigger.kind as LoreTriggerKind].target])}'`);
  const repeated = keys.filter((key, i) => keys.indexOf(key) !== i);
  return repeated.length > 0 ? [`has more than one trigger for ${[...new Set(repeated)].join(', ')}.`] : [];
}

function idProblems(id: unknown): string[] {
  const fine = isTextUpTo(id, MAX_LORE_ID) && isValidAssetId(id) && !(id in Object.prototype);
  return fine ? [] : [`id must be 1 to ${MAX_LORE_ID} letters, digits, spaces, '_', '-' and '.', start with a letter or digit, and not be a reserved word.`];
}

/** What is wrong with a page on its own, whatever it is handed. Empty when it can be saved. */
export function loreProblems(page: unknown): string[] {
  if (!isFields(page)) return ['must be an object.'];
  const { title, text, series, order, icon, triggers } = page;
  return [
    ...unknownFields(page, ['id', 'title', 'text', 'series', 'order', 'icon', 'triggers'], 'the page'),
    ...idProblems(page.id),
    ...(isTextUpTo(title, MAX_LORE_TITLE) ? [] : [`title must be 1 to ${MAX_LORE_TITLE} characters.`]),
    ...(isTextUpTo(text, MAX_LORE_TEXT) ? [] : [`text must be 1 to ${MAX_LORE_TEXT} characters.`]),
    ...(series === undefined || isTextUpTo(series, MAX_LORE_SERIES) ? [] : [`series must be 1 to ${MAX_LORE_SERIES} characters, or left out.`]),
    ...(order === undefined || isWhole(order, 1, MAX_LORE_ORDER) ? [] : [`order must be a whole number from 1 to ${MAX_LORE_ORDER}, or left out.`]),
    ...(order !== undefined && series === undefined ? ['order needs a series.'] : []),
    ...(icon === undefined || isOneEmoji(icon) ? [] : ['icon must be one emoji, or left out.']),
    ...listProblems(triggers, 'triggers', 1, MAX_LORE_TRIGGERS, triggerProblems),
    ...repeatedTriggers(triggers),
  ];
}

/** Why one more page doesn't fit, or null. */
export function loreCountProblem(count: number): string | null {
  return count > MAX_LORE_PAGES ? `There can be at most ${MAX_LORE_PAGES} lore pages; this would make ${count}.` : null;
}

/** A page's triggers, leaving out what a damaged file has instead of them. */
export function loreTriggers(page: LoreDefinition): LoreTrigger[] {
  return entriesOf(page?.triggers) as unknown as LoreTrigger[];
}
