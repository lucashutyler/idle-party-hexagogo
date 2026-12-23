import { createHash, randomBytes } from 'crypto';
import {
  GUILD_WAR_LOG_KEEP_DAYS, GUILD_WAR_SENDER, MAX_STACK, MAX_WAR_FIGHTERS,
  createRng, createRoomBattle, defendableProblems, isGuildHallType, resolveGuildWarSettings, seedFromKey,
} from '@idle-party-rpg/shared';
import type {
  DefendableRoom, GuildWarMatchSummary, GuildWarSettings, MailboxContents, PartyCombatantInit, RoomBattle, WarFighter, WarFighterSlot, WarGuildRef, WorldTileDefinition,
} from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import { DuelQueue } from './DuelQueue.js';
import { dueDay, nextBattleAt, warDay, warDayNumber } from './GuildWarClock.js';
import type { GuildWarStore, SavedGuildWar, SavedRoomOwner } from './GuildWarStore.js';
import type { PlayerSession } from './PlayerSession.js';
import { renameFields, renamed } from './UsernameKeyed.js';
import type { GuildBankMove, GuildBanks } from './social/GuildBank.js';
import type { GuildData } from './social/GuildStore.js';
import { NOT_IN_A_GUILD, RANK_REFUSALS } from './social/GuildSystem.js';
import type { GuildSystem } from './social/GuildSystem.js';
import type { MailboxSystem } from './social/MailboxSystem.js';

const RETRY_AFTER_MS = 60_000;
const WARN_BEFORE_LOCK_MS = 60 * 60_000;
const LINEUPS_LAST_MS = 1_000;
const HISTORY_PER_ROOM = 60;
const STANDINGS_KEPT = 500;

/** One answer for an unknown room and an unfound one, so a refusal reveals neither. */
export const NOT_A_GUILD_ROOM = 'You haven\'t found a guild room like that.';
export const TEAMS_LOCKED = 'Teams are locked until the battle is over. You can only take fighters off.';

/** What a day's battles meant for one guild, by room id. */
export interface WarGuildOutcome {
  guildId: string;
  /** Taken from someone, or from nobody. */
  won: string[];
  /** Held against an attack. */
  kept: string[];
  lost: string[];
  /** Attacks that failed. */
  beaten: string[];
  fighters: { username: string; roomId: string; fought: number; won: number }[];
}

export interface GuildWarDeps {
  content: Pick<ContentStore, 'contentEpoch' | 'getWorld' | 'getItem' | 'getZone' | 'getTileType'>;
  guilds: GuildSystem;
  banks: GuildBanks;
  mailboxes: MailboxSystem;
  /** Undefined for anyone out of the game or being suspended. */
  session: (username: string) => PlayerSession | undefined;
  /** In another world for now: a reward still reaches their mailbox. */
  isAway?: (username: string) => boolean;
  store?: Pick<GuildWarStore, 'saveBattle' | 'keepBattles'>;
  /** A day has been settled in memory. `announce` may only run once that is safely on disk. */
  saveThen: (announce: () => void) => void;
  announce: (outcomes: readonly WarGuildOutcome[]) => void;
  /** Gold a room paid to a guild's bank. */
  bankPaid?: (guild: GuildData, gold: number) => void;
  /** The guild holds rooms with no team, and teams lock in `minutes`. */
  warnUntended: (guild: GuildData, rooms: number, minutes: number) => void;
  /** Teams have just locked. */
  locked: () => void;
  /** Shared with other fights that nobody watches, so only one runs at a time. */
  queue?: DuelQueue;
  now?: () => number;
}

interface FrozenTeam {
  guild: WarGuildRef;
  /** What the fighters are called by now; `fighters` keeps the names the battle log uses. */
  names: string[];
  fighters: WarFighter[];
  inits: PartyCombatantInit[];
}

interface FrozenRoom {
  roomId: string;
  teams: Map<string, FrozenTeam>;
  reward: DefendableRoom;
  battle: RoomBattle;
  battleIds: (string | undefined)[];
  failed?: true;
}

