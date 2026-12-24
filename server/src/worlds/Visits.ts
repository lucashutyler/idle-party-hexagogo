import { GAME_VERSION, isGuestName } from '@idle-party-rpg/shared';
import type { VisitingState } from '@idle-party-rpg/shared';
import { z } from 'zod';
import { CONTENT_SECTION_LABELS } from '../game/ContentSections.js';
import type { ContentSection } from '../game/ContentSections.js';
import { MCP_SCHEMA_VERSION } from '../mcp/schemaVersion.js';
import { AwayTrips } from './AwayTrips.js';
import { differingSections } from './contentHashes.js';
import { GuestStays } from './GuestStays.js';
import { NameLock } from './NameLock.js';
import { KNOWN_FIELDS } from './traveller.js';
import { DAY_MS, HOUR_MS, MINUTE_MS, SHUTTING_DOWN } from './visitContext.js';
import type { StayReason, VisitContext } from './visitContext.js';
import { VisitRecords, isSameName } from './VisitRecords.js';
import { isVisitId } from './VisitStore.js';
import { runsSameGame } from './WorldLinks.js';
import type { LinkMethod, WorldLink, WorldStatus } from './WorldLinks.js';

export const TICK_MS = 30_000;
const STATUS_EVERY_MS = MINUTE_MS;
const PRUNE_EVERY_MS = HOUR_MS;
const KEEP_RECORDS_MS = 90 * DAY_MS;
const KEEP_TRAVELLER_MS = 7 * DAY_MS;
const SHUTDOWN_WAIT_MS = 10_000;

const RECALL = z.object({ force: z.boolean(), reason: z.enum(['recall', 'suspended', 'called_back', 'staff']) });

export interface VisitsDeps extends Omit<VisitContext, 'records' | 'locks' | 'moving' | 'paused' | 'now'> {
  now?: () => number;
}

/** What is wrong between this world and another, for staff. */
export type LinkState =
  | { state: 'open' | 'silent' | 'checking' }
  | { state: 'other_game'; gameVersion: string }
  | { state: 'other_content'; sections: ContentSection[] };

/** Every visit between this world and the linked ones, in both directions. See docs/architecture/worlds.md. */
export class Visits {
  readonly trips: AwayTrips;
  readonly guests: GuestStays;
  readonly records: VisitRecords;
  private readonly ctx: VisitContext;
  private timer?: ReturnType<typeof setInterval>;
  private ticking?: Promise<void>;
  private resetting?: Promise<unknown>;
  private isStopping = false;
  private statusAt = -Infinity;
  private prunedAt = -Infinity;

  constructor(deps: VisitsDeps) {
    this.records = new VisitRecords(deps.store);
    this.ctx = { ...deps, now: deps.now ?? Date.now, records: this.records, locks: new NameLock(), moving: new Set(), paused: false };
    this.trips = new AwayTrips(this.ctx);
    this.guests = new GuestStays(this.ctx);
  }

  /** Before any player is restored: it decides who may be. */
  async load(): Promise<void> {
    await this.records.load();
  }

  /** Without a link and without anybody still under way, nothing here ever runs. */
  get isInUse(): boolean {
    return this.ctx.links.all.length > 0 || this.records.hasOpen;
  }

  /** Nobody by this name may be in the game now: they are elsewhere, or a guest without a visit. */
  isBarred(name: string): boolean {
    if (this.ctx.moving.has(name)) return true;
    return isGuestName(name) ? this.records.openGuest(name)?.state !== 'here' : this.records.openAway(name) !== undefined;
  }

  /** Whether a browser signed in for one visit may use it. */
  isGuestOf(name: string, visitId: string | undefined, { playing }: { playing: boolean }): boolean {
    const visit = this.records.openGuest(name);
    return visit !== undefined && visit.id === visitId && (!playing || visit.state === 'here');
  }

  /** The world one of this world's players is in. */
  worldOf(name: string): string | undefined {
    const visit = this.records.openAway(name);
    return visit && this.ctx.links.nameOf(visit.worldId);
  }

  visitingState(name: string): VisitingState | undefined {
    return isGuestName(name) ? this.guests.visitingState(name) : undefined;
  }

  get worldName(): string {
    return this.ctx.links.self.name;
  }

  /** Where a guest is from, for their browser. */
  homeOf(name: string): { homeName: string; homeUrl: string } | undefined {
    const visit = this.records.openGuest(name);
    if (!visit) return undefined;
    const { links } = this.ctx;
    return { homeName: links.nameOf(visit.worldId), homeUrl: links.get(visit.worldId)?.url ?? '' };
  }

  // --- Running ---

  /** Call once the server listens, or two worlds that start together find each other's door shut. */
  start(): void {
    if (this.timer || !this.isInUse) return;
    this.guests.discardLeftOverMail(isGuestName);
    const run = () => { this.tick().catch(err => console.error('[Worlds] Tick failed:', err)); };
    this.timer = setInterval(run, TICK_MS);
    run();
  }

