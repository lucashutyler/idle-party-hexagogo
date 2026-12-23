import {
  MIN_TOURNAMENT_TEAMS, TOURNAMENT_GAMES, TOURNAMENT_WINS, arenaRewardAt, currentOccurrence, seedBracket,
} from '@idle-party-rpg/shared';
import type { ArenaDefinition, ArenaTournament } from '@idle-party-rpg/shared';
import { newId, newSeed } from './ArenaBook.js';
import type { ArenaBook } from './ArenaBook.js';
import type { ArenaResult, ArenaTeam, ArenaTournamentRun, BracketMatch } from './ArenaStore.js';

const MINUTE_MS = 60_000;
const RETRY_MS = 10_000;

/** Hands these players their prizes, and resolves once that would survive a crash. Doing it twice must change nothing. */
export type GrantArenaPrizes = (winners: readonly ArenaResult[]) => Promise<void>;
export type TellArenaResults = (run: ArenaTournamentRun, results: readonly ArenaResult[]) => void;

/** Knockouts between teams that entered, each match the best of three. */
export class ArenaTournaments {
  private isSettling = false;
  private retryAt = 0;

  constructor(private readonly book: ArenaBook) {}

  run(id: string): ArenaTournamentRun | undefined {
    return this.runs.find(run => run.id === id);
  }

  /** Runs of an arena that take entries or are being played, also of tournaments that content has moved or dropped. */
  underWay(arenaId: string): ArenaTournamentRun[] {
    return this.runs.filter(({ arena, state }) => arena.id === arenaId && (state === 'open' || state === 'running'));
  }

  /** The newest run of a tournament. */
  latest(arenaId: string, tournamentId: string): ArenaTournamentRun | undefined {
    return this.runs.filter(run => run.arena.id === arenaId && run.tournament.id === tournamentId).pop();
  }

  /** Whether the team is in, or why it can't be. */
  enter(arena: ArenaDefinition, tournament: ArenaTournament, team: ArenaTeam): true | string {
    const now = this.book.now();
    const window = arena.closed ? null : currentOccurrence(tournament.schedule, now);
    if (!window) return 'This tournament isn\'t taking entries right now.';
    const id = runIdOf(arena.id, tournament.id, window.startsAt);
    let run = this.run(id);
    if (run && run.state !== 'open') return 'This tournament has already started.';
    const [reason] = this.book.sitOutReasons(team, run?.arena ?? arena);
    if (reason) return reason;
    if (!run) {
      const { tournaments: _all, ...terms } = arena;
      run = { id, arena: structuredClone(terms), tournament: structuredClone(tournament), closesAt: window.endsAt, entrants: [], rounds: [], nextRoundAt: window.endsAt, state: 'open' };
      this.book.state.tournaments.push(run);
    }
    if (!run.entrants.includes(team.id)) run.entrants.push(team.id);
    this.book.changed();
    return true;
  }

  async tick(): Promise<void> {
    const now = this.book.now();
    for (const run of this.runs.filter(({ state, nextRoundAt }) => (state === 'open' || state === 'running') && now >= nextRoundAt)) {
      if (this.book.stopped) return;
      if (run.state === 'open') this.draw(run);
      if (run.state === 'running') await this.playRound(run);
    }
    this.dropOld();
  }

  /**
   * Tells everyone how they did and hands out prizes. The bracket is on disk before the first prize, and prizes are only
   * marked as given once `grant` has kept them, so a crash at any point repeats a prize instead of losing it.
   */
  async settle(grant: GrantArenaPrizes, tell: TellArenaResults): Promise<void> {
    if (this.isSettling || this.book.now() < this.retryAt || !this.runs.some(({ owed }) => owed)) return;
    this.isSettling = true;
    try {
      await this.book.flush();
      for (const run of this.runs.filter(({ owed }) => owed)) {
        const results = run.owed!;
        await grant(results.filter(({ cosmeticIds }) => cosmeticIds.length > 0));
        tell(run, results);
        delete run.owed;
        this.book.changed();
        await this.book.flush().catch(err => console.error('[Arenas] Failed to note that prizes were given; trying again soon:', err));
      }
    } catch (err) {
      this.retryAt = this.book.now() + RETRY_MS;
      console.error('[Arenas] Failed to hand out prizes; trying again soon:', err);
    } finally {
      this.isSettling = false;
    }
  }

  /** Titles and badges that a tournament under way would give, or still owes, each with its name. */
  prizesInPlay(): Map<string, string> {
    const prizes = new Map<string, string>();
    for (const { state, tournament: { name, rewards = [] }, owed = [] } of this.runs) {
      const underWay = state === 'open' || state === 'running' ? rewards : [];
      for (const { cosmeticIds } of [...underWay, ...owed]) for (const id of cosmeticIds) prizes.set(id, name);
    }
    return prizes;
  }

  private get runs(): ArenaTournamentRun[] {
    return this.book.state.tournaments;
  }

  private draw(run: ArenaTournamentRun): void {
    const teams = run.entrants.map(id => this.book.team(id)).filter((team): team is ArenaTeam => this.book.canFight(team, run.arena));
    const seeded = teams.sort((a, b) => b.rating - a.rating || (a.id < b.id ? -1 : 1)).slice(0, run.tournament.maxTeams).map(({ id }) => id);
    this.book.changed();
    if (seeded.length < MIN_TOURNAMENT_TEAMS) {
      run.state = 'called_off';
      run.owed = this.resultsOf(run, new Map());
      return;
    }
    run.state = 'running';
    run.rounds = [seedBracket(seeded).map(([a, b]) => ({ a, b, seed: newSeed() }))];
  }

