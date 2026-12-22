import type { AnalyticsRange } from './AnalyticsTypes.js';
import type { ItemRarity } from './ItemTypes.js';

/** Daily totals of what happens in the game, and the reports on them. See docs/architecture/analytics.md → Game totals. */

export const FIGHT_RESULTS = {
  win: 'Won',
  wipe: 'Wiped',
  stall: 'Stalled',
  retreat: 'Auto-retreated',
  run: 'Ran',
} as const;
export type FightResult = keyof typeof FIGHT_RESULTS;

export const PARTY_KINDS = {
  solo: 'Alone',
  hires: 'With hires only',
  party: 'With other players',
} as const;
export type PartyKind = keyof typeof PARTY_KINDS;

export const ITEM_OUTCOMES = {
  dropped: 'Dropped',
  reward: 'Rewarded',
  bought: 'Bought',
  made: 'Crafted',
  left: 'Left behind',
  equipped: 'Equipped',
  sold: 'Sold',
  salvaged: 'Salvaged',
  destroyed: 'Destroyed',
  used: 'Used up',
} as const;
export type ItemOutcome = keyof typeof ITEM_OUTCOMES;

export const GAME_EVENTS = {
  level_up: 'Levels gained',
  quest_done: 'Quests turned in',
  dungeon_entered: 'Dungeon runs started',
  dungeon_cleared: 'Dungeon runs cleared',
  dungeon_wiped: 'Dungeon runs lost',
  dungeon_left: 'Dungeon runs left early',
  party_joined: 'Party joins',
  party_left: 'Party leaves',
  guild_joined: 'Guild joins',
  guild_left: 'Guild leaves',
  gold_fights: 'Gold from fights',
  gold_quests: 'Gold from quests',
  gold_dungeons: 'Gold from dungeon rewards',
  gold_sold: 'Gold from selling items',
  gold_spent: 'Gold spent in shops and on artisans',
} as const;
export type GameEvent = keyof typeof GAME_EVENTS;

/** Matches every level band or every party kind. */
export const OUTCOME_ALL = 'all';

/** Below these the reports give no rate: a few players or fights say little. */
export const OUTCOME_MIN_PLAYERS = 3;
export const OUTCOME_MIN_FIGHTS = 20;
/** Gear counts as ignored when at least `gained` came in and under `equipShare` of it was put on. */
export const IGNORED_ITEM = { gained: 20, equipShare: 0.05 } as const;

export interface OutcomeXpSample {
  /** Most players on any one day of the period. Never more than the real number. */
  players: number;
  fights: number;
  wins: number;
  ms: number;
  /** Null when too few players took part. */
  xpPerHour: number | null;
}

export interface OutcomeXpCell extends OutcomeXpSample {
  className: string;
  /** A level band's label, or `OUTCOME_ALL`. */
  band: string;
  party: PartyKind | typeof OUTCOME_ALL;
  previous: OutcomeXpSample;
  /** XP per hour each day of the range; null on a day with too few players. */
  daily: (number | null)[];
}

export interface OutcomeXpSources {
  className: string;
  label: string;
  fights: number;
  quests: number;
  dungeons: number;
}

export interface OutcomeFightRow {
  id: string;
  label: string;
  fights: number;
  results: Record<FightResult, number>;
}

export interface OutcomePartyRow extends OutcomeFightRow {
  band: string;
}

export interface OutcomeItemRow {
  id: string;
  label: string;
  rarity: ItemRarity | null;
  /** Null for an item that isn't worn. */
  slot: string | null;
  counts: Record<ItemOutcome, number>;
  /** In bags and worn right now, whatever the range. */
  held: number;
  worn: number;
  ignored: boolean;
}

export interface OutcomeTotal {
  id: string;
  label: string;
  count: number;
  previous: number;
}

export interface OutcomeDayRow {
  /** UTC, `YYYY-MM-DD`. */
  day: string;
  fights: number;
  lost: number;
  ms: number;
  levels: number;
}

export interface OutcomeReport {
  rangeDays: AnalyticsRange;
  from: string;
  to: string;
  /** Days with a record in the range, and in the same number of days before it. */
  recordedDays: number;
  previousDays: number;
  minPlayers: number;
  minFights: number;
  levelBands: string[];
  classes: { id: string; label: string }[];
  daily: OutcomeDayRow[];
  fights: OutcomeFightRow;
  previousFights: OutcomeFightRow;
  totals: OutcomeTotal[];
  xp: OutcomeXpCell[];
  xpSources: OutcomeXpSources[];
  zones: OutcomeFightRow[];
  encounters: OutcomeFightRow[];
  floors: OutcomeFightRow[];
  rooms: OutcomeFightRow[];
  parties: OutcomePartyRow[];
  items: OutcomeItemRow[];
}

/** Share of fights the party lost, stalls included. Null when there are too few fights to say. */
export function wipeRate(row: Pick<OutcomeFightRow, 'fights' | 'results'>, minFights: number = OUTCOME_MIN_FIGHTS): number | null {
  return row.fights < Math.max(1, minFights) ? null : (row.results.wipe + row.results.stall) / row.fights;
}
