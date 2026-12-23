import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import type { HomeWindow, HomeWindowOptions } from './HomeWindow';
import { showMapToast } from './MapToast';

let current: HomeWindow | undefined;
let asked = 0;

/** Loads the homes window when it is first needed. */
export async function openHomes(gameClient: GameClient, options: HomeWindowOptions = {}): Promise<void> {
  const ask = ++asked;
  const loaded = await import('./HomeWindow').catch(() => null);
  if (ask !== asked) return;
  if (!loaded) {
    showMapToast(document.body, OFFLINE_NOTICE);
    return;
  }
  current?.close();
  current = new loaded.HomeWindow(gameClient);
  current.open(options);
}

export function closeHomes(): void {
  asked++;
  current?.close();
}
