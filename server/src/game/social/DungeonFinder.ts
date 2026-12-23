import { randomUUID } from 'crypto';
import { MAX_FINDER_DUNGEONS } from '@idle-party-rpg/shared';
import type { DungeonDefinition, DungeonFinderState } from '@idle-party-rpg/shared';
import { renameInList, renameInSet, renameMapKey } from '../UsernameKeyed.js';
import { FULL_GROUP_WAIT_MS, groupAround, groupProblem, partyProblem } from './finderMatch.js';
import type { FinderCandidate, FinderMatch, FinderPlayer, SearchBudget } from './finderMatch.js';

export const OFFER_MS = 45_000;
export const GATHER_MS = 30 * 60_000;
export const READY_MS = 60_000;
/** How long someone in a waiting party may be offline before it stops looking. */
export const QUEUE_OFFLINE_MS = 60_000;
export const DECLINE_WAIT_MS = 2 * 60_000;
export const REPEAT_DECLINE_WAIT_MS = 10 * 60_000;
const DECLINES_BEFORE_LONGER_WAIT = 3;
const DECLINE_MEMORY_MS = 60 * 60_000;
/** Levels, classes and the ways in can change while people wait, so the line is gone through again now and then. */
export const RECHECK_MS = 30_000;
/** Each one means finding a way across the map for everyone in the party. */
const RECHECKS_PER_TICK = 5;
const STEPS_PER_TICK = 2_000;
const STEPS_PER_MATCH = 400;
const MINUTE_MS = 60_000;

export const NOT_IN_FINDER = 'You aren\'t looking for a dungeon group.';
export const OFFER_OVER = 'That group is no longer waiting for an answer.';
export const NOT_ASKED_READY = 'Your group isn\'t getting ready right now.';

const PARTY_CHANGED = 'Your party changed, so it stopped looking for a dungeon group.';
const PARTY_WENT_IN = 'Your party went into a dungeon, so it stopped looking for a group.';
const GROUP_WENT_ELSEWHERE = 'Your party went into another dungeon, so your dungeon group is over.';

export interface FinderParty {
  id: string;
  members: readonly string[];
}

export interface FinderGathering {
  dungeon: DungeonDefinition;
  hostPartyId: string;
  guests: readonly string[];
  roomId: string;
}

/** What the finder asks of the game, and what it has the game do. */
export interface FinderWorld {
  dungeon(dungeonId: string): DungeonDefinition | undefined;
  partyOf(username: string): FinderParty | null;
  /** Empty when the party is gone. */
  membersOf(partyId: string): readonly string[];
  player(username: string): FinderPlayer | null;
  isOnline(username: string): boolean;
  /** Online with the game on screen. */
  isPresent(username: string): boolean;
  isBlocked(a: string, b: string): boolean;
  canLead(username: string): boolean;
  isInDungeon(partyId: string): boolean;
  isAtEntrance(partyId: string, dungeonId: string): boolean;
  isAtRoom(username: string, roomId: string): boolean;
  hasFoundEntrance(username: string, dungeonId: string): boolean;
  /** Entrances the player has found and can walk to, or why there is none or they may not go in. */
  entrancesFor(username: string, dungeonId: string): readonly string[] | string;
  hasInvite(username: string, partyId: string): boolean;
  /** Sends the host party off and brings the guests to it. */
  gather(gathering: FinderGathering): void;
  withdrawInvite(username: string, partyId: string): void;
  leaveParty(username: string): void;
  entryProblem(partyId: string, dungeonId: string): string | null;
  enter(partyId: string, dungeonId: string): string | null;
  tell(username: string, line: string): void;
  notify(username: string, eventKey: 'dungeon_group_found' | 'dungeon_group_ready', body: string, groupId: string, expiresAt: number): void;
  clearNotices(username: string, groupId: string): void;
  changed(username: string): void;
}

interface Entry {
  id: string;
  partyId: string;
  players: string[];
  /** By dungeon wanted: the entrances everyone in it can use. */
  rooms: Map<string, readonly string[]>;
  minSize?: number;
  since: number;
  /** When `rooms` was last worked out. */
  checkedAt: number;
  offlineSince?: number;
  offerId?: string;
}

interface Offer {
  id: string;
  dungeonId: string;
  roomId: string;
  entries: Entry[];
  accepted: Set<string>;
  expiresAt: number;
}

