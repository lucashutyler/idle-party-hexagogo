import { stripTextDirectionControls } from './TextControls.js';

/** Highest first. */
export const GUILD_RANKS = ['leader', 'officer', 'member', 'recruit'] as const;
export type GuildRank = typeof GUILD_RANKS[number];
/** Ranks a player can be given; `leader` only changes hands. */
export type AssignableGuildRank = Exclude<GuildRank, 'leader'>;
/** Ranks a new member can start at. */
export type GuildJoinRank = 'member' | 'recruit';
export type GuildPermission = 'invite' | 'kick' | 'promote' | 'edit_info';
export type GuildPermissions = Record<AssignableGuildRank, GuildPermission[]>;

export const GUILD_RANK_LABELS: Readonly<Record<GuildRank, string>> = {
  leader: 'Leader',
  officer: 'Officer',
  member: 'Member',
  recruit: 'Recruit',
};

export const GUILD_PERMISSION_LABELS: Readonly<Record<GuildPermission, string>> = {
  invite: 'Invite players',
  kick: 'Remove lower ranks',
  promote: 'Change lower ranks',
  edit_info: 'Edit the message and description',
};

export const ASSIGNABLE_GUILD_RANKS: readonly AssignableGuildRank[] = ['officer', 'member', 'recruit'];

/** What each rank can be allowed to do: a permission that could never reach anyone below the rank is left out. */
export const GRANTABLE_GUILD_PERMISSIONS: Readonly<Record<AssignableGuildRank, readonly GuildPermission[]>> = {
  officer: ['invite', 'kick', 'promote', 'edit_info'],
  member: ['invite', 'kick', 'edit_info'],
  recruit: ['invite', 'edit_info'],
};

export const DEFAULT_GUILD_PERMISSIONS: Readonly<Record<AssignableGuildRank, readonly GuildPermission[]>> = {
  officer: ['invite', 'kick', 'promote', 'edit_info'],
  member: ['invite'],
  recruit: [],
};

export const MAX_GUILD_MOTD = 200;
export const MAX_GUILD_DESCRIPTION = 1000;
export const MAX_GUILD_TAG = 5;

const GUILD_TAG = /^[A-Z0-9]{2,5}$/;

export interface GuildInfo {
  id: string;
  name: string;
  leaderUsername: string;
  createdAt: number;
  /** 2 to 5 capital letters or digits. */
  tag?: string;
  /** Message of the day. */
  motd?: string;
  motdBy?: string;
  /** Identifies this wording: each member is shown a message once per `motdAt`. */
  motdAt?: number;
  description?: string;
  descriptionBy?: string;
  /** Absent → `DEFAULT_GUILD_PERMISSIONS`. */
  permissions?: GuildPermissions;
  /** Absent → `member`. */
  joinRank?: GuildJoinRank;
}

export interface GuildMemberEntry {
  username: string;
  joinedAt: number;
  role: GuildRank;
}

export const MIN_GUILD_LEVEL = 5;

export const MAX_GUILD_MEMBERS = 50;

/** How long a guild invite stays open. */
export const GUILD_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** A guild invite as its target sees it. */
export interface GuildInviteInfo {
  guildId: string;
  guildName: string;
  guildTag?: string;
  inviterUsername: string;
}

export const GUILD_LOG_KINDS = ['created', 'invited', 'joined', 'left', 'removed', 'rank', 'leader', 'info', 'permissions'] as const;
export type GuildLogKind = typeof GUILD_LOG_KINDS[number];

/** Each kind keeps its own newest entries, so a run of one can't push out another. */
export const GUILD_LOG_KIND_CAP = 50;

export interface GuildLogEntry {
  at: number;
  kind: GuildLogKind;
  actor: string;
  target?: string;
  /** With `rank`: the rank `target` was given. */
  rank?: AssignableGuildRank;
  /** With `info`: what was changed. */
  field?: 'motd' | 'description' | 'tag';
}

export function isAssignableGuildRank(value: unknown): value is AssignableGuildRank {
  return (ASSIGNABLE_GUILD_RANKS as readonly unknown[]).includes(value);
}

/** The leader is whoever `leaderUsername` names; a missing or unknown role counts as member. */
export function guildRankOf(info: Pick<GuildInfo, 'leaderUsername'>, member: { username: string; role?: unknown }): GuildRank {
  if (member.username === info.leaderUsername) return 'leader';
  return isAssignableGuildRank(member.role) ? member.role : 'member';
}

