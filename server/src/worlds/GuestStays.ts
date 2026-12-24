import { GAME_VERSION } from '@idle-party-rpg/shared';
import type { VisitingState } from '@idle-party-rpg/shared';
import { z } from 'zod';
import type { PlayerSaveData } from '../game/GameStateStore.js';
import { MCP_SCHEMA_VERSION } from '../mcp/schemaVersion.js';
import { differingSections } from './contentHashes.js';
import { KNOWN_FIELDS, emptiedGuest, layOverGuest, packReturn, readTraveller } from './traveller.js';
import type { RoomAddress, Traveller } from './traveller.js';
import { DAY_MS, HOUR_MS, IN_DUNGEON, MINUTE_MS, NOT_NOW, SHUTTING_DOWN, UNDER_WAY, placesOf } from './visitContext.js';
import type { StayReason, VisitContext } from './visitContext.js';
import { VisitPasses } from './VisitPasses.js';
import type { GuestVisit } from './VisitStore.js';
import { runsSameGame } from './WorldLinks.js';
import type { WorldLink } from './WorldLinks.js';

/** Smaller than what still gets through a proxy set to 1 MB. */
export const MAX_HOMEWARD_BYTES = 960 * 1024;
export const CHECK_IN_EVERY_MS = 10 * MINUTE_MS;
const IDLE_MS = 7 * DAY_MS;
const MAY_DIFFER_MS = DAY_MS;
const NOTE_CONNECTED_EVERY_MS = HOUR_MS;
/** After home couldn't read a guest, they are only sent again for a reason of ours this much later. */
const UNREADABLE_WAIT_MS = HOUR_MS;

const PLAYER_NAME = /^[A-Za-z0-9_-]{1,20}$/;

const DEPARTURE = z.object({
  name: z.string().regex(PLAYER_NAME),
  room: z.object({ mapId: z.string(), col: z.int(), row: z.int() }),
  gameVersion: z.string(),
  schemaVersion: z.string(),
  fields: z.array(z.string()),
  hashes: z.record(z.string(), z.string()),
  traveller: z.unknown(),
});
export type Departure = z.infer<typeof DEPARTURE>;

export type ArrivalRefusal = 'differs' | 'full' | 'not_welcome' | 'ended' | 'unreadable';
export type ArrivalAnswer = { state: 'here'; pass: string } | { refused: ArrivalRefusal };
export type GuestAnswer = { state: 'here' | 'returning' | 'ended' | 'unknown'; inDungeon?: boolean; kept?: boolean };

/** Why a guest goes home, as home reads it. */
export type ReturnReason = 'player' | 'recall' | 'suspended' | 'called_back' | 'idle' | 'differs' | 'staff' | 'reset';

const RETURN_ANSWER = z.object({ result: z.enum(['landed', 'over', 'unreadable']) });
const CHECK_IN_ANSWER = z.object({ result: z.enum(['ok', 'over']) });
const HOME_VISIT = z.object({ state: z.enum(['leaving', 'away', 'landing', 'home', 'unknown']) });

/** Other worlds' players here. See docs/architecture/worlds.md. */
export class GuestStays {
  readonly passes: VisitPasses;
  /** Visits on their way in, by id. Lost with the process, and then home has written them off. */
  private readonly arriving = new Set<string>();
  private readonly sending = new Set<string>();
  private readonly checkInDueAt = new Map<string, number>();
  private readonly unreadableAt = new Map<string, number>();

  constructor(private readonly ctx: VisitContext) {
    this.passes = new VisitPasses(ctx.now);
  }

  get count(): number {
    return this.ctx.records.guests.filter(visit => visit.state !== 'ended').length + this.arriving.size;
  }

  get isFull(): boolean {
    return this.count >= this.ctx.links.guestLimit;
  }

  visitingState(name: string): VisitingState | undefined {
    const visit = this.ctx.records.openGuest(name);
    if (!visit) return undefined;
    const homeName = this.ctx.links.nameOf(visit.worldId);
    return this.ctx.records.differsSince[visit.worldId] === undefined ? { homeName } : { homeName, endsSoon: true };
  }

  // --- Calls from home ---

