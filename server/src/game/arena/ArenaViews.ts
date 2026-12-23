import { ARENA_LADDER_ROWS, ARENA_PROPOSAL_HOURS, ARENA_RULE_KEYS, currentOccurrence, nextStart, resolveArenaRules } from '@idle-party-rpg/shared';
import type {
  ArenaAdminStatus, ArenaBracketMatchView, ArenaDefinition, ArenaLadderRow, ArenaMatchSummary, ArenaNames, ArenaRules, ArenaTeamView, ArenaTournament, ArenaTournamentView, ArenaView,
} from '@idle-party-rpg/shared';
import { isIn } from './ArenaBook.js';
import type { ArenaBook } from './ArenaBook.js';
import { outcomeFor } from './ArenaRounds.js';
import { runIdOf, winnerOf } from './ArenaTournaments.js';
import type { ArenaTournaments } from './ArenaTournaments.js';
import type { ArenaTeam, ArenaTournamentRun, BracketMatch } from './ArenaStore.js';
import type { Arenas } from './Arenas.js';

const PROPOSAL_MS = ARENA_PROPOSAL_HOURS * 60 * 60_000;

export function arenaViews(arenas: readonly ArenaDefinition[], { parts: { book, rounds, tournaments } }: Arenas, username: string): ArenaView[] {
  return arenas.map((arena) => {
    const { rules, tournaments: _planned, ...shown } = arena;
    const active = book.activeTeams(arena.id);
    const mine = active.find(team => isIn(team, username));
    const ladder = ladderOf(book, active, mine);
    const own = ladder.find(row => row.own);
    const settings = resolveArenaRules(rules);
    return {
      ...shown,
      rules: Object.fromEntries(ARENA_RULE_KEYS.map(key => [key, settings[key]])) as unknown as ArenaRules,
      ...(arena.closed ? {} : { nextRoundAt: rounds.nextAt(arena) }),
      ...(mine ? { myTeam: teamView(book, mine, arena) } : {}),
      proposals: book.state.teams.filter(team => team.arenaId === arena.id && team.status === 'proposed' && isIn(team, username)).map(team => teamView(book, team, arena)),
      teams: active.length,
      ladder: ladder.slice(0, ARENA_LADDER_ROWS),
      ...(own ? { own } : {}),
      tournaments: tournamentViews(book, arena, tournaments, mine),
    };
  });
}

export function arenaStatus(arenas: readonly ArenaDefinition[], { parts: { book, rounds } }: Arenas): ArenaAdminStatus {
  const { teams, tournaments, rounds: saved } = book.state;
  const ids = new Set([...arenas.map(({ id }) => id), ...teams.map(({ arenaId }) => arenaId), ...tournaments.map(({ arena }) => arena.id)]);
  return {
    arenas: [...ids].map((id) => {
      const arena = arenas.find(other => other.id === id);
      const active = book.activeTeams(id);
      return {
        id, name: arena?.name ?? null, active: active.length,
        proposed: teams.filter(team => team.arenaId === id && team.status === 'proposed').length,
        sittingOut: arena ? active.filter(team => !book.canFight(team, arena)).length : active.length,
        ...(arena && !arena.closed ? { nextRoundAt: rounds.nextAt(arena) } : {}),
        matchesLeft: saved[id]?.pending.length ?? 0,
        tournaments: tournaments.filter(run => run.arena.id === id).map(({ tournament, state, entrants, owed }) => ({
          name: tournament.name, state, entrants: entrants.length, ...(owed ? { owed: owed.filter(({ cosmeticIds }) => cosmeticIds.length > 0).length } : {}),
        })),
      };
    }),
  };
}

/** The usernames of a team, null for each player who is gone. */
export function namesOf({ world }: ArenaBook, team: ArenaTeam | undefined): ArenaNames {
  return team?.members.map(({ username }) => (world.isPlayer(username) ? username : null)) ?? [];
}

/** Best first. Leaves out teams with staff in them and teams whose players are all gone. */
function ladderOf(book: ArenaBook, teams: readonly ArenaTeam[], mine: ArenaTeam | undefined): ArenaLadderRow[] {
  const rows: ArenaLadderRow[] = [];
  const shown = teams.map(team => ({ team, names: namesOf(book, team) }))
    .filter(({ team, names }) => names.some(name => name !== null) && !team.members.some(({ username }) => book.world.isStaff(username)))
    .sort((a, b) => b.team.rating - a.team.rating);
  for (const { team, names } of shown) {
    const above = rows[rows.length - 1];
    const { rating, wins, losses, draws } = team;
    rows.push({ rank: above?.rating === rating ? above.rank : rows.length + 1, names, rating, wins, losses, draws, ...(team === mine ? { own: true as const } : {}) });
  }
  return rows;
}

