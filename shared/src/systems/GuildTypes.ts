import type { ClientRequestGuildAchievementsMessage } from './GuildAchievementTypes.js';
import type { ClientGuildAllianceMessage } from './GuildAllianceTypes.js';
import type { ClientGuildBankMessage, GuildBankLimits } from './GuildBankTypes.js';
import type { ClientGuildEventMessage } from './GuildEventTypes.js';
import type { ClientRequestGuildListMessage, ClientSetGuildListingMessage, GuildFocus } from './GuildFinderTypes.js';
import type { ClientGuildHallFloorMessage, ClientSetGuildHallStyleMessage } from './GuildHallTypes.js';
import type { ClientGuildLevelMessage } from './GuildLevels.js';
import type { ClientRequestGuildLeaderboardMessage } from './GuildScoreTypes.js';
import type { ClientGuildWarMessage } from './GuildWarTypes.js';
import { stripTextDirectionControls } from './TextControls.js';

/** Highest first. */
export const GUILD_RANKS = ['leader', 'officer', 'member', 'recruit'] as const;
export type GuildRank = typeof GUILD_RANKS[number];
/** Ranks a player can be given; `leader` only changes hands. */
export type AssignableGuildRank = Exclude<GuildRank, 'leader'>;
/** Ranks a new member can start at. */
export type GuildJoinRank = 'member' | 'recruit';
export type GuildPermission = 'invite' | 'kick' | 'promote' | 'edit_info' | 'applications' | 'moderate_chat' | 'events' | 'war' | 'hall';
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
  applications: 'Answer applications',
  moderate_chat: 'Mute lower ranks and remove their messages',
  events: 'Plan events',
  war: 'Pick teams for guild rooms',
  hall: 'Furnish the guild hall from the bank',
};

export const ASSIGNABLE_GUILD_RANKS: readonly AssignableGuildRank[] = ['officer', 'member', 'recruit'];

/** What each rank can be allowed to do: a permission that could never reach anyone below the rank is left out. */
export const GRANTABLE_GUILD_PERMISSIONS: Readonly<Record<AssignableGuildRank, readonly GuildPermission[]>> = {
  officer: ['invite', 'kick', 'promote', 'edit_info', 'applications', 'moderate_chat', 'events', 'war', 'hall'],
  member: ['invite', 'kick', 'edit_info', 'applications', 'moderate_chat', 'events', 'war', 'hall'],
  recruit: ['invite', 'edit_info', 'applications', 'events', 'war', 'hall'],
};

export const DEFAULT_GUILD_PERMISSIONS: Readonly<Record<AssignableGuildRank, readonly GuildPermission[]>> = {
  officer: ['invite', 'kick', 'promote', 'edit_info', 'applications', 'moderate_chat', 'events', 'war', 'hall'],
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
  /** Absent → `DEFAULT_GUILD_BANK_LIMITS`. */
  bankLimits?: GuildBankLimits;
  /** False keeps the guild out of the finder and closes it to applications. Absent → listed. */
  listed?: boolean;
  focus?: GuildFocus;
}

