import { appendFile, mkdir, readFile, readdir, unlink } from 'fs/promises';
import path from 'path';
import type { AnalyticsAction, AnalyticsDevice, AnalyticsStep, AnalyticsView } from '@idle-party-rpg/shared';
import { displayPath, isDamagedDataFileError, isJsonObject, isMissingFileError, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';
import { dayKey } from './days.js';

/** One person: an account once it has a username, else a browser. Holds no email, IP address or chat. */
export interface AnalyticsPerson {
  firstSeen: number;
  lastSeen: number;
  username?: string;
  /** UTC day numbers with a visit, ascending. */
  days: number[];
  /** When each step was first reached. */
  steps: Partial<Record<AnalyticsStep, number>>;
  lastView?: AnalyticsView;
  level?: number;
  className?: string;
  device: AnalyticsDevice;
  source?: string;
  /** Last here in a browser that asks not to be tracked: nothing is recorded until a visit from one that doesn't. */
  untracked?: true;
}

export interface AnalyticsVisit {
  id: string;
  personId: string;
  start: number;
  end: number;
  activeMs: number;
  views: Partial<Record<AnalyticsView, { opens: number; ms: number }>>;
  actions: Partial<Record<AnalyticsAction, number>>;
  lastView?: AnalyticsView;
  device: AnalyticsDevice;
}

export interface AnalyticsState {
  trackingSince: number;
  people: Record<string, AnalyticsPerson>;
  /** Browser id to the account it signed in to. */
  aliases: Record<string, string>;
  /** Visits still going, by live key. */
  openVisits: Record<string, AnalyticsVisit>;
  /** The quest staff chose as the end of the tutorial, instead of the one marked in content. */
  tutorialQuestId?: string;
  /** The quest the recorded `tutorial_done` dates belong to. */
  tutorialStepQuestId?: string;
  /** Person ids that changed with a player's name, oldest first: saved visits keep the id they ended under. */
  renames?: { from: string; to: string; at: number }[];
}

export interface AnalyticsStore {
  /** Undefined when nothing has been recorded yet. */
  loadState(): Promise<AnalyticsState | undefined>;
  saveState(state: AnalyticsState): Promise<void>;
  appendVisits(visits: readonly AnalyticsVisit[]): Promise<void>;
  /** Finished visits that ended on or after `since`. */
  readVisits(since: number): Promise<AnalyticsVisit[]>;
  deleteVisitsBefore(before: number): Promise<void>;
}

const VISIT_FILE = /^visits-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export class JsonAnalyticsStore implements AnalyticsStore {
  private readonly stateFile: string;

  constructor(private readonly dir: string = path.resolve('data', 'analytics')) {
    this.stateFile = path.join(dir, 'state.json');
  }

  async loadState(): Promise<AnalyticsState | undefined> {
    try {
      const saved = await readJsonFile<AnalyticsState>(this.stateFile);
      if (!isJsonObject(saved)) return undefined;
      // Older files hold only the staff choice, and dates that belong to it.
      const stepQuestId = saved.tutorialStepQuestId ?? saved.tutorialQuestId;
      return {
        trackingSince: saved.trackingSince ?? Date.now(),
        people: saved.people ?? {},
        aliases: saved.aliases ?? {},
        openVisits: saved.openVisits ?? {},
        ...(typeof saved.tutorialQuestId === 'string' ? { tutorialQuestId: saved.tutorialQuestId } : {}),
        ...(typeof stepQuestId === 'string' ? { tutorialStepQuestId: stepQuestId } : {}),
        ...(Array.isArray(saved.renames) ? { renames: saved.renames } : {}),
      };
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.stateFile);
      console.error(`[Analytics] ${displayPath(this.stateFile)} is damaged; moved it to ${displayPath(aside)} and started fresh`);
      return undefined;
    }
  }

  async saveState(state: AnalyticsState): Promise<void> {
    await writeJsonFileAtomic(this.stateFile, state);
  }

  async appendVisits(visits: readonly AnalyticsVisit[]): Promise<void> {
    const linesByDay = new Map<string, string>();
    for (const visit of visits) {
      const day = dayKey(visit.end);
      linesByDay.set(day, `${linesByDay.get(day) ?? ''}${JSON.stringify(visit)}\n`);
    }
    await mkdir(this.dir, { recursive: true });
    for (const [day, lines] of linesByDay) {
      await appendFile(path.join(this.dir, `visits-${day}.jsonl`), lines, 'utf-8');
    }
  }

  async readVisits(since: number): Promise<AnalyticsVisit[]> {
    const sinceDay = dayKey(since);
    // By id: a crash between appending a visit and saving the state writes it twice.
    const visits = new Map<string, AnalyticsVisit>();
    for (const { file, day } of await this.visitFiles()) {
      if (day < sinceDay) continue;
      for (const line of (await readFile(file, 'utf-8')).split('\n')) {
        const visit = parseVisit(line);
        if (visit && visit.end >= since) visits.set(visit.id, visit);
      }
    }
    return [...visits.values()];
  }

  async deleteVisitsBefore(before: number): Promise<void> {
    const beforeDay = dayKey(before);
    for (const { file, day } of await this.visitFiles()) {
      if (day < beforeDay) await unlink(file);
    }
  }

  private async visitFiles(): Promise<{ file: string; day: string }[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if (isMissingFileError(err)) return [];
      throw err;
    }
    return names.sort().flatMap(name => {
      const day = VISIT_FILE.exec(name)?.[1];
      return day ? [{ file: path.join(this.dir, name), day }] : [];
    });
  }
}

/** Null for a blank line or one a crash cut short. */
function parseVisit(line: string): AnalyticsVisit | null {
  if (!line) return null;
  try {
    const visit: unknown = JSON.parse(line);
    return isJsonObject(visit) && isJsonObject(visit.views) && isJsonObject(visit.actions) ? visit as unknown as AnalyticsVisit : null;
  } catch {
    return null;
  }
}
