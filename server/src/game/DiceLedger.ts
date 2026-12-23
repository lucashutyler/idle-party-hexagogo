import { randomInt } from 'crypto';
import { guildBankDay } from '@idle-party-rpg/shared';
import type { DiceDay } from '@idle-party-rpg/shared';
import { isJsonObject } from './JsonFiles.js';

export type RollDice = () => [number, number];

export const rollDice: RollDice = () => [randomInt(1, 7), randomInt(1, 7)];

/** What one player has staked at dice today. */
export class DiceLedger {
  private entry: DiceDay = { day: 0, staked: 0 };

  static fromSave(saved: unknown): DiceLedger {
    const ledger = new DiceLedger();
    if (!isJsonObject(saved)) return ledger;
    const { day, staked } = saved;
    if (Number.isSafeInteger(day) && Number.isSafeInteger(staked) && (staked as number) > 0) ledger.entry = { day: day as number, staked: staked as number };
    return ledger;
  }

  /** Undefined once the day is over, so older saves stay as they were. */
  toSave(now = Date.now()): DiceDay | undefined {
    return this.stakedToday(now) > 0 ? { ...this.entry } : undefined;
  }

  stakedToday(now = Date.now()): number {
    return this.entry.day === guildBankDay(now) ? this.entry.staked : 0;
  }

  add(stake: number, now = Date.now()): void {
    this.entry = { day: guildBankDay(now), staked: this.stakedToday(now) + stake };
  }
}