interface Group {
  id: string;
  dungeonId: string;
  roomId: string;
  partyId: string;
  /** Everyone the finder brought together, by who they already played with. */
  origins: Map<string, string>;
  /** Who was in the party when it was last looked at. */
  present: readonly string[];
  /** Absent once the group is an ordinary party: only the need to press Ready is left. */
  gatherUntil?: number;
  check?: { until: number; ready: Set<string> };
  /** Asked since they last all reached the entrance. */
  asked: boolean;
  missed: string[];
  /** Why the dungeon won't take the group, though everyone is there. */
  problem?: string;
}

/** Someone to start a search from. */
interface Anchor {
  entryId: string;
  dungeonId: string;
}

type Line = string | ((username: string) => string);

function minutes(ms: number): string {
  const count = Math.max(1, Math.ceil(ms / 60_000));
  return count === 1 ? '1 minute' : `${count} minutes`;
}

function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every(name => b.includes(name));
}

/** Brings strangers together for a dungeon. In memory only. See docs/architecture/social.md → Dungeon finder. */
export class DungeonFinder {
  /** Longest wait first. */
  private entries: Entry[] = [];
  private offers = new Map<string, Offer>();
  private groups: Group[] = [];
  private declines = new Map<string, number[]>();
  private shown = new Map<string, string>();
  /** The last thing each player was told, until a state with it has gone out to them. */
  private notes = new Map<string, { text: string; at: number }>();
  /** Still to be searched from. What a tick has no time for waits for the next. */
  private anchors: Anchor[] = [];
  private isStale = false;
  private matchedAt = 0;

  constructor(private readonly world: FinderWorld, private readonly now: () => number = Date.now) {}

  rename(oldUsername: string, newUsername: string): void {
    for (const entry of this.entries) renameInList(entry.players, oldUsername, newUsername);
    for (const offer of this.offers.values()) renameInSet(offer.accepted, oldUsername, newUsername);
    for (const group of this.groups) {
      renameMapKey(group.origins, oldUsername, newUsername);
      if (group.check) renameInSet(group.check.ready, oldUsername, newUsername);
      renameInList(group.missed, oldUsername, newUsername);
      group.present = group.present.map(name => (name === oldUsername ? newUsername : name));
    }
    renameMapKey(this.declines, oldUsername, newUsername);
    renameMapKey(this.notes, oldUsername, newUsername);
    this.shown.clear();
  }

  clear(): void {
    this.entries = [];
    this.offers.clear();
    this.groups = [];
    this.anchors = [];
    this.notes.clear();
    this.pushChanges();
  }

  /** Returns why the party can't look for a group, or null. */
  join(username: string, dungeonIds: readonly string[], minSize?: number): string | null {
    const party = this.world.partyOf(username);
    const wanted = [...new Set(dungeonIds)];
    if (!party) return 'You have no party.';
    if (!this.world.canLead(username)) return 'Only owners and leaders can look for a dungeon group.';
    if (wanted.length === 0) return 'Pick a dungeon first.';
    if (wanted.length > MAX_FINDER_DUNGEONS) return `You can look for up to ${MAX_FINDER_DUNGEONS} dungeons at a time.`;
    if (this.world.isInDungeon(party.id)) return 'You can\'t look for a group inside a dungeon.';
    if (this.liveGroupOf(party.id) || party.members.some(name => this.groupShownTo(name))) return 'You already have a dungeon group.';
    const previous = this.entryOf(username);
    if (previous?.offerId) return 'Answer the group you were offered first.';

    for (const name of party.members) {
      if (!this.world.isOnline(name)) return `${name} is offline. Everyone has to be here to look for a group.`;
      const wait = this.declineWait(name);
      if (wait > 0) return `${name === username ? 'You' : name} turned down or left a group just now. Try again in ${minutes(wait)}.`;
    }
    const rooms = new Map<string, readonly string[]>();
    for (const dungeonId of wanted) {
      const usable = this.usableEntrances([username, ...party.members.filter(name => name !== username)], dungeonId);
      if (typeof usable === 'string') return usable;
      rooms.set(dungeonId, usable);
    }

    this.entries = this.entries.filter(entry => entry !== previous);
    this.entries.push({ id: randomUUID(), partyId: party.id, players: [...party.members], rooms, minSize, since: previous?.since ?? this.now(), checkedAt: this.now() });
    this.entries.sort((a, b) => a.since - b.since);
    this.isStale = true;
    for (const name of party.members) this.notes.delete(name);
    this.pushChanges(party.members);
    return null;
  }

