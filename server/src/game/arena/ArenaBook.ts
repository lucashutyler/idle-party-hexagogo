import { randomBytes } from 'crypto';
import { ARENA_AWAY_DAYS, ARENA_LOGS_KEPT, ARENA_MATCHES_KEPT, ARENA_PROPOSAL_HOURS, ARENA_START_RATING, resolveArenaRules } from '@idle-party-rpg/shared';
import type { ArenaDefinition, ArenaPrize, ArenaRules, ClassName, PartyCombatantInit, PartyGridPosition } from '@idle-party-rpg/shared';
import type { DuelQueue } from '../DuelQueue.js';
import { renamed } from '../UsernameKeyed.js';
import type { UsernameKeyed } from '../UsernameKeyed.js';
import { createArenaFight } from './arenaFight.js';
import type { ArenaFightResult } from './arenaFight.js';
import type { ArenaMember, ArenaStore, ArenaTeam, SavedArenaMatch, SavedArenas } from './ArenaStore.js';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** How long a team that has withdrawn keeps its rating for the day it signs up again. */
const FORMER_TEAM_DAYS = 90;

export interface ArenaFighterInfo {
  className: ClassName;
  level: number;
  /** As they are now, without potions, elixir or anything of the place they stand in. */
  fight(gridPosition: PartyGridPosition): PartyCombatantInit;
}

/** What became of a team, for its players who didn't do it themselves. */
export interface ArenaTeamNews {
  kind: 'started' | 'declined' | 'taken_back' | 'joined_another' | 'lapsed' | 'withdrawn' | 'ended';
  arenaId: string;
  teamId: string;
  to: string[];
  /** Whose doing it was. */
  by?: string;
}

export interface ArenaWorld {
  definitions(): Iterable<ArenaDefinition>;
  prize(cosmeticId: string): ArenaPrize | undefined;
  /** They have an account and aren't suspended. */
  isPlayer(username: string): boolean;
  hasAccount(username: string): boolean;
  isStaff(username: string): boolean;
  isBlocked(a: string, b: string): boolean;
  /** Undefined without a live session or a character. */
  fighter(username: string): ArenaFighterInfo | undefined;
  lastSeenAt(username: string): number;
  tellTeam(news: ArenaTeamNews): void;
  /** The team no longer waits for anyone's yes. */
  proposalOver(teamId: string, members: readonly string[]): void;
}

/** What a team is held to: an arena as content has it, or as a tournament copied it. */
export type ArenaTerms = Pick<ArenaDefinition, 'teamSize' | 'maxSameClass' | 'minLevel' | 'maxLevel'> & { rules?: Partial<ArenaRules> };

export function newId(): string {
  return randomBytes(8).toString('hex');
}

export function newSeed(): string {
  return randomBytes(16).toString('hex');
}

/** The teams, matches, rounds and tournaments of every arena, and the file they are in. */
export class ArenaBook implements UsernameKeyed {
  state: SavedArenas = emptyState();
  private store?: ArenaStore;
  private isDirty = false;
  private writes: Promise<void> = Promise.resolve();
  private isStopped = false;

  constructor(readonly world: ArenaWorld, private readonly queue: DuelQueue, readonly now: () => number) {}

  async open(store: ArenaStore): Promise<void> {
    this.state = await store.load() ?? this.state;
    this.store = store;
  }

  get stopped(): boolean {
    return this.isStopped;
  }

  stop(): void {
    this.isStopped = true;
  }

  changed(): void {
    this.isDirty = true;
  }

  /** Rejects when the file can't be written; the next flush tries again. */
  flush(): Promise<void> {
    const write = async (): Promise<void> => {
      if (!this.isDirty || !this.store) return;
      this.isDirty = false;
      try {
        await this.store.save(this.state);
      } catch (err) {
        this.isDirty = true;
        throw err;
      }
    };
    this.writes = this.writes.then(write, write);
    return this.writes;
  }

  loadLog(matchId: string): ReturnType<ArenaStore['loadLog']> {
    return this.store?.loadLog(matchId) ?? Promise.resolve(undefined);
  }

  rename(oldUsername: string, newUsername: string): void {
    const swap = (name: string): string => renamed(name, oldUsername, newUsername);
    for (const team of this.state.teams) {
      team.captain = swap(team.captain);
      team.accepted = team.accepted.map(swap);
      for (const member of team.members) member.username = swap(member.username);
    }
    for (const { owed = [] } of this.state.tournaments) for (const result of owed) result.username = swap(result.username);
    this.changed();
    // At once: a team with a name that has no account is ended after a restart.
    this.flush().catch(err => console.error('[Arenas] Failed to save after a rename; trying again soon:', err));
  }