  /** Null stands for no answer, after which home writes the visit off. */
  async arrive(world: WorldLink, id: string, body: unknown): Promise<ArrivalAnswer | null> {
    const parsed = DEPARTURE.safeParse(body);
    if (!parsed.success) return { refused: 'unreadable' };
    const name = `${parsed.data.name}.${world.id}`;
    const isFull = !this.ctx.records.openGuest(name) && this.isFull;
    const { locks } = this.ctx;
    this.arriving.add(id);
    try {
      return await locks.run(visitKey(id), () => locks.run(name, () => this.arriveLocked(world, id, name, parsed.data, isFull)));
    } finally {
      this.arriving.delete(id);
    }
  }

  pass(world: WorldLink, id: string): { pass: string } | GuestAnswer {
    const visit = this.visitOf(world, id);
    return visit?.state === 'here' ? { pass: this.passes.issue({ visitId: id, username: visit.name }) } : { state: visit?.state ?? 'unknown' };
  }

  async look(world: WorldLink, id: string): Promise<GuestAnswer> {
    const visit = this.visitOf(world, id);
    if (!visit) return { state: 'unknown' };
    if (visit.state === 'ended') return { state: 'ended', kept: await this.keepsTraveller(id) };
    return { state: visit.state, ...(this.ctx.game.isInDungeon(visit.name) ? { inDungeon: true } : {}) };
  }

  /** Answers at once and works after. For an ended visit it sends the kept character again. */
  async recall(world: WorldLink, id: string, { force, reason }: { force: boolean; reason: ReturnReason }): Promise<GuestAnswer> {
    const answer = await this.look(world, id);
    const visit = this.visitOf(world, id);
    if (visit?.state === 'here' && (force || !answer.inDungeon)) this.inBackground(this.sendHome(visit.name, { reason, force }));
    if (visit?.state === 'returning' || (visit?.state === 'ended' && answer.kept)) this.inBackground(this.deliver(id));
    return answer;
  }

  /** Home has written the visit off. An id never seen is remembered, so that it can't arrive later. */
  async drop(world: WorldLink, id: string): Promise<{ state: 'ended' } | null> {
    const { records, locks, now } = this.ctx;
    return locks.run(visitKey(id), async () => {
      const known = records.guestById(id);
      if (known && known.worldId !== world.id) return null;
      if (!known) {
        await records.putGuest({ id, name: `unknown.${world.id}`, worldId: world.id, state: 'ended', over: true, lastConnectedAt: now(), startedAt: now(), endedAt: now() });
        return { state: 'ended' };
      }
      return locks.run(known.name, async () => {
        const visit = records.guestById(id);
        if (visit && visit.state !== 'ended') await this.end(visit, { over: true });
        return { state: 'ended' };
      });
    });
  }

  // --- Going home ---

  /** Freezes the guest and sends them home with everything. Returns why not, in words for them, or null. */
  async sendHome(name: string, options: { reason: ReturnReason; force?: boolean }): Promise<string | null> {
    const homeName = this.visitingState(name)?.homeName ?? 'Your world';
    const why = await this.send(name, options);
    return why && wordsForGuest(why, homeName);
  }

  /** As `sendHome`, with the bare reason. */
  async send(name: string, { reason, force = false }: { reason: ReturnReason; force?: boolean }): Promise<StayReason | null> {
    const { records, locks, links } = this.ctx;
    if (this.ctx.paused) return 'paused';
    if (locks.isHeld(name)) return 'under_way';
    const id = await locks.run(name, async (): Promise<string | { why: StayReason }> => {
      const asked = records.openGuest(name);
      if (asked?.state !== 'here') return { why: 'under_way' };
      const status = await links.askStatus(asked.worldId);
      if (!status) return { why: 'silent' };
      if (!KNOWN_FIELDS.every(field => status.fields.includes(field))) return { why: 'updating' };
      const visit = records.openGuest(name);
      if (visit?.id !== asked.id || visit.state !== 'here') return { why: 'under_way' };
      const why = await this.freeze(visit, reason, force);
      return why === null ? visit.id : { why };
    });
    if (typeof id !== 'string') return id.why;
    this.unreadableAt.delete(id);
    if (reason !== 'player') console.log(`[Worlds] "${name}" goes home (${reason})`);
    await this.deliver(id);
    return null;
  }