export interface GuildMemberEntry {
  username: string;
  joinedAt: number;
  role: GuildRank;
  /** Can be put on a team for a guild room. */
  warReady?: true;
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

/** How long an application stays open. */
export const GUILD_APPLICATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Applications one player can have open at once. */
export const MAX_OPEN_GUILD_APPLICATIONS = 5;
/** Applications one guild can have waiting. */
export const MAX_GUILD_APPLICATION_QUEUE = 50;

/** An application as the guild's members who answer it see it. */
export interface GuildApplicationInfo {
  username: string;
  createdAt: number;
}

/** One of the player's own open applications. */
export interface OwnGuildApplicationInfo {
  guildId: string;
  guildName: string;
  guildTag?: string;
}

/** Minutes a guild chat mute can last; null is until someone lifts it. */
export const GUILD_MUTE_MINUTES = [15, 60, 24 * 60, null] as const;
export type GuildMuteMinutes = typeof GUILD_MUTE_MINUTES[number];

export interface GuildMuteInfo {
  username: string;
  /** Null until someone lifts it. */
  until: number | null;
}

export function isGuildMuteMinutes(value: unknown): value is GuildMuteMinutes {
  return (GUILD_MUTE_MINUTES as readonly unknown[]).includes(value);
}

export function isMuteActive(mute: Pick<GuildMuteInfo, 'until'>, now: number): boolean {
  return mute.until === null || mute.until > now;
}

/** "42 min", "2 h 5 min" or, from 48 hours, "2 days 3 h", rounded up. */
export function waitText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  if (minutes >= 48 * 60) return `${Math.floor(hours / 24)} days${hours % 24 ? ` ${hours % 24} h` : ''}`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** What a muted member is told about their mute, which covers alliance chat too. */
export function guildMuteText(mute: Pick<GuildMuteInfo, 'until'>, now: number, allied: boolean): string {
  const where = allied ? 'guild or alliance chat' : 'guild chat';
  return mute.until === null
    ? `You can't post in ${where} until your mute is lifted.`
    : `You can post in ${where} again in ${waitText(mute.until - now)}.`;
}

export const GUILD_LOG_KINDS = [
  'created', 'invited', 'joined', 'left', 'removed', 'rank', 'leader', 'info', 'permissions',
  'accepted', 'declined', 'muted', 'unmuted', 'message_removed', 'cleared',
  'bank_limits', 'event_planned', 'event_cancelled', 'achievement',
  'war_team', 'war_won', 'war_kept', 'war_lost', 'war_failed',
  'level', 'perk', 'hall_style', 'hall',
  'ally_joined', 'ally_ended',
] as const;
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
  /** With `info` and `cleared`: what was changed. */
  field?: 'motd' | 'description' | 'tag' | 'finder' | 'event';
  /** With `muted`: how long for; null is until someone lifts it. */
  minutes?: GuildMuteMinutes;
  /** With `event_planned` and `event_cancelled`: the event's title, absent once staff removed it. With `achievement`: its id. With `level`: the level reached. With `perk`: the perk's name. With `hall_style`: the look's name, absent when it went back to the usual one. With `hall`: the name of the floor laid. With the `ally_` kinds: the other guild's name. With the `war_` kinds: the room's name, absent when the reader hasn't found it. */
  detail?: string;
  /** With `hall`: what the guild bank paid. Absent when it was free. */
  gold?: number;
  /** With the `war_` kinds, in the saved log only. */
  roomId?: string;
}

/** Guild text the game staff can clear. */
export const STAFF_CLEARABLE_GUILD_FIELDS = ['tag', 'motd', 'description'] as const;
export type StaffClearableGuildField = typeof STAFF_CLEARABLE_GUILD_FIELDS[number];
/** The `actor` of what the staff do; the space keeps it from being anyone's username. */
export const GUILD_LOG_STAFF = 'Game staff';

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

/** Whether a message can be removed by someone at `actor`. A sender who has left has no rank; a moderator's own lines are theirs to remove. */
export function canRemoveGuildMessage(info: Pick<GuildInfo, 'permissions'>, actor: GuildRank, sender: GuildRank | null, own: boolean): boolean {
  return guildRankAllows(info, actor, 'moderate_chat') && (own || sender === null || outranks(actor, sender));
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

export interface ClientApplyGuildMessage {
  type: 'apply_guild';
  guildId: string;
}

export interface ClientWithdrawGuildApplicationMessage {
  type: 'withdraw_guild_application';
  guildId: string;
}

export interface ClientAnswerGuildApplicationMessage {
  type: 'answer_guild_application';
  username: string;
  accept: boolean;
}

export interface ClientMuteGuildMemberMessage {
  type: 'mute_guild_member';
  username: string;
  minutes: GuildMuteMinutes;
}

export interface ClientUnmuteGuildMemberMessage {
  type: 'unmute_guild_member';
  username: string;
}

export interface ClientDeleteGuildMessageMessage {
  type: 'delete_guild_message';
  messageId: string;
}

export type ClientGuildMessage =
  | ClientGuildAllianceMessage
  | ClientGuildBankMessage
  | ClientGuildEventMessage
  | ClientGuildWarMessage
  | ClientGuildLevelMessage
  | ClientSetGuildHallStyleMessage
  | ClientGuildHallFloorMessage
  | ClientRequestGuildAchievementsMessage
  | ClientApplyGuildMessage
  | ClientWithdrawGuildApplicationMessage
  | ClientAnswerGuildApplicationMessage
  | ClientMuteGuildMemberMessage
  | ClientUnmuteGuildMemberMessage
  | ClientDeleteGuildMessageMessage
  | ClientSetGuildListingMessage
  | ClientRequestGuildListMessage
  | ClientRequestGuildLeaderboardMessage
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