  /** The draw is on disk before the first match, and a match that has a winner isn't fought again. */
  private async playRound(run: ArenaTournamentRun): Promise<void> {
    const { book } = this;
    const round = run.rounds[run.rounds.length - 1];
    await book.flush();
    for (const match of round) {
      if (!isOver(match)) await this.playMatch(run, match, run.rounds.length);
      if (!isOver(match)) return;
    }
    if (!this.runs.includes(run)) return;
    if (round.length === 1) this.finish(run);
    else {
      const through = round.map(winnerOf);
      run.rounds.push(Array.from({ length: through.length / 2 }, (_, i) => {
        const [a, b] = [through[2 * i], through[2 * i + 1]];
        return { a: a ?? b, b: a === null ? null : b, seed: newSeed() };
      }));
      run.nextRoundAt = book.now() + run.tournament.roundMinutes * MINUTE_MS;
    }
    book.changed();
    await book.tidy().catch(err => console.error('[Arenas] Failed to clear old match logs:', err));
    await book.flush();
  }

  /** The better seed goes through when nothing else decides it. The match is left as it was only when the server is stopping. */
  private async playMatch(run: ArenaTournamentRun, match: BracketMatch, round: number): Promise<void> {
    const { book } = this;
    const { arena, tournament } = run;
    const [a, b] = [match.a, match.b].map(id => (id === null ? undefined : book.team(id)));
    const games: { id: string; winner: 'a' | 'b' | null; hasLog: boolean }[] = [];
    const wins = (side: 'a' | 'b'): number => games.filter(({ winner }) => winner === side).length;
    const isPlayedOut = (): boolean => games.length >= TOURNAMENT_GAMES || wins('a') >= TOURNAMENT_WINS || wins('b') >= TOURNAMENT_WINS;
    if (book.canFight(a, arena) && book.canFight(b, arena)) {
      try {
        while (!isPlayedOut() && book.canFight(a, arena) && book.canFight(b, arena)) {
          const id = newId();
          const fought = await book.fight(a, b, arena, { id, arenaId: arena.id, seed: `${match.seed}:${games.length}` });
          if (!fought) return;
          games.push({ id, winner: fought.result.winner, hasLog: fought.hasLog });
        }
      } catch (err) {
        console.error(`[Arenas] A tournament match in ${arena.id} broke off; it stands as it is:`, err);
      }
      // A master reset meanwhile takes the tournament and its teams away.
      if (!this.runs.includes(run)) return;
      match.score = [wins('a'), wins('b')];
      for (const { id, winner, hasLog } of games) {
        book.addMatch({ id, arenaId: arena.id, at: book.now(), a: a.id, b: b.id, winner, ratingChange: 0, tournament: { name: tournament.name, round }, ...(hasLog ? { hasLog: true as const } : {}) });
      }
    }
    const [canA, canB] = [book.canFight(a, arena), book.canFight(b, arena)];
    if (isPlayedOut() || (canA && canB)) {
      const lead = wins('a') - wins('b') || seedOf(run, match.b) - seedOf(run, match.a);
      match.winner = lead > 0 ? 'a' : 'b';
    } else if (canA || canB) {
      match.winner = canA ? 'a' : 'b';
      if (match.b !== null) match.walkover = true;
    } else match.neither = true;
    book.changed();
  }

  private finish(run: ArenaTournamentRun): void {
    const places = new Map<string, number>();
    run.rounds.forEach((round, index) => {
      const place = 2 ** (run.rounds.length - index - 1) + 1;
      for (const match of round) for (const id of [match.a, match.b]) if (id !== null && id !== winnerOf(match)) places.set(id, place);
    });
    const champion = winnerOf(run.rounds[run.rounds.length - 1][0]);
    if (champion !== null) places.set(champion, 1);
    run.state = 'over';
    run.owed = this.resultsOf(run, places);
  }

  private resultsOf({ entrants, tournament: { rewards = [] } }: ArenaTournamentRun, places: ReadonlyMap<string, number>): ArenaResult[] {
    const { world } = this.book;
    return entrants.flatMap((teamId) => {
      const place = places.get(teamId) ?? null;
      const reward = place === null ? undefined : arenaRewardAt(rewards, place);
      const members = this.book.team(teamId)?.members ?? [];
      return members.filter(({ username }) => world.isPlayer(username) && !world.isStaff(username))
        .map(({ username }) => ({ username, place, cosmeticIds: reward ? [...reward.cosmeticIds] : [] }));
    });
  }

  /** Keeps the newest run of each tournament, for its bracket. */
  private dropOld(): void {
    const kept = this.runs.filter(run => run.state === 'open' || run.state === 'running' || run.owed || this.latest(run.arena.id, run.tournament.id) === run);
    if (kept.length === this.runs.length) return;
    this.book.state.tournaments = kept;
    this.book.changed();
  }
}

/** Names one run of a tournament by when its entries open. */
export function runIdOf(arenaId: string, tournamentId: string, startsAt: number): string {
  return JSON.stringify([arenaId, tournamentId, startsAt]);
}

export function winnerOf({ a, b, winner }: BracketMatch): string | null {
  return winner === 'a' ? a : winner === 'b' ? b : null;
}

function isOver({ winner, neither }: BracketMatch): boolean {
  return winner !== undefined || neither === true;
}

/** 0 for the best. The first round is drawn in a fixed order of seeds, which gives them back. */
function seedOf({ rounds: [first] }: ArenaTournamentRun, teamId: string | null): number {
  const drawn = first.flatMap(({ a, b }) => [a, b]);
  return Number(seedBracket(drawn.map((_, seed) => String(seed))).flat()[drawn.indexOf(teamId)]);
}