  /** Hands the frozen guest over. Without an answer they stay frozen: home may already have them. */
  async deliver(id: string): Promise<void> {
    const { records, store, links, locks } = this.ctx;
    const visit = records.guestById(id);
    if (!visit || visit.state === 'here' || this.ctx.paused || this.sending.has(id)) return;
    this.sending.add(id);
    try {
      const traveller = await store.loadTraveller(id, 'return');
      if (traveller === undefined) {
        if (visit.state === 'returning') await this.takeUpAgain(id);
        return;
      }
      const answer = await links.call(visit.worldId, { method: 'POST', path: `/visits/${id}/return`, body: { reason: visit.reason ?? 'player', traveller } }, RETURN_ANSWER);
      if (!answer) return;
      await locks.run(visit.name, async () => {
        const now = records.guestById(id);
        if (now?.state !== 'returning' || this.ctx.paused) return;
        if (answer.result === 'unreadable') await this.stayAfterAll(now, 'unreadable');
        else await this.end(now, answer.result === 'over' ? { over: true } : {});
      });
    } finally {
      this.sending.delete(id);
    }
  }

  /** For a master reset: everyone leaves with what they have, whether home answers or not, and nothing of them stays here. */
  async sendAllHomeForReset(): Promise<void> {
    const { records, locks } = this.ctx;
    for (const { id, name } of records.guests.filter(guest => guest.state === 'here')) {
      await locks.run(name, async () => {
        const visit = records.guestById(id);
        if (visit?.state === 'here' && await this.freeze(visit, 'reset', true) !== null) throw new Error(`"${name}" could not be sent home`);
      });
    }
  }

  async deleteSaves(): Promise<void> {
    for (const name of new Set(this.ctx.records.guests.map(guest => guest.name))) await this.ctx.game.forget(name);
  }

  // --- Upkeep ---

  /** What boot leaves to do: mail of a guest whose visit is over would reach them on their next one. */
  discardLeftOverMail(isGuest: (name: string) => boolean): void {
    const { game, records } = this.ctx;
    for (const name of game.mailboxes.getAllUsernames()) if (isGuest(name) && !records.openGuest(name)) game.mailboxes.discard(name);
  }

  async tick(): Promise<void> {
    await Promise.all(this.ctx.records.guests.filter(visit => visit.state !== 'ended').map(visit => this.tend(visit).catch((err: unknown) => {
      console.error(`[Worlds] The visit of "${visit.name}" could not be tended to:`, err);
    })));
  }

  private async tend(visit: Readonly<GuestVisit>): Promise<void> {
    const { game, records, locks, now } = this.ctx;
    if (locks.isHeld(visit.name)) return;
    if (visit.state === 'returning') {
      await this.deliver(visit.id);
      return;
    }
    const online = game.isOnline(visit.name);
    if (online && now() - visit.lastConnectedAt >= NOTE_CONNECTED_EVERY_MS) await this.noteConnected(visit.name);
    const reason = this.reasonToLeave(visit, online);
    const force = reason === 'staff';
    if (reason && (force || !game.isInDungeon(visit.name)) && await this.send(visit.name, { reason, force }) === null) return;
    if (records.guestById(visit.id)?.state === 'here' && now() >= this.nextCheckIn(visit.id)) await this.checkIn(visit);
  }

  private reasonToLeave(visit: Readonly<GuestVisit>, online: boolean): ReturnReason | undefined {
    const { records, now } = this.ctx;
    const refusedAt = this.unreadableAt.get(visit.id);
    if (refusedAt !== undefined && now() - refusedAt < UNREADABLE_WAIT_MS) return undefined;
    if (records.isRefused(visit.name)) return 'staff';
    const differsSince = records.differsSince[visit.worldId];
    if (differsSince !== undefined && now() - differsSince >= MAY_DIFFER_MS) return 'differs';
    return !online && now() - visit.lastConnectedAt >= IDLE_MS ? 'idle' : undefined;
  }

  async noteConnected(name: string): Promise<void> {
    const { records, now } = this.ctx;
    await records.change((visits) => {
      const visit = visits.guests.find(guest => guest.name === name && guest.state === 'here');
      if (visit) visit.lastConnectedAt = now();
    });
  }

  /** Spread over the interval, so a restart doesn't send every guest at once. */
  private nextCheckIn(id: string): number {
    let dueAt = this.checkInDueAt.get(id);
    if (dueAt === undefined) {
      dueAt = this.ctx.now() + (parseInt(id.slice(0, 8), 16) % CHECK_IN_EVERY_MS);
      this.checkInDueAt.set(id, dueAt);
    }
    return dueAt;
  }

