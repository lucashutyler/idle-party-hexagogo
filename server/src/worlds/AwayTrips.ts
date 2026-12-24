import { randomUUID } from 'crypto';
import type { AwayStatus, WorldRow } from '@idle-party-rpg/shared';
import { z } from 'zod';
import type { TakeOutRefusal } from '../game/PlayerManager.js';
import type { PlayerSaveData } from '../game/GameStateStore.js';
import { MCP_SCHEMA_VERSION } from '../mcp/schemaVersion.js';
import { differingSections } from './contentHashes.js';
import { byteLength, departureBody } from './GuestStays.js';
import type { ReturnReason } from './GuestStays.js';
import { KNOWN_FIELDS, layOverHome, mailOf, packDeparture, readTraveller } from './traveller.js';
import { IN_DUNGEON, MINUTE_MS, NOT_NOW, SHUTTING_DOWN, UNDER_WAY, placesOf } from './visitContext.js';
import type { VisitContext } from './visitContext.js';
import type { AwayVisit } from './VisitStore.js';
import { runsSameGame } from './WorldLinks.js';
import type { WorldLink, WorldStatus } from './WorldLinks.js';

export const MAX_OUTWARD_BYTES = 512 * 1024;
/** How long a world stays silent before its visitors may come back without it. */
export const GIVE_UP_AFTER_MS = 10 * MINUTE_MS;
const BETWEEN_TRIPS_MS = MINUTE_MS;
const ASK_AFTER_MS = 15 * MINUTE_MS;
const STATUS_IS_FRESH_MS = 10_000;

const ARRIVAL = z.union([
  z.object({ state: z.literal('here'), pass: z.string() }),
  z.object({ refused: z.enum(['differs', 'full', 'not_welcome', 'ended', 'unreadable']) }),
]);
const GUEST = z.object({ state: z.enum(['here', 'returning', 'ended', 'unknown']), inDungeon: z.boolean().optional(), kept: z.boolean().optional() });
const PASS = z.union([z.object({ pass: z.string() }), GUEST]);
const DROPPED = z.object({ state: z.literal('ended') });

const RETURN = z.object({ reason: z.string().optional(), traveller: z.unknown() });
const CHECK_IN = z.object({ traveller: z.unknown() });

type Ending = NonNullable<AwayVisit['ending']>;

/** This world's players in other worlds. See docs/architecture/worlds.md. */
export class AwayTrips {
  /** When each visit was last heard of. In memory: the record only follows check-ins. */
  private readonly heardAt = new Map<string, number>();
  private readonly inDungeon = new Set<string>();

  constructor(private readonly ctx: VisitContext) {}

  // --- Leaving ---

  /** The other worlds as this player may read them. */
  async worldsFor(username: string): Promise<WorldRow[]> {
    const { links, now } = this.ctx;
    return Promise.all(links.all.map(async ({ id, name }): Promise<WorldRow> => {
      const last = links.lastStatus(id);
      const status = last && now() - last.at < STATUS_IS_FRESH_MS ? last.status : await links.askStatus(id);
      const closed = this.closedTo(username, id, status);
      return { id, name, playersOnline: status?.playersOnline ?? null, ...(closed ? { closed } : {}) };
    }));
  }

  /** Takes the player to another world. Returns why not, in words for them, or null. `arrived` gets the address to open there. */
  async leave(username: string, worldId: string, arrived: (url: string) => void = () => {}): Promise<string | null> {
    if (this.ctx.paused) return SHUTTING_DOWN;
    if (this.ctx.locks.isHeld(username)) return UNDER_WAY;
    return this.ctx.locks.run(username, () => this.leaveLocked(username, worldId, arrived));
  }

