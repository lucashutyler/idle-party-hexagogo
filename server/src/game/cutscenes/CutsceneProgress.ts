import { MAX_CUTSCENE_ID } from '@idle-party-rpg/shared';
import type { CodexCutscene, CutsceneDefinition, CutsceneSaveData, CutsceneShowing } from '@idle-party-rpg/shared';
import type { SceneMap } from './CutsceneIndex.js';

export const MAX_PENDING_CUTSCENES = 3;
export const PENDING_CUTSCENE_MS = 7 * 24 * 60 * 60_000;
export const MAX_REACHED_CUTSCENES = 1_000;

interface Reached {
  at: number;
  watched?: true;
}

export interface CutsceneMoment {
  /** It never happened to this player before. Asked only when the answer matters. */
  first: () => boolean;
  /** A repeating scene may play. */
  again: boolean;
}

/** `unplayed`: reached for the first time, but it won't play on its own. `repeat`: not new, and not queued either. */
export type ReachResult = 'queued' | 'unplayed' | 'repeat';

/** Which scenes one player has reached, watched and still has waiting. Pure. See docs/architecture/content.md → Cutscenes. */
export class CutsceneProgress {
  private readonly reached = new Map<string, Reached>();
  /** Oldest first, each also in `reached`. A waiting scene's `at` never moves, so it names one showing. */
  private pending: string[] = [];
  private autoPlay = true;
  private changes = 0;

  /** Never throws: anything unreadable is left out. */
  static fromSave(raw: unknown, now: number): CutsceneProgress {
    const progress = new CutsceneProgress();
    if (!isRecord(raw)) return progress;
    if (isRecord(raw.reached)) {
      for (const [id, entry] of Object.entries(raw.reached)) {
        if (progress.reached.size >= MAX_REACHED_CUTSCENES) break;
        if (id === '' || id.length > MAX_CUTSCENE_ID || !isRecord(entry)) continue;
        const { at } = entry;
        if (typeof at !== 'number' || !Number.isFinite(at)) continue;
        progress.reached.set(id, { at: Math.min(at, now), ...(entry.watched === true ? { watched: true } : {}) });
      }
    }
    progress.autoPlay = raw.autoPlay !== false;
    if (progress.autoPlay && Array.isArray(raw.pending)) {
      progress.pending = [...new Set(raw.pending)].filter(id => progress.reached.has(id)).slice(0, MAX_PENDING_CUTSCENES);
    }
    return progress;
  }

  toSave(): CutsceneSaveData | undefined {
    const data: CutsceneSaveData = {};
    if (this.reached.size > 0) data.reached = Object.fromEntries([...this.reached].map(([id, entry]) => [id, { ...entry }]));
    if (this.pending.length > 0) data.pending = [...this.pending];
    if (!this.autoPlay) data.autoPlay = false;
    return Object.keys(data).length > 0 ? data : undefined;
  }

  /** Bumps whenever the Codex list changes; in memory only. */
  get revision(): number {
    return this.changes;
  }

  get autoPlays(): boolean {
    return this.autoPlay;
  }

  hasReached(id: string): boolean {
    return this.reached.has(id);
  }

  /** Null when the scene has no reason to play now. */
  reach(scene: CutsceneDefinition, moment: CutsceneMoment, scenes: SceneMap, now: number): ReachResult | null {
    if (this.pending.includes(scene.id)) return null;
    const before = this.reached.get(scene.id);
    const repeats = !!scene.repeat && moment.again;
    if (before ? !repeats || now - before.at < scene.repeat!.everyMinutes * 60_000 : !repeats && !moment.first()) return null;
    if (!before && !this.makeRoom(scenes)) return null;

    this.reached.set(scene.id, { ...before, at: now });
    this.changes++;
    if (this.autoPlay && this.hasFreePlace(scenes)) {
      this.pending.push(scene.id);
      return 'queued';
    }
    return before ? 'repeat' : 'unplayed';
  }

  /** The oldest waiting scene that is still in content. */
  next(scenes: SceneMap): CutsceneShowing | undefined {
    const id = this.pending.find(waiting => scenes.has(waiting));
    return id === undefined ? undefined : { id, at: this.reached.get(id)!.at };
  }

  /** Drops scenes that waited too long; returns the ones never watched. */
  expire(now: number): string[] {
    return this.stopWaiting(id => now - this.reached.get(id)!.at > PENDING_CUTSCENE_MS);
  }

  /** Turning it off empties the queue; returns the scenes in it that were never watched. */
  setAutoPlay(on: boolean): string[] {
    this.autoPlay = on;
    return on ? [] : this.stopWaiting(() => true);
  }

  /** Watched or skipped. An `at` from another showing changes nothing, so a late one can't swallow a repeat. */
  ack(id: string, at: number): boolean {
    const entry = this.reached.get(id);
    if (!entry || entry.at !== at) return false;
    const waiting = this.pending.includes(id);
    if (entry.watched && !waiting) return false;
    this.pending = this.pending.filter(other => other !== id);
    entry.watched = true;
    this.changes++;
    return true;
  }

  /** The player wasn't there to see it, so it stops waiting. Returns whether this showing was waiting. */
  leave(id: string, at: number): boolean {
    if (this.reached.get(id)?.at !== at || !this.pending.includes(id)) return false;
    this.pending = this.pending.filter(other => other !== id);
    return true;
  }

  isWatched(id: string): boolean {
    return !!this.reached.get(id)?.watched;
  }

  /** Reached scenes still in content, newest first. */
  list(scenes: SceneMap): CodexCutscene[] {
    return [...this.reached].reverse().flatMap(([id, { at, watched }]) => {
      const scene = scenes.get(id);
      return scene ? [{ id, name: scene.name, at, watched: !!watched }] : [];
    }).sort((a, b) => b.at - a.at);
  }

  /** A master reset keeps the class and the quest history, so scenes hung on nothing else could never be reached again. */
  reset(scenes: SceneMap): void {
    for (const id of [...this.reached.keys()]) {
      const scene = scenes.get(id);
      const stays = scene?.triggers.every(({ kind }) => kind === 'class_chosen' || kind.startsWith('quest_'));
      if (!stays) this.reached.delete(id);
    }
    this.pending = this.pending.filter(id => this.reached.has(id));
  }

  private stopWaiting(leaves: (id: string) => boolean): string[] {
    const left = this.pending.filter(leaves);
    if (left.length > 0) this.pending = this.pending.filter(id => !left.includes(id));
    return left.filter(id => !this.reached.get(id)!.watched);
  }

  /** What already waits is never pushed out, unless its scene is gone from content. */
  private hasFreePlace(scenes: SceneMap): boolean {
    if (this.pending.length >= MAX_PENDING_CUTSCENES) this.pending = this.pending.filter(id => scenes.has(id));
    return this.pending.length < MAX_PENDING_CUTSCENES;
  }

  /** At the cap, scenes gone from content make way. */
  private makeRoom(scenes: SceneMap): boolean {
    if (this.reached.size < MAX_REACHED_CUTSCENES) return true;
    for (const id of [...this.reached.keys()]) {
      if (!scenes.has(id)) this.reached.delete(id);
    }
    this.pending = this.pending.filter(id => this.reached.has(id));
    return this.reached.size < MAX_REACHED_CUTSCENES;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
