import { ARENA_RECENT_OPPONENTS, ARENA_SEASON_OPPONENTS, pairTeams, ratingChange } from '@idle-party-rpg/shared';
import type { ArenaDefinition, ArenaOutcome } from '@idle-party-rpg/shared';
import { newId, newSeed } from './ArenaBook.js';
import type { ArenaBook } from './ArenaBook.js';
import type { ArenaPairing, ArenaRound, ArenaTeam } from './ArenaStore.js';

const MINUTE_MS = 60_000;

/** One team's share of a match that is over and saved. */
export interface ArenaMatchReport {
  arena: ArenaDefinition;
  matchId: string;
  teamId: string;
  foeId: string;
  outcome: ArenaOutcome;
  ratingChange: number;
}

export function outcomeFor(side: 'a' | 'b', winner: 'a' | 'b' | null): ArenaOutcome {
  return winner === null ? 'draw' : winner === side ? 'won' : 'lost';
}

/** The matches between teams of similar rating, every `roundMinutes`. */
export class ArenaRounds {
  constructor(private readonly book: ArenaBook, private readonly report: (matches: readonly ArenaMatchReport[]) => void) {}

  isUnderWay(arenaId: string): boolean {
    return (this.book.state.rounds[arenaId]?.pending.length ?? 0) > 0;
  }

  nextAt({ roundMinutes }: ArenaDefinition): number {
    const length = roundMinutes * MINUTE_MS;
    return (Math.floor(this.book.now() / length) + 1) * length;
  }

  /** Fights what is left of the round under way, or else starts the next one when it is due and may start. */
  async tick(arena: ArenaDefinition, mayStart: boolean): Promise<void> {
    const round = this.roundOf(arena);
    if (round.pending.length === 0) {
      if (!mayStart || arena.closed || !this.isDue(arena, round)) return;
      this.pair(arena, round);
    }
    if (round.pending.length > 0) await this.fightOut(arena);
  }

  /** The first round comes at the next turn of the clock, and so does the first after a change of `roundMinutes`. */
  private roundOf(arena: ArenaDefinition): ArenaRound {
    const { rounds } = this.book.state;
    const index = this.indexNow(arena);
    const round = rounds[arena.id];
    const isCurrent = round && (round.pending.length > 0 || (round.roundMinutes === arena.roundMinutes && round.index <= index));
    if (!isCurrent) {
      rounds[arena.id] = { index, roundMinutes: arena.roundMinutes, pending: [] };
      this.book.changed();
    }
    return rounds[arena.id];
  }

  private isDue(arena: ArenaDefinition, { index }: ArenaRound): boolean {
    return index < this.indexNow(arena);
  }

  private indexNow({ roundMinutes }: ArenaDefinition): number {
    return Math.floor(this.book.now() / (roundMinutes * MINUTE_MS));
  }

  private pair(arena: ArenaDefinition, round: ArenaRound): void {
    const teams = this.book.activeTeams(arena.id).filter(team => this.book.canFight(team, arena));
    const pairs = pairTeams(teams.map(({ id, rating, members, recentOpponents, satOutAt }) => ({ id, rating, members: members.map(({ username }) => username), recentOpponents, satOutAt })));
    const paired = new Set(pairs.flat());
    for (const team of teams) if (!paired.has(team.id)) team.satOutAt = this.book.now();
    round.index = this.indexNow(arena);
    round.pending = pairs.map(([a, b]) => ({ id: newId(), a, b, seed: newSeed() }));
    this.book.changed();
  }

  /** The pairings are on disk before the first match, so a restart goes on with them and nothing is fought twice. */
  private async fightOut(arena: ArenaDefinition): Promise<void> {
    const { book } = this;
    await book.flush();
    const reports: ArenaMatchReport[] = [];
    for (let next = this.next(arena.id); next && !book.stopped; next = this.next(arena.id)) {
      reports.push(...await this.fightNext(arena, next));
    }
    if (reports.length === 0) return;
    await book.tidy().catch(err => console.error('[Arenas] Failed to clear old match logs:', err));
    await book.flush().catch(err => console.error('[Arenas] Failed to save a round; trying again soon:', err));
    this.report(reports);
  }

  private next(arenaId: string): ArenaPairing | undefined {
    return this.book.state.rounds[arenaId]?.pending[0];
  }

  private async fightNext(arena: ArenaDefinition, pairing: ArenaPairing): Promise<ArenaMatchReport[]> {
    const { book } = this;
    const [a, b] = [book.team(pairing.a), book.team(pairing.b)];
    let fought: Awaited<ReturnType<ArenaBook['fight']>> = null;
    if (book.canFight(a, arena) && book.canFight(b, arena)) {
      try {
        fought = await book.fight(a, b, arena, { id: pairing.id, arenaId: arena.id, seed: pairing.seed });
        if (!fought) return [];
      } catch (err) {
        console.error(`[Arenas] A match in ${arena.id} broke off and doesn't count:`, err);
      }
    }
    // A master reset meanwhile takes the round and its teams away.
    if (this.next(arena.id) !== pairing) return [];
    book.state.rounds[arena.id].pending.shift();
    book.changed();
    if (!a || !b || !fought) return [];
    const { result: { winner }, hasLog } = fought;
    const change = ratingChange(a.rating, b.rating, winner === 'a' ? 1 : winner === 'b' ? 0 : 0.5);
    const reports: ArenaMatchReport[] = ([['a', a, b, change], ['b', b, a, -change || 0]] as const).map(([side, team, foe, gain]) =>
      ({ arena, matchId: pairing.id, teamId: team.id, foeId: foe.id, outcome: outcomeFor(side, winner), ratingChange: gain }));
    this.record(a, reports[0]);
    this.record(b, reports[1]);
    book.addMatch({ id: pairing.id, arenaId: arena.id, at: book.now(), a: a.id, b: b.id, winner, ratingChange: change, ...(hasLog ? { hasLog: true as const } : {}) });
    return reports;
  }

  private record(team: ArenaTeam, { foeId, outcome, ratingChange: change }: ArenaMatchReport): void {
    team.rating += change;
    if (outcome === 'won') team.wins++;
    else if (outcome === 'lost') team.losses++;
    else team.draws++;
    team.recentOpponents = [foeId, ...team.recentOpponents.filter(id => id !== foeId)].slice(0, ARENA_RECENT_OPPONENTS);
    if (!team.opponents.includes(foeId) && team.opponents.length < ARENA_SEASON_OPPONENTS) team.opponents.push(foeId);
  }
}
