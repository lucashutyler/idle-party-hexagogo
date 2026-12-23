import type { AnalyticsCount, AnalyticsRange } from './AnalyticsTypes.js';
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
  faction_tier_up: 'Faction tiers gained',
  faction_tier_down: 'Faction tiers lost',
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
  gold_bosses: 'Gold from timed bosses',
  gold_sold: 'Gold from selling items',
  gold_gifts: 'Gold from staff gifts',
  gold_guild_rooms: 'Gold from guild rooms, by mail',
  gold_guild_room_banks: 'Gold from guild rooms, into guild banks',
  gold_spent: 'Gold spent in shops',
  gold_artisans: 'Gold spent on artisans',
  gold_cosmetics: 'Gold spent on dyes and companions',
  gold_homes: 'Gold spent on homes',
  gold_guild_halls: 'Gold from guild banks spent on guild halls',
  gold_dice_staked: 'Gold staked at dice',
  gold_dice_won: 'Gold won back at dice',
  gold_waypoints: 'Gold spent on waypoint trips',
  gold_refunds: 'Gold back from cancelled artisan orders',
  gold_tips_offered: 'Commission tips set aside',
  gold_tips_earned: 'Commission tips earned',
  gold_tips_returned: 'Commission tips given back',
  gold_banked: 'Gold put in guild banks',
  gold_unbanked: 'Gold taken from guild banks',
  gold_trades_offered: 'Gold set aside in trades',
  gold_trades_earned: 'Gold received in trades',
  gold_trades_returned: 'Gold back from trades',
  gold_gifts_sent: 'Gold sent as gifts',
  gold_gifts_received: 'Gold taken from players\' gifts',
  gold_gifts_returned: 'Gold back from returned gifts',
  gold_discarded: 'Gold thrown away with returned mail',
  gold_market_paid: 'Gold paid on the Market',
  gold_market_earned: 'Gold earned on the Market',
  gold_market_fees: 'Market fees',
} as const;
export type GameEvent = keyof typeof GAME_EVENTS;

/** Why a player's gold changed: made by the game, taken out of it, given back, or passed between players. Tips, guild banks, trades, players' gifts and Market sales neither make nor lose gold, but the Market's fee takes some out. */
export const GOLD_FLOWS = {
  gold_fights: 'in',
  gold_quests: 'in',
  gold_dungeons: 'in',
  gold_bosses: 'in',
  gold_sold: 'in',
  gold_gifts: 'in',
  gold_guild_rooms: 'in',
  gold_guild_room_banks: 'in',
  gold_spent: 'out',
  gold_artisans: 'out',
  gold_cosmetics: 'out',
  gold_homes: 'out',
  gold_guild_halls: 'out',
  gold_dice_staked: 'out',
  gold_dice_won: 'back',
  gold_waypoints: 'out',
  gold_refunds: 'back',
  gold_tips_offered: 'passed_out',
  gold_tips_earned: 'passed_in',
  gold_tips_returned: 'passed_in',
  gold_banked: 'passed_out',
  gold_unbanked: 'passed_in',
  gold_trades_offered: 'passed_out',
  gold_trades_earned: 'passed_in',
  gold_trades_returned: 'passed_in',
  gold_gifts_sent: 'passed_out',
  gold_gifts_received: 'passed_in',
  gold_gifts_returned: 'passed_in',
  gold_discarded: 'out',
  gold_market_paid: 'passed_out',
  gold_market_earned: 'passed_in',
  gold_market_fees: 'out',
} as const satisfies Partial<Record<GameEvent, 'in' | 'out' | 'back' | 'passed_out' | 'passed_in'>>;
export type GoldReason = keyof typeof GOLD_FLOWS;
type ReasonsOf<Flow> = { [K in GoldReason]: typeof GOLD_FLOWS[K] extends Flow ? K : never }[GoldReason];
export type GoldGain = ReasonsOf<'in' | 'back' | 'passed_in'>;
export type GoldCost = ReasonsOf<'out' | 'passed_out'>;

/** Everywhere gold can be right now. */
export const GOLD_PLACES = {
  purses: 'Purses',
  banks: 'Guild banks',
  mail: 'Mailboxes, not taken yet',
  trades: 'Set aside in trades',
  tips: 'Set aside as commission tips',
} as const;
export type GoldPlace = keyof typeof GOLD_PLACES;

/** Matches every level band or every party kind. */
export const OUTCOME_ALL = 'all';