  /** Stop looking, turn down an offer or leave a group: whichever the player is in. Returns why not, or null. */
  leave(username: string): string | null {
    const entry = this.entryOf(username);
    const group = this.groups.find(g => g.gatherUntil !== undefined && g.origins.has(username));
    if (group) this.leaveGroup(username, group);
    else if (entry?.offerId) this.turnDown(this.offers.get(entry.offerId)!, username);
    else if (entry) this.drop(entry, name => (name === username ? 'You stopped looking for a dungeon group.' : `${username} stopped your party's search for a dungeon group.`));
    else return NOT_IN_FINDER;
    this.pushChanges();
    return null;
  }

  answer(username: string, groupId: string, accept: boolean): string | null {
    const offer = this.offers.get(groupId);
    if (!offer || !this.playersIn(offer).includes(username)) return OFFER_OVER;
    if (accept) {
      offer.accepted.add(username);
      if (offer.accepted.size === this.playersIn(offer).length) this.form(offer);
    } else {
      this.turnDown(offer, username);
    }
    this.pushChanges();
    return null;
  }

  setReady(username: string, groupId: string, ready: boolean): string | null {
    const group = this.groups.find(g => g.id === groupId);
    if (!group || !this.world.membersOf(group.partyId).includes(username)) return NOT_ASKED_READY;
    if (!group.check) {
      if (!ready || !this.world.canLead(username)) return NOT_ASKED_READY;
      const refused = this.askReady(group);
      if (refused) return refused;
    }
    if (ready) group.check?.ready.add(username);
    else group.check?.ready.delete(username);
    this.checkGroup(group, this.now());
    this.pushChanges();
    return null;
  }

  /** `by` took `target` out of the party, or took back the invite they were on their way to answer. */
  noteRemoved(by: string, target: string, partyId: string): void {
    const entry = this.entries.find(e => e.partyId === partyId && e.offerId && e.players.includes(target));
    if (entry) this.drop(entry, PARTY_CHANGED, [by]);
    const group = this.liveGroupOf(partyId);
    if (group?.origins.has(target)) {
      if (!group.missed.includes(target)) this.noteDeclined([by]);
      this.endGathering(group, `${target} is no longer in the dungeon group.`);
    }
    this.pushChanges();
  }

  /** `by` took the party into a dungeon without the finder. */
  noteEntered(by: string, partyId: string): void {
    const entry = this.entries.find(e => e.partyId === partyId && e.offerId);
    if (entry) this.drop(entry, PARTY_WENT_IN, [by]);
    const group = this.liveGroupOf(partyId);
    if (group) {
      this.noteDeclined([by]);
      this.endGathering(group, GROUP_WENT_ELSEWHERE);
    }
    this.pushChanges();
  }

  /** Ends a group that can't be brought together, without blame. */
  callOff(partyId: string, line: string): void {
    const group = this.liveGroupOf(partyId);
    if (group) this.endGathering(group, line);
  }

  /** For a party that wants to go in: undefined when the finder has no say, null once everyone is being asked, else why not. */
  enterInstead(partyId: string, dungeonId: string): string | null | undefined {
    const group = [...this.groups].reverse().find(g => g.partyId === partyId && g.dungeonId === dungeonId && this.needsReady(g));
    if (!group) return undefined;
    const refused = group.check ? null : this.askReady(group);
    this.pushChanges();
    return refused;
  }

  /** The room `username` heads for to join a party the finder put them with. */
  meetingRoom(username: string, partyId: string): string | undefined {
    const group = this.liveGroupOf(partyId);
    return group?.origins.has(username) ? group.roomId : undefined;
  }

  /** Seats kept for players on their way to the party, other than `username`. */
  seatsHeld(partyId: string, username?: string): number {
    const group = this.liveGroupOf(partyId);
    return group ? this.missingFrom(group).filter(name => name !== username).length : 0;
  }

  /** Has a group to answer or to meet. Waiting in line is no commitment. */
  isCommitted(username: string): boolean {
    return !!this.entryOf(username)?.offerId || this.groups.some(group => group.gatherUntil !== undefined && group.origins.has(username));
  }

  stateOf(username: string, waiting?: ReadonlyMap<string, Entry>): DungeonFinderState | undefined {
    const group = this.groupShownTo(username);
    if (group) return this.groupState(group);
    const entry = waiting ? waiting.get(username) : this.entryOf(username);
    if (!entry) return undefined;
    const offer = entry.offerId ? this.offers.get(entry.offerId) : undefined;
    if (!offer) return { step: 'queued', dungeonIds: [...entry.rooms.keys()], ...(entry.minSize ? { minSize: entry.minSize } : {}), since: entry.since };
    return {
      step: 'offer',
      groupId: offer.id,
      dungeonId: offer.dungeonId,
      expiresAt: offer.expiresAt,
      seats: this.playersIn(offer).flatMap(name => this.world.player(name) ?? []).map(({ className, level }) => ({ className, level })),
      accepted: offer.accepted.size,
      ...(offer.accepted.has(username) ? { answered: true as const } : {}),
    };
  }

