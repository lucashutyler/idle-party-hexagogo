import type { CombatLineKind } from './BattleTypes.js';
import type { PartyCombatantInit } from './CombatEngine.js';
import { seedFromKey } from './Forecast.js';
import { createRng } from './combat/CombatRng.js';
import { DEFAULT_DUEL_RULES, createDuel, stepDuel } from './combat/Duel.js';
import type { Duel, DuelResult, DuelRules } from './combat/Duel.js';

/** Lines kept of one match. */
export const MAX_MATCH_LOG_LINES = 3000;

export interface BracketEntrant {
  id: string;
  /** Its fighters' levels added up. */
  levels: number;
}

export interface BracketPairing {
  /** From 1. */
  round: number;
  a: string;
  b: string;
}

export interface Bracket {
  /** The match to settle now, the same one until it is; null once there is a winner. */
  readonly current: BracketPairing | null;
  readonly winner: string | null;
  settle(winnerId: string): void;
}

/** Single elimination: the lowest levels sit out the first round, and the weakest meet each other. Equal levels are ordered by `rng`. */
export function createBracket(entrants: readonly BracketEntrant[], rng: () => number): Bracket {
  const seeded = entrants
    .map(({ id, levels }) => ({ id, levels, tie: rng() }))
    .sort((x, y) => x.levels - y.levels || x.tie - y.tie)
    .map(({ id }) => id);
  let round = 1;
  const byes = nextPowerOfTwo(seeded.length) - seeded.length;
  let through = seeded.slice(0, byes);
  let waiting = seeded.slice(byes);

  const settleRound = (): void => {
    if (waiting.length > 0 || through.length < 2) return;
    waiting = through;
    through = [];
    round++;
  };
  settleRound();

  return {
    get current() { return waiting.length > 1 ? { round, a: waiting[0], b: waiting[1] } : null; },
    get winner() { return waiting.length + through.length === 1 ? (waiting[0] ?? through[0]) : null; },
    settle(winnerId) {
      if (waiting.length < 2 || !waiting.slice(0, 2).includes(winnerId)) throw new Error(`${winnerId} is not in this match.`);
      through.push(winnerId);
      waiting = waiting.slice(2);
      settleRound();
    },
  };
}

function nextPowerOfTwo(n: number): number {
  let power = 1;
  while (power < n) power *= 2;
  return power;
}

export interface WarTeam {
  guildId: string;
  fighters: readonly PartyCombatantInit[];
}

export interface WarLogLine {
  text: string;
  kind: CombatLineKind;
}

export interface WarMatch {
  /** 1 and up in the attackers' bracket; the last match, against the holder, has none. */
  round: number | null;
  /** In the last match, the attacker. */
  a: string;
  b: string;
  winner: string;
  result: DuelResult;
  log: WarLogLine[];
}

export interface RoomBattle {
  readonly done: boolean;
  /** Who has the room afterwards, once done. Null when nobody fought for it and nobody defended it. */
  readonly winner: string | null;
  readonly matches: readonly WarMatch[];
  /** Fights on for up to `maxSteps` combat steps. */
  advance(maxSteps: number): void;
}

export interface RoomBattleSetup {
  attackers: readonly WarTeam[];
  /** The guild holding the room, if it has a team there. */
  holder?: WarTeam;
  rules?: DuelRules;
  /** The same seed and teams always give the same battle. Keep it on the server: whoever has it can work out the result. */
  seed: string;
}

export function teamLevels({ fighters }: WarTeam): number {
  return fighters.reduce((sum, f) => sum + f.level, 0);
}

/** A room's whole battle, fought a slice at a time: the attackers' bracket, then its winner against the holder. */
export function createRoomBattle({ attackers, holder: holding, rules = DEFAULT_DUEL_RULES, seed }: RoomBattleSetup): RoomBattle {
  const holder = holding && holding.fighters.length > 0 ? holding : undefined;
  const teams = new Map(attackers.filter(t => t.fighters.length > 0).map(t => [t.guildId, t]));
  const bracket = createBracket([...teams.values()].map(t => ({ id: t.guildId, levels: teamLevels(t) })), createRng(seedFromKey(`${seed}:bracket`)));
  const matches: WarMatch[] = [];
  let current: { round: number | null; a: WarTeam; b: WarTeam; duel: Duel; rng: () => number; log: WarLogLine[] } | null = null;
  let done = false;
  let winner: string | null = null;

  const open = (round: number | null, a: WarTeam, b: WarTeam): void => {
    const matchRules = round === null ? rules : { ...rules, headStartSeconds: 0 };
    current = { round, a, b, duel: createDuel(a.fighters, b.fighters, matchRules), rng: createRng(seedFromKey(`${seed}:${matches.length}`)), log: [] };
  };

  const next = (): void => {
    const pairing = bracket.current;
    if (pairing) {
      open(pairing.round, teams.get(pairing.a)!, teams.get(pairing.b)!);
    } else if (holder && bracket.winner !== null && matches[matches.length - 1]?.round !== null) {
      open(null, teams.get(bracket.winner)!, holder);
    } else {
      done = true;
      const last = matches[matches.length - 1];
      winner = last?.round === null ? last.winner : bracket.winner ?? holder?.guildId ?? null;
    }
  };

  const finish = (result: DuelResult): void => {
    const { round, a, b, rng, log } = current!;
    const matchWinner = result.winner ? { a, b }[result.winner] : round === null ? b : tieWinner(a, b, rng);
    matches.push({ round, a: a.guildId, b: b.guildId, winner: matchWinner.guildId, result, log });
    if (round !== null) bracket.settle(matchWinner.guildId);
    current = null;
    next();
  };

  next();
  return {
    matches,
    get done() { return done; },
    get winner() { return winner; },
    advance(maxSteps) {
      for (let left = maxSteps; left > 0 && current; left--) {
        const { duel, rng, log } = current;
        const { logEntries, logKinds } = stepDuel(duel, rng);
        logEntries.forEach((text, i) => {
          if (log.length < MAX_MATCH_LOG_LINES) log.push({ text, kind: logKinds[i] });
        });
        if (duel.result) finish(duel.result);
      }
    },
  };
}

function tieWinner(a: WarTeam, b: WarTeam, rng: () => number): WarTeam {
  const gap = teamLevels(a) - teamLevels(b);
  if (gap !== 0) return gap < 0 ? a : b;
  return rng() < 0.5 ? a : b;
}
