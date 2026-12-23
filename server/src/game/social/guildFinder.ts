import { GUILD_LIST_PAGE_SIZE, GUILD_SIZE_RANGES, MAX_GUILD_MEMBERS } from '@idle-party-rpg/shared';
import type { GuildListQuery, GuildListing } from '@idle-party-rpg/shared';
import type { GuildData } from './GuildStore.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface GuildMemberFacts {
  online: boolean;
  /** Undefined for a player who isn't in the world. */
  level: number | undefined;
  lastActiveAt: number;
}

export function guildListing({ info, members }: GuildData, factsOf: (username: string) => GuildMemberFacts, now: number, level?: number): GuildListing {
  const facts = members.map(m => factsOf(m.username));
  const levels = facts.flatMap(f => (f.level === undefined ? [] : [f.level]));
  return {
    id: info.id,
    name: info.name,
    ...(info.tag ? { tag: info.tag } : {}),
    leaderUsername: info.leaderUsername,
    members: members.length,
    online: facts.filter(f => f.online).length,
    activeThisWeek: facts.filter(f => f.online || f.lastActiveAt > now - WEEK_MS).length,
    averageLevel: levels.length > 0 ? Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length) : 0,
    ...(level === undefined ? {} : { guildLevel: level }),
    ...(info.focus ? { focus: info.focus } : {}),
  };
}

function fits(listing: GuildListing, query: GuildListQuery): boolean {
  const search = query.search.toLowerCase();
  if (search && !listing.name.toLowerCase().includes(search) && !listing.tag?.toLowerCase().includes(search)) return false;
  if (query.focus !== 'any' && listing.focus !== query.focus) return false;
  if (query.activity === 'online' && listing.online === 0) return false;
  if (query.activity === 'week' && listing.activeThisWeek === 0) return false;
  if (query.size === 'any') return true;
  const [fewest, most] = GUILD_SIZE_RANGES[query.size];
  return listing.members >= fewest && listing.members <= most;
}

/** One page of the listed guilds that fit: those with room first, then the most active. */
export function findGuilds(
  guilds: readonly GuildData[],
  factsOf: (username: string) => GuildMemberFacts,
  query: GuildListQuery,
  now: number,
  levelOf: (guild: GuildData) => number | undefined = () => undefined,
): { guilds: GuildListing[]; total: number } {
  const isFull = (listing: GuildListing): boolean => listing.members >= MAX_GUILD_MEMBERS;
  const found = guilds
    .filter(guild => guild.info.listed !== false)
    .map(guild => guildListing(guild, factsOf, now, levelOf(guild)))
    .filter(listing => fits(listing, query))
    .sort((a, b) => Number(isFull(a)) - Number(isFull(b))
      || b.activeThisWeek - a.activeThisWeek
      || b.members - a.members
      || a.name.localeCompare(b.name));
  const start = query.page * GUILD_LIST_PAGE_SIZE;
  return { guilds: found.slice(start, start + GUILD_LIST_PAGE_SIZE), total: found.length };
}