  /**
   * What the player is sent. Kept out of `stateOf`, which decides whether anything changed. The long waits go by whole
   * minutes: a social state that differs from the last push is sent in full.
   */
  viewFor(username: string): DungeonFinderState | undefined {
    const state = this.stateOf(username);
    if (!state) return undefined;
    if (state.step === 'queued') return { ...state, waitedMs: Math.floor((this.now() - state.since) / MINUTE_MS) * MINUTE_MS };
    const leftMs = Math.max(0, state.expiresAt - this.now());
    return { ...state, leftMs: state.step === 'gathering' ? Math.ceil(leftMs / MINUTE_MS) * MINUTE_MS : leftMs };
  }

  /** Why a search or group just ended or changed, for the player to be told once. */
  noteFor(username: string): string | undefined {
    return this.notes.get(username)?.text;
  }

  tick(): void {
    const now = this.now();
    for (const entry of [...this.entries]) this.checkEntry(entry, now);
    for (const offer of [...this.offers.values()]) if (now >= offer.expiresAt) this.expire(offer);
    this.recheckEntrances(now);
    this.matchSome(now);
    for (const group of [...this.groups]) this.checkGroup(group, now);
    for (const [name, times] of this.declines) if (times.every(at => now - at >= DECLINE_MEMORY_MS)) this.declines.delete(name);
    for (const [name, { at }] of this.notes) if (now - at >= DECLINE_MEMORY_MS) this.notes.delete(name);
    this.pushChanges();
  }

  // --- Waiting ---

  private entryOf(username: string): Entry | undefined {
    return this.entries.find(entry => entry.players.includes(username));
  }

  private checkEntry(entry: Entry, now: number): void {
    if (!this.entries.includes(entry)) return;
    const isSameParty = entry.players.every(name => this.world.partyOf(name)?.id === entry.partyId) && sameNames(this.world.membersOf(entry.partyId), entry.players);
    if (!isSameParty) return this.drop(entry, PARTY_CHANGED, entry.players.filter(name => this.world.partyOf(name)?.id !== entry.partyId));
    if (this.world.isInDungeon(entry.partyId)) return this.drop(entry, PARTY_WENT_IN);

    const away = entry.players.find(name => !this.world.isOnline(name));
    if (away) {
      entry.offlineSince ??= now;
    } else if (entry.offlineSince !== undefined) {
      entry.offlineSince = undefined;
      this.isStale = true;
    }
    if (entry.offlineSince !== undefined && now - entry.offlineSince >= QUEUE_OFFLINE_MS) {
      return this.drop(entry, name => (name === away ? 'You left the game for a minute, so you stopped looking for a dungeon group.' : `${away} went offline, so your party stopped looking for a dungeon group.`));
    }

    if (entry.offerId) return;
    for (const dungeonId of [...entry.rooms.keys()]) if (!this.world.dungeon(dungeonId)) entry.rooms.delete(dungeonId);
    if (entry.rooms.size === 0) this.drop(entry, 'The dungeon you wanted is gone, so you stopped looking for a group.');
  }

  /** During an offer, whoever caused it (`leavers`) turned the group down. */
  private drop(entry: Entry, line: Line, leavers: readonly string[] = []): void {
    const offer = entry.offerId ? this.offers.get(entry.offerId) : undefined;
    if (offer) {
      this.noteDeclined(leavers);
      this.endOffer(offer, [entry], 'Someone left the group before it set off. You keep your place in line.');
    }
    this.entries = this.entries.filter(e => e !== entry);
    this.isStale = true;
    this.tellAll(entry.players, line);
  }

  /** For the first of `members`, who asks: nothing here may tell them of a dungeon they haven't found. */
  private usableEntrances(members: readonly string[], dungeonId: string): readonly string[] | string {
    const lost = members.find(name => !this.world.hasFoundEntrance(name, dungeonId));
    if (lost) return `${lost} hasn't found the entrance to that dungeon yet.`;
    let shared: readonly string[] | undefined;
    for (const name of members) {
      const own = this.world.entrancesFor(name, dungeonId);
      if (typeof own === 'string') return own;
      shared = shared ? shared.filter(room => own.includes(room)) : own;
    }
    const dungeon = this.world.dungeon(dungeonId);
    if (!dungeon) return 'That dungeon isn\'t there any more.';
    const players = members.flatMap(name => this.world.player(name) ?? []);
    if (players.length < members.length) return 'Everyone in your party needs a class first.';
    const problem = partyProblem(dungeon, players);
    if (problem) return problem;
    return shared?.length ? shared : `There is no entrance to ${dungeon.name} your whole party can get to.`;
  }

