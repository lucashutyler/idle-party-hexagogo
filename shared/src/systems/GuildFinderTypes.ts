import { stripTextDirectionControls } from './TextControls.js';

export const GUILD_FOCUSES = ['relaxed', 'social', 'leveling', 'dungeons', 'crafting', 'new_players'] as const;
export type GuildFocus = typeof GUILD_FOCUSES[number];

export const GUILD_FOCUS_LABELS: Readonly<Record<GuildFocus, string>> = {
  relaxed: 'Relaxed',
  social: 'Social',
  leveling: 'Leveling',
  dungeons: 'Dungeons',
  crafting: 'Crafting and trading',
  new_players: 'New players welcome',
};

export const GUILD_SIZES = ['any', 'small', 'medium', 'large'] as const;
export type GuildSizeFilter = typeof GUILD_SIZES[number];
export const GUILD_ACTIVITIES = ['any', 'online', 'week'] as const;
export type GuildActivityFilter = typeof GUILD_ACTIVITIES[number];

/** Fewest and most members in each size. */
export const GUILD_SIZE_RANGES: Readonly<Record<Exclude<GuildSizeFilter, 'any'>, readonly [number, number]>> = {
  small: [1, 10],
  medium: [11, 25],
  large: [26, Infinity],
};

export const GUILD_LIST_PAGE_SIZE = 20;
const MAX_GUILD_SEARCH = 20;
const MAX_GUILD_LIST_PAGE = 10_000;

export interface GuildListQuery {
  /** Part of a guild's name or tag. */
  search: string;
  size: GuildSizeFilter;
  activity: GuildActivityFilter;
  focus: GuildFocus | 'any';
  /** From 0. */
  page: number;
}

export const DEFAULT_GUILD_LIST_QUERY: Readonly<GuildListQuery> = { search: '', size: 'any', activity: 'any', focus: 'any', page: 0 };

/** One guild in the finder. */
export interface GuildListing {
  id: string;
  name: string;
  tag?: string;
  leaderUsername: string;
  members: number;
  online: number;
  /** Members who are on now or came online in the last 7 days. */
  activeThisWeek: number;
  averageLevel: number;
  /** The guild's own level; absent in a world without guild levels. */
  guildLevel?: number;
  focus?: GuildFocus;
}

export function isGuildFocus(value: unknown): value is GuildFocus {
  return (GUILD_FOCUSES as readonly unknown[]).includes(value);
}

function pick<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  return (options as readonly unknown[]).includes(value) ? value as T : fallback;
}

/** Anything unreadable falls back to no filter. */
export function parseGuildListQuery(value: unknown): GuildListQuery {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const page = typeof v.page === 'number' && Number.isInteger(v.page) ? v.page : 0;
  return {
    search: typeof v.search === 'string' ? stripTextDirectionControls(v.search).trim().slice(0, MAX_GUILD_SEARCH) : '',
    size: pick(GUILD_SIZES, v.size, 'any'),
    activity: pick(GUILD_ACTIVITIES, v.activity, 'any'),
    focus: isGuildFocus(v.focus) ? v.focus : 'any',
    page: Math.min(Math.max(page, 0), MAX_GUILD_LIST_PAGE),
  };
}

export interface ClientRequestGuildListMessage {
  type: 'request_guild_list';
  query: GuildListQuery;
}

/** Leader only. A null focus clears it. */
export interface ClientSetGuildListingMessage {
  type: 'set_guild_listing';
  listed: boolean;
  focus: GuildFocus | null;
}

export interface ServerGuildListMessage {
  type: 'guild_list';
  /** What was asked, so a late answer to an older question can be told apart. */
  query: GuildListQuery;
  guilds: GuildListing[];
  /** Guilds that fit the filters, over every page. */
  total: number;
}
