import type { ContentSnapshot } from './VersionStore.js';

/** The player-facing text fields `replace_text` searches, per kind. Ids and references are never searched. */
export const REPLACE_TEXT_FIELDS = {
  quests: ['name', 'description', 'completionText', 'stageTexts'],
  npcs: ['name', 'greeting'],
  monsters: ['name', 'description'],
  items: ['name', 'description'],
  dungeons: ['name', 'description', 'roguelike.boons[].name', 'roguelike.boons[].description', 'roguelike.bands[].twists[].name'],
  recipes: ['name', 'description'],
  henchmen: ['name', 'description'],
  skills: ['name', 'description'],
  shops: ['name'],
  sets: ['name', 'breakpoints[].look.name'],
  zones: ['displayName'],
  encounters: ['name'],
  rooms: ['name', 'inn.name', 'harvest.name', 'harvest.verb'],
  tileTypes: ['name', 'harvest.name', 'harvest.verb'],
  worldEvents: ['name', 'description'],
  bossSchedules: ['name', 'description'],
  cutscenes: ['name', 'cast[].name', 'steps[].text', 'steps[].alt'],
  lore: ['title', 'text', 'series'],
  themes: ['name', 'description'],
  cosmetics: ['name', 'description'],
  seasons: ['name', 'description', 'ladders[].name'],
  arenas: ['name', 'description', 'tournaments[].name'],
  factions: ['name', 'description', 'tiers[].name'],
  homePlans: ['name', 'description'],
  emotes: ['name', 'line'],
  guildPerks: ['name', 'description'],
} as const;

export type ReplaceTextType = keyof typeof REPLACE_TEXT_FIELDS;

export const REPLACE_TEXT_TYPES = Object.keys(REPLACE_TEXT_FIELDS) as [ReplaceTextType, ...ReplaceTextType[]];

export const REPLACE_TEXT_DEFAULT_TYPES: ReplaceTextType[] = ['quests', 'npcs'];

export const REPLACE_TEXT_MIN_FIND_LENGTH = 4;

export const REPLACE_TEXT_LISTED_CHANGES = 60;

const SNIPPET_CONTEXT = 30;

/** `quests: name, description, completionText, stageTexts; npcs: name, greeting; …`, shared by the tool description and docs/architecture/mcp.md. */
export function describeReplaceTextFields(): string {
  return REPLACE_TEXT_TYPES.map(type => `${type}: ${REPLACE_TEXT_FIELDS[type].join(', ')}`).join('; ');
}

export interface TextChange {
  type: ReplaceTextType;
  id: string;
  field: string;
  matches: number;
  before: string;
  after: string;
}

export interface TextReplacePlan {
  totalMatches: number;
  changes: TextChange[];
  /** Applies the plan to the entries it was built from. */
  apply: () => void;
}

function entriesOf(snapshot: ContentSnapshot, type: ReplaceTextType): Record<string, unknown>[] {
  const entries: unknown[] = type === 'rooms' ? snapshot.world.tiles
    : type === 'guildPerks' ? (snapshot.gameRules?.guildLevels?.perks ?? [])
      : (snapshot[type] ?? []);
  return entries as Record<string, unknown>[];
}

interface TextSlot {
  label: string;
  text: string;
  write: (text: string) => void;
}

/** The strings of a field: the field itself, each string of a list as `field[i]`, for `list[].field` that field of each entry as `list[id].field` (its place when it has no id), or for `part.field` that field of an object. A part may hold the list. */
function textSlots(entry: Record<string, unknown>, field: string): TextSlot[] {
  const at = field.indexOf('[].');
  const dot = field.indexOf('.');
  if (at >= 0 && dot < at) {
    const holder = entry[field.slice(0, dot)];
    return typeof holder === 'object' && holder !== null ? textSlots(holder as Record<string, unknown>, field.slice(dot + 1)) : [];
  }
  if (at >= 0) {
    const list = field.slice(0, at);
    const inner = field.slice(at + 3);
    const rows = Array.isArray(entry[list]) ? entry[list] as Record<string, unknown>[] : [];
    return rows.flatMap((row, i) => textSlots(row, inner).map(slot => ({ ...slot, label: `${list}[${String(row.id ?? i)}].${slot.label}` })));
  }
  const [part, partField] = field.split('.');
  if (partField) {
    const value = entry[part];
    return typeof value === 'object' && value !== null
      ? textSlots(value as Record<string, unknown>, partField).map(slot => ({ ...slot, label: field }))
      : [];
  }
  const value = entry[field];
  if (typeof value === 'string') return [{ label: field, text: value, write: text => { entry[field] = text; } }];
  if (!Array.isArray(value)) return [];
  return value.flatMap((text, i) => (typeof text === 'string' ? [{ label: `${field}[${i}]`, text, write: (next: string) => { value[i] = next; } }] : []));
}

function countMatches(text: string, find: string): number {
  let count = 0;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length)) count++;
  return count;
}

function snippet(text: string, start: number, end: number): string {
  const from = Math.max(0, start - SNIPPET_CONTEXT);
  const to = Math.min(text.length, end + SNIPPET_CONTEXT);
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
}

/** Every exact, case-sensitive hit of `find` in the searched fields of `types`, and how to write the replacement. */
export function planTextReplace(snapshot: ContentSnapshot, find: string, replace: string, types: readonly ReplaceTextType[]): TextReplacePlan {
  const changes: TextChange[] = [];
  const writes: (() => void)[] = [];
  let totalMatches = 0;
  for (const type of new Set(types)) {
    for (const entry of entriesOf(snapshot, type)) {
      for (const { label, text, write } of REPLACE_TEXT_FIELDS[type].flatMap(field => textSlots(entry, field))) {
        const matches = countMatches(text, find);
        if (matches === 0) continue;
        const updated = text.split(find).join(replace);
        const first = text.indexOf(find);
        const last = text.lastIndexOf(find);
        const shift = (matches - 1) * (replace.length - find.length);
        changes.push({
          type,
          id: String(entry.id),
          field: label,
          matches,
          before: snippet(text, first, last + find.length),
          after: snippet(updated, first, last + shift + replace.length),
        });
        writes.push(() => write(updated));
        totalMatches += matches;
      }
    }
  }
  return { totalMatches, changes, apply: () => writes.forEach(write => write()) };
}
