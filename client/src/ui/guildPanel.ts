import type { ClientSocialState, GuildInfo, GuildMemberEntry, GuildRank } from '@idle-party-rpg/shared';
import { GUILD_FOCUS_LABELS, GUILD_RANKS, GUILD_RANK_LABELS, MAX_GUILD_MEMBERS, guildRankAllows, guildRankOf, guildRanksToGive, outranks } from '@idle-party-rpg/shared';
import { guildTagHtml } from './guildTag';
import { escapeHtml } from './ItemIcon';

const LONG_DESCRIPTION_CHARS = 180;
const LONG_DESCRIPTION_LINES = 4;

export interface GuildMemberActions {
  changeRank: boolean;
  remove: boolean;
  moderate: boolean;
}

/** The player's own rank, or null outside a guild. */
export function ownGuildRank(social: ClientSocialState | null, self: string): GuildRank | null {
  if (!social?.guild) return null;
  const member = (social.guildMembers ?? []).find(m => m.username === self);
  return guildRankOf(social.guild, member ?? { username: self });
}

/** What the player may do to another member. The server decides again. */
export function guildMemberActions(guild: GuildInfo, own: GuildRank, member: GuildMemberEntry): GuildMemberActions {
  const rank = guildRankOf(guild, member);
  return {
    changeRank: guildRanksToGive(guild, own, rank).length > 0,
    remove: outranks(own, rank) && guildRankAllows(guild, own, 'kick'),
    moderate: outranks(own, rank) && guildRankAllows(guild, own, 'moderate_chat'),
  };
}

export function sortGuildMembers(guild: GuildInfo, members: readonly GuildMemberEntry[], online: ReadonlySet<string>): GuildMemberEntry[] {
  const rankOrder = (m: GuildMemberEntry): number => GUILD_RANKS.indexOf(guildRankOf(guild, m));
  return [...members].sort((a, b) =>
    Number(online.has(b.username)) - Number(online.has(a.username))
    || rankOrder(a) - rankOrder(b)
    || a.username.localeCompare(b.username));
}

export function guildRankBadgeHtml(rank: GuildRank): string {
  if (rank === 'member') return '';
  const tone = rank === 'leader' ? ' owner' : rank === 'officer' ? ' friend' : '';
  return `<span class="social-badge${tone}">${GUILD_RANK_LABELS[rank]}</span>`;
}

function writtenByHtml(username: string | undefined): string {
  if (!username) return '';
  const name = escapeHtml(username);
  return `<div class="social-guild-by">Written by <button type="button" class="social-user-name-clickable" data-username="${name}">${name}</button></div>`;
}

function isLong(description: string): boolean {
  return description.length > LONG_DESCRIPTION_CHARS || description.split('\n').length > LONG_DESCRIPTION_LINES;
}

/** The card at the top of the Guild panel: name, message of the day, description and the buttons this rank has. */
export function guildHeaderHtml(guild: GuildInfo, own: GuildRank, memberCount: number, onlineCount: number, descriptionOpen: boolean, hasGuildRooms = false, level?: number, hasGuildHall = false, canFurnishHall = false): string {
  const motd = guild.motd
    ? `<div class="social-guild-motd">
        <div class="social-guild-label">Message of the day</div>
        <div class="social-guild-text">${escapeHtml(guild.motd)}</div>
        ${writtenByHtml(guild.motdBy)}
      </div>`
    : '';
  const long = !!guild.description && isLong(guild.description);
  const description = guild.description
    ? `<div class="social-guild-about">
        <div class="social-guild-label">About</div>
        <div class="social-guild-text${long && !descriptionOpen ? ' clamped' : ''}">${escapeHtml(guild.description)}</div>
        ${long ? `<button type="button" class="social-guild-more" aria-expanded="${descriptionOpen}">${descriptionOpen ? 'Show less' : 'Show more'}</button>` : ''}
        ${writtenByHtml(guild.descriptionBy)}
      </div>`
    : '';
  const tool = (action: string, label: string): string =>
    `<button type="button" class="social-action-btn social-guild-tool" data-guild-tool="${action}">${label}</button>`;
  const tools = [
    tool('bank', 'Guild bank'),
    hasGuildRooms ? tool('rooms', 'Guild rooms') : '',
    hasGuildHall ? tool('hall', 'Guild hall') : '',
    canFurnishHall ? tool('furnish', 'Furnish the hall') : '',
    level === undefined ? '' : tool('progress', 'Level and perks'),
    tool('achievements', 'Achievements'),
    tool('log', 'Guild log'),
    own === 'leader' ? tool('manage', 'Manage guild') : guildRankAllows(guild, own, 'edit_info') ? tool('info', 'Edit guild page') : '',
  ].join('');
  return `
    <div class="social-guild-info">
      <div class="social-guild-name">${escapeHtml(guild.name)}${guildTagHtml(guild.tag)}</div>
      <div class="social-guild-leader">Leader: ${escapeHtml(guild.leaderUsername)}</div>
      ${level === undefined ? '' : `<div class="social-guild-leader social-guild-level">Guild level ${level}</div>`}
      <div class="social-guild-leader">${memberCount} / ${MAX_GUILD_MEMBERS} members, ${onlineCount} online</div>
      ${guild.focus ? `<div class="social-guild-leader">Focus: ${GUILD_FOCUS_LABELS[guild.focus]}</div>` : ''}
      ${motd}
      ${description}
    </div>
    <div class="social-guild-tools">${tools}</div>
  `;
}