  private declineWait(username: string): number {
    const times = this.declines.get(username) ?? [];
    if (times.length === 0) return 0;
    const last = times[times.length - 1];
    const recent = times.filter(at => last - at < DECLINE_MEMORY_MS).length;
    return last + (recent >= DECLINES_BEFORE_LONGER_WAIT ? REPEAT_DECLINE_WAIT_MS : DECLINE_WAIT_MS) - this.now();
  }

  private noteDeclined(usernames: readonly string[]): void {
    for (const name of usernames) {
      const recent = (this.declines.get(name) ?? []).filter(at => this.now() - at < DECLINE_MEMORY_MS);
      this.declines.set(name, [...recent, this.now()]);
    }
  }

  // --- Matching ---

  private isMatchDue(now: number): boolean {
    if (this.entries.length < 2) return false;
    if (this.isStale || now - this.matchedAt >= RECHECK_MS) return true;
    return this.entries.some(({ since }) => since + FULL_GROUP_WAIT_MS > this.matchedAt && since + FULL_GROUP_WAIT_MS <= now);
  }

  private canBeOffered(entry: Entry): boolean {
    return !entry.offerId && entry.offlineSince === undefined;
  }

  private recheckEntrances(now: number): void {
    const due = this.entries.filter(entry => this.canBeOffered(entry) && now - entry.checkedAt >= RECHECK_MS).sort((a, b) => a.checkedAt - b.checkedAt);
    for (const entry of due.slice(0, RECHECKS_PER_TICK)) {
      entry.checkedAt = now;
      for (const dungeonId of [...entry.rooms.keys()]) this.refreshRooms(entry, dungeonId);
    }
  }

  /** People move, find entrances and level up while they wait. */
  private refreshRooms(entry: Entry, dungeonId: string): void {
    const usable = this.usableEntrances(entry.players, dungeonId);
    if (typeof usable !== 'string') {
      if (!sameNames(entry.rooms.get(dungeonId) ?? [], usable)) this.isStale = true;
      entry.rooms.set(dungeonId, usable);
      return;
    }
    entry.rooms.delete(dungeonId);
    if (entry.rooms.size === 0) this.drop(entry, `You stopped looking for a dungeon group. ${usable}`);
  }

  private matchSome(now: number): void {
    if (this.anchors.length === 0 && this.isMatchDue(now)) {
      this.isStale = false;
      this.matchedAt = now;
      const free = this.entries.filter(entry => this.canBeOffered(entry));
      const wanted = new Set(free.flatMap(entry => [...entry.rooms.keys()]));
      this.anchors = [...wanted].flatMap(dungeonId => free.filter(entry => entry.rooms.has(dungeonId)).map(entry => ({ entryId: entry.id, dungeonId })));
    }
    const budget: SearchBudget = { steps: STEPS_PER_TICK };
    while (budget.steps > 0 && this.anchors.length > 0) {
      const anchor = this.anchors.shift()!;
      const match = this.matchFrom(anchor, now, budget);
      if (!match) continue;
      budget.steps -= STEPS_PER_MATCH;
      if (this.isUpToDate(match.found, match.dungeon.id)) this.offer(match.found, match.dungeon, now);
      else this.anchors.unshift(anchor);
    }
  }

  private matchFrom({ entryId, dungeonId }: Anchor, now: number, budget: SearchBudget): { found: FinderMatch; dungeon: DungeonDefinition } | null {
    const dungeon = this.world.dungeon(dungeonId);
    const waiting = this.entries.filter(entry => this.canBeOffered(entry) && entry.rooms.has(dungeonId));
    const index = waiting.findIndex(entry => entry.id === entryId);
    if (!dungeon || index < 0) return null;
    const [first, ...others] = waiting.slice(index).map((entry): FinderCandidate => ({
      id: entry.id, since: entry.since, minSize: entry.minSize, players: entry.players.flatMap(name => this.world.player(name) ?? []), rooms: entry.rooms.get(dungeonId)!,
    }));
    const found = groupAround(dungeon, first, others, (a, b) => this.world.isBlocked(a, b), now, budget);
    return found && { found, dungeon };
  }