  private async checkIn({ id, name, worldId }: Readonly<GuestVisit>): Promise<void> {
    const { game, links, locks, records, now } = this.ctx;
    const live = await game.readSaveData(name);
    if (!live?.live) return;
    const traveller = packReturn(live.data, game.mailboxes.getMailbox(name), { visitId: id, places: placesOf(this.ctx) });
    if (byteLength(traveller) > MAX_HOMEWARD_BYTES) return;
    const answer = await links.call(worldId, { method: 'POST', path: `/visits/${id}/check-in`, body: { traveller } }, CHECK_IN_ANSWER);
    if (!answer) return;
    this.checkInDueAt.set(id, now() + CHECK_IN_EVERY_MS);
    if (answer.result !== 'over') return;
    await locks.run(name, async () => {
      const visit = records.guestById(id);
      if (visit?.state === 'here' && !this.ctx.paused) await this.end(visit, { over: true });
    });
  }

  // --- Steps, each under the guest's lock ---

  private async arriveLocked(world: WorldLink, id: string, name: string, departure: Departure, isFull: boolean): Promise<ArrivalAnswer | null> {
    const { records, content, hashes, game, now } = this.ctx;
    const known = records.guestById(id);
    if (known) return known.worldId === world.id && known.state === 'here' ? { state: 'here', pass: this.passes.issue({ visitId: id, username: name }) } : { refused: 'ended' };
    if (records.isRefused(name)) return { refused: 'not_welcome' };
    if (isFull) return { refused: 'full' };
    const own = hashes.current;
    if (!runsSameGame({ ...departure, name: '', playersOnline: 0, full: false }, { schemaVersion: MCP_SCHEMA_VERSION, fields: [...KNOWN_FIELDS] }) || !own || differingSections(own, departure.hashes).length > 0) {
      return { refused: 'differs' };
    }
    const traveller = readTraveller(departure.traveller);
    if (traveller?.visitId !== id) return { refused: 'unreadable' };

    const visit: GuestVisit = { id, name, worldId: world.id, state: 'here', lastConnectedAt: now(), startedAt: now() };
    try {
      const earlier = records.openGuest(name);
      if (earlier) await this.end(earlier, { over: true });
      game.mailboxes.discard(name);
      const own = (await game.readSaveData(name))?.data ?? null;
      const save = layOverGuest(own, traveller, { username: name, room: this.roomFor(departure.room), content, places: placesOf(this.ctx), now: now() });
      game.layAside(save);
      await game.saveLeaver(name);
      await records.putGuest(visit);
      this.bringBack(name, save);
      game.arriveAsGuest(name);
    } catch (err) {
      console.error(`[Worlds] "${name}" could not arrive:`, err);
      await this.end(visit, { over: true });
      return null;
    }
    this.checkInDueAt.set(id, now() + CHECK_IN_EVERY_MS);
    return { state: 'here', pass: this.passes.issue({ visitId: id, username: name }) };
  }

  private roomFor({ mapId, col, row }: RoomAddress): RoomAddress {
    const { content } = this.ctx;
    if (placesOf(this.ctx).idAt({ mapId, col, row })) return { mapId, col, row };
    const start = content.getStartTile();
    return { mapId: content.getWorld().defaultMapId, col: start.col, row: start.row };
  }

  private async freeze(visit: Readonly<GuestVisit>, reason: ReturnReason, force: boolean): Promise<StayReason | null> {
    const { game, moving, records, store, now } = this.ctx;
    const { id, name } = visit;
    moving.add(name);
    try {
      const out = game.takeOut(name, { now: now(), force });
      if ('refusal' in out && out.refusal !== 'not_in_game') return out.refusal === 'in_dungeon' ? 'in_dungeon' : 'failed';
      const save = 'save' in out ? out.save : (await game.readSaveData(name))?.data;
      if (!save) throw new Error(`There is no save of "${name}"`);
      try {
        const traveller = packReturn(save, game.mailboxes.getMailbox(name), { visitId: id, places: placesOf(this.ctx) });
        if (byteLength(traveller) > MAX_HOMEWARD_BYTES) throw new Error('The character is too large to send');
        await store.saveTraveller(id, 'return', traveller);
        await records.putGuest({ ...visit, state: 'returning', reason });
        return null;
      } catch (err) {
        console.error(`[Worlds] "${name}" could not leave for home:`, err);
        this.bringBack(name, save);
        return 'failed';
      }
    } catch (err) {
      console.error(`[Worlds] "${name}" could not be taken out of the game:`, err);
      return 'failed';
    } finally {
      moving.delete(name);
    }
  }

