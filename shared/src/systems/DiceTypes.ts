import { MAX_GOLD } from './CharacterStats.js';
import { reputationRequirementProblems } from './FactionTypes.js';
import type { ReputationRequirement } from './FactionTypes.js';
import { hasKey, isBetween, isFields, isWhole, unknownFields } from './FieldChecks.js';

/** Bets on what two dice add up to, and how many of the 36 equally likely rolls win each. */
export const DICE_BETS = {
  under: { label: 'Under 7', ways: 15 },
  seven: { label: 'Exactly 7', ways: 6 },
  over: { label: 'Over 7', ways: 15 },
} as const;
export type DiceBet = keyof typeof DICE_BETS;
export const DICE_BET_IDS = Object.keys(DICE_BETS) as DiceBet[];
export const DICE_ROLLS = 36;

/** A shop's dice game, for gold and nothing else. See docs/architecture/content.md → Dice tables. */
export interface DiceTable {
  /** What a player can stake on one roll. */
  stakes: number[];
  /** The most gold a player can stake in a UTC day, over every table. */
  dailyStakeLimit: number;
  /** What a won bet on Under 7 or Over 7 gives back in all, for each gold staked. */
  evenPays: number;
  /** The same for Exactly 7. */
  sevenPays: number;
  /** Standing needed to play. */
  requiredReputation?: ReputationRequirement;
}

/** Gold staked so far on one UTC day. */
export interface DiceDay {
  day: number;
  staked: number;
}

export interface ClientPlayDiceMessage {
  type: 'play_dice';
  stake: number;
  bet: DiceBet;
  /** What the player was shown a win pays for each gold. A table that now pays less refuses the roll. */
  seenPays: number;
}

export interface ServerDiceResultMessage {
  type: 'dice_result';
  dice: [number, number];
  bet: DiceBet;
  stake: number;
  /** Gold given back in all: 0 when lost. */
  paid: number;
}

export const MAX_DICE_STAKES = 4;
/** Every bet has to give back less than this share of what is staked, so that a table always takes gold out. */
export const MAX_DICE_RETURN = 0.95;

export function isDiceBet(value: unknown): value is DiceBet {
  return hasKey(DICE_BETS, value);
}

export function dicePays(table: DiceTable, bet: DiceBet): number {
  return bet === 'seven' ? table.sevenPays : table.evenPays;
}

/** Gold a won bet gives back in all, the stake included. */
export function diceWinnings(table: DiceTable, bet: DiceBet, stake: number): number {
  return Math.round(stake * dicePays(table, bet));
}

export function diceBetWins(bet: DiceBet, [a, b]: readonly [number, number]): boolean {
  const total = a + b;
  return bet === 'seven' ? total === 7 : bet === 'under' ? total < 7 : total > 7;
}

/** Share of the gold staked on this bet that comes back on average. */
export function diceReturn(bet: DiceBet, pays: number): number {
  return pays * DICE_BETS[bet].ways / DICE_ROLLS;
}

/** Of every 100 gold staked on this bet, how much is lost on average. Rounded up, so it never sounds better than it is. */
export function diceLossPer100(bet: DiceBet, pays: number): number {
  return Math.ceil(Number((100 * (1 - diceReturn(bet, pays))).toFixed(6)));
}

/** What is wrong with a dice table, from any source. */
export function diceTableProblems(table: unknown): string[] {
  if (!isFields(table)) return ['diceTable must be { stakes, dailyStakeLimit, evenPays, sevenPays }, or left out.'];
  const { stakes, dailyStakeLimit, evenPays, sevenPays } = table;
  const problems = [
    ...unknownFields(table, ['stakes', 'dailyStakeLimit', 'evenPays', 'sevenPays', 'requiredReputation'], 'diceTable'),
    ...reputationRequirementProblems(table.requiredReputation).map(problem => `diceTable.${problem}`),
  ];
  const goodLimit = isWhole(dailyStakeLimit, 1, MAX_GOLD);
  if (!goodLimit) problems.push(`diceTable.dailyStakeLimit must be a whole number from 1 to ${MAX_GOLD}.`);
  const goodStakes = Array.isArray(stakes) && stakes.length >= 1 && stakes.length <= MAX_DICE_STAKES
    && stakes.every((stake, i) => isWhole(stake, 1, MAX_GOLD) && (i === 0 || stake > stakes[i - 1]));
  if (!goodStakes) problems.push(`diceTable.stakes must be 1 to ${MAX_DICE_STAKES} whole numbers of 1 or more, smallest first and each once.`);
  else if (goodLimit && stakes.some(stake => stake > dailyStakeLimit)) problems.push('diceTable.stakes has one above the dailyStakeLimit, which nobody could use.');
  for (const [key, bet, pays] of [['evenPays', 'under', evenPays], ['sevenPays', 'seven', sevenPays]] as const) {
    const limit = MAX_DICE_RETURN * DICE_ROLLS / DICE_BETS[bet].ways;
    if (!isBetween(pays, 0, Number.MAX_SAFE_INTEGER) || pays <= 1 || diceReturn(bet, pays) >= MAX_DICE_RETURN) {
      problems.push(`diceTable.${key} must be more than 1 and less than ${limit.toFixed(2)}, so that players lose gold on average.`);
    } else if (goodStakes && stakes.some(stake => Math.abs(stake * pays - Math.round(stake * pays)) > 1e-6)) {
      problems.push(`diceTable.${key} must pay whole gold for every stake.`);
    }
  }
  return problems;
}