  /** Every false changes an entry, so trying the same one again always ends. */
  private isUpToDate({ candidates, roomId }: FinderMatch, dungeonId: string): boolean {
    const entries = candidates.map(({ id }) => this.entries.find(entry => entry.id === id)!);
    for (const entry of entries) this.refreshRooms(entry, dungeonId);
    return entries.every(entry => entry.rooms.get(dungeonId)?.includes(roomId));
  }

  // --- Offers ---

  private playersIn(offer: Offer): string[] {
    return offer.entries.flatMap(entry => entry.players);
  }

  private offer({ candidates, roomId }: FinderMatch, dungeon: DungeonDefinition, now: number): void {
    const entries = candidates.map(({ id }) => this.entries.find(entry => entry.id === id)!);
    const offer: Offer = { id: randomUUID(), dungeonId: dungeon.id, roomId, entries, accepted: new Set(), expiresAt: now + OFFER_MS };
    this.offers.set(offer.id, offer);
    for (const entry of entries) entry.offerId = offer.id;
    for (const name of this.playersIn(offer)) {
      this.world.notify(name, 'dungeon_group_found', `There is a group for ${dungeon.name}. Say yes within ${OFFER_MS / 1000} seconds.`, offer.id, offer.expiresAt);
    }
  }

  /** Those not in `leaving` go back to their place in line. */
  private endOffer(offer: Offer, leaving: readonly Entry[], line: string): void {
    this.offers.delete(offer.id);
    this.isStale = true;
    for (const name of this.playersIn(offer)) this.world.clearNotices(name, offer.id);
    for (const entry of offer.entries) {
      entry.offerId = undefined;
      if (leaving.includes(entry)) continue;
      for (const name of entry.players) this.tell(name, line);
    }
    this.entries = this.entries.filter(entry => !leaving.includes(entry));
  }

  private turnDown(offer: Offer, username: string): void {
    const entry = offer.entries.find(e => e.players.includes(username))!;
    this.noteDeclined([username]);
    this.endOffer(offer, [entry], 'Someone turned the group down. You keep your place in line.');
    for (const name of entry.players) {
      this.tell(name, name === username ? 'You turned the group down and stopped looking.' : `${username} turned the group down, so your party stopped looking.`);
    }
  }

  private expire(offer: Offer): void {
    const silent = this.playersIn(offer).filter(name => !offer.accepted.has(name));
    const isCutOff = (name: string): boolean => !this.world.isOnline(name);
    const leaving = offer.entries.filter(entry => entry.players.some(name => silent.includes(name)));
    this.noteDeclined(silent.filter(name => !isCutOff(name)));
    this.endOffer(offer, leaving, 'Someone didn\'t answer in time. You keep your place in line.');
    for (const entry of leaving) {
      const who = entry.players.filter(name => silent.includes(name));
      for (const name of entry.players) {
        this.tell(name, who.includes(name) ? 'You didn\'t answer the group in time, so you stopped looking.' : `${who.join(' and ')} didn't answer in time, so your party stopped looking.`);
      }
    }
  }

  private form(offer: Offer): void {
    const now = this.now();
    for (const entry of offer.entries) this.checkEntry(entry, now);
    if (!this.offers.has(offer.id)) return;
    const dungeon = this.world.dungeon(offer.dungeonId);
    const names = this.playersIn(offer);
    const players = names.flatMap(name => this.world.player(name) ?? []);
    const isStillGood = dungeon && players.length === names.length && !groupProblem(dungeon, players)
      && offer.entries.every(entry => this.canMeetAt(entry, offer))
      && !offer.entries.some((a, i) => offer.entries.slice(i + 1).some(b => a.players.some(x => b.players.some(y => this.world.isBlocked(x, y)))));
    if (!isStillGood) return this.endOffer(offer, [], 'That group can\'t go any more. You keep your place in line.');

    const [host] = [...offer.entries].sort((a, b) => b.players.length - a.players.length || a.since - b.since);
    const group: Group = {
      id: offer.id,
      dungeonId: dungeon.id,
      roomId: offer.roomId,
      partyId: host.partyId,
      origins: new Map(offer.entries.flatMap(entry => entry.players.map((name): [string, string] => [name, this.originOf(name, entry.partyId)]))),
      present: [...host.players],
      gatherUntil: now + GATHER_MS,
      asked: false,
      missed: [],
    };
    this.offers.delete(offer.id);
    this.entries = this.entries.filter(entry => !offer.entries.includes(entry));
    this.groups.push(group);
    for (const name of names) this.world.clearNotices(name, offer.id);
    this.world.gather({ dungeon, hostPartyId: host.partyId, guests: names.filter(name => !host.players.includes(name)), roomId: offer.roomId });
  }

