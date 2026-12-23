import { DICE_BETS, DICE_BET_IDS, DICE_ROLLS, diceLossPer100, dicePays, diceWinnings } from '@idle-party-rpg/shared';
import type { DiceBet, DiceTable, ServerDiceResultMessage } from '@idle-party-rpg/shared';

/** What the player has picked at a shop's dice table, and the last roll. */
export interface DiceView {
  stake: number;
  bet: DiceBet | null;
  result: ServerDiceResultMessage | null;
  rolling: boolean;
}

export interface DicePurse {
  gold: number;
  stakedToday: number;
  /** Why the player can't use the table at all. */
  locked?: string | null;
}

const gold = (amount: number): string => `${amount.toLocaleString()} gold`;

export function diceLeftToday(table: DiceTable, stakedToday: number): number {
  return Math.max(0, table.dailyStakeLimit - stakedToday);
}

function dayLimitText(table: DiceTable, stake: number, stakedToday: number): string | null {
  const left = diceLeftToday(table, stakedToday);
  if (left === 0) return 'You have staked all you can today.';
  if (left < table.stakes[0]) return `You can only stake ${gold(left)} more today, less than the smallest stake here.`;
  return stake > left ? `You can only stake ${gold(left)} more today.` : null;
}

/** Why this roll can't be made, or null. */
export function diceBlockedText(table: DiceTable, { stake, bet }: DiceView, { gold: purse, stakedToday, locked }: DicePurse): string | null {
  if (locked) return locked;
  const overLimit = dayLimitText(table, stake, stakedToday);
  if (overLimit) return overLimit;
  if (stake > purse) return 'Not enough gold for this stake.';
  return bet ? null : 'Pick a bet.';
}

function lossText(table: DiceTable): string {
  const [even, seven] = (['under', 'seven'] as const).map(bet => diceLossPer100(bet, dicePays(table, bet)));
  const loses = (loss: number) => `you lose about ${loss} of every 100 gold you stake`;
  return even === seven
    ? `The table always wins in the long run: on average ${loses(even)}.`
    : `The table always wins in the long run. On Under 7 and Over 7 ${loses(even)}, and on Exactly 7 about ${seven}, on average.`;
}

export function diceResultText({ dice, bet, stake, paid }: ServerDiceResultMessage): string {
  const rolled = `You rolled ${dice[0]} and ${dice[1]}, which makes ${dice[0] + dice[1]}.`;
  return paid > 0
    ? `${rolled} ${DICE_BETS[bet].label} wins: you get ${gold(paid)}, your ${stake.toLocaleString()} back and ${(paid - stake).toLocaleString()} more.`
    : `${rolled} ${DICE_BETS[bet].label} loses, and your ${gold(stake)} ${stake === 1 ? 'is' : 'are'} gone.`;
}

function betHtml(table: DiceTable, view: DiceView, bet: DiceBet): string {
  const { label, ways } = DICE_BETS[bet];
  return `<button type="button" class="dice-choice dice-bet" data-dice-bet="${bet}" data-focus-key="dice:bet:${bet}" aria-pressed="${view.bet === bet}">
    <span class="dice-bet-name">${label}</span>
    <span class="dice-bet-facts">
      <span>Wins ${ways} of ${DICE_ROLLS} rolls (${Math.round(100 * ways / DICE_ROLLS)}%)</span>
      <span>A win gives you ${gold(diceWinnings(table, bet, view.stake))}</span>
    </span>
  </button>`;
}

function stakeHtml(stake: number, picked: number): string {
  return `<button type="button" class="dice-choice dice-stake" data-dice-stake="${stake}" data-focus-key="dice:stake:${stake}" aria-pressed="${stake === picked}">${gold(stake)}</button>`;
}

function leftHtml(table: DiceTable, view: DiceView, purse: DicePurse): string {
  const limit = table.dailyStakeLimit.toLocaleString();
  const today = dayLimitText(table, view.stake, purse.stakedToday)
    ? `The limit is ${limit} gold a day.`
    : `You can stake ${gold(diceLeftToday(table, purse.stakedToday))} more today, of ${limit} a day.`;
  return [diceBlockedText(table, view, purse), today, 'The day starts at 00:00 UTC.'].filter(Boolean).join(' ');
}

export function diceTableHtml(table: DiceTable, view: DiceView, purse: DicePurse): string {
  const held = view.rolling || diceBlockedText(table, view, purse) !== null;
  const faces = view.result ? `<span class="dice-faces" aria-hidden="true">${view.result.dice.map(face => `<span class="dice-face">${face}</span>`).join('')}</span>` : '';
  return `<div class="dice-table">
    <p class="dice-rules">Two dice are rolled. Bet on what they add up to. It's for fun and for gold only.</p>
    <p class="dice-loss">${lossText(table)}</p>
    <div class="dice-group" role="group" aria-label="Your stake">${table.stakes.map(stake => stakeHtml(stake, view.stake)).join('')}</div>
    <div class="dice-group" role="group" aria-label="Your bet">${DICE_BET_IDS.map(bet => betHtml(table, view, bet)).join('')}</div>
    <div class="dice-result">${faces}<span>${view.rolling ? 'Rolling…' : view.result ? diceResultText(view.result) : ''}</span></div>
    <button type="button" class="item-popup-btn item-popup-btn-primary dice-roll" data-focus-key="dice:roll" aria-describedby="dice-left"${held ? ' aria-disabled="true"' : ''}>Roll for ${gold(view.stake)}</button>
    <p class="dice-left" id="dice-left">${leftHtml(table, view, purse)}</p>
  </div>`;
}