  /** Teams and ratings go; prizes that are still owed stay. */
  clear(): void {
    const { teams, tournaments, resets } = this.state;
    this.state = { ...emptyState(), resets, tournaments: tournaments.filter(({ owed }) => owed) };
    this.changed();
    for (const team of teams) if (team.status === 'proposed') this.tellProposalOver(team);
  }

  team(id: string): ArenaTeam | undefined {
    return this.state.teams.find(team => team.id === id);
  }

  activeTeams(arenaId: string): ArenaTeam[] {
    return this.state.teams.filter(team => team.arenaId === arenaId && team.status === 'active');
  }

  activeTeamOf(arenaId: string, username: string): ArenaTeam | undefined {
    return this.state.teams.find(team => team.arenaId === arenaId && team.status === 'active' && isIn(team, username));
  }

  proposalFor(arenaId: string, members: readonly ArenaMember[]): ArenaTeam | undefined {
    return this.state.teams.find(team => team.arenaId === arenaId && team.status === 'proposed' && areSamePlayers(team, members));
  }

  /** The same players get their old team back, with its rating. */
  propose(arenaId: string, captain: string, members: ArenaMember[]): ArenaTeam {
    for (const team of this.state.teams.filter(other => other.arenaId === arenaId && other.status === 'proposed' && other.captain === captain)) {
      this.tell('taken_back', team, captain, members);
      this.withdraw(team);
    }
    let team = this.state.teams.find(other => other.arenaId === arenaId && areSamePlayers(other, members));
    if (!team) {
      team = {
        id: newId(), arenaId, members, captain, status: 'proposed', accepted: [], since: 0,
        rating: ARENA_START_RATING, wins: 0, losses: 0, draws: 0, recentOpponents: [], opponents: [], satOutAt: 0,
      };
      this.state.teams.push(team);
    }
    Object.assign(team, { members, captain, accepted: [captain] });
    this.setStatus(team, 'proposed');
    return team;
  }

  activate(team: ArenaTeam, by: string): void {
    this.setStatus(team, 'active');
    team.satOutAt = this.now();
    this.tell('started', team, by);
    const rivals = this.state.teams.filter(other => other.arenaId === team.arenaId && other.status === 'proposed' && other.members.some(({ username }) => isIn(team, username)));
    for (const rival of rivals) {
      this.tell('joined_another', rival, rival.members.find(({ username }) => isIn(team, username))!.username, team.members);
      this.withdraw(rival);
    }
  }

  /** Tells the players of a team who are still here, besides `by` and `except`. */
  tell(kind: ArenaTeamNews['kind'], { id, arenaId, members }: ArenaTeam, by?: string, except: readonly ArenaMember[] = []): void {
    const to = members.map(({ username }) => username).filter(name => name !== by && !except.some(({ username }) => username === name) && this.world.hasAccount(name));
    if (to.length > 0) this.world.tellTeam({ kind, arenaId, teamId: id, to, ...(by === undefined ? {} : { by }) });
  }

  withdraw(team: ArenaTeam): void {
    this.setStatus(team, 'withdrawn');
    if (!hasPlayed(team) && !this.isReferenced(team)) this.state.teams = this.state.teams.filter(other => other !== team);
  }

  /** Why the team can't fight now, for its own players. Empty when it can. */
  sitOutReasons({ members }: Pick<ArenaTeam, 'members'>, { teamSize, maxSameClass, minLevel = 1, maxLevel = Infinity }: ArenaTerms): string[] {
    if (members.length !== teamSize) return [`This arena is for teams of ${teamSize}. Sign up with a party of that size.`];
    const { world } = this;
    const classes = new Map<ClassName, number>();
    const reasons = members.flatMap(({ username }) => {
      const fighter = world.isPlayer(username) ? world.fighter(username) : undefined;
      if (!fighter) return [`${username} isn't in the game right now.`];
      if (world.isStaff(username)) return [`${username} can't fight in arenas.`];
      if (this.now() - world.lastSeenAt(username) > ARENA_AWAY_DAYS * DAY_MS) return [`${username} hasn't played for ${ARENA_AWAY_DAYS} days.`];
      classes.set(fighter.className, (classes.get(fighter.className) ?? 0) + 1);
      if (fighter.level < minLevel) return [`${username} is level ${fighter.level}. This arena needs level ${minLevel}.`];
      return fighter.level > maxLevel ? [`${username} is level ${fighter.level}. This arena is for levels up to ${maxLevel}.`] : [];
    });
    const crowded = maxSameClass === undefined ? [] : [...classes].filter(([, count]) => count > maxSameClass);
    return [...reasons, ...crowded.map(([className, count]) => `The team has ${count} of the ${className} class. This arena allows ${maxSameClass}.`)];
  }

  canFight(team: ArenaTeam | undefined, terms: ArenaTerms): team is ArenaTeam {
    return team?.status === 'active' && this.sitOutReasons(team, terms).length === 0;
  }