interface StandingTeam {
  guild: GuildData;
  fighters: WarFighter[];
}

interface SharedLineups {
  builtAt: number;
  epoch: number;
  teamsRev: number;
  byRoom: ReadonlyMap<string, readonly StandingTeam[]>;
}

interface ContentView {
  epoch: number;
  rooms: ReadonlyMap<string, WorldTileDefinition>;
  settings: GuildWarSettings;
}

/**
 * Who holds the guild rooms, who fights for them and the battle once a day.
 * See docs/architecture/social.md → Guild rooms.
 */
export class GuildWar {
  private state: SavedGuildWar = { nextAt: null, lastDay: null, seed: newSeed(), owners: [], standings: [], history: [], nextId: 1 };
  private changes = 0;
  private view: ContentView | null = null;
  private lineups: SharedLineups | null = null;
  private battling: readonly FrozenRoom[] = [];
  private readonly unannounced = new Set<readonly WarGuildOutcome[]>();
  private running: Promise<unknown> | null = null;
  private stopped = false;
  /** Goes up with a master reset, which a battle in progress must not outlive. */
  private era = 0;
  private retryAt = 0;
  private lockSeen = false;
  private cleanedDay = '';
  private sharedRev = 0;
  private readonly now: () => number;
  private readonly queue: DuelQueue;

  constructor(private readonly deps: GuildWarDeps) {
    this.queue = deps.queue ?? new DuelQueue();
    this.now = deps.now ?? (() => Date.now());
  }

  restore(saved: SavedGuildWar | undefined): void {
    if (saved) this.state = structuredClone(saved);
  }

  /** A copy to save. `changes` tells whether it differs from an earlier one. */
  snapshot(): { state: SavedGuildWar; changes: number } {
    return { state: structuredClone(this.state), changes: this.changes };
  }

  get data(): Readonly<SavedGuildWar> {
    return this.state;
  }

  get settings(): GuildWarSettings {
    return this.contentView().settings;
  }

  /** Every guild room of the world, by id. */
  get rooms(): ReadonlyMap<string, WorldTileDefinition> {
    return this.contentView().rooms;
  }

  get enabled(): boolean {
    return this.rooms.size > 0;
  }

  get lockAt(): number | null {
    return this.state.nextAt === null ? null : this.state.nextAt - this.settings.lockMinutes * 60_000;
  }

  /** From the lock until the battle is settled, however late that is. */
  isLocked(): boolean {
    const { lockAt } = this;
    return lockAt !== null && this.now() >= lockAt;
  }

  /** Differs whenever the owners, the lock, the content or the reader's guild's teams have changed. Other guilds' teams only count once locked: before that they are secret. */
  revFor(guild: GuildData | null): string {
    const teams = createHash('sha1').update(JSON.stringify(guild?.warTeams ?? null)).digest('base64url').slice(0, 10);
    return [this.deps.content.contentEpoch, this.sharedRev, this.isLocked() ? this.deps.guilds.warTeamsRev : '', teams].join('.');
  }

  ownerOf(roomId: string): SavedRoomOwner | undefined {
    const owner = this.state.owners.find(o => o.roomId === roomId);
    const guild = owner && this.deps.guilds.getGuild(owner.guild.guildId);
    return guild ? { ...owner, guild: refOf(guild) } : undefined;
  }

  hasFound(username: string, roomId: string): boolean {
    return this.rooms.has(roomId) && !!this.deps.session(username)?.isTileIdUnlocked(roomId);
  }

  /** Undefined for a room `username` hasn't found, or one that is gone. */
  roomNameFor(username: string, roomId: string): string | undefined {
    if (!this.deps.session(username)?.isTileIdUnlocked(roomId)) return undefined;
    const room = this.rooms.get(roomId) ?? this.deps.content.getWorld().tiles.find(t => t.id === roomId);
    return room && this.roomName(room);
  }

