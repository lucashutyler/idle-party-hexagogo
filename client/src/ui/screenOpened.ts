import type { QuestScreen } from '@idle-party-rpg/shared';

type Listener = (screen: QuestScreen) => void;

const SCREEN_BY_ID: Readonly<Record<string, QuestScreen>> = {
  items: 'hero',
  map: 'map',
  craft: 'craft',
  social: 'party',
  settings: 'settings',
};

let listener: Listener | null = null;

export function onScreenOpened(next: Listener | null): void {
  listener = next;
}

/** Call when the player opens a screen a quest can ask for. */
export function noteScreenOpened(screen: QuestScreen): void {
  listener?.(screen);
}

/** The quest screen behind a `navigate` id; Battle has none. */
export function questScreenOf(screenId: string | null | undefined): QuestScreen | null {
  return (screenId && SCREEN_BY_ID[screenId]) || null;
}