  private canMeetAt(entry: Entry, { dungeonId, roomId }: Offer): boolean {
    const usable = this.usableEntrances(entry.players, dungeonId);
    return typeof usable !== 'string' && usable.includes(roomId);
  }

  /** Strangers from an earlier group are still strangers when their party looks for more. */
  private originOf(username: string, partyId: string): string {
    return this.groups.find(g => g.partyId === partyId && g.origins.has(username))?.origins.get(username) ?? partyId;
  }

  // --- Groups ---

  private liveGroupOf(partyId: string): Group | undefined {
    return this.groups.find(group => group.partyId === partyId && group.gatherUntil !== undefined);
  }

  private missingFrom(group: Group): string[] {
    const members = this.world.membersOf(group.partyId);
    return [...group.origins.keys()].filter(name => !members.includes(name));
  }

  private groupShownTo(username: string): Group | undefined {
    return [...this.groups].reverse().find(group => {
      if (group.gatherUntil !== undefined && group.origins.has(username)) return true;
      return (group.gatherUntil !== undefined || !!group.check) && this.world.membersOf(group.partyId).includes(username);
    });
  }

  private groupState(group: Group): DungeonFinderState {
    const names = new Set([...(group.gatherUntil === undefined ? [] : group.origins.keys()), ...this.world.membersOf(group.partyId)]);
    return {
      step: group.check ? 'ready' : 'gathering',
      groupId: group.id,
      dungeonId: group.dungeonId,
      roomId: group.roomId,
      expiresAt: group.check?.until ?? group.gatherUntil ?? 0,
      members: [...names].map(username => ({
        username,
        here: this.world.isAtRoom(username, group.roomId),
        ready: this.isReady(group, username),
        ...(!group.check && group.missed.includes(username) ? { missed: true as const } : {}),
      })),
      ...(!group.check && group.problem ? { problem: group.problem } : {}),
    };
  }

  private isReady(group: Group, username: string): boolean {
    return !!group.check?.ready.has(username) && this.world.isPresent(username);
  }

  /** While gathering, and after that for as long as the finder's players share the party with anyone they didn't come with. */
  private needsReady(group: Group): boolean {
    if (group.gatherUntil !== undefined) return true;
    const members = this.world.membersOf(group.partyId);
    const isGuest = (name: string): boolean => group.origins.has(name) && group.origins.get(name) !== group.partyId;
    return members.some(name => isGuest(name) && members.some(other => group.origins.get(other) !== group.origins.get(name)));
  }

  private askReady(group: Group): string | null {
    const missing = group.gatherUntil === undefined ? [] : this.missingFrom(group);
    if (missing.length > 0) return `Wait for your whole group. Not in your party yet: ${missing.join(', ')}.`;
    if (!this.world.isAtEntrance(group.partyId, group.dungeonId)) return 'You must be at the dungeon entrance.';
    group.problem = this.world.entryProblem(group.partyId, group.dungeonId) ?? undefined;
    if (group.problem) return group.problem;
    group.check = { until: this.now() + READY_MS, ready: new Set() };
    group.asked = true;
    group.missed = [];
    const name = this.world.dungeon(group.dungeonId)?.name ?? 'the dungeon';
    for (const member of this.world.membersOf(group.partyId)) {
      this.world.notify(member, 'dungeon_group_ready', `Press Ready within ${READY_MS / 1000} seconds to go into ${name}.`, group.id, group.check.until);
    }
    return null;
  }