  roomName(room: WorldTileDefinition): string {
    if (room.name) return room.name;
    const zone = this.deps.content.getZone(room.zone)?.displayName;
    return zone ? `a room in ${zone}` : 'a room';
  }

  /** Rooms held and attacked, added together. */
  roomsUsed(guild: GuildData): Set<string> {
    const held = this.state.owners.filter(o => o.guild.guildId === guild.info.id).map(o => o.roomId);
    return new Set([...held, ...Object.keys(guild.warTeams ?? {})].filter(id => this.rooms.has(id)));
  }

  /** Why a member can't fight for the room, or null. Asked when a team is picked and again when the battle starts. */
  fighterRefusal(guild: GuildData, username: string, roomId: string): string | null {
    const { minFighterLevel, minMemberHours } = this.settings;
    const member = guild.members.find(m => m.username === username);
    if (!member) return `${username} isn't in your guild.`;
    if (!member.warReady) return `${username} hasn't turned on "Fight for my guild".`;
    const session = this.deps.session(username);
    if (!session?.hasCharacter()) return `${username} can't fight right now.`;
    if (!session.isTileIdUnlocked(roomId)) return `${username} hasn't found that room.`;
    if (session.getLevel() < minFighterLevel) return `${username} isn't level ${minFighterLevel} yet.`;
    if (this.now() - member.joinedAt < minMemberHours * 60 * 60_000) return `${username} hasn't been in the guild for ${minMemberHours} hours yet.`;
    return null;
  }

  /** Those of a guild's team who could fight now. Someone on two teams, once a room is a guild room again, fights only for the first. */
  lineup(guild: GuildData, roomId: string): WarFighter[] {
    if (guild.members.length < this.settings.minGuildMembers) return [];
    return (guild.warTeams?.[roomId] ?? []).flatMap(({ username, position }) => {
      const teams = Object.entries(guild.warTeams ?? {}).filter(([id]) => this.rooms.has(id));
      const first = teams.find(([, team]) => team.some(f => f.username === username))?.[0];
      if (first !== roomId || this.fighterRefusal(guild, username, roomId) !== null) return [];
      const session = this.deps.session(username)!;
      return [{ username, position, className: session.getClassName()!, level: session.getLevel() }];
    });
  }

  /** Every team that could fight for a room. Shared by all readers and up to a second old, because each state push asks. */
  teamsFor(roomId: string): readonly StandingTeam[] {
    const now = this.now();
    const { contentEpoch: epoch } = this.deps.content;
    const { warTeamsRev: teamsRev } = this.deps.guilds;
    const { lineups } = this;
    const fresh = lineups?.epoch === epoch && lineups.teamsRev === teamsRev && now >= lineups.builtAt && now - lineups.builtAt < LINEUPS_LAST_MS;
    if (!fresh) this.lineups = { builtAt: now, epoch, teamsRev, byRoom: this.allLineups() };
    return this.lineups!.byRoom.get(roomId) ?? [];
  }

  /** Puts a whole team in place of the last one. `added` are those newly on it. */
  setTeam(actor: string, roomId: string, fighters: readonly WarFighterSlot[]): { guild: GuildData; added: string[] } | string {
    const { guilds } = this.deps;
    const guild = guilds.getPlayerGuild(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!guilds.allows(guild, actor, 'war')) return RANK_REFUSALS.war;
    if (!this.hasFound(actor, roomId)) return NOT_A_GUILD_ROOM;
    const before = guild.warTeams?.[roomId] ?? [];
    const refusal = this.teamRefusal(guild, roomId, before, fighters);
    if (refusal) return refusal;

    const team = fighters.map(({ username, position }) => ({ username, position }));
    if (JSON.stringify(team) === JSON.stringify(before)) return { guild, added: [] };
    guilds.setWarTeam(guild, roomId, team);
    guilds.record(guild, { kind: 'war_team', actor, roomId });
    return { guild, added: team.map(f => f.username).filter(name => !before.some(f => f.username === name)) };
  }

