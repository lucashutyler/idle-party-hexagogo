import type { FightResult, GameEvent, ItemOutcome } from '@idle-party-rpg/shared';

export interface OutcomeFighter {
  username: string;
  className: string;
  level: number;
}

export interface FightOutcome {
  result: FightResult;
  /** Real time, from the combat clock. */
  ms: number;
  /** The players in the fight; hires are only counted. */
  fighters: readonly OutcomeFighter[];
  hires: number;
  /** A floor of a dungeon, or a room and the encounter table entry the pack came from, with `boss` when a timed boss stood in for the room's own monsters. */
  place: { dungeonId: string; floor: number } | { tileId: string; zoneId: string; encounterId: string; boss?: true };
}

/** Hears what happened in the game, after it happened. Implementations never throw. See docs/architecture/analytics.md → Game totals. */
export interface GameOutcomeSink {
  fight(fight: FightOutcome): void;
  /** XP one player kept from a fight, with `fight`'s fighters and hires. */
  fightXp(fighter: OutcomeFighter, fighters: number, hires: number, xp: number): void;
  rewardXp(username: string, className: string, source: 'quest' | 'dungeon' | 'boss', xp: number): void;
  item(username: string, itemId: string, outcome: ItemOutcome, count?: number): void;
  /** A player's own change to their slots. */
  skill(username: string, skillId: string, change: 'equips' | 'unequips'): void;
  /** One lot sold on the Market, for `gold` before the fee. Left out when either player is. */
  marketSale(buyer: string, seller: string, itemId: string, units: number, gold: number): void;
  /** Units put on the Market, or taken off it without a sale. */
  marketListing(seller: string, itemId: string, change: 'listed' | 'unsold', units: number): void;
  /** Left out only when all of `usernames` are. */
  event(usernames: Iterable<string>, event: GameEvent, count?: number): void;
  /** Something that happened to a guild. Left out only when all of `members` are. */
  guildEvent(members: readonly string[], event: GameEvent, count?: number): void;
}