  /** Nothing new starts, and what is under way gets a moment to finish. Call before the last save. */
  async stop(): Promise<void> {
    this.isStopping = true;
    this.ctx.paused = true;
    clearInterval(this.timer);
    this.timer = undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.underWay(), new Promise<void>((resolve) => { giveUp = setTimeout(resolve, SHUTDOWN_WAIT_MS); })]);
    clearTimeout(giveUp);
  }

  private async underWay(): Promise<void> {
    await this.resetting;
    await this.ctx.locks.idle();
  }

  tick(): Promise<void> {
    this.ticking ??= this.runTick().finally(() => { this.ticking = undefined; });
    return this.ticking;
  }

  private async runTick(): Promise<void> {
    if (this.ctx.paused) return;
    const now = this.ctx.now();
    if (now - this.statusAt >= STATUS_EVERY_MS) {
      this.statusAt = now;
      await this.checkLinks();
    }
    await Promise.all([this.trips.tick(), this.guests.tick()]);
    if (now - this.prunedAt >= PRUNE_EVERY_MS && !this.ctx.paused) {
      this.prunedAt = now;
      await this.prune();
    }
  }

  private async checkLinks(): Promise<void> {
    const { links, now } = this.ctx;
    await Promise.all(links.all.map(async ({ id }) => {
      const status = await links.askStatus(id);
      const state = status && this.compare(status);
      if (!state || state.state === 'checking') return;
      const differs = state.state === 'other_content';
      if (differs === (this.records.differsSince[id] !== undefined)) return;
      await this.records.change((visits) => {
        if (differs) visits.differsSince[id] ??= now();
        else delete visits.differsSince[id];
      });
    }));
  }

  private compare(status: WorldStatus): LinkState {
    const own = this.ctx.hashes.current;
    if (!runsSameGame(status, { schemaVersion: MCP_SCHEMA_VERSION, fields: [...KNOWN_FIELDS] })) return { state: 'other_game', gameVersion: status.gameVersion };
    if (!own || !status.hashes) return { state: 'checking' };
    const sections = differingSections(own, status.hashes);
    return sections.length > 0 ? { state: 'other_content', sections } : { state: 'open' };
  }

  private async prune(): Promise<void> {
    const { game, store, now } = this.ctx;
    const isOld = ({ endedAt }: { endedAt?: number }, age: number): boolean => endedAt !== undefined && now() - endedAt >= age;
    for (const visit of this.records.guests.filter(guest => guest.state === 'ended' && isOld(guest, KEEP_TRAVELLER_MS))) await store.deleteTraveller(visit.id, 'return');

    const oldGuests = this.records.guests.filter(visit => visit.state === 'ended' && isOld(visit, KEEP_RECORDS_MS));
    const oldTrips = this.records.away.filter(visit => visit.state === 'home' && !visit.closing && isOld(visit, KEEP_RECORDS_MS));
    if (oldGuests.length + oldTrips.length === 0) return;
    const gone = new Set([...oldGuests, ...oldTrips].map(visit => visit.id));
    for (const name of new Set(oldGuests.map(visit => visit.name))) {
      if (this.records.guests.every(visit => visit.name !== name || gone.has(visit.id))) await this.ctx.locks.run(name, async () => {
        if (!this.records.openGuest(name)) await game.forget(name);
      });
    }
    await this.records.change((visits) => {
      visits.away = visits.away.filter(visit => !gone.has(visit.id));
      visits.guests = visits.guests.filter(visit => !gone.has(visit.id));
    });
  }

  // --- Calls from linked worlds ---

  /** The signed answer to a call whose signature was checked, or null for none, which the caller takes as "try again". */
  async answer(world: WorldLink, method: LinkMethod, path: string, body: unknown): Promise<unknown> {
    if (this.ctx.paused) return null;
    if (method === 'GET' && path === '/status') return this.ownStatus();
    const [, root, id, step, ...rest] = path.split('/');
    if (root !== 'visits' || !isVisitId(id) || rest.length > 0) return null;
    switch (`${method} ${step ?? ''}`) {
      case 'PUT ': return this.guests.arrive(world, id, body);
      case 'GET ': return this.records.awayById(id) ? this.trips.look(world, id) : this.guests.look(world, id);
      case 'DELETE ': return this.guests.drop(world, id);
      case 'POST pass': return this.guests.pass(world, id);
      case 'POST recall': {
        const asked = RECALL.safeParse(body);
        return asked.success ? this.guests.recall(world, id, asked.data) : null;
      }
      case 'POST check-in': return this.trips.checkIn(world, id, body);
      case 'POST return': return this.trips.land(world, id, body);
      default: return null;
    }
  }

  private ownStatus(): WorldStatus {
    const { links, hashes, game } = this.ctx;
    return {
      name: links.self.name,
      gameVersion: GAME_VERSION,
      schemaVersion: MCP_SCHEMA_VERSION,
      fields: [...KNOWN_FIELDS],
      hashes: hashes.current as Record<string, string> | null,
      playersOnline: game.getOnlinePlayers().length,
      full: this.guests.isFull,
    };
  }

  // --- Master reset ---

  /** Ends every visit in both directions, then runs `reset`. Rejects before it when one can't be ended for certain. */
  async resetWith(reset: () => number): Promise<number> {
    const { ctx } = this;
    if (ctx.paused) throw new Error('The server is stopping, or being reset already');
    ctx.paused = true;
    const run = this.endAll().then(reset);
    this.resetting = run.catch(() => {});
    try {
      return await run;
    } finally {
      this.resetting = undefined;
      ctx.paused = this.isStopping;
    }
  }

  /** Guests first: sending them home costs nobody anything if the rest fails. */
  private async endAll(): Promise<void> {
    await this.ctx.locks.idle();
    await this.guests.sendAllHomeForReset();
    await this.trips.endAllForReset();
    await this.guests.deleteSaves();
  }

  // --- For staff ---

  /** Sends a guest home. With `refuse` they are kept out from then on, and sent for until they are gone; `note` says what is still open. */
  async sendGuestHome(asked: string, { refuse }: { refuse: boolean }): Promise<{ note?: string } | { refusal: string }> {
    const { records } = this;
    const known = records.guests.filter(visit => isSameName(visit.name, asked));
    const guest = known.find(visit => visit.state !== 'ended');
    const name = (guest ?? known[0])?.name ?? asked;
    if (!isGuestName(name) || (!guest && !refuse)) return { refusal: `${name} isn't a guest here.` };
    if (refuse) await records.change((visits) => {
      if (!visits.refused.some(refused => isSameName(refused, name))) visits.refused.push(name);
    });
    const why = guest ? await this.guests.send(name, { reason: 'staff', force: true }) : null;
    if (!guest || why === null) return {};
    const words = stillHere(why, name, this.ctx.links.nameOf(guest.worldId));
    return refuse ? { note: `${words} They are refused from now on, and go home as soon as that works.` } : { refusal: words };
  }

  allowGuest(name: string): Promise<void> {
    return this.records.change((visits) => { visits.refused = visits.refused.filter(refused => !isSameName(refused, name)); });
  }

  async overview() {
    const { links, store, now } = this.ctx;
    return {
      ...(links.problem ? { problem: links.problem } : {}),
      self: links.self,
      guestLimit: links.guestLimit,
      links: links.all.map(({ id, name, url }) => {
        const last = links.lastStatus(id);
        const silentSince = links.silentSince(id);
        const differsSince = this.records.differsSince[id];
        const state = last && this.compare(last.status);
        return {
          id, name, url,
          ...(last ? { ...state, ...(state?.state === 'other_content' ? { differing: state.sections.map(section => CONTENT_SECTION_LABELS[section]) } : {}), lastContactAt: last.at, playersOnline: last.status.playersOnline, full: last.status.full } : { state: silentSince === undefined ? 'checking' : 'silent' }),
          ...(silentSince !== undefined ? { silentSince } : {}),
          ...(differsSince !== undefined ? { differsSince } : {}),
          guests: this.records.guests.filter(visit => visit.worldId === id && visit.state !== 'ended').length,
        };
      }),
      guests: this.records.guests.filter(visit => visit.state !== 'ended').map(({ id, name, worldId, state, reason, startedAt, lastConnectedAt }) => ({
        id, name, worldId, state, startedAt, lastConnectedAt, ...(reason ? { reason } : {}),
      })),
      refused: [...this.records.refused],
      away: this.records.away.filter(visit => visit.state !== 'home' || visit.closing).map(({ id, name, worldId, state, startedAt, checkpointAt, callBack, closing, ending }) => ({
        id, name, worldId, state, startedAt, closing,
        ...(checkpointAt !== undefined ? { checkpointAt } : {}), ...(callBack ? { callBack } : {}), ...(ending ? { ending } : {}),
        ...(state === 'away' ? { canEnd: this.trips.status(name)?.canAbandon === true } : {}),
      })),
      damagedFiles: await store.damagedTravellers(),
      at: now(),
    };
  }
}

/** For staff. */
function stillHere(why: StayReason, name: string, homeName: string): string {
  switch (why) {
    case 'paused': return SHUTTING_DOWN;
    case 'under_way': return `${name}'s trip is already under way.`;
    case 'silent': return `${homeName} isn't answering, so ${name} is still here.`;
    case 'updating': return `${homeName} runs an older version of the game, so ${name} is still here.`;
    default: return `${name} couldn't be sent home and is still here. The server's log says why.`;
  }
}
