import type { MapSceneryView } from '@idle-party-rpg/shared';
import { watchQuery } from '../ui/viewOnly';

type Answer = MapSceneryView | null;

/** A run of rooms found together is one request. */
const FOUND_WAIT_MS = 400;
const RETRY_MS = 5000;
const MAPS_HELD = 4;

/** Fetches the scenery of the map on screen and tells `onChange` when it differs. See docs/architecture/client.md → Map scenery. */
export class SceneryCache {
  /** The last answers, least recently shown first. */
  private held = new Map<string, { body: string; answer: Answer }>();
  private mapId: string | null = null;
  /** Maps being asked for, and whether to ask again after. */
  private asking = new Map<string, boolean>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerAt = Infinity;
  private failures = 0;
  private destroyed = false;

  constructor(private readonly onChange: (scenery: Answer) => void) {}

  /** Shows the last known scenery of a map at once and asks for the current one. */
  show(mapId: string): void {
    if (mapId === this.mapId) return;
    this.mapId = mapId;
    const known = this.held.get(mapId);
    if (known) this.hold(mapId, known);
    this.onChange(known?.answer ?? null);
    this.refresh();
  }

  roomsFound(): void {
    if (this.mapId === null || this.held.get(this.mapId)?.answer === null) return;
    this.failures = 0;
    this.refreshIn(FOUND_WAIT_MS);
  }

  worldChanged(): void {
    for (const mapId of [...this.held.keys()]) if (mapId !== this.mapId) this.held.delete(mapId);
    this.refresh();
  }

  /** Asks again if the last request failed. */
  retry(): void {
    if (this.failures > 0) this.refresh();
  }

  destroy(): void {
    this.destroyed = true;
    this.stopTimer();
  }

  private refresh(): void {
    this.failures = 0;
    void this.ask();
  }

  private refreshIn(ms: number): void {
    const at = performance.now() + ms;
    if (at >= this.timerAt) return;
    this.stopTimer();
    this.timerAt = at;
    this.timer = setTimeout(() => void this.ask(), ms);
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.timerAt = Infinity;
  }

  private async ask(): Promise<void> {
    const { mapId } = this;
    if (mapId === null || this.destroyed) return;
    this.stopTimer();
    if (this.asking.has(mapId)) {
      this.asking.set(mapId, true);
      return;
    }
    this.asking.set(mapId, false);
    const answered = await this.fetchInto(mapId);
    const again = this.asking.get(mapId);
    this.asking.delete(mapId);
    if (this.destroyed || mapId !== this.mapId) return;
    if (again) void this.ask();
    else if (answered) this.failures = 0;
    else if (++this.failures === 1) this.refreshIn(RETRY_MS);
  }

  private async fetchInto(mapId: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/maps/${encodeURIComponent(mapId)}/scenery${watchQuery()}`, { credentials: 'include', cache: 'no-cache' });
      if (!res.ok && res.status !== 404) return false;
      const body = await res.text();
      if (this.destroyed) return true;
      const changed = this.held.get(mapId)?.body !== body;
      if (res.status === 404) this.held.delete(mapId);
      else if (changed) this.hold(mapId, { body, answer: (JSON.parse(body) as { scenery?: Answer }).scenery ?? null });
      if (changed && mapId === this.mapId) this.onChange(this.held.get(mapId)?.answer ?? null);
      return true;
    } catch {
      return false;
    }
  }

  private hold(mapId: string, entry: { body: string; answer: Answer }): void {
    this.held.delete(mapId);
    this.held.set(mapId, entry);
    for (const oldest of this.held.keys()) {
      if (this.held.size <= MAPS_HELD) break;
      if (oldest !== this.mapId) this.held.delete(oldest);
    }
  }
}