  /** The record is first, so a crash in between can't bring the guest back. */
  private async end(visit: Readonly<GuestVisit>, { over }: { over?: true }): Promise<void> {
    const { game, records, store, links, now } = this.ctx;
    const { id, name, worldId } = visit;
    await records.putGuest({ ...visit, state: 'ended', endedAt: now(), ...(over ? { over } : {}) });
    const out = game.takeOut(name, { now: now(), force: true });
    game.mailboxes.discard(name);
    const save = 'save' in out ? out.save : (await game.readSaveData(name))?.data;
    if (save) game.layAside(emptiedGuest(save));
    game.sendAway(name, links.get(worldId)?.url);
    this.checkInDueAt.delete(id);
    if (over) await store.deleteTraveller(id, 'return').catch((err: unknown) => console.error(`[Worlds] A sent character of "${name}" could not be deleted:`, err));
  }

  /** Home can't use what was sent, or never got it: the guest plays on. */
  private async stayAfterAll(visit: Readonly<GuestVisit>, reason: 'unreadable' | 'damaged'): Promise<void> {
    const { game, records, store, content, now } = this.ctx;
    const { id, name } = visit;
    console.error(`[Worlds] "${name}" could not go home (${reason}) and stays here`);
    let save = (await game.readSaveData(name))?.data;
    if (!save) {
      const traveller = readTraveller(await store.loadTraveller(id, 'return'));
      if (!traveller) {
        // Home takes this as a lost visit and goes on with its own copy.
        console.error(`[Worlds] Nothing is left here of "${name}"`);
        await this.end(visit, { over: true });
        return;
      }
      const start = content.getStartTile();
      save = layOverGuest(null, traveller, { username: name, room: this.roomFor({ mapId: '', col: start.col, row: start.row }), content, places: placesOf(this.ctx), now: now() });
    }
    const { reason: _reason, ...stay } = visit;
    await records.putGuest({ ...stay, state: 'here' });
    this.unreadableAt.set(id, now());
    this.bringBack(name, save);
  }

  /** The stored character is damaged. The guest may only play on once home says it hasn't got them. */
  private async takeUpAgain(id: string): Promise<void> {
    const { records, links, locks } = this.ctx;
    const { worldId, name } = records.guestById(id)!;
    const answer = await links.call(worldId, { method: 'GET', path: `/visits/${id}` }, HOME_VISIT);
    if (!answer || answer.state === 'leaving') return;
    await locks.run(name, async () => {
      const visit = records.guestById(id);
      if (visit?.state !== 'returning' || this.ctx.paused) return;
      if (answer.state === 'away') await this.stayAfterAll(visit, 'damaged');
      else await this.end(visit, { over: true });
    });
  }

  /** Call only once the record allows it. A game that can't take them in leaves the save for their next sign-in. */
  private bringBack(name: string, save: PlayerSaveData): void {
    try {
      this.ctx.game.bringIn(save);
      this.ctx.game.sendStateToPlayer(name);
    } catch (err) {
      console.error(`[Worlds] "${name}" could not be brought back into the game:`, err);
    }
  }

  private visitOf(world: WorldLink, id: string): Readonly<GuestVisit> | undefined {
    const visit = this.ctx.records.guestById(id);
    return visit?.worldId === world.id ? visit : undefined;
  }

  private async keepsTraveller(id: string): Promise<boolean> {
    return await this.ctx.store.loadTraveller(id, 'return') !== undefined;
  }

  private inBackground(work: Promise<unknown>): void {
    work.catch((err: unknown) => console.error('[Worlds] A guest could not be sent home:', err));
  }
}

export function departureBody(departure: Omit<Departure, 'gameVersion' | 'schemaVersion' | 'fields'> & { traveller: Traveller }): Departure {
  return { ...departure, gameVersion: GAME_VERSION, schemaVersion: MCP_SCHEMA_VERSION, fields: [...KNOWN_FIELDS] };
}

/** Not a name: those are shorter. */
function visitKey(id: string): string {
  return `visit:${id}`;
}

function wordsForGuest(why: StayReason, homeName: string): string {
  switch (why) {
    case 'paused': return SHUTTING_DOWN;
    case 'under_way': return UNDER_WAY;
    case 'silent': return `${homeName} isn't answering. You can keep playing here.`;
    case 'updating': return `${homeName} is being updated. You can keep playing here.`;
    case 'in_dungeon': return IN_DUNGEON;
    case 'failed': return NOT_NOW;
  }
}

export function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}
