import {
  DEFAULT_GUILD_PERMISSIONS, GUILD_INVITE_TTL_MS, GUILD_LOG_KIND_CAP, MAX_GUILD_DESCRIPTION, MAX_GUILD_MEMBERS, MAX_GUILD_MOTD, MIN_GUILD_LEVEL,
  cleanGuildDescription, cleanGuildMotd, guildRankAllows, guildRankOf, hasTextDirectionControls, isAssignableGuildRank, outranks,
  parseGuildPermissions, parseGuildTag,
} from '@idle-party-rpg/shared';
import type {
  AssignableGuildRank, GuildInfo, GuildInviteInfo, GuildLogEntry, GuildMemberEntry, GuildPermission, GuildRank, ReportedGuildText,
} from '@idle-party-rpg/shared';
import { BLOCKED_NAME_REFUSAL, hasBlockedTerm, hasBlockedTermInText } from '../../auth/nameFilter.js';
import { looksLikeStaffTag } from '../../auth/reservedUsernames.js';
import type { GuildStore, GuildData, GuildInvite } from './GuildStore.js';

let guildIdCounter = 0;

function generateGuildId(): string {
  return `guild_${Date.now()}_${++guildIdCounter}`;
}

export const NOT_IN_A_GUILD = 'You are not in a guild';
export const ALREADY_IN_A_GUILD = 'You are already in a guild';
/** One answer for a block either way and for a player with no character, so a refusal doesn't reveal a block. */
export const GUILD_INVITE_REFUSED = 'That player can\'t be invited.';
export const GUILD_FULL = `That guild is full (${MAX_GUILD_MEMBERS} members).`;
export const OWN_GUILD_FULL = `Your guild is full (${MAX_GUILD_MEMBERS} members).`;
export const GUILD_INVITE_NOT_FOUND = 'That invite is no longer open.';
export const NOT_IN_YOUR_GUILD = 'They aren\'t in your guild.';
export const OUTRANKED = 'You can only do that to members below your rank.';
export const GUILD_LEADER_ONLY = 'Only the guild leader can do that.';
export const GUILD_TAG_SHAPE = 'A guild tag is 2 to 5 letters or numbers.';
export const GUILD_TAG_TAKEN = 'Another guild has that tag.';
export const GUILD_TAG_UNAVAILABLE = 'That tag isn\'t available.';
export const GUILD_TEXT_BLOCKED = 'That text has a word that can\'t be used.';

const RANK_REFUSALS: Readonly<Record<GuildPermission, string>> = {
  invite: 'Your guild rank can\'t invite players.',
  kick: 'Your guild rank can\'t remove members.',
  promote: 'Your guild rank can\'t change ranks.',
  edit_info: 'Your guild rank can\'t edit the guild\'s message or description.',
};

/**
 * GuildSystem manages guild creation, membership, invites and queries.
 * Uses GuildStore for persistence.
 */
export class GuildSystem {
  constructor(private store: GuildStore, private now: () => number = () => Date.now()) {}

  /** Create a guild. Returns the new guild or an error string. */
  createGuild(
    leaderUsername: string,
    name: string,
    leaderLevel: number,
    tag = '',
  ): GuildInfo | string {
    if (leaderLevel < MIN_GUILD_LEVEL) {
      return `Must be level ${MIN_GUILD_LEVEL}+ to create a guild`;
    }

    if (!name || name.length < 2 || name.length > 20) {
      return 'Guild name must be 2-20 characters';
    }

    if (hasTextDirectionControls(name)) {
      return 'Guild name has characters that can\'t be used';
    }

    if (hasBlockedTerm(name)) return BLOCKED_NAME_REFUSAL;

    // Check if player already in a guild
    if (this.store.findByMember(leaderUsername)) {
      return ALREADY_IN_A_GUILD;
    }

    // Check name uniqueness
    for (const g of this.store.getAll()) {
      if (g.info.name.toLowerCase() === name.toLowerCase()) {
        return 'A guild with that name already exists';
      }
    }

    const checkedTag = tag.trim() ? this.checkTag(tag) : null;
    if (checkedTag && 'refusal' in checkedTag) return checkedTag.refusal;

    const id = generateGuildId();
    const info: GuildInfo = {
      id,
      name,
      leaderUsername,
      createdAt: Date.now(),
      ...(checkedTag ? { tag: checkedTag.tag } : {}),
    };
    const members: GuildMemberEntry[] = [{
      username: leaderUsername,
      joinedAt: Date.now(),
      role: 'leader',
    }];

    const guild: GuildData = { info, members };
    this.store.set(id, guild);
    this.record(guild, { kind: 'created', actor: leaderUsername });
    this.clearInvitesFor(leaderUsername);
    return info;
  }