  private async leaveLocked(username: string, worldId: string, arrived: (url: string) => void): Promise<string | null> {
    const { game, links, records, moving, hashes, now } = this.ctx;
    const link = links.get(worldId);
    if (!link) return 'That world isn\'t linked to this one.';
    const refusal = this.whyNotLeave(username, worldId);
    if (refusal) return refusal;
    const closed = this.closedTo(username, worldId, await links.askStatus(worldId));
    if (closed) return closed;
    const id = randomUUID();
    const saved = await game.readSaveData(username);
    if (saved?.live && byteLength(this.pack(saved.data, id, link)) > MAX_OUTWARD_BYTES) return `Your character carries too much to visit ${link.name}.`;

    const staleRefusal = this.whyNotLeave(username, worldId);
    const gate = game.placeInWorld(username);
    const contentHashes = hashes.current;
    if (staleRefusal || !gate || !contentHashes || this.ctx.paused) return staleRefusal ?? NOT_NOW;
    moving.add(username);
    let out: ReturnType<typeof game.takeOut>;
    try {
      out = game.takeOut(username, { now: now() });
    } catch (err) {
      moving.delete(username);
      console.error(`[Worlds] "${username}" could not be taken out of the game:`, err);
      return NOT_NOW;
    }
    if ('refusal' in out) {
      moving.delete(username);
      return this.words(username, out.refusal);
    }
    const { save } = out;
    game.away.set(save);
    const visit: AwayVisit = { id, name: username, worldId, gate, state: 'leaving', closing: false, startedAt: now(), lastHeardAt: now() };
    try {
      await game.saveLeaver(username);
      await records.putAway(visit);
    } catch (err) {
      console.error(`[Worlds] "${username}" could not leave:`, err);
      this.comeIn(username);
      return NOT_NOW;
    }

    const answer = await links.call(worldId, { method: 'PUT', path: `/visits/${id}`, body: departureBody({ name: username, room: gate, hashes: contentHashes, traveller: this.pack(save, id, link) }) }, ARRIVAL);
    if (answer && 'pass' in answer && await this.isWritten({ ...visit, state: 'away', lastHeardAt: now() })) {
      moving.delete(username);
      this.heardAt.set(id, now());
      const url = passUrl(link, answer.pass);
      arrived(url);
      game.sendAway(username, url);
      return null;
    }
    const ending: Ending = answer && 'refused' in answer ? 'refused' : 'unanswered';
    await this.comeBack(visit, ending).catch((err: unknown) => {
      moving.delete(username);
      console.error(`[Worlds] "${username}" stays out until the end of their trip is written:`, err);
    });
    if (answer && 'refused' in answer) return refusedWords(answer.refused, link.name);
    return `${link.name} didn't answer. You're still here.`;
  }

  private pack(save: PlayerSaveData, visitId: string, link: WorldLink) {
    return packDeparture(save, { visitId, places: placesOf(this.ctx), homeWorldId: this.ctx.links.self.id, hostWorldId: link.id });
  }

  private async isWritten(visit: AwayVisit): Promise<boolean> {
    try {
      await this.ctx.records.putAway(visit);
      return true;
    } catch (err) {
      console.error(`[Worlds] The arrival of "${visit.name}" could not be written:`, err);
      return false;
    }
  }

  private whyNotLeave(username: string, worldId: string): string | null {
    const { game, records, isSuspended, now } = this.ctx;
    if (records.openAway(username)) return UNDER_WAY;
    if (isSuspended(username)) return NOT_NOW;
    if (records.isClosing(username, worldId)) return STILL_CLOSING;
    const refusal = game.whyNotTakeOut(username);
    if (refusal) return this.words(username, refusal);
    if (!game.isAtWorldGate(username)) return 'You can only visit another world from a world gate.';
    const lastTrip = Math.max(0, ...records.away.filter(visit => visit.name === username).map(visit => visit.endedAt ?? visit.startedAt));
    return now() - lastTrip < BETWEEN_TRIPS_MS ? 'You\'ve just travelled. Try again in a minute.' : null;
  }

  private words(username: string, refusal: TakeOutRefusal): string {
    switch (refusal) {
      case 'in_dungeon': return IN_DUNGEON;
      case 'has_commission': return `Finish or return the order for ${this.ctx.game.commissionOwnerOf(username) ?? 'the other player'} first.`;
      case 'no_character': return 'Select a class first';
      default: return NOT_NOW;
    }
  }