  /** For a master reset: nobody holds a room and no team stands. */
  reset(): void {
    this.era++;
    this.deps.guilds.clearWar();
    this.change({ owners: [] });
  }

  /** Call every second, once every player is restored. Resolves to whether a day was settled, which wants saving at once. */
  async tick(): Promise<boolean> {
    if (this.running || this.stopped) return false;
    const now = this.now();
    if (this.cleanedDay !== warDay(now)) {
      this.cleanedDay = warDay(now);
      return this.run(() => this.dropOldLogs());
    }
    const { nextAt, lastDay } = this.state;
    if (!this.enabled) {
      if (nextAt !== null) this.change({ nextAt: null });
      return false;
    }
    const { battleTime } = this.settings;
    if (nextAt === null) {
      this.change({ nextAt: nextBattleAt(battleTime, now, lastDay) });
      return false;
    }
    if (now < nextAt) {
      this.watchLock(nextAt, now);
      return false;
    }
    if (now < this.retryAt) return false;
    const day = dueDay(battleTime, nextAt, now);
    if (lastDay !== null && day <= lastDay) {
      this.change({ nextAt: nextBattleAt(battleTime, now, lastDay) });
      return false;
    }
    return this.run(() => this.resolve(day));
  }

  /** A battle in progress is dropped: it starts over at the next boot. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.running;
  }

  /** A battle in progress pays its fighters under the names they have by the end. */
  rename(oldUsername: string, newUsername: string): void {
    this.lineups = null;
    for (const team of this.battling.flatMap(room => [...room.teams.values()])) {
      team.names = team.names.map(name => renamed(name, oldUsername, newUsername));
    }
    for (const { fighters } of [...this.unannounced].flat()) {
      for (const fighter of fighters) renameFields(fighter, ['username'], oldUsername, newUsername);
    }
  }

  private async run(work: () => Promise<boolean>): Promise<boolean> {
    const running = work().catch((err) => {
      console.error('[GuildWar] Failed; trying again in a minute:', err);
      this.retryAt = this.now() + RETRY_AFTER_MS;
      return false;
    });
    this.running = running;
    try {
      return await running;
    } finally {
      this.running = null;
    }
  }

  private change(fields: Partial<SavedGuildWar>): void {
    Object.assign(this.state, fields);
    this.changes++;
    this.sharedRev++;
  }

  private contentView(): ContentView {
    const { content } = this.deps;
    if (!this.view || this.view.epoch !== content.contentEpoch) {
      const { tiles, guildWar } = content.getWorld();
      this.view = { epoch: content.contentEpoch, rooms: new Map(tiles.filter(t => t.defendable && !isGuildHallType(content.getTileType(t.type))).map(t => [t.id, withUsableReward(t)])), settings: resolveGuildWarSettings(guildWar) };
    }
    return this.view;
  }

  private allLineups(): Map<string, StandingTeam[]> {
    const byRoom = new Map<string, StandingTeam[]>();
    for (const guild of this.deps.guilds.getAll()) {
      for (const roomId of Object.keys(guild.warTeams ?? {})) {
        const fighters = this.rooms.has(roomId) ? this.lineup(guild, roomId) : [];
        if (fighters.length === 0) continue;
        const teams = byRoom.get(roomId);
        if (teams) teams.push({ guild, fighters });
        else byRoom.set(roomId, [{ guild, fighters }]);
      }
    }
    return byRoom;
  }