  /** `blocked` is whether either player has blocked the other. */
  inviteToGuild(inviterUsername: string, targetUsername: string, blocked: boolean): GuildData | string {
    const guild = this.store.findByMember(inviterUsername);
    if (!guild) return NOT_IN_A_GUILD;
    if (!this.allows(guild, inviterUsername, 'invite')) return RANK_REFUSALS.invite;
    if (guild.members.length >= MAX_GUILD_MEMBERS) return OWN_GUILD_FULL;
    if (this.store.findByMember(targetUsername)) return 'They are already in a guild.';
    if (blocked) return GUILD_INVITE_REFUSED;
    const invites = this.openInvites(guild);
    if (invites.some(invite => invite.username === targetUsername)) return 'They already have an invite to your guild.';

    guild.invites = [...invites, { username: targetUsername, inviterUsername, createdAt: this.now() }];
    this.record(guild, { kind: 'invited', actor: inviterUsername, target: targetUsername });
    return guild;
  }

  /** Joins the guild that invited `username` and closes their other guild invites. */
  acceptInvite(username: string, guildId: string): GuildData | string {
    if (this.store.findByMember(username)) return ALREADY_IN_A_GUILD;
    const guild = this.store.get(guildId);
    if (!guild || !this.findInvite(username, guildId)) return GUILD_INVITE_NOT_FOUND;
    if (guild.members.length >= MAX_GUILD_MEMBERS) return GUILD_FULL;

    guild.members.push({
      username,
      joinedAt: this.now(),
      role: guild.info.joinRank ?? 'member',
    });
    this.record(guild, { kind: 'joined', actor: username });
    this.clearInvitesFor(username);
    return guild;
  }

  declineInvite(username: string, guildId: string): true | string {
    const guild = this.store.get(guildId);
    if (!guild || !this.findInvite(username, guildId)) return GUILD_INVITE_NOT_FOUND;
    this.setInvites(guild, this.openInvites(guild).filter(invite => invite.username !== username));
    return true;
  }