  private closedTo(username: string, worldId: string, status: WorldStatus | null): string | undefined {
    const { records, hashes } = this.ctx;
    if (records.openAway(username)) return UNDER_WAY;
    if (records.isClosing(username, worldId)) return STILL_CLOSING;
    if (!status) return 'Not answering';
    const own = hashes.current;
    const matches = own && status.hashes && runsSameGame(status, { schemaVersion: MCP_SCHEMA_VERSION, fields: [...KNOWN_FIELDS] }) && differingSections(own, status.hashes).length === 0;
    if (!matches) return CLOSED_DIFFERS;
    return status.full ? 'Full' : undefined;
  }

  // --- While away ---

  status(username: string): AwayStatus | null {
    const { records, links, now } = this.ctx;
    const visit = records.openAway(username);
    if (!visit) return null;
    const silentSince = links.silentSince(visit.worldId);
    return {
      worldName: links.nameOf(visit.worldId),
      state: visit.state === 'away' ? 'away' : 'returning',
      canAbandon: visit.state === 'away' && silentSince !== undefined && now() - silentSince >= GIVE_UP_AFTER_MS,
      copyFrom: visit.checkpointAt ?? visit.startedAt,
      ...(visit.checkpointAt === undefined ? { isAsLeft: true } : {}),
      ...(silentSince !== undefined ? { silentSince } : {}),
      ...(this.inDungeon.has(visit.id) ? { inDungeon: true } : {}),
    };
  }

  /** A new address for the player's browser in the other world. */
  async continueVisit(username: string): Promise<{ url: string } | { refusal: string }> {
    const { records, links } = this.ctx;
    const visit = records.openAway(username);
    const link = visit && links.get(visit.worldId);
    if (visit?.state !== 'away') return { refusal: ON_THE_WAY };
    const answer = await links.call(visit.worldId, { method: 'POST', path: `/visits/${visit.id}/pass` }, PASS);
    if (!answer || !link) return { refusal: `${links.nameOf(visit.worldId)} isn't answering.` };
    return 'pass' in answer ? { url: passUrl(link, answer.pass) } : { refusal: ON_THE_WAY };
  }

  /** Asks the other world to send the player back, which comes as its own call. Returns why not, or null. */
  async recall(username: string, { force = false, reason = 'recall' }: { force?: boolean; reason?: ReturnReason } = {}): Promise<string | null> {
    const visit = this.ctx.records.openAway(username);
    if (visit?.state !== 'away') return ON_THE_WAY;
    const answer = await this.askBack(visit, force, reason);
    const worldName = this.ctx.links.nameOf(visit.worldId);
    if (!answer) return `${worldName} isn't answering.`;
    return answer.inDungeon && !force ? `${username} is in a dungeon in ${worldName}. Come back when it ends, or leave it there.` : null;
  }

  /** Lets go of a world that hasn't answered for a while. Returns why not, or null. */
  async abandon(username: string, ending: 'abandoned' | 'staff' = 'abandoned'): Promise<string | null> {
    const { locks, records, links, now } = this.ctx;
    if (this.ctx.paused) return SHUTTING_DOWN;
    return locks.run(username, async () => {
      const visit = records.openAway(username);
      if (visit?.state !== 'away') return visit ? 'You are already on your way home.' : null;
      const silentSince = links.silentSince(visit.worldId);
      if (silentSince === undefined || now() - silentSince < GIVE_UP_AFTER_MS) return `${links.nameOf(visit.worldId)} may still answer. Wait a little longer.`;
      await this.giveUp(visit, ending).catch((err: unknown) => console.error(`[Worlds] "${username}" comes back with a later tick:`, err));
      return null;
    });
  }

  /** The player is wanted at home, by a suspension or staff. Asked for until they are back. Returns why not, or null. */
  async callBack(username: string): Promise<string | null> {
    const { locks, records } = this.ctx;
    if (this.ctx.paused) return SHUTTING_DOWN;
    const refusal = await locks.run(username, async () => {
      if (this.ctx.paused) return SHUTTING_DOWN;
      const id = records.openAway(username)?.id;
      await records.change((visits) => {
        const visit = visits.away.find(away => away.id === id);
        if (visit?.state === 'away') visit.callBack = true;
      });
      return null;
    });
    const visit = records.openAway(username);
    if (refusal === null && visit?.state === 'away') await this.fetchBack(visit);
    return refusal;
  }

  // --- Calls from the other world. Null stands for no answer. ---

