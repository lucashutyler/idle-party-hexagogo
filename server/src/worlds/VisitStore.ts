import { mkdir, readdir, rm } from 'fs/promises';
import path from 'path';
import { z } from 'zod';
import { UnreadableDataFileError, isDamagedDataFileError, isMissingFileError, moveAside, readJsonFile, syncDirectory, writeJsonFileAtomic } from '../game/JsonFiles.js';

const VISIT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Checked before an id is used in a path. */
export function isVisitId(value: unknown): value is string {
  return typeof value === 'string' && VISIT_ID.test(value);
}

const VISIT = {
  id: z.string().regex(VISIT_ID),
  name: z.string().min(1),
  /** The other world. */
  worldId: z.string().min(1),
  startedAt: z.number(),
  endedAt: z.number().optional(),
};

const AWAY_VISIT = {
  ...VISIT,
  gate: z.object({ mapId: z.string(), col: z.number(), row: z.number() }),
  state: z.enum(['leaving', 'away', 'landing', 'home']),
  ending: z.enum(['returned', 'abandoned', 'unanswered', 'refused', 'lost', 'reset', 'staff']).optional(),
  /** The other world hasn't confirmed yet that it dropped its copy. */
  closing: z.boolean(),
  /** Which stored traveller a landing uses. */
  payload: z.enum(['return', 'checkpoint']).optional(),
  /** Asked for until the player is back: their account was suspended, or staff want them home. */
  callBack: z.boolean().optional(),
  /** Why the other world sent them home. */
  reason: z.string().optional(),
  lastHeardAt: z.number(),
  /** When home last got a copy of them. */
  checkpointAt: z.number().optional(),
};

const GUEST_VISIT = {
  ...VISIT,
  state: z.enum(['here', 'returning', 'ended']),
  reason: z.string().optional(),
  over: z.boolean().optional(),
  lastConnectedAt: z.number(),
};

/** Loose, so an older server keeps what a newer one wrote. */
const WORLD_VISITS = z.looseObject({
  away: z.array(z.looseObject(AWAY_VISIT)),
  guests: z.array(z.looseObject(GUEST_VISIT)),
  refused: z.array(z.string()),
  differsSince: z.record(z.string(), z.number()),
});

/** One of this world's players in another world. See docs/architecture/persistence.md → Visits to other worlds. */
export type AwayVisit = z.infer<z.ZodObject<typeof AWAY_VISIT>>;
/** Another world's player here. */
export type GuestVisit = z.infer<z.ZodObject<typeof GUEST_VISIT>>;
export interface WorldVisits {
  away: AwayVisit[];
  guests: GuestVisit[];
  /** Guest names staff sent home for good. */
  refused: string[];
  /** World id → since when its content differs from this one's (epoch ms). */
  differsSince: Record<string, number>;
}

/** The character that comes home, or home's latest copy of one that is away. */
export type TravellerFile = 'return' | 'checkpoint';

export interface VisitStore {
  /** Rejects when the records are damaged, which must stop the boot: guessing could put one character in two worlds. */
  load(): Promise<WorldVisits>;
  /** Settles once these records are synced to disk. Writes land in the order they were asked for. */
  save(visits: WorldVisits): Promise<void>;
  /** Undefined when there is none, or a damaged one, which is moved aside. */
  loadTraveller(visitId: string, kind: TravellerFile): Promise<unknown>;
  saveTraveller(visitId: string, kind: TravellerFile, traveller: unknown): Promise<void>;
  deleteTraveller(visitId: string, kind: TravellerFile): Promise<void>;
  /** Files of travellers that were moved aside, for staff. */
  damagedTravellers(): Promise<string[]>;
}

const VISIT_DIR = path.resolve('data', 'world-visits');
const RECORDS_FILE = 'visits.json';
const TRAVELLER_SUFFIX: Record<TravellerFile, string> = { return: '.json', checkpoint: '.checkpoint.json' };

export class JsonVisitStore implements VisitStore {
  private writes: Promise<void> = Promise.resolve();
  private isFolderOnDisk = false;

  constructor(private readonly dir: string = VISIT_DIR) {}

  async load(): Promise<WorldVisits> {
    const file = path.join(this.dir, RECORDS_FILE);
    const raw = await readJsonFile<unknown>(file);
    if (raw === undefined) return { away: [], guests: [], refused: [], differsSince: {} };
    const parsed = WORLD_VISITS.safeParse(raw);
    if (!parsed.success) throw new UnreadableDataFileError(file, new Error(z.prettifyError(parsed.error)));
    return parsed.data;
  }

  save(visits: WorldVisits): Promise<void> {
    return this.write(RECORDS_FILE, structuredClone(visits));
  }

  async loadTraveller(visitId: string, kind: TravellerFile): Promise<unknown> {
    const file = path.join(this.dir, travellerFile(visitId, kind));
    try {
      return await readJsonFile<unknown>(file);
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      console.error(`[VisitStore] Moved the unreadable traveller of visit ${visitId} to ${await moveAside(file)}:`, err.cause);
      return undefined;
    }
  }

  async saveTraveller(visitId: string, kind: TravellerFile, traveller: unknown): Promise<void> {
    await this.write(travellerFile(visitId, kind), structuredClone(traveller));
  }

  async deleteTraveller(visitId: string, kind: TravellerFile): Promise<void> {
    const file = path.join(this.dir, travellerFile(visitId, kind));
    await this.inOrder(() => rm(file, { force: true }));
  }

  async damagedTravellers(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).filter(name => name.includes('.json.unreadable-')).sort();
    } catch (err) {
      if (isMissingFileError(err)) return [];
      throw err;
    }
  }

  private write(name: string, value: unknown): Promise<void> {
    return this.inOrder(async () => {
      await mkdir(this.dir, { recursive: true });
      await writeJsonFileAtomic(path.join(this.dir, name), value, { fsync: true });
      await syncDirectory(this.dir);
      if (!this.isFolderOnDisk) await syncDirectory(path.dirname(this.dir));
      this.isFolderOnDisk = true;
    });
  }

  private inOrder(step: () => Promise<void>): Promise<void> {
    const done = this.writes.then(step);
    this.writes = done.catch(() => {});
    return done;
  }
}

function travellerFile(visitId: string, kind: TravellerFile): string {
  if (!isVisitId(visitId)) throw new Error('Not a visit id');
  return `${visitId}${TRAVELLER_SUFFIX[kind]}`;
}
