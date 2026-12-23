export type EmotesId = 'on' | 'off';

const STORAGE_KEY = 'emotesAndPoses';

let current: EmotesId | null = null;

export function savedEmotes(): EmotesId {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'off' ? 'off' : 'on';
  } catch {
    return 'on';
  }
}

/** Whether this device shows bubbles, moves and victory poses. The chat lines always show. */
export function emotesOn(): boolean {
  current ??= savedEmotes();
  return current === 'on';
}

export function setEmotes(id: EmotesId): void {
  current = id;
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
}