  look(world: WorldLink, id: string): { state: AwayVisit['state'] | 'unknown' } {
    return { state: this.visitOf(world, id)?.state ?? 'unknown' };
  }

  async checkIn(world: WorldLink, id: string, body: unknown): Promise<{ result: 'ok' | 'over' } | null> {
    const known = this.visitOf(world, id);
    if (!known) return { result: 'over' };
    return this.ctx.locks.run(known.name, async () => {
      const { records, store, now } = this.ctx;
      const visit = records.awayById(id)!;
      if (visit.state === 'leaving') return null;
      if (visit.state !== 'away') return { result: 'over' };
      const traveller = readTraveller(CHECK_IN.safeParse(body).data?.traveller);
      if (traveller?.visitId !== id) return null;
      await store.saveTraveller(id, 'checkpoint', traveller);
      await records.putAway({ ...visit, lastHeardAt: now(), checkpointAt: now() });
      this.heardAt.set(id, now());
      return { result: 'ok' };
    });
  }

  /** Answered as soon as the character is on disk; the rest can't fail for good. */
  async land(world: WorldLink, id: string, body: unknown): Promise<{ result: 'landed' | 'over' | 'unreadable' } | null> {
    const known = this.visitOf(world, id);
    if (!known) return { result: 'over' };
    const result = await this.ctx.locks.run(known.name, async () => {
      const { records, store, now } = this.ctx;
      const visit = records.awayById(id)!;
      if (visit.state === 'leaving') return null;
      if (visit.state !== 'away') return visit.ending === 'returned' ? 'landed' : 'over';
      const parsed = RETURN.safeParse(body).data;
      const traveller = readTraveller(parsed?.traveller);
      if (traveller?.visitId !== id) return 'unreadable';
      await store.saveTraveller(id, 'return', traveller);
      await records.putAway({ ...visit, state: 'landing', payload: 'return', ending: 'returned', reason: parsed?.reason, lastHeardAt: now() });
      return 'landed';
    });
    if (result === 'landed' && this.ctx.records.awayById(id)?.state === 'landing') this.inBackground(this.finish(id));
    return result && { result };
  }

  // --- Upkeep ---

  async tick(): Promise<void> {
    await Promise.all(this.ctx.records.away.map(visit => this.tend(visit).catch((err: unknown) => {
      console.error(`[Worlds] The trip of "${visit.name}" could not be tended to:`, err);
    })));
  }

  /** Does what a crash or a silent world left open, with the steps a live trip takes. */
  private async tend(visit: Readonly<AwayVisit>): Promise<void> {
    const { locks, now } = this.ctx;
    if (visit.closing) await this.dropAbroad(visit);
    if (visit.state === 'home' || this.ctx.paused || locks.isHeld(visit.name)) return;
    if (visit.state === 'away') {
      if (visit.callBack || this.ctx.isSuspended(visit.name)) await this.fetchBack(visit);
      else if (now() - (this.heardAt.get(visit.id) ?? visit.lastHeardAt) >= ASK_AFTER_MS) await this.ask(visit);
      return;
    }
    await this.finish(visit.id);
  }

  /** Finishes a trip whose outcome is decided. */
  async finish(id: string): Promise<void> {
    const name = this.ctx.records.awayById(id)?.name;
    if (!name) return;
    await this.ctx.locks.run(name, async () => {
      if (this.ctx.paused) return;
      const visit = this.ctx.records.awayById(id);
      if (visit?.state === 'leaving') await this.comeBack(visit, 'unanswered');
      else if (visit?.state === 'landing') await this.finishLanding(visit);
    });
  }

  private async dropAbroad({ id, worldId }: Readonly<AwayVisit>): Promise<void> {
    const { links, records } = this.ctx;
    const answer = await links.call(worldId, { method: 'DELETE', path: `/visits/${id}` }, DROPPED);
    if (!answer) return;
    await records.change((visits) => {
      const visit = visits.away.find(away => away.id === id);
      if (visit) visit.closing = false;
    });
  }

