import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import type { HallFloorWindow } from './HallFloorWindow';
import { showMapToast } from './MapToast';

let current: HallFloorWindow | undefined;
let asked = 0;

/** Loads the window when it is first needed. */
export async function openHallFloor(gameClient: GameClient, guildId: string): Promise<void> {
  const ask = ++asked;
  const loaded = await import('./HallFloorWindow').catch(() => null);
  if (ask !== asked) return;
  if (!loaded) {
    showMapToast(document.body, OFFLINE_NOTICE);
    return;
  }
  current?.close();
  current = new loaded.HallFloorWindow(gameClient, guildId);
  current.open();
}

export function closeHallFloor(): void {
  asked++;
  current?.close();
}
