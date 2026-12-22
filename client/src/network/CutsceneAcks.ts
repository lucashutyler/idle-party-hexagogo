import type { CutsceneShowing } from '@idle-party-rpg/shared';

const STORAGE_KEY = 'cutsceneAcks';
const MAX_UNCONFIRMED = 5;

export function cutsceneKey({ id, at }: CutsceneShowing): string {
  return `${at}:${id}`;
}

/**
 * Showings this tab has finished. One stays unconfirmed until the server says it was watched, and is kept for the tab,
 * because a lost connection is often followed by a reload.
 */
export class CutsceneAcks {
  private readonly done = new Set<string>();
  private unconfirmed: CutsceneShowing[] = readStored();

  constructor() {
    for (const showing of this.unconfirmed) this.done.add(cutsceneKey(showing));
  }

  add(showing: CutsceneShowing): void {
    this.done.add(cutsceneKey(showing));
    this.keep([...this.others(showing), { id: showing.id, at: showing.at }].slice(-MAX_UNCONFIRMED));
  }

  has(showing: CutsceneShowing): boolean {
    return this.done.has(cutsceneKey(showing));
  }

  confirm(showing: CutsceneShowing): void {
    this.done.add(cutsceneKey(showing));
    this.keep(this.others(showing));
  }

  toResend(): readonly CutsceneShowing[] {
    return this.unconfirmed;
  }

  private others(showing: CutsceneShowing): CutsceneShowing[] {
    return this.unconfirmed.filter(other => cutsceneKey(other) !== cutsceneKey(showing));
  }

  private keep(list: CutsceneShowing[]): void {
    this.unconfirmed = list;
    try {
      if (list.length > 0) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch { /* private mode */ }
  }
}

function readStored(): CutsceneShowing[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter(isShowing).slice(-MAX_UNCONFIRMED) : [];
  } catch {
    return [];
  }
}

function isShowing(raw: unknown): raw is CutsceneShowing {
  const { id, at } = (raw ?? {}) as Partial<CutsceneShowing>;
  return typeof id === 'string' && typeof at === 'number';
}