  /** Null when the server is stopping. Both teams fight as they are at this moment. */
  async fight(a: ArenaTeam, b: ArenaTeam, { rules }: ArenaTerms, match: { id: string; arenaId: string; seed: string }): Promise<{ result: ArenaFightResult; hasLog: boolean } | null> {
    const lineUp = (team: ArenaTeam) => team.members.map(({ username, gridPosition }) => this.world.fighter(username)!.fight(gridPosition));
    const [sideA, sideB] = [lineUp(a), lineUp(b)];
    const fight = createArenaFight(sideA, sideB, resolveArenaRules(rules), match.seed);
    if (!await this.queue.run(fight, () => this.isStopped)) return null;
    const result = fight.result!;
    const fighters = (side: PartyCombatantInit[]) => side.map(({ username, className, level, gridPosition }) => ({ username, className, level, gridPosition }));
    try {
      await this.store?.saveLog({ id: match.id, arenaId: match.arenaId, at: this.now(), a: fighters(sideA), b: fighters(sideB), ...result });
      return { result, hasLog: true };
    } catch (err) {
      console.error(`[Arenas] Failed to save the log of match ${match.id}:`, err);
      return { result, hasLog: false };
    }
  }

  addMatch(match: SavedArenaMatch): void {
    this.state.matches.push(match);
    this.changed();
  }

  /** Newest first. */
  matchesOf(teamId: string): SavedArenaMatch[] {
    return this.state.matches.filter(({ a, b }) => a === teamId || b === teamId).slice(-ARENA_MATCHES_KEPT).reverse();
  }

  /** Drops matches, logs and former teams that are no longer kept. */
  async tidy(): Promise<void> {
    const seen = new Map<string, number>();
    const kept: SavedArenaMatch[] = [];
    for (const match of [...this.state.matches].reverse()) {
      const newer = Math.min(seen.get(match.a) ?? 0, seen.get(match.b) ?? 0);
      for (const id of [match.a, match.b]) seen.set(id, (seen.get(id) ?? 0) + 1);
      if (newer >= ARENA_MATCHES_KEPT) continue;
      if (newer >= ARENA_LOGS_KEPT) delete match.hasLog;
      kept.push(match);
    }
    this.state.matches = kept.reverse();
    this.changed();
    await this.store?.keepLogs(new Set(kept.filter(({ hasLog }) => hasLog).map(({ id }) => id)));
  }

  /** Proposals nobody answered in time, players without an account and teams long gone. */
  dropStale(): void {
    const now = this.now();
    for (const team of this.state.teams) {
      if (team.status === 'withdrawn') continue;
      const isEnded = team.members.some(({ username }) => !this.world.hasAccount(username));
      const isLapsed = team.status === 'proposed' && now - team.since >= ARENA_PROPOSAL_HOURS * HOUR_MS;
      if (!isEnded && !isLapsed) continue;
      this.tell(isEnded ? 'ended' : 'lapsed', team);
      this.setStatus(team, 'withdrawn');
    }
    const kept = this.state.teams.filter(team => team.status !== 'withdrawn' || (hasPlayed(team) && now - team.since < FORMER_TEAM_DAYS * DAY_MS) || this.isReferenced(team));
    if (kept.length === this.state.teams.length) return;
    this.state.teams = kept;
    this.changed();
  }

  private setStatus(team: ArenaTeam, status: ArenaTeam['status']): void {
    const isAnswered = team.status === 'proposed' && status !== 'proposed';
    team.status = status;
    team.since = this.now();
    if (status === 'withdrawn') {
      for (const run of this.state.tournaments) if (run.state === 'open') run.entrants = run.entrants.filter(id => id !== team.id);
    }
    this.changed();
    if (isAnswered) this.tellProposalOver(team);
  }

  private tellProposalOver({ id, members }: ArenaTeam): void {
    this.world.proposalOver(id, members.map(({ username }) => username));
  }

  private isReferenced(team: ArenaTeam): boolean {
    const { matches, rounds, tournaments } = this.state;
    const isOne = (match: { a: string | null; b: string | null }): boolean => match.a === team.id || match.b === team.id;
    return matches.some(isOne) || Object.values(rounds).some(({ pending }) => pending.some(isOne)) || tournaments.some(({ entrants }) => entrants.includes(team.id));
  }
}

function emptyState(): SavedArenas {
  return { teams: [], matches: [], rounds: {}, tournaments: [], resets: {} };
}

export function isIn({ members }: Pick<ArenaTeam, 'members'>, username: string): boolean {
  return members.some(member => member.username === username);
}

export function hasPlayed({ wins, losses, draws }: ArenaTeam): boolean {
  return wins + losses + draws > 0;
}

export function areSamePlayers(team: ArenaTeam, members: readonly { username: string }[]): boolean {
  return team.members.length === members.length && members.every(({ username }) => isIn(team, username));
}
