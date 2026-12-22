export const PARTY_SUGGESTION_OPTIONS = [
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
] as const;

export type PartySuggestionsId = typeof PARTY_SUGGESTION_OPTIONS[number]['id'];

const STORAGE_KEY = 'partySuggestions';
const HIDDEN_UNTIL_KEY = 'partySuggestionsHiddenUntil';
export const SUGGESTION_HIDE_MS = 24 * 60 * 60_000;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

export function savedPartySuggestions(): PartySuggestionsId {
  return read(STORAGE_KEY) === 'off' ? 'off' : 'on';
}

/** Turning them on also ends a wait left by closing one. */
export function setPartySuggestions(id: PartySuggestionsId): void {
  write(STORAGE_KEY, id);
  if (id === 'on') write(HIDDEN_UNTIL_KEY, '0');
}

export function hidePartySuggestions(now = Date.now()): void {
  write(HIDDEN_UNTIL_KEY, String(now + SUGGESTION_HIDE_MS));
}

export function partySuggestionsShown(now = Date.now()): boolean {
  return savedPartySuggestions() === 'on' && now >= (Number(read(HIDDEN_UNTIL_KEY)) || 0);
}