  private teamRefusal(guild: GuildData, roomId: string, before: readonly WarFighterSlot[], fighters: readonly WarFighterSlot[]): string | null {
    const { maxRoomsPerGuild, minGuildMembers } = this.settings;
    if (this.isLocked() && !fighters.every(f => before.some(b => b.username === f.username && b.position === f.position))) return TEAMS_LOCKED;
    if (fighters.length > MAX_WAR_FIGHTERS) return `A team has at most ${MAX_WAR_FIGHTERS} fighters.`;
    if (!fighters.every(f => Number.isInteger(f.position) && f.position >= 0 && f.position <= 8)) return 'That isn\'t a place on the grid.';
    if (new Set(fighters.map(f => f.position)).size < fighters.length) return 'Two fighters can\'t stand in the same place.';
    if (new Set(fighters.map(f => f.username)).size < fighters.length) return 'A member can only be on the team once.';
    if (fighters.length === 0 || this.isLocked()) return null;

    if (guild.members.length < minGuildMembers) return `Your guild needs ${minGuildMembers} members to fight for a room.`;
    const used = this.roomsUsed(guild);
    if (maxRoomsPerGuild > 0 && !used.has(roomId) && used.size >= maxRoomsPerGuild) {
      return `Your guild can hold and attack ${maxRoomsPerGuild} ${maxRoomsPerGuild === 1 ? 'room' : 'rooms'} at most, added together.`;
    }
    for (const { username } of fighters) {
      const refusal = this.fighterRefusal(guild, username, roomId);
      if (refusal) return refusal;
      const elsewhere = Object.entries(guild.warTeams ?? {}).some(([id, team]) => id !== roomId && this.rooms.has(id) && team.some(f => f.username === username));
      if (elsewhere) return `${username} is already on the team for another room.`;
    }
    return null;
  }

  private watchLock(nextAt: number, now: number): void {
    const locked = this.isLocked();
    if (locked !== this.lockSeen) {
      this.lockSeen = locked;
      this.sharedRev++;
      if (locked) this.deps.locked();
    }
    const lockAt = this.lockAt!;
    if (locked || now < lockAt - WARN_BEFORE_LOCK_MS || this.state.warnedFor === nextAt) return;
    this.change({ warnedFor: nextAt });
    for (const guild of this.deps.guilds.getAll()) {
      const untended = [...this.rooms.keys()].filter(id => this.ownerOf(id)?.guild.guildId === guild.info.id && this.lineup(guild, id).length === 0);
      if (untended.length > 0) this.deps.warnUntended(guild, untended.length, Math.max(1, Math.round((lockAt - now) / 60_000)));
    }
  }

  private async resolve(day: string): Promise<boolean> {
    const { era } = this;
    const frozen = [...this.rooms.values()].map(room => this.freezeOrSkip(room));
    this.battling = frozen;
    for (const room of frozen) {
      if (!await this.fight(room)) return false;
      await this.keepLogs(day, room);
      if (this.stopped) return false;
    }
    if (era !== this.era) return false;
    let outcomes: WarGuildOutcome[] = [];
    this.deps.saveThen(() => {
      this.unannounced.delete(outcomes);
      this.deps.announce(outcomes);
    });
    outcomes = this.settle(day, frozen);
    this.battling = [];
    this.unannounced.add(outcomes);
    await this.dropOldLogs();
    return true;
  }

  /** A room whose battle can't be set up keeps its holder, and the others are still fought. */
  private freezeOrSkip(room: WorldTileDefinition): FrozenRoom {
    try {
      return this.freeze(room);
    } catch (err) {
      console.error(`[GuildWar] The battle for room ${room.id} couldn't start; its holder stays:`, err);
      return { roomId: room.id, teams: new Map(), reward: { to: 'bank' }, battle: createRoomBattle({ attackers: [], seed: '' }), battleIds: [], failed: true };
    }
  }