  private checkGroup(group: Group, now: number): void {
    if (!this.groups.includes(group)) return;
    const members = this.world.membersOf(group.partyId);
    const missing = this.missingFrom(group);
    if (group.gatherUntil !== undefined) {
      const quitters = this.quittersOf(group, missing);
      if (quitters.length > 0) {
        this.noteDeclined(quitters.filter(name => !this.isBlockedInGroup(name, group)));
        this.endGathering(group, name => `${quitters.includes(name) ? 'You' : quitters.join(' and ')} left the dungeon group.`);
      }
    }
    if (members.length === 0 || !this.world.dungeon(group.dungeonId)) return this.remove(group, 'Your dungeon group is over.');
    group.present = [...members];

    if (group.gatherUntil !== undefined) {
      if (this.world.isInDungeon(group.partyId)) this.endGathering(group, GROUP_WENT_ELSEWHERE);
      else if (now >= group.gatherUntil && !group.check) this.endGathering(group, 'Time ran out for your dungeon group to meet.');
    }
    const isGathering = group.gatherUntil !== undefined;
    if (!isGathering && !this.needsReady(group)) return this.remove(group);

    const isTogether = (!isGathering || missing.length === 0) && !this.world.isInDungeon(group.partyId) && this.world.isAtEntrance(group.partyId, group.dungeonId);
    if (!isTogether) {
      this.closeCheck(group);
      group.asked = false;
      group.problem = undefined;
      return;
    }
    if (!group.check) {
      if (!isGathering || group.asked) return;
      const before = group.problem;
      const refused = this.askReady(group);
      if (refused && refused !== before) this.tellAll(members, refused);
      return;
    }
    if (members.every(name => this.isReady(group, name))) this.start(group, members);
    else if (now >= group.check.until) {
      group.missed = members.filter(name => !this.isReady(group, name));
      this.closeCheck(group);
      this.tellAll(members, `Not ready in time: ${group.missed.join(', ')}. The party's owner or a leader can ask again.`);
    }
  }

  private start(group: Group, members: readonly string[]): void {
    const others = this.groups;
    this.closeCheck(group);
    // Before going in: that pushes everyone's state.
    this.groups = others.filter(g => g.partyId !== group.partyId || g.dungeonId !== group.dungeonId);
    const refused = this.world.enter(group.partyId, group.dungeonId);
    if (!refused) return;
    this.groups = others;
    group.problem = refused;
    this.tellAll(members, refused);
  }

  /** Who walked out: members who left the party, or else guests who no longer mean to come. An owner's invites go when they leave. */
  private quittersOf(group: Group, missing: readonly string[]): string[] {
    const left = missing.filter(name => group.present.includes(name));
    return left.length > 0 ? left : missing.filter(name => !this.world.hasInvite(name, group.partyId));
  }

  /** A block ends a trip for either side, and nobody may be told of it. */
  private isBlockedInGroup(username: string, group: Group): boolean {
    return [...group.origins.keys()].some(other => other !== username && this.world.isBlocked(username, other));
  }

  private closeCheck(group: Group): void {
    if (!group.check) return;
    group.check = undefined;
    for (const name of this.world.membersOf(group.partyId)) this.world.clearNotices(name, group.id);
  }

  private leaveGroup(username: string, group: Group): void {
    const members = this.world.membersOf(group.partyId);
    const isGuest = group.origins.get(username) !== group.partyId;
    this.noteDeclined([username]);
    this.endGathering(group, name => `${name === username ? 'You' : username} left the dungeon group.`);
    if (isGuest && members.includes(username)) this.world.leaveParty(username);
    this.checkGroup(group, this.now());
  }

  /** Whoever made it stays as an ordinary party; those still on their way stop. */
  private endGathering(group: Group, line: Line): void {
    const missing = this.missingFrom(group);
    this.closeCheck(group);
    group.gatherUntil = undefined;
    for (const name of missing) this.world.withdrawInvite(name, group.partyId);
    this.tellAll(new Set([...group.origins.keys(), ...this.world.membersOf(group.partyId)]), line);
  }

  private remove(group: Group, line?: string): void {
    if (group.gatherUntil !== undefined && line) this.endGathering(group, line);
    this.closeCheck(group);
    this.groups = this.groups.filter(g => g !== group);
  }

  private tell(username: string, line: string): void {
    this.world.tell(username, line);
    this.notes.set(username, { text: line, at: this.now() });
  }

  private tellAll(usernames: Iterable<string>, line: Line): void {
    for (const name of usernames) this.tell(name, typeof line === 'string' ? line : line(name));
  }

  // --- Telling the players ---

  private pushChanges(only?: readonly string[]): void {
    const waiting = new Map(this.entries.flatMap(entry => entry.players.map((name): [string, Entry] => [name, entry])));
    const involved = only ?? new Set([
      ...this.shown.keys(),
      ...this.entries.flatMap(entry => entry.players),
      ...this.groups.flatMap(group => [...group.origins.keys(), ...this.world.membersOf(group.partyId)]),
    ]);
    for (const name of involved) {
      const state = this.stateOf(name, waiting);
      const now = state ? JSON.stringify(state) : undefined;
      if (now === this.shown.get(name)) continue;
      if (now === undefined) this.shown.delete(name);
      else this.shown.set(name, now);
      this.world.changed(name);
    }
    for (const name of [...this.notes.keys()]) if (this.world.isOnline(name)) this.notes.delete(name);
  }
}