  private async fetchBack(visit: Readonly<AwayVisit>): Promise<void> {
    const { isSuspended, links, now } = this.ctx;
    const suspended = isSuspended(visit.name);
    if (await this.askBack(visit, suspended, suspended ? 'suspended' : 'called_back')) return;
    const silentSince = links.silentSince(visit.worldId);
    if (suspended && silentSince !== undefined && now() - silentSince >= GIVE_UP_AFTER_MS) await this.abandon(visit.name);
  }

  private async askBack({ id, name, worldId }: Readonly<AwayVisit>, force: boolean, reason: ReturnReason): Promise<z.infer<typeof GUEST> | null> {
    const answer = await this.ctx.links.call(worldId, { method: 'POST', path: `/visits/${id}/recall`, body: { force, reason } }, GUEST);
    await this.heard(id, name, answer);
    return answer;
  }

  private async ask({ id, name, worldId }: Readonly<AwayVisit>): Promise<void> {
    const answer = await this.ctx.links.call(worldId, { method: 'GET', path: `/visits/${id}` }, GUEST);
    if (answer?.state === 'ended' && answer.kept) await this.askBack({ id, name, worldId } as AwayVisit, false, 'recall');
    else await this.heard(id, name, answer);
  }

  private async heard(id: string, name: string, answer: z.infer<typeof GUEST> | null): Promise<void> {
    if (!answer) return;
    this.heardAt.set(id, this.ctx.now());
    if (answer.inDungeon) this.inDungeon.add(id);
    else this.inDungeon.delete(id);
    const isLost = answer.state === 'unknown' || (answer.state === 'ended' && !answer.kept);
    if (!isLost) return;
    await this.ctx.locks.run(name, async () => {
      const visit = this.ctx.records.awayById(id);
      if (visit?.state === 'away' && !this.ctx.paused) await this.giveUp(visit, 'lost');
    });
  }

  /** For a master reset. Rejects, leaving the rest away, as soon as one can't be written. */
  async endAllForReset(): Promise<void> {
    const { records, locks } = this.ctx;
    for (const { id, name } of records.away.filter(away => away.state !== 'home')) {
      await locks.run(name, async () => {
        const visit = records.awayById(id);
        if (visit?.state === 'landing') await this.finishLanding(visit);
        const left = records.awayById(id);
        if (left?.state === 'leaving') await this.comeBack(left, 'reset');
        // With the latest copy, or a reset that fails later would still cost them what they did abroad.
        else if (left?.state === 'away') await this.giveUp(left, 'reset');
      });
    }
  }

  // --- Steps, each under the player's lock ---

  /** Ends a visit whose guest no longer counts: with home's latest copy, or as the player left. */
  private async giveUp(visit: Readonly<AwayVisit>, ending: Ending): Promise<void> {
    const { store, records } = this.ctx;
    const copy = readTraveller(await store.loadTraveller(visit.id, 'checkpoint'));
    if (copy?.visitId !== visit.id) {
      await this.comeBack(visit, ending);
      return;
    }
    const landing: AwayVisit = { ...visit, state: 'landing', payload: 'checkpoint', ending, closing: true };
    await records.putAway(landing);
    await this.finishLanding(landing);
  }

  private async finishLanding(visit: Readonly<AwayVisit>): Promise<void> {
    const { game, records, store, content, now } = this.ctx;
    const { id, name, payload } = visit;
    const frozen = await this.frozenSave(name);
    if (frozen.lastVisitId === id) {
      game.layAside(frozen);
    } else {
      const traveller = payload ? readTraveller(await store.loadTraveller(id, payload)) : null;
      if (!traveller && payload === 'return') {
        console.error(`[Worlds] What "${name}" brought home is damaged; asking for it again`);
        await records.putAway({ ...visit, state: 'away', payload: undefined, ending: undefined, lastHeardAt: 0 });
        this.heardAt.delete(id);
        return;
      }
      const places = placesOf(this.ctx);
      const landed = traveller ? layOverHome(frozen, traveller, { content, places, now: now() }) : { ...frozen, lastVisitId: id };
      if (traveller) game.mailboxes.mergeEntries(name, mailOf(traveller, places));
      game.away.set(landed);
      game.layAside(landed);
    }
    await game.saveLeaver(name);
    await records.putAway({ ...visit, state: 'home', endedAt: now() });
    this.arrivedHome(visit);
    for (const kind of ['return', 'checkpoint'] as const) {
      await store.deleteTraveller(id, kind).catch((err: unknown) => console.error(`[Worlds] A sent character of "${name}" could not be deleted:`, err));
    }
  }