  /** Copies everything the battle needs, so nothing that happens during it can change it. */
  private freeze(room: WorldTileDefinition): FrozenRoom {
    const roomId = room.id;
    const teams = new Map<string, FrozenTeam>();
    for (const guild of this.deps.guilds.getAll()) {
      const team = this.freezeTeam(guild, roomId);
      if (team.fighters.length > 0) teams.set(guild.info.id, team);
    }
    const ownerId = this.ownerOf(roomId)?.guild.guildId;
    const setups = [...teams].map(([guildId, { inits }]) => ({ guildId, fighters: inits }));
    const seed = `${this.state.seed}:${roomId}`;
    return {
      roomId,
      teams,
      reward: rollReward(room.defendable!, seed),
      battle: createRoomBattle({
        attackers: setups.filter(t => t.guildId !== ownerId),
        holder: setups.find(t => t.guildId === ownerId),
        rules: this.settings,
        seed,
      }),
      battleIds: [],
    };
  }

  private freezeTeam(guild: GuildData, roomId: string): FrozenTeam {
    const team: FrozenTeam = { guild: refOf(guild), names: [], fighters: [], inits: [] };
    for (const fighter of this.lineup(guild, roomId)) {
      try {
        team.inits.push(this.deps.session(fighter.username)!.getDuelInfo(fighter.position));
        team.fighters.push(fighter);
        team.names.push(fighter.username);
      } catch (err) {
        console.error(`[GuildWar] ${fighter.username} can't be put into a battle:`, err);
      }
    }
    return team;
  }

  /** A slice at a time, so nobody's own fight waits. False when the server is stopping. */
  private async fight(room: FrozenRoom): Promise<boolean> {
    try {
      return await this.queue.run(room.battle, () => this.stopped);
    } catch (err) {
      console.error(`[GuildWar] The battle for room ${room.roomId} broke off; its holder stays:`, err);
      room.failed = true;
      return true;
    }
  }

  /** Written before the day is settled, under ids a rerun uses again. The seed keeps an id from giving its room away. */
  private async keepLogs(day: string, room: FrozenRoom): Promise<void> {
    if (room.failed || !this.deps.store) return;
    const key = createHash('sha256').update(`${this.state.seed}:${room.roomId}`).digest('hex').slice(0, 16);
    for (const [i, { round, a, b, winner, result, log }] of room.battle.matches.entries()) {
      const id = `${day}-${key}-${i + 1}`;
      const side = (guildId: string) => ({ guild: room.teams.get(guildId)!.guild, fighters: room.teams.get(guildId)!.fighters });
      try {
        await this.deps.store.saveBattle({ id, day, round, a: side(a), b: side(b), winnerId: winner, reason: result.reason, ...(result.winner === null ? { undecided: true } : {}), durationMs: result.durationMs, log });
        room.battleIds[i] = id;
      } catch (err) {
        console.error(`[GuildWar] Failed to save the log of battle ${id}:`, err);
      }
    }
  }

