import { MAX_HARVEST_WAIT_MINUTES, harvestRoomKey, harvestTypeKey } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

const MAX_WAIT_MS = MAX_HARVEST_WAIT_MINUTES * 60_000;

/** The waits still running; undefined when there are none. */
export function harvestWaitsToSave(waits: ReadonlyMap<string, number>, now: number): Record<string, number> | undefined {
  const running = [...waits].filter(([, readyAt]) => readyAt > now);
  return running.length > 0 ? Object.fromEntries(running) : undefined;
}

/** Drops waits that are over, malformed, or for a room or tile type that is gone. None lasts longer than the longest wait. */
export function restoreHarvestWaits(raw: unknown, content: Pick<ContentStore, 'getTileById' | 'getTileType'>, now: number): Map<string, number> {
  const waits = new Map<string, number>();
  if (typeof raw !== 'object' || raw === null) return waits;
  for (const [key, readyAt] of Object.entries(raw)) {
    if (typeof readyAt !== 'number' || !Number.isFinite(readyAt) || readyAt <= now) continue;
    const id = key.slice(key.indexOf(':') + 1);
    const known = (key === harvestRoomKey(id) && content.getTileById(id)) || (key === harvestTypeKey(id) && content.getTileType(id));
    if (known) waits.set(key, Math.min(readyAt, now + MAX_WAIT_MS));
  }
  return waits;
}