export function guildRankAllows(info: Pick<GuildInfo, 'permissions'>, rank: GuildRank, permission: GuildPermission): boolean {
  if (rank === 'leader') return true;
  return (info.permissions ?? DEFAULT_GUILD_PERMISSIONS)[rank].includes(permission);
}

export function outranks(a: GuildRank, b: GuildRank): boolean {
  return GUILD_RANKS.indexOf(a) < GUILD_RANKS.indexOf(b);
}

/** The ranks `actor` could move someone at `target` to, by the actor's own rank. Empty when the actor doesn't outrank them. */
export function guildRanksToGive(info: Pick<GuildInfo, 'permissions'>, actor: GuildRank, target: GuildRank): AssignableGuildRank[] {
  if (!guildRankAllows(info, actor, 'promote') || !outranks(actor, target)) return [];
  return ASSIGNABLE_GUILD_RANKS.filter(rank => outranks(actor, rank) && rank !== target);
}

/** Null unless every rank has a list; anything a rank can't be given is dropped. */
export function parseGuildPermissions(value: unknown): GuildPermissions | null {
  if (!value || typeof value !== 'object') return null;
  const lists = value as Record<string, unknown>;
  const pick = (rank: AssignableGuildRank): GuildPermission[] | null => {
    const list = lists[rank];
    return Array.isArray(list) ? GRANTABLE_GUILD_PERMISSIONS[rank].filter(permission => list.includes(permission)) : null;
  };
  const officer = pick('officer');
  const member = pick('member');
  const recruit = pick('recruit');
  return officer && member && recruit ? { officer, member, recruit } : null;
}

/** The tag as stored, or null when it isn't 2 to 5 letters or digits. */
export function parseGuildTag(value: string): string | null {
  const tag = value.trim().toUpperCase();
  return GUILD_TAG.test(tag) ? tag : null;
}

/** One line. The client compares against this too, to tell when its edit has been saved. */
export function cleanGuildMotd(text: string): string {
  return stripTextDirectionControls(text).replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

/** Keeps line breaks, at most one blank line in a row. */
export function cleanGuildDescription(text: string): string {
  return stripTextDirectionControls(text)
    .replace(/\r\n?/g, '\n')
    .replace(/(?!\s)\p{Cc}/gu, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ClientCreateGuildMessage {
  type: 'create_guild';
  name: string;
  tag?: string;
}

export interface ClientInviteGuildMessage {
  type: 'invite_guild';
  username: string;
}

export interface ClientAcceptGuildInviteMessage {
  type: 'accept_guild_invite';
  guildId: string;
}

export interface ClientDeclineGuildInviteMessage {
  type: 'decline_guild_invite';
  guildId: string;
}

export interface ClientKickGuildMemberMessage {
  type: 'kick_guild_member';
  username: string;
}

export interface ClientLeaveGuildMessage {
  type: 'leave_guild';
}

/** An absent field stays as it is; an empty one is cleared. */
export interface ClientSetGuildInfoMessage {
  type: 'set_guild_info';
  motd?: string;
  description?: string;
}

/** Empty clears the tag. */
export interface ClientSetGuildTagMessage {
  type: 'set_guild_tag';
  tag: string;
}

export interface ClientSetGuildRankMessage {
  type: 'set_guild_rank';
  username: string;
  rank: AssignableGuildRank;
}

export interface ClientTransferGuildLeadershipMessage {
  type: 'transfer_guild_leadership';
  username: string;
}

export interface ClientSetGuildPermissionsMessage {
  type: 'set_guild_permissions';
  permissions: GuildPermissions;
  joinRank: GuildJoinRank;
}

export interface ClientRequestGuildLogMessage {
  type: 'request_guild_log';
}

export type ClientGuildMessage =
  | ClientCreateGuildMessage
  | ClientInviteGuildMessage
  | ClientAcceptGuildInviteMessage
  | ClientDeclineGuildInviteMessage
  | ClientKickGuildMemberMessage
  | ClientLeaveGuildMessage
  | ClientSetGuildInfoMessage
  | ClientSetGuildTagMessage
  | ClientSetGuildRankMessage
  | ClientTransferGuildLeadershipMessage
  | ClientSetGuildPermissionsMessage
  | ClientRequestGuildLogMessage;

export interface ServerGuildLogMessage {
  type: 'guild_log';
  guildId: string;
  /** Newest first. */
  entries: GuildLogEntry[];
}