  /** Back exactly as they left. */
  async comeBack(visit: Readonly<AwayVisit>, ending: Ending): Promise<void> {
    const { records, now } = this.ctx;
    const ended: AwayVisit = { ...visit, state: 'home', ending, closing: true, endedAt: now() };
    await records.putAway(ended);
    this.arrivedHome(ended);
  }

  private async frozenSave(name: string): Promise<PlayerSaveData> {
    const { game } = this.ctx;
    game.away.refresh(name);
    const save = game.away.get(name) ?? (await game.readSaveData(name))?.data;
    if (!save) throw new Error(`There is no save of "${name}"`);
    game.away.set(save);
    return save;
  }

  private arrivedHome(visit: Readonly<AwayVisit>): void {
    const { id, name } = visit;
    this.heardAt.delete(id);
    this.inDungeon.delete(id);
    this.comeIn(name);
    const news = this.newsOf(visit);
    if (news && !this.ctx.isSuspended(name)) this.ctx.game.notify.notify(name, 'visit_ended', { title: 'Your visit is over', body: news });
  }

  /** Call only once the records allow it. A suspended player stays out, and so does one the game can't take in: both sign in from their file. */
  private comeIn(name: string): void {
    const { game, moving, isSuspended } = this.ctx;
    moving.delete(name);
    const save = game.away.release(name);
    if (!save) return;
    if (isSuspended(name)) {
      game.keepOut(save);
      return;
    }
    try {
      game.bringIn(save);
      game.sendStateToPlayer(name);
    } catch (err) {
      console.error(`[Worlds] "${name}" could not be brought back into the game:`, err);
    }
  }

  private newsOf({ worldId, ending, reason, startedAt, checkpointAt, payload }: Readonly<AwayVisit>): string | null {
    const { links } = this.ctx;
    const abroad = links.nameOf(worldId);
    const why = ending === 'lost' ? `${abroad} lost touch, so you came back as you were at ${clock(payload === 'checkpoint' ? checkpointAt ?? startedAt : startedAt)}.`
      : ending === 'reset' || ending === 'staff' ? `${links.self.name}'s staff ended your visit.`
      : ending === 'returned' ? RETURN_NEWS[reason ?? '']?.(abroad, links.self.name) : undefined;
    return why === undefined ? null : `Your visit to ${abroad} is over. You're back in ${links.self.name}. ${why}`;
  }

  private visitOf(world: WorldLink, id: string): Readonly<AwayVisit> | undefined {
    const visit = this.ctx.records.awayById(id);
    return visit?.worldId === world.id ? visit : undefined;
  }

  private inBackground(work: Promise<unknown>): void {
    work.catch((err: unknown) => console.error('[Worlds] A landing is tried again with the next tick:', err));
  }
}

export const CLOSED_DIFFERS = 'Closed for now: the two worlds don\'t match yet';
const STILL_CLOSING = 'Still closing your last visit. Try again in a minute.';
const ON_THE_WAY = 'You are already on your way home.';

/** By the reason the other world gave. Without an entry the player asked for it. */
const RETURN_NEWS: Readonly<Record<string, ((abroad: string, home: string) => string) | undefined>> = {
  idle: () => 'You hadn\'t played there for 7 days.',
  differs: () => 'The two worlds no longer matched.',
  staff: abroad => `${abroad}'s staff ended your visit.`,
  reset: abroad => `${abroad}'s staff ended your visit.`,
  called_back: (_abroad, home) => `${home}'s staff ended your visit.`,
};

function refusedWords(refusal: string, worldName: string): string {
  if (refusal === 'full') return `${worldName} is full. You're still here.`;
  if (refusal === 'differs') return `${CLOSED_DIFFERS}. You're still here.`;
  return `${worldName} didn't let you in. You're still here.`;
}

function passUrl(link: WorldLink, pass: string): string {
  return `${link.url}/visit#${pass}`;
}

function clock(at: number): string {
  return `${new Date(at).toISOString().slice(11, 16)} UTC`;
}