  /** The whole day in one synchronous step: owners, history, rewards and the day itself. */
  private settle(day: string, frozen: readonly FrozenRoom[]): WarGuildOutcome[] {
    const { guilds } = this.deps;
    const outcomes = new Map<string, WarGuildOutcome>();
    const outcomeOf = (guildId: string): WarGuildOutcome => {
      let outcome = outcomes.get(guildId);
      if (!outcome) outcomes.set(guildId, outcome = { guildId, won: [], kept: [], lost: [], beaten: [], fighters: [] });
      return outcome;
    };
    const state = structuredClone(this.state);
    // First: whatever goes wrong below, a day is never paid twice.
    this.change({ lastDay: day, nextAt: nextBattleAt(this.settings.battleTime, this.now(), day), seed: newSeed() });
    const unsettled = new Set(frozen.filter(r => r.failed).map(r => r.roomId));
    const owners = state.owners.filter(o => unsettled.has(o.roomId) && this.rooms.has(o.roomId));

    for (const room of frozen) {
      const { roomId, battle, teams } = room;
      if (room.failed || !this.rooms.has(roomId)) continue;
      const before = state.owners.find(o => o.roomId === roomId);
      const holderId = before && guilds.getGuild(before.guild.guildId) ? before.guild.guildId : null;
      const winner = [battle.winner, holderId].map(id => (id ? guilds.getGuild(id) : undefined)).find(guild => guild !== undefined);
      const winnerId = winner?.info.id;
      const kept = winnerId !== undefined && winnerId === before?.guild.guildId;
      const attackers = [...teams.keys()].filter(id => id !== before?.guild.guildId);

      if (winner) {
        owners.push({ roomId, guild: refOf(winner), days: kept ? before!.days + 1 : 1 });
        if (teams.has(winner.info.id)) this.pay(day, room, winner);
      }
      if (attackers.length > 0 || !kept && (before || winner)) {
        const matches = battle.matches.map(({ round, a, b, winner: matchWinner }, i): GuildWarMatchSummary => ({
          ...(room.battleIds[i] ? { battleId: room.battleIds[i] } : {}), round, a: teams.get(a)!.guild, b: teams.get(b)!.guild, winnerId: matchWinner,
        }));
        state.history.push({ id: state.nextId++, day, roomId, ...(before ? { from: before.guild } : {}), ...(winner ? { to: refOf(winner) } : {}), matches });
      }

      if (winnerId && !kept) outcomeOf(winnerId).won.push(roomId);
      if (winnerId && kept && attackers.length > 0) outcomeOf(winnerId).kept.push(roomId);
      if (holderId && holderId !== winnerId) outcomeOf(holderId).lost.push(roomId);
      for (const id of attackers) if (id !== winnerId) outcomeOf(id).beaten.push(roomId);
      for (const [guildId, { names }] of teams) {
        const fought = battle.matches.filter(m => m.a === guildId || m.b === guildId);
        if (fought.length === 0) continue;
        const won = fought.filter(m => m.winner === guildId).length;
        outcomeOf(guildId).fighters.push(...names.map(username => ({ username, roomId, fought: fought.length, won })));
      }
    }

    for (const { guildId, won, kept, lost, beaten } of outcomes.values()) {
      const guild = guilds.getGuild(guildId);
      if (!guild) continue;
      for (const [kind, roomIds] of [['war_won', won], ['war_kept', kept], ['war_lost', lost], ['war_failed', beaten]] as const) {
        for (const roomId of roomIds) guilds.record(guild, { kind, actor: guild.info.name, roomId });
      }
    }
    this.change({
      owners,
      standings: standingsAfter(state.standings, owners),
      history: newestPerRoom(state.history),
      nextId: state.nextId,
    });
    this.lockSeen = this.isLocked();
    return [...outcomes.values()].filter(({ guildId }) => guilds.getGuild(guildId));
  }

  /** Items deleted during the battle are left out. */
  private pay(day: string, room: FrozenRoom, guild: GuildData): void {
    const { gold = 0, items = [], to } = room.reward;
    const goods = [
      ...(gold > 0 ? [{ itemId: null, amount: gold }] : []),
      ...items.filter(({ itemId }) => this.deps.content.getItem(itemId)).map(({ itemId, quantity }) => ({ itemId, amount: quantity })),
    ];
    const members = new Set(guild.members.map(m => m.username));
    const fighters = room.teams.get(guild.info.id)!.names.filter(name => members.has(name) && (this.deps.session(name) || this.deps.isAway?.(name))).sort();
    if (to === 'defenders' && fighters.length > 0) {
      this.mailShares(day, room.roomId, goods, fighters);
      return;
    }
    const moves = goods.map(({ itemId, amount }): GuildBankMove => ({ itemId, amount, ...(itemId === null ? {} : { itemName: this.deps.content.getItem(itemId)!.name }) }));
    this.deps.banks.receive(guild, GUILD_WAR_SENDER, moves);
    if (gold > 0) this.deps.bankPaid?.(guild, gold);
  }

