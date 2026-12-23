import {
  ARENA_SEASON_MATCHES, ARENA_SEASON_OPPONENTS, ARENA_START_RATING, arenaProblems,
} from '@idle-party-rpg/shared';
import type { ArenaAdminStatus, ArenaDefinition, ArenaMatchLog, ArenaNames, PartyGridPosition, ServerArenasMessage } from '@idle-party-rpg/shared';
import type { DuelQueue } from '../DuelQueue.js';
import type { UsernameKeyed } from '../UsernameKeyed.js';
import { ArenaBook, areSamePlayers, isIn } from './ArenaBook.js';
import type { ArenaWorld } from './ArenaBook.js';
import { ArenaRounds } from './ArenaRounds.js';
import type { ArenaMatchReport } from './ArenaRounds.js';
import type { ArenaMember, ArenaStore, ArenaTeam } from './ArenaStore.js';
import { ArenaTournaments } from './ArenaTournaments.js';
import type { GrantArenaPrizes, TellArenaResults } from './ArenaTournaments.js';
import { arenaStatus, arenaViews, namesOf } from './ArenaViews.js';

const RETRY_MS = 10_000;
const CHECK_TEAMS_EVERY_MS = 60_000;
/** A bound on the work of one round. */
const MAX_TEAMS = 1000;

export const NO_ARENA = 'There is no arena like that.';
export const NO_ARENA_TEAM = 'You aren\'t in that team.';
export const NO_ARENA_MATCH = 'That match can\'t be read any more.';

export interface ArenaParty {
  /** The sender may lead it. */
  canLead: boolean;
  members: readonly { username: string; gridPosition: PartyGridPosition }[];
}

/** A place on an arena's ladder that a season can pay. */
export interface ArenaStanding {
  teamId: string;
  members: string[];
  rating: number;
}

/** Teams that sign up once, and the matches the server fights for them. See docs/architecture/arena.md. */
export class Arenas implements UsernameKeyed {
  private readonly book: ArenaBook;
  private readonly rounds: ArenaRounds;
  private readonly tournaments: ArenaTournaments;
  private running: Promise<void> | null = null;
  private retryAt = 0;
  private teamsCheckedAt = 0;

  constructor(world: ArenaWorld, queue: DuelQueue, report: (matches: readonly ArenaMatchReport[]) => void, now: () => number = () => Date.now()) {
    this.book = new ArenaBook(world, queue, now);
    this.rounds = new ArenaRounds(this.book, report);
    this.tournaments = new ArenaTournaments(this.book);
  }

  open(store: ArenaStore): Promise<void> {
    return this.book.open(store);
  }

  flush(): Promise<void> {
    return this.book.flush();
  }

  /** Breaks off the match under way. The next start fights it. */
  async stop(): Promise<void> {
    this.book.stop();
    await this.running;
  }

  rename(oldUsername: string, newUsername: string): void {
    this.book.rename(oldUsername, newUsername);
  }

  /** For a master reset. */
  clear(): void {
    this.book.clear();
  }

  /** `waiting` names arenas that must not start a round yet, because a season is about to read or reset their ratings. */
  async tick(waiting: ReadonlySet<string> = new Set()): Promise<void> {
    const now = this.book.now();
    if (this.running || this.book.stopped || now < this.retryAt) return;
    this.running = this.work(waiting, now).catch((err) => {
      this.retryAt = this.book.now() + RETRY_MS;
      console.error('[Arenas] Failed; trying again soon:', err);
    });
    await this.running;
    this.running = null;
  }

  settle(grant: GrantArenaPrizes, tell: TellArenaResults): Promise<void> {
    return this.tournaments.settle(grant, tell);
  }

  prizesInPlay(): Map<string, string> {
    return this.tournaments.prizesInPlay();
  }

  /** The new team, or why the party can't sign up. */
  propose(username: string, arenaId: string, party: ArenaParty | null): ArenaTeam | string {
    const arena = this.openArena(arenaId);
    if (typeof arena === 'string') return arena;
    const { world } = this.book;
    if (!party?.canLead) return 'Only your party\'s owner or a leader can sign it up.';
    const members = party.members.map(({ username: name, gridPosition }): ArenaMember => ({ username: name, gridPosition }));
    if (members.length !== arena.teamSize) return `This arena is for parties of exactly ${arena.teamSize} players. Hired helpers don't count.`;
    if (members.some(a => members.some(b => a !== b && world.isBlocked(a.username, b.username)))) return 'This party can\'t sign up together.';
    const taken = members.find(member => this.book.activeTeamOf(arenaId, member.username));
    if (taken) return taken.username === username ? 'You are already in a team here. Withdraw it first.' : `${taken.username} is already in a team here.`;
    const [reason] = this.book.sitOutReasons({ members }, arena);
    if (reason) return reason;
    if (this.book.activeTeams(arenaId).length >= MAX_TEAMS) return 'This arena is full.';
    return this.book.propose(arenaId, username, members);
  }

  /** A no takes the proposal back for everyone. */
  answer(username: string, teamId: string, accept: boolean): ArenaTeam | string {
    const team = this.ownTeam(username, teamId);
    if (typeof team === 'string') return team;
    if (team.status !== 'proposed') return 'This team has already signed up.';
    if (!accept) {
      this.book.withdraw(team);
      return team;
    }
    const arena = this.openArena(team.arenaId);
    if (typeof arena === 'string') return arena;
    const taken = team.members.find(member => this.book.activeTeamOf(arena.id, member.username));
    if (taken) return `${taken.username} is already in a team here.`;
    if (!team.accepted.includes(username)) team.accepted.push(username);
    this.book.changed();
    if (team.members.every(member => team.accepted.includes(member.username))) {
      if (this.book.activeTeams(arena.id).length >= MAX_TEAMS) return 'This arena is full.';
      this.book.activate(team);
    }
    return team;
  }