function teamView(book: ArenaBook, team: ArenaTeam, arena: ArenaDefinition): ArenaTeamView {
  const { id, captain, members, status, accepted, since, rating, wins, losses, draws } = team;
  const sitsOut = book.sitOutReasons(team, arena);
  return {
    id, captain, status: status === 'proposed' ? 'proposed' : 'active',
    members: members.map(({ username, gridPosition }) => {
      const fighter = book.world.fighter(username);
      return { username, gridPosition, accepted: accepted.includes(username), ...(fighter ? { className: fighter.className, level: fighter.level } : {}) };
    }),
    ...(status === 'proposed' ? { lapsesAt: since + PROPOSAL_MS } : {}),
    rating, wins, losses, draws,
    ...(sitsOut.length > 0 ? { sitsOut } : {}),
    matches: book.matchesOf(id).map((match): ArenaMatchSummary => {
      const side = match.a === id ? 'a' : 'b';
      return {
        id: match.id, at: match.at, foe: namesOf(book, book.team(side === 'a' ? match.b : match.a)), outcome: outcomeFor(side, match.winner),
        ratingChange: side === 'a' ? match.ratingChange : -match.ratingChange || 0,
        ...(match.tournament ? { tournament: match.tournament } : {}), ...(match.hasLog ? { hasLog: true as const } : {}),
      };
    }),
  };
}

/** The planned ones, then those that go on although a deploy has moved or removed them. */
function tournamentViews(book: ArenaBook, arena: ArenaDefinition, tournaments: ArenaTournaments, mine: ArenaTeam | undefined): ArenaTournamentView[] {
  const now = book.now();
  const others = new Set(tournaments.underWay(arena.id));
  const planned = (arena.tournaments ?? []).map((tournament) => {
    const window = arena.closed ? null : currentOccurrence(tournament.schedule, now);
    const opensAt = arena.closed || window ? null : nextStart(tournament.schedule, now);
    const current = window ? tournaments.run(runIdOf(arena.id, tournament.id, window.startsAt)) : undefined;
    const canEnter = window !== null && (!current || current.state === 'open');
    const latest = tournaments.latest(arena.id, tournament.id);
    const run = current ?? (canEnter && latest?.state === 'open' ? undefined : latest);
    if (run) others.delete(run);
    return tournamentView(book, tournament, run, mine, { opensAt, entriesUntil: canEnter ? window.endsAt : null });
  });
  return [...planned, ...[...others].map(run => tournamentView(book, run.tournament, run, mine, { opensAt: null, entriesUntil: null }))];
}

function tournamentView(
  book: ArenaBook, planned: ArenaTournament, run: ArenaTournamentRun | undefined, mine: ArenaTeam | undefined,
  { opensAt, entriesUntil }: { opensAt: number | null; entriesUntil: number | null },
): ArenaTournamentView {
  const shown = entriesUntil !== null && run?.state !== 'open' ? undefined : run;
  const closesAt = shown?.state === 'open' ? shown.closesAt : entriesUntil;
  const { id, name, maxTeams, roundMinutes, rewards = [] } = shown?.state === 'open' || shown?.state === 'running' ? shown.tournament : planned;
  const last = run?.state === 'over' ? run.rounds[run.rounds.length - 1]?.[0] : undefined;
  const champion = last && winnerOf(last);
  return {
    id, name, maxTeams, roundMinutes,
    rewards: rewards.map(({ toPlace, cosmeticIds }) => ({ toPlace, prizes: cosmeticIds.flatMap(cosmeticId => book.world.prize(cosmeticId) ?? []) })),
    ...(closesAt !== null ? { closesAt } : {}),
    ...(closesAt !== null && entriesUntil === null ? { entriesClosed: true as const } : {}),
    ...(opensAt !== null ? { opensAt } : {}),
    entrants: shown?.entrants.length ?? 0,
    ...(mine && shown?.entrants.includes(mine.id) ? { entered: true as const } : {}),
    ...(run?.state === 'running' ? { nextRoundAt: run.nextRoundAt } : {}),
    ...(run && run.rounds.length > 0 ? { rounds: bracketView(book, run.rounds, mine) } : {}),
    ...(champion ? { champion: namesOf(book, book.team(champion)) } : {}),
    ...(champion === null ? { noChampion: true as const } : {}),
    ...(run?.state === 'called_off' ? { calledOff: true as const } : {}),
  };
}

/** Rounds still to come are there without names. */
function bracketView(book: ArenaBook, rounds: readonly BracketMatch[][], mine: ArenaTeam | undefined): ArenaBracketMatchView[][] {
  const known = rounds.map(round => round.map(({ a, b, winner, neither, score, walkover }): ArenaBracketMatchView => ({
    a: a === null ? null : namesOf(book, book.team(a)),
    ...(b === null ? {} : { b: namesOf(book, book.team(b)) }),
    ...(winner ? { winner } : {}), ...(neither || a === null ? { neither: true as const } : {}), ...(score ? { score } : {}), ...(walkover ? { walkover } : {}),
    ...(mine && (a === mine.id || b === mine.id) ? { own: true as const } : {}),
  })));
  for (let size = (rounds[rounds.length - 1]?.length ?? 1) / 2; size >= 1; size /= 2) known.push(Array.from({ length: size }, () => ({ a: null, b: null })));
  return known;
}
