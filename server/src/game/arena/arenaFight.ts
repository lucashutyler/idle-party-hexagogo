import { MAX_ARENA_LOG_LINES, createDuel, createRng, seedFromKey, stepDuel } from '@idle-party-rpg/shared';
import type { ArenaMatchLog, DuelRules, PartyCombatantInit } from '@idle-party-rpg/shared';
import type { SteppedFight } from '../DuelQueue.js';

export type ArenaFightResult = Pick<ArenaMatchLog, 'winner' | 'reason' | 'durationMs' | 'log' | 'cut'>;

export interface ArenaFight extends SteppedFight {
  /** Null until it is done. */
  readonly result: ArenaFightResult | null;
}

/** One match through the guild war's duel code. The same teams, rules and seed always give the same match; the seed picks the sides too. */
export function createArenaFight(a: readonly PartyCombatantInit[], b: readonly PartyCombatantInit[], rules: DuelRules, seed: string): ArenaFight {
  const isSwapped = createRng(seedFromKey(`${seed}:sides`))() < 0.5;
  const duel = isSwapped ? createDuel(b, a, rules) : createDuel(a, b, rules);
  const rng = createRng(seedFromKey(seed));
  const log: ArenaMatchLog['log'] = [];
  let isCut = false;
  return {
    get done() { return duel.result !== null; },
    get result() {
      if (!duel.result) return null;
      const { winner, reason, durationMs } = duel.result;
      const side = isSwapped && winner ? (winner === 'a' ? 'b' : 'a') : winner;
      return { winner: side, reason, durationMs, log, ...(isCut ? { cut: true as const } : {}) };
    },
    advance(maxSteps) {
      for (let left = maxSteps; left > 0 && !duel.result; left--) {
        const { logEntries, logKinds } = stepDuel(duel, rng);
        logEntries.forEach((text, i) => log.push({ text, kind: logKinds[i] }));
        if (log.length > MAX_ARENA_LOG_LINES) {
          log.splice(0, log.length - MAX_ARENA_LOG_LINES);
          isCut = true;
        }
      }
    },
  };
}