  kickMember(actor: string, target: string): GuildData | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!this.allows(guild, actor, 'kick')) return RANK_REFUSALS.kick;
    if (target === actor) return 'You can\'t remove yourself. Leave the guild instead.';
    const refusal = this.reachRefusal(guild, actor, target);
    if (refusal) return refusal;

    guild.members = guild.members.filter(m => m.username !== target);
    this.record(guild, { kind: 'removed', actor, target });
    return guild;
  }

  /** Moves a member who ranks below `actor` to another rank below `actor`. */
  setRank(actor: string, target: string, rank: unknown): GuildData | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!isAssignableGuildRank(rank)) return 'That isn\'t a guild rank.';
    if (!this.allows(guild, actor, 'promote')) return RANK_REFUSALS.promote;
    const refusal = this.reachRefusal(guild, actor, target);
    if (refusal) return refusal;
    if (!outranks(this.rankOf(guild, actor), rank)) return 'You can only give ranks below your own.';
    if (this.rankOf(guild, target) === rank) return 'They already have that rank.';

    this.setRole(guild, target, rank);
    this.record(guild, { kind: 'rank', actor, target, rank });
    return guild;
  }

  /** The old leader becomes an officer. */
  transferLeadership(leader: string, target: string): GuildData | string {
    const guild = this.store.findByMember(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    const refusal = this.reachRefusal(guild, leader, target);
    if (refusal) return refusal;

    this.setRole(guild, leader, 'officer');
    this.makeLeader(guild, target, leader);
    return guild;
  }

  /** An absent field stays as it is; an empty one is cleared. `motdChanged` is false when the message is what it was, or gone. */
  setInfo(actor: string, changes: { motd?: string; description?: string }): { guild: GuildData; motdChanged: boolean } | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!this.allows(guild, actor, 'edit_info')) return RANK_REFUSALS.edit_info;
    const { info } = guild;
    const motd = changes.motd === undefined ? info.motd ?? '' : cleanGuildMotd(changes.motd);
    const description = changes.description === undefined ? info.description ?? '' : cleanGuildDescription(changes.description);
    const newMotd = motd !== (info.motd ?? '');
    const newDescription = description !== (info.description ?? '');
    if (newMotd && motd.length > MAX_GUILD_MOTD) return `The message of the day can be up to ${MAX_GUILD_MOTD} characters.`;
    if (newDescription && description.length > MAX_GUILD_DESCRIPTION) return `The description can be up to ${MAX_GUILD_DESCRIPTION} characters.`;
    if ((newMotd && hasBlockedTermInText(motd)) || (newDescription && hasBlockedTermInText(description))) return GUILD_TEXT_BLOCKED;

    if (newMotd) {
      const { motd: _motd, motdBy: _motdBy, motdAt: _motdAt, ...rest } = guild.info;
      guild.info = motd ? { ...rest, motd, motdBy: actor, motdAt: this.now() } : rest;
      this.record(guild, { kind: 'info', actor, field: 'motd' });
    }
    if (newDescription) {
      const { description: _description, descriptionBy: _descriptionBy, ...rest } = guild.info;
      guild.info = description ? { ...rest, description, descriptionBy: actor } : rest;
      this.record(guild, { kind: 'info', actor, field: 'description' });
    }
    return { guild, motdChanged: newMotd && motd !== '' };
  }

  /** Leader only. An empty tag is cleared. */
  setTag(leader: string, text: string): GuildData | string {
    const guild = this.store.findByMember(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    const { tag: before, ...rest } = guild.info;
    if (!text.trim()) {
      if (!before) return guild;
      guild.info = rest;
    } else {
      const checked = this.checkTag(text, guild.info.id);
      if ('refusal' in checked) return checked.refusal;
      if (checked.tag === before) return guild;
      guild.info = { ...rest, tag: checked.tag };
    }
    this.record(guild, { kind: 'info', actor: leader, field: 'tag' });
    return guild;
  }

  /** Leader only. */
  setPermissions(leader: string, permissions: unknown, joinRank: unknown): GuildData | string {
    const guild = this.store.findByMember(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    const parsed = parseGuildPermissions(permissions);
    if (!parsed || (joinRank !== 'member' && joinRank !== 'recruit')) return 'Those rank settings can\'t be read.';
    const same = JSON.stringify(parsed) === JSON.stringify(guild.info.permissions ?? DEFAULT_GUILD_PERMISSIONS)
      && joinRank === (guild.info.joinRank ?? 'member');
    if (same) return guild;

    guild.info = { ...guild.info, permissions: parsed, joinRank };
    this.record(guild, { kind: 'permissions', actor: leader });
    return guild;
  }

  /** Leave a guild. A leader is followed by the highest rank left, then whoever joined first; the last to leave closes the guild. */
  leaveGuild(username: string): true | string {
    const guild = this.store.findByMember(username);
    if (!guild) return NOT_IN_A_GUILD;

    guild.members = guild.members.filter(m => m.username !== username);
    if (guild.members.length === 0) {
      this.store.delete(guild.info.id);
      return true;
    }

    this.record(guild, { kind: 'left', actor: username });
    if (guild.info.leaderUsername === username) {
      const successor = guild.members.reduce((best, member) => {
        const [bestRank, rank] = [guildRankOf(guild.info, best), guildRankOf(guild.info, member)];
        if (bestRank !== rank) return outranks(rank, bestRank) ? member : best;
        return member.joinedAt < best.joinedAt ? member : best;
      });
      this.makeLeader(guild, successor.username, username);
    }
    return true;
  }

  /** The guild's members with the rank each really has. */
  getMembers(guild: GuildData): GuildMemberEntry[] {
    return guild.members.map(member => ({ ...member, role: guildRankOf(guild.info, member) }));
  }

  /** Newest first. */
  getLog(username: string): { guildId: string; entries: GuildLogEntry[] } | string {
    const guild = this.store.findByMember(username);
    return guild ? { guildId: guild.info.id, entries: [...(guild.log ?? [])].reverse() } : NOT_IN_A_GUILD;
  }

  getTag(username: string): string | undefined {
    return this.store.findByMember(username)?.info.tag;
  }

  /** Every player in a tagged guild. */
  tagsByMember(): Map<string, string> {
    const tags = new Map<string, string>();
    for (const { info, members } of this.store.getAll()) {
      if (!info.tag) continue;
      for (const member of members) tags.set(member.username, info.tag);
    }
    return tags;
  }

  /** What a report on `target` should hold: see `ReportedGuildText`. */
  reportedText(target: string, reporter: string): ReportedGuildText | undefined {
    const readable = this.store.findByMember(reporter)?.info;
    const written = {
      ...(readable?.motd && readable.motdBy === target ? { motd: readable.motd } : {}),
      ...(readable?.description && readable.descriptionBy === target ? { description: readable.description } : {}),
    };
    const info = Object.keys(written).length > 0 ? readable : this.store.findByMember(target)?.info;
    if (!info) return undefined;
    return { name: info.name, ...(info.tag ? { tag: info.tag } : {}), ...written };
  }

  findInvite(username: string, guildId: string): GuildInvite | undefined {
    const guild = this.store.get(guildId);
    return guild ? this.openInvites(guild).find(invite => invite.username === username) : undefined;
  }

  /** The guilds inviting `username`, oldest invite first. */
  getInvitesFor(username: string): GuildInviteInfo[] {
    const found: (GuildInviteInfo & { createdAt: number })[] = [];
    for (const guild of this.store.getAll()) {
      const invite = this.openInvites(guild).find(i => i.username === username);
      if (invite) found.push({ guildId: guild.info.id, guildName: guild.info.name, ...(guild.info.tag ? { guildTag: guild.info.tag } : {}), inviterUsername: invite.inviterUsername, createdAt: invite.createdAt });
    }
    return found
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(({ createdAt: _createdAt, ...invite }) => invite);
  }

  /** Who has an open invite to this guild. */
  getInvitedUsernames(guildId: string): string[] {
    const guild = this.store.get(guildId);
    return guild ? this.openInvites(guild).map(invite => invite.username) : [];
  }

  /** Get guild data for a player, or null if not in a guild. */
  getPlayerGuild(username: string): GuildData | null {
    return this.store.findByMember(username) ?? null;
  }

  getAll(): GuildData[] {
    return this.store.getAll();
  }

  /** Get guild info by ID. */
  getGuild(guildId: string): GuildData | undefined {
    return this.store.get(guildId);
  }

  private rankOf(guild: GuildData, username: string): GuildRank {
    return guildRankOf(guild.info, guild.members.find(m => m.username === username) ?? { username });
  }

  private allows(guild: GuildData, username: string, permission: GuildPermission): boolean {
    return guildRankAllows(guild.info, this.rankOf(guild, username), permission);
  }

  /** Why `actor` can't act on `target` whatever their permissions, or null. */
  private reachRefusal(guild: GuildData, actor: string, target: string): string | null {
    if (!guild.members.some(m => m.username === target)) return NOT_IN_YOUR_GUILD;
    return outranks(this.rankOf(guild, actor), this.rankOf(guild, target)) ? null : OUTRANKED;
  }

  private setRole(guild: GuildData, username: string, role: AssignableGuildRank): void {
    guild.members = guild.members.map(m => (m.username === username ? { ...m, role } : m));
  }

  private makeLeader(guild: GuildData, username: string, previous: string): void {
    guild.info = { ...guild.info, leaderUsername: username };
    guild.members = guild.members.map(m => (m.username === username ? { ...m, role: 'leader' } : m));
    this.record(guild, { kind: 'leader', actor: previous, target: username });
  }

  private checkTag(text: string, ownGuildId?: string): { tag: string } | { refusal: string } {
    const tag = parseGuildTag(text);
    if (!tag) return { refusal: GUILD_TAG_SHAPE };
    if (hasBlockedTerm(tag) || looksLikeStaffTag(tag)) return { refusal: GUILD_TAG_UNAVAILABLE };
    const taken = this.store.getAll().some(g => g.info.id !== ownGuildId && g.info.tag === tag);
    return taken ? { refusal: GUILD_TAG_TAKEN } : { tag };
  }

  private record(guild: GuildData, entry: Omit<GuildLogEntry, 'at'>): void {
    const log = [...(guild.log ?? []), { at: this.now(), ...entry }];
    const sameKind = log.filter(e => e.kind === entry.kind);
    const dropped = sameKind.length > GUILD_LOG_KIND_CAP ? sameKind[0] : null;
    guild.log = log.filter(e => e !== dropped);
  }

  /** Unexpired invites from members who may still invite; the rest are dropped from the guild as they are found. */
  private openInvites(guild: GuildData): GuildInvite[] {
    const invites = guild.invites;
    if (!invites) return [];
    const cutoff = this.now() - GUILD_INVITE_TTL_MS;
    const inviters = new Set(guild.members.filter(m => guildRankAllows(guild.info, guildRankOf(guild.info, m), 'invite')).map(m => m.username));
    const open = invites.filter(invite => invite.createdAt > cutoff && inviters.has(invite.inviterUsername));
    if (open.length !== invites.length) this.setInvites(guild, open);
    return open;
  }

  private setInvites(guild: GuildData, invites: GuildInvite[]): void {
    if (invites.length > 0) guild.invites = invites;
    else delete guild.invites;
  }

  private clearInvitesFor(username: string): void {
    for (const guild of this.store.getAll()) {
      const invites = guild.invites ?? [];
      if (invites.some(invite => invite.username === username)) {
        this.setInvites(guild, invites.filter(invite => invite.username !== username));
      }
    }
  }
}