/** Below these the reports give no rate: a few players or fights say little. */
export const OUTCOME_MIN_PLAYERS = 3;
export const OUTCOME_MIN_FIGHTS = 20;
/** For an item's Market prices. */
export const OUTCOME_MIN_SALES = 5;
/** For shares and percentiles over characters. */
export const OUTCOME_MIN_CHARACTERS = 5;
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
  bosses: number;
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

export interface OutcomeGoldDay {
  /** UTC, `YYYY-MM-DD`. */
  day: string;
  made: number;
  spent: number;
  /** Refunds of artisan orders, whenever they were paid. */
  refunded: number;
}

/** What the characters active in the range hold right now. */
export interface OutcomePurseRow {
  /** A level band's label, or `OUTCOME_ALL`. */
  band: string;
  players: number;
  total: number;
  /** The richest tenth's part of `total`, at least one character. Null with the percentiles, for too few players. */
  topShare: number | null;
  percentiles: { p10: number; p25: number; median: number; p75: number; p90: number } | null;
}

export interface OutcomeMarketDay {
  /** UTC, `YYYY-MM-DD`. */
  day: string;
  sales: number;
  /** What buyers paid, the fee included. */
  gold: number;
  fees: number;
}

/** What one item, enhancements included, sells for on the Market. Prices are gold for one. */
export interface OutcomePriceRow {
  id: string;
  label: string;
  rarity: ItemRarity | null;
  listed: number;
  unsold: number;
  sales: number;
  units: number;
  gold: number;
  /** Null with fewer than `OUTCOME_MIN_SALES` sales in the period. */
  average: number | null;
  previousAverage: number | null;
  /** What one sells for at full value now. Null for an item no longer in the game. */
  value: number | null;
  /** The average on each day of the range, null on one without a sale. Empty when `average` is null. */
  daily: (number | null)[];
}

export interface OutcomeSkillRow {
  id: string;
  label: string;
  className: string;
  type: string;
  /** Null when only an item or set gives it. */
  unlockLevel: number | null;
  /** Active characters who could equip it, and who have. */
  available: number;
  equipped: number;
  /** Of those who have it equipped. */
  medianLevel: number | null;
  /** Times it was put in or taken out of a slot in the range. */
  equips: number;
  unequips: number;
  /** Enough characters could equip it and none does. */
  ignored: boolean;
}

export interface OutcomeTogetherDay {
  /** UTC, `YYYY-MM-DD`. */
  day: string;
  /** Different players seen online, and seen online in a party with another player. Never more than the real number. */
  players: number;
  partied: number;
  /** Minutes players were online, added up. */
  minutes: number;
  partiedMinutes: number;
  /** Players in the party of someone online, on average over that time. Null when nobody was. */
  averageSize: number | null;
}

/** Parties as they are now, when a member was here in the range. */
export interface OutcomeGroups {
  characters: number;
  partied: number;
  parties: number;
  /** Players per party, solo ones included. */
  averageSize: number | null;
  sizes: AnalyticsCount[];
  withHires: number;
  hires: AnalyticsCount[];
  /** Classes of parties with two or more players. */
  combos: AnalyticsCount[];
  daily: OutcomeTogetherDay[];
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
  gold: { daily: OutcomeGoldDay[]; purses: OutcomePurseRow[]; held: Record<GoldPlace, number> };
  market: { daily: OutcomeMarketDay[]; items: OutcomePriceRow[] };
  skills: OutcomeSkillRow[];
  groups: OutcomeGroups;
}

/** Share of the gold made that was taken out again, after what was given back. Null when none was made. */
export function goldTakenOut({ made, spent, refunded }: Omit<OutcomeGoldDay, 'day'>): number | null {
  return made > 0 ? Math.max(0, spent - refunded) / made : null;
}

/** `goldTakenOut` over a report's totals, for its period or the one before. */
export function goldShareTakenOut(totals: readonly OutcomeTotal[], period: 'count' | 'previous'): number | null {
  const total = (flow: typeof GOLD_FLOWS[GoldReason]): number => totals.reduce((sum, row) => (GOLD_FLOWS[row.id as GoldReason] === flow ? sum + row[period] : sum), 0);
  return goldTakenOut({ made: total('in'), spent: total('out'), refunded: total('back') });
}

/** Share of fights the party lost, stalls included. Null when there are too few fights to say. */
export function wipeRate(row: Pick<OutcomeFightRow, 'fights' | 'results'>, minFights: number = OUTCOME_MIN_FIGHTS): number | null {
  return row.fights < Math.max(1, minFights) ? null : (row.results.wipe + row.results.stall) / row.fights;
}
