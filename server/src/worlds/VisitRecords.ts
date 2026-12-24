import type { AwayVisit, GuestVisit, VisitStore, WorldVisits } from './VisitStore.js';

/** Every visit as it is on disk: a change can only be seen here once it is written. */
export class VisitRecords {
  private current: WorldVisits = { away: [], guests: [], refused: [], differsSince: {} };
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: Pick<VisitStore, 'load' | 'save'>) {}

  async load(): Promise<void> {
    this.current = await this.store.load();
  }

  get away(): readonly Readonly<AwayVisit>[] { return this.current.away; }
  get guests(): readonly Readonly<GuestVisit>[] { return this.current.guests; }
  get refused(): readonly string[] { return this.current.refused; }
  get differsSince(): Readonly<Record<string, number>> { return this.current.differsSince; }

  /** Rejects, with nothing changed, unless it is on disk. Changes are written one after another, each on top of the last. */
  change(edit: (visits: WorldVisits) => void): Promise<void> {
    const done = this.writes.then(async () => {
      const next = structuredClone(this.current);
      edit(next);
      await this.store.save(next);
      this.current = next;
    });
    this.writes = done.catch(() => {});
    return done;
  }

  /** Rejects for a visit that is over: nothing opens it again. */
  putAway(visit: AwayVisit): Promise<void> {
    return this.change(visits => put(visits.away, visit, 'home'));
  }

  /** Rejects for a visit that is over: nothing opens it again. */
  putGuest(visit: GuestVisit): Promise<void> {
    return this.change(visits => put(visits.guests, visit, 'ended'));
  }

  /** Whether staff keep this guest out. Two names that differ only in case are one player. */
  isRefused(name: string): boolean {
    return this.refused.some(refused => isSameName(refused, name));
  }

  /** The visit this player of ours hasn't come back from. */
  openAway(name: string): Readonly<AwayVisit> | undefined {
    return this.away.find(visit => visit.name === name && visit.state !== 'home');
  }

  awayById(id: string): Readonly<AwayVisit> | undefined {
    return this.away.find(visit => visit.id === id);
  }

  openGuest(name: string): Readonly<GuestVisit> | undefined {
    return this.guests.find(visit => visit.name === name && visit.state !== 'ended');
  }

  guestById(id: string): Readonly<GuestVisit> | undefined {
    return this.guests.find(visit => visit.id === id);
  }

  /** That world may still run a copy of this player that no longer counts. */
  isClosing(name: string, worldId: string): boolean {
    return this.away.some(visit => visit.name === name && visit.worldId === worldId && visit.closing);
  }

  get hasOpen(): boolean {
    return this.away.some(visit => visit.state !== 'home') || this.guests.some(visit => visit.state !== 'ended');
  }
}

export function isSameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function put<V extends { id: string; state: string }>(visits: V[], visit: V, over: V['state']): void {
  const at = visits.findIndex(({ id }) => id === visit.id);
  if (visits[at]?.state === over && visit.state !== over) throw new Error(`Visit ${visit.id} is over`);
  if (at < 0) visits.push(visit);
  else visits[at] = visit;
}