  /** What doesn't divide evenly goes to different fighters from day to day. */
  private mailShares(day: string, roomId: string, goods: readonly { itemId: string | null; amount: number }[], fighters: readonly string[]): void {
    const room = this.rooms.get(roomId)!;
    const message = `Your share of the reward for ${this.roomName(room)}.`;
    let turn = warDayNumber(day);
    const shares = fighters.map(() => ({ gold: 0, stacks: [] as MailboxContents[] }));
    for (const { itemId, amount } of goods) {
      const each = Math.floor(amount / fighters.length);
      const extra = amount % fighters.length;
      shares.forEach((share, i) => {
        const place = (i + turn) % fighters.length;
        const mine = each + (place < extra ? 1 : 0);
        if (itemId === null) share.gold += mine;
        else for (let left = mine; left > 0; left -= MAX_STACK) share.stacks.push({ itemId, quantity: Math.min(left, MAX_STACK) });
      });
      turn += extra;
    }
    shares.forEach(({ gold, stacks }, i) => {
      const mails = [...(gold > 0 ? [{ gold }] : []), ...stacks];
      mails.forEach((contents, n) => {
        this.deps.mailboxes.addContents(fighters[i], GUILD_WAR_SENDER, { ...contents, message }, { war: true }, `war:${day}:${roomId}:${n + 1}`);
      });
    });
  }

  private async dropOldLogs(): Promise<boolean> {
    const oldest = warDayNumber(warDay(this.now())) - GUILD_WAR_LOG_KEEP_DAYS;
    const isOld = (day: string): boolean => warDayNumber(day) < oldest;
    if (this.state.history.some(r => isOld(r.day) && r.matches.some(m => m.battleId))) {
      this.change({
        history: this.state.history.map(r => (isOld(r.day) ? { ...r, matches: r.matches.map(({ battleId: _gone, ...match }) => match) } : r)),
      });
    }
    const kept = new Set(this.state.history.flatMap(r => r.matches.flatMap(m => m.battleId ?? [])));
    await this.deps.store?.keepBattles(kept).catch(err => console.error('[GuildWar] Failed to delete old battle logs:', err));
    return false;
  }
}

export function refOf({ info }: Pick<GuildData, 'info'>): WarGuildRef {
  return { guildId: info.id, name: info.name, ...(info.tag ? { tag: info.tag } : {}) };
}

/** Live content can be edited past the checks; a reward that fails them pays nothing. */
function withUsableReward(room: WorldTileDefinition): WorldTileDefinition {
  return defendableProblems(room.defendable).length === 0 ? room : { ...room, defendable: { to: 'bank' } };
}

function newSeed(): string {
  return randomBytes(16).toString('hex');
}

function rollReward({ gold, items, to }: DefendableRoom, seed: string): DefendableRoom {
  const rng = createRng(seedFromKey(`${seed}:reward`));
  return { gold, items: items?.filter(({ chance = 1 }) => rng() < chance), to };
}

function standingsAfter(standings: SavedGuildWar['standings'], owners: readonly SavedRoomOwner[]): SavedGuildWar['standings'] {
  const next = new Map(standings.map(s => [s.guild.guildId, { ...s }]));
  const held = new Map<string, number>();
  for (const { guild } of owners) {
    held.set(guild.guildId, (held.get(guild.guildId) ?? 0) + 1);
    if (!next.has(guild.guildId)) next.set(guild.guildId, { guild, daysHeld: 0, mostRooms: 0 });
  }
  for (const { guild } of owners) next.get(guild.guildId)!.guild = guild;
  for (const [guildId, rooms] of held) {
    const standing = next.get(guildId)!;
    standing.daysHeld += rooms;
    standing.mostRooms = Math.max(standing.mostRooms, rooms);
  }
  return [...next.values()].sort((a, b) => b.daysHeld - a.daysHeld).slice(0, STANDINGS_KEPT);
}

function newestPerRoom(history: SavedGuildWar['history']): SavedGuildWar['history'] {
  const seen = new Map<string, number>();
  return [...history].reverse().filter(({ roomId }) => {
    const count = (seen.get(roomId) ?? 0) + 1;
    seen.set(roomId, count);
    return count <= HISTORY_PER_ROOM;
  }).reverse();
}
