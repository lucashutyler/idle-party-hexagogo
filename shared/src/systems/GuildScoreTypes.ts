const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
/** 1970-01-05, the first Monday of the epoch. */
const FIRST_MONDAY_MS = 4 * DAY_MS;

/** Guilds sent for each order, besides the player's own. */
export const GUILD_LEADERBOARD_ROWS = 100;

/** Monday 00:00 UTC of the week `now` is in. */
export function guildWeekStart(now: number): number {
  return Math.floor((now - FIRST_MONDAY_MS) / WEEK_MS) * WEEK_MS + FIRST_MONDAY_MS;
}

export function guildWeekEnd(weekStart: number): number {
  return weekStart + WEEK_MS;
}

export type GuildScoreOrder = 'xp' | 'clears';

export interface GuildScoreRow {
  guildId: string;
  name: string;
  tag?: string;
  xp: number;
  /** Dungeons cleared; one run counts once however many members were in it. */
  clears: number;
  /** Null without any of that score. Equal scores share a rank. */
  xpRank: number | null;
  clearsRank: number | null;
}

export interface GuildScoreTable {
  weekStart: number;
  rows: GuildScoreRow[];
}

export interface ClientRequestGuildLeaderboardMessage {
  type: 'request_guild_leaderboard';
}

export interface ServerGuildLeaderboardMessage {
  type: 'guild_leaderboard';
  current: GuildScoreTable;
  /** The last finished week; null until there has been one. */
  last: GuildScoreTable | null;
}