  withdraw(username: string, teamId: string): ArenaTeam | string {
    const team = this.ownTeam(username, teamId);
    if (typeof team !== 'string') this.book.withdraw(team);
    return team;
  }

  usePositions(username: string, teamId: string, party: ArenaParty | null): ArenaTeam | string {
    const team = this.ownTeam(username, teamId);
    if (typeof team === 'string') return team;
    if (team.captain !== username) return 'Only the player who signed the team up can change its places.';
    if (!party || !areSamePlayers(team, party.members)) return 'Your party has to be exactly the players of this team.';
    team.members = party.members.map(({ username: name, gridPosition }) => ({ username: name, gridPosition }));
    this.book.changed();
    return team;
  }

  enterTournament(username: string, arenaId: string, tournamentId: string, teamId: string): ArenaTeam | string {
    const arena = this.openArena(arenaId);
    if (typeof arena === 'string') return arena;
    const team = this.ownTeam(username, teamId);
    if (typeof team === 'string') return team;
    if (team.arenaId !== arenaId || team.status !== 'active') return 'Your team has to be signed up here first.';
    const tournament = arena.tournaments?.find(({ id }) => id === tournamentId);
    if (!tournament) return 'There is no tournament like that.';
    const entered = this.tournaments.enter(arena, tournament, team);
    return entered === true ? team : entered;
  }

  view(username: string): ServerArenasMessage {
    return { type: 'arenas', arenas: arenaViews(this.definitions(), this, username) };
  }

  status(): ArenaAdminStatus {
    return arenaStatus(this.definitions(), this);
  }

  /** The log of a match, for the players of its two teams. */
  async readMatch(username: string, matchId: string): Promise<ArenaMatchLog | undefined> {
    const match = this.book.state.matches.find(({ id, hasLog }) => id === matchId && hasLog);
    const wasThere = match && [match.a, match.b].some((id) => {
      const team = this.book.team(id);
      return team && isIn(team, username);
    });
    return wasThere ? this.book.loadLog(matchId) : undefined;
  }

  /** The parts that views read. */
  get parts(): { book: ArenaBook; rounds: ArenaRounds; tournaments: ArenaTournaments } {
    const { book, rounds, tournaments } = this;
    return { book, rounds, tournaments };
  }

  /** Null for each player who is gone. */
  namesOf(teamId: string): ArenaNames {
    return namesOf(this.book, this.book.team(teamId));
  }

  isMidRound(arenaId: string): boolean {
    return this.rounds.isUnderWay(arenaId);
  }

  /** Teams that have fought enough for a season to pay them. Best first. */
  standings(arenaId: string): ArenaStanding[] {
    return this.book.activeTeams(arenaId)
      .filter(({ wins, losses, draws, opponents }) => wins + losses + draws >= ARENA_SEASON_MATCHES && opponents.length >= ARENA_SEASON_OPPONENTS)
      .map(({ id, members, rating }) => ({ teamId: id, members: members.map(({ username }) => username), rating }))
      .sort((a, b) => b.rating - a.rating);
  }

  activeTeamOf(arenaId: string, username: string): string | null {
    return this.book.activeTeamOf(arenaId, username)?.id ?? null;
  }

  /** Arenas whose ratings haven't started again yet for the season run named for them. */
  awaitingReset(runs: ReadonlyMap<string, string>): string[] {
    const { resets } = this.book.state;
    return [...runs].filter(([arenaId, run]) => resets[arenaId] !== run).map(([arenaId]) => arenaId);
  }

  /** Everyone back to the first rating with no matches counted; the sign-ups stay. */
  resetRatings(arenaId: string, run: string): void {
    for (const team of this.book.state.teams.filter(other => other.arenaId === arenaId)) {
      Object.assign(team, { rating: ARENA_START_RATING, wins: 0, losses: 0, draws: 0, opponents: [], recentOpponents: [] });
    }
    this.book.state.resets[arenaId] = run;
    this.book.changed();
  }

  private async work(waiting: ReadonlySet<string>, now: number): Promise<void> {
    const arenas = this.definitions();
    if (arenas.length === 0 && this.book.state.teams.length === 0 && this.book.state.tournaments.length === 0) return;
    if (now - this.teamsCheckedAt >= CHECK_TEAMS_EVERY_MS) {
      this.teamsCheckedAt = now;
      this.book.dropStale();
    }
    this.dropRoundsOfGoneArenas(arenas);
    for (const arena of arenas) await this.rounds.tick(arena, !waiting.has(arena.id));
    await this.tournaments.tick();
    await this.book.flush();
  }

  /** So a season doesn't wait for matches that can't be fought. */
  private dropRoundsOfGoneArenas(arenas: readonly ArenaDefinition[]): void {
    const { rounds } = this.book.state;
    for (const id of Object.keys(rounds).filter(arenaId => !arenas.some(arena => arena.id === arenaId))) {
      delete rounds[id];
      this.book.changed();
    }
  }

  private definitions(): ArenaDefinition[] {
    return [...this.book.world.definitions()].filter(arena => arenaProblems(arena).length === 0);
  }

  private openArena(arenaId: string): ArenaDefinition | string {
    const arena = this.definitions().find(({ id }) => id === arenaId);
    return arena?.closed ? 'This arena is closed for now.' : arena ?? NO_ARENA;
  }

  /** One answer for an unknown team and somebody else's. */
  private ownTeam(username: string, teamId: string): ArenaTeam | string {
    const team = this.book.team(teamId);
    return team && team.status !== 'withdrawn' && isIn(team, username) ? team : NO_ARENA_TEAM;
  }
}
