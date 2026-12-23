import {
  BASE_GUILD_LIMITS, DEFAULT_GUILD_PERMISSIONS, GUILD_APPLICATION_TTL_MS, GUILD_INVITE_TTL_MS, GUILD_LOG_KIND_CAP, GUILD_LOG_STAFF, MAX_GUILD_APPLICATION_QUEUE, MAX_GUILD_DESCRIPTION, MAX_GUILD_MEMBERS, MAX_GUILD_MOTD, MAX_OPEN_GUILD_APPLICATIONS, MIN_GUILD_LEVEL,
  canRemoveGuildMessage, guildMuteText, isGuildFocus, isGuildMuteMinutes, isMuteActive,
  cleanGuildDescription, cleanGuildMotd, guildRankAllows, guildRankOf, hasTextDirectionControls, isAssignableGuildRank, outranks,
  parseGuildPermissions, parseGuildTag,
} from '@idle-party-rpg/shared';
import type {
  AssignableGuildRank, CurrentGuildText, GuildApplicationInfo, GuildInfo, GuildInviteInfo, GuildLimits, GuildLogEntry, GuildLogKind, GuildMemberEntry, GuildMuteInfo, GuildPermission, GuildRank,
  OwnGuildApplicationInfo, ReportedGuildEvent, ReportedGuildText, StaffClearableGuildField, WarFighterSlot,
} from '@idle-party-rpg/shared';
import { BLOCKED_NAME_REFUSAL, hasBlockedTerm, hasBlockedTermInText } from '../../auth/nameFilter.js';
import { looksLikeStaffTag } from '../../auth/reservedUsernames.js';
import { renameFields } from '../UsernameKeyed.js';
import { bankHoldsAnything, hallHoldsAnything } from './GuildStore.js';
import type { GuildStore, GuildData, GuildInvite, RemovedGuildMessage } from './GuildStore.js';

/** Written with the guild's own name as the actor, which a player may share. */
const GUILD_NAMED_LOG_KINDS: ReadonlySet<GuildLogKind> = new Set<GuildLogKind>(['achievement', 'war_won', 'war_kept', 'war_lost', 'war_failed', 'level']);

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
export const GUILD_NOT_TAKING_APPLICATIONS = 'That guild isn\'t taking applications.';
/** Also the answer when a block hides the application from the member, or the applicant is gone. */
export const GUILD_APPLICATION_NOT_FOUND = 'That application is no longer open.';
export const GUILD_BANK_NOT_EMPTY = 'You\'re the last member, so the guild closes when you leave. Take everything out of the guild bank first.';
export const GUILD_HALL_NOT_EMPTY = 'You\'re the last member, so the guild closes when you leave. Put the guild hall\'s furniture in the guild bank first.';
export const GUILD_MESSAGE_NOT_FOUND = 'That message can\'t be removed.';

/** How long the text of a removed message is kept for reports. */
export const REMOVED_TEXT_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_REMOVED_MESSAGES = 500;

export const RANK_REFUSALS: Readonly<Record<GuildPermission, string>> = {
  invite: 'Your guild rank can\'t invite players.',
  kick: 'Your guild rank can\'t remove members.',
  promote: 'Your guild rank can\'t change ranks.',
  edit_info: 'Your guild rank can\'t edit the guild\'s message or description.',
  applications: 'Your guild rank can\'t answer applications.',
  moderate_chat: 'Your guild rank can\'t moderate guild chat.',
  events: 'Your guild rank can\'t plan events.',
  war: 'Your guild rank can\'t pick teams for guild rooms.',
  hall: 'Your guild rank can\'t furnish the guild hall.',
};

/**
 * GuildSystem manages guild creation, membership, invites and queries.
 * Uses GuildStore for persistence.
 */
export class GuildSystem {
  private warTeamChanges = 0;
  /** What a guild may hold, with its perks. */
  limitsOf: (guild: GuildData) => GuildLimits = () => BASE_GUILD_LIMITS;
  /** Called while a guild whose last member left can still be found. */
  onClosing: (guild: GuildData, lastMember: string) => void = () => {};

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
    this.closeOffersTo(leaderUsername);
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

    this.admit(guild, username);
    this.record(guild, { kind: 'joined', actor: username });
    return guild;
  }

  /** Asks to join a listed guild. A block is never a reason to refuse: see docs/architecture/social.md → Applications. */
  apply(username: string, guildId: string): GuildData | string {
    if (this.store.findByMember(username)) return ALREADY_IN_A_GUILD;
    const guild = this.store.get(guildId);
    if (!guild || guild.info.listed === false) return GUILD_NOT_TAKING_APPLICATIONS;
    const waiting = this.getApplications(guild);
    if (waiting.some(a => a.username === username)) return 'You\'ve already applied to that guild.';
    if (guild.members.length >= MAX_GUILD_MEMBERS) return GUILD_FULL;
    if (this.getApplicationsBy(username).length >= MAX_OPEN_GUILD_APPLICATIONS) {
      return `You can have ${MAX_OPEN_GUILD_APPLICATIONS} applications open at once. Withdraw one first.`;
    }
    if (waiting.length >= MAX_GUILD_APPLICATION_QUEUE) return 'That guild has a lot of applications waiting. Try again later.';

    guild.applications = [...waiting, { username, createdAt: this.now() }];
    return guild;
  }

  withdrawApplication(username: string, guildId: string): GuildData | string {
    const guild = this.store.get(guildId);
    if (!guild || !this.closeApplication(guild, username)) return GUILD_APPLICATION_NOT_FOUND;
    return guild;
  }

  /** `hidden` is whether the actor can't see the application: a block either way, or an applicant who is gone. */
  answerApplication(actor: string, applicant: string, accept: boolean, hidden: boolean): GuildData | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!this.allows(guild, actor, 'applications')) return RANK_REFUSALS.applications;
    if (hidden || !this.getApplications(guild).some(a => a.username === applicant)) return GUILD_APPLICATION_NOT_FOUND;
    if (!accept) {
      this.closeApplication(guild, applicant);
      this.record(guild, { kind: 'declined', actor, target: applicant });
      return guild;
    }
    if (this.store.findByMember(applicant)) return GUILD_APPLICATION_NOT_FOUND;
    if (guild.members.length >= MAX_GUILD_MEMBERS) return OWN_GUILD_FULL;
    this.admit(guild, applicant);
    this.record(guild, { kind: 'accepted', actor, target: applicant });
    return guild;
  }

  /** Open applications to a guild, oldest first. */
  getApplications(guild: GuildData): GuildApplicationInfo[] {
    const cutoff = this.now() - GUILD_APPLICATION_TTL_MS;
    return (guild.applications ?? []).filter(a => a.createdAt > cutoff);
  }

  getApplicationsBy(username: string): OwnGuildApplicationInfo[] {
    return this.store.getAll()
      .filter(guild => this.getApplications(guild).some(a => a.username === username))
      .map(({ info }) => ({ guildId: info.id, guildName: info.name, ...(info.tag ? { guildTag: info.tag } : {}) }));
  }

  /** Members whose rank has the permission. */
  membersWho(guild: GuildData, permission: GuildPermission): string[] {
    return guild.members.map(m => m.username).filter(username => this.allows(guild, username, permission));
  }

  /** Leader only. Whether the guild is in the finder and takes applications, and what it is about. */
  setListing(leader: string, listed: boolean, focus: unknown): GuildData | string {
    const guild = this.store.findByMember(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    if (focus !== null && !isGuildFocus(focus)) return 'That isn\'t a guild focus.';
    const { listed: wasListed, focus: before, ...rest } = guild.info;
    if ((wasListed !== false) === listed && (before ?? null) === focus) return guild;

    guild.info = { ...rest, ...(listed ? {} : { listed }), ...(focus ? { focus } : {}) };
    this.record(guild, { kind: 'info', actor: leader, field: 'finder' });
    return guild;
  }

  /** Stops a lower-ranked member posting in guild chat, for a while or until lifted. A new mute replaces the old one. */
  muteMember(actor: string, target: string, minutes: unknown): GuildData | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!isGuildMuteMinutes(minutes)) return 'That isn\'t a mute length.';
    const refusal = this.moderationRefusal(guild, actor, target);
    if (refusal) return refusal;
    guild.mutes = [
      ...(guild.mutes ?? []).filter(m => m.username !== target),
      { username: target, until: minutes === null ? null : this.now() + minutes * 60_000 },
    ];
    this.record(guild, { kind: 'muted', actor, target, minutes });
    return guild;
  }

  unmuteMember(actor: string, target: string): GuildData | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    const refusal = this.moderationRefusal(guild, actor, target);
    if (refusal) return refusal;
    if (!this.getMute(guild, target)) return 'They aren\'t muted.';
    this.liftMute(guild, target);
    this.record(guild, { kind: 'unmuted', actor, target });
    return guild;
  }

  /** Active mutes: all of them for a member who may lift them, else only the reader's own. */
  mutesFor(username: string): GuildMuteInfo[] {
    const guild = this.store.findByMember(username);
    if (!guild?.mutes) return [];
    const seesAll = this.allows(guild, username, 'moderate_chat');
    const members = new Set(guild.members.map(m => m.username));
    return guild.mutes.filter(m => isMuteActive(m, this.now()) && members.has(m.username) && (seesAll || m.username === username));
  }

  /** Why `username` can't post in their guild's chat, or null. */
  muteRefusal(guild: GuildData, username: string): string | null {
    const mute = this.getMute(guild, username);
    return mute ? guildMuteText(mute, this.now(), !!guild.alliance) : null;
  }

  /** Records that `actor` took a guild chat line down. Its text is kept for a while, so removing it can't hide it from a report. */
  removeMessage(actor: string, message: { id: string; senderUsername: string; text: string }): GuildData | string {
    const guild = this.store.findByMember(actor);
    if (!guild) return NOT_IN_A_GUILD;
    if (!this.allows(guild, actor, 'moderate_chat')) return RANK_REFUSALS.moderate_chat;
    const sender = message.senderUsername;
    const senderRank = guild.members.some(m => m.username === sender) ? this.rankOf(guild, sender) : null;
    if (!canRemoveGuildMessage(guild.info, this.rankOf(guild, actor), senderRank, sender === actor)) return OUTRANKED;
    guild.removedMessages = [
      ...(guild.removedMessages ?? []).filter(m => m.id !== message.id),
      { id: message.id, sender, text: message.text, removedAt: this.now() },
    ].slice(-MAX_REMOVED_MESSAGES);
    this.record(guild, { kind: 'message_removed', actor, target: sender });
    return guild;
  }

  /** Every guild chat line taken down that is still on record, by message id. */
  removedMessages(): Map<string, RemovedGuildMessage> {
    return new Map(this.store.getAll().flatMap(guild => (guild.removedMessages ?? []).map(m => [m.id, m] as const)));
  }

  /** Drops what has run out: closed applications, ended mutes and the kept text of old removed messages. */
  prune(): void {
    const now = this.now();
    for (const guild of this.store.getAll()) {
      if (guild.applications) this.setApplications(guild, this.getApplications(guild));
      if (guild.mutes) this.setMutes(guild, guild.mutes.filter(m => isMuteActive(m, now)));
      if (guild.removedMessages?.some(m => m.text !== undefined && m.removedAt <= now - REMOVED_TEXT_KEEP_MS)) {
        guild.removedMessages = guild.removedMessages.map(({ text, ...rest }) =>
          (text !== undefined && rest.removedAt > now - REMOVED_TEXT_KEEP_MS ? { ...rest, text } : rest));
      }
    }
  }

  /** What a reported guild shows now. Reports from before ids were kept are matched by name, which guilds can't share or change. */
  guildOfReport(text: ReportedGuildText): GuildData | undefined {
    return text.id ? this.store.get(text.id) : this.store.getAll().find(g => g.info.name === text.name);
  }

  currentText({ info }: GuildData): CurrentGuildText {
    return {
      name: info.name,
      ...(info.tag ? { tag: info.tag } : {}),
      ...(info.motd ? { motd: info.motd } : {}),
      ...(info.description ? { description: info.description } : {}),
    };
  }

  /** Clears a field for the game staff. False when it no longer reads `expected`. */
  clearText(guild: GuildData, field: StaffClearableGuildField, expected: string): boolean {
    if (!expected || guild.info[field] !== expected) return false;
    const info = { ...guild.info };
    delete info[field];
    if (field === 'motd') {
      delete info.motdBy;
      delete info.motdAt;
    } else if (field === 'description') {
      delete info.descriptionBy;
    }
    guild.info = info;
    this.record(guild, { kind: 'cleared', actor: GUILD_LOG_STAFF, field });
    return true;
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

    this.dropMember(guild, target);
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
    const muted = newMotd && motd ? this.muteRefusal(guild, actor) : null;
    if (muted) return muted;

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
    guild.knowsWarPermission = true;
    guild.knowsHallPermission = true;
    this.record(guild, { kind: 'permissions', actor: leader });
    return guild;
  }

  /** Leave a guild. A leader is followed by the highest rank left, then whoever joined first; the last to leave closes the guild. */
  leaveGuild(username: string): true | string {
    const guild = this.store.findByMember(username);
    if (!guild) return NOT_IN_A_GUILD;

    if (guild.members.length === 1 && hallHoldsAnything(guild)) return GUILD_HALL_NOT_EMPTY;
    if (guild.members.length === 1 && bankHoldsAnything(guild)) return GUILD_BANK_NOT_EMPTY;

    this.dropMember(guild, username);
    if (guild.members.length === 0) {
      this.onClosing(guild, username);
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

  /** Turning it off also takes the member off their team. */
  setWarReady(username: string, ready: boolean): GuildData | string {
    const guild = this.store.findByMember(username);
    if (!guild) return NOT_IN_A_GUILD;
    if (!ready) this.dropFromWar(username);
    else guild.members = guild.members.map(m => (m.username === username ? { ...m, warReady: true } : m));
    return guild;
  }

  /** The one way out of a team: opting out, leaving, being removed and suspension all come here. False when there was nothing to drop. */
  dropFromWar(username: string): boolean {
    const guild = this.store.findByMember(username);
    if (!guild) return false;
    const wasReady = guild.members.some(m => m.username === username && m.warReady);
    guild.members = guild.members.map((m) => {
      if (m.username !== username) return m;
      const { warReady: _warReady, ...rest } = m;
      return rest;
    });
    for (const [roomId, team] of Object.entries(guild.warTeams ?? {})) {
      if (team.some(slot => slot.username === username)) this.setWarTeam(guild, roomId, team.filter(slot => slot.username !== username));
    }
    return wasReady;
  }

  /** Changes with any guild's teams. */
  get warTeamsRev(): number {
    return this.warTeamChanges;
  }

  setWarTeam(guild: GuildData, roomId: string, fighters: WarFighterSlot[]): void {
    this.warTeamChanges++;
    const { [roomId]: _replaced, ...others } = guild.warTeams ?? {};
    const teams = fighters.length > 0 ? { ...others, [roomId]: fighters } : others;
    if (Object.keys(teams).length > 0) guild.warTeams = teams;
    else delete guild.warTeams;
  }

  /** For a master reset. */
  clearWar(): void {
    this.warTeamChanges++;
    for (const guild of this.store.getAll()) {
      delete guild.warTeams;
      delete guild.warRewards;
    }
  }

  rename(oldUsername: string, newUsername: string): void {
    this.warTeamChanges++;
    const move = <T extends object>(rows: readonly T[] | undefined, ...fields: (keyof T)[]): void =>
      rows?.forEach(row => renameFields(row, fields, oldUsername, newUsername));
    for (const guild of this.store.getAll()) {
      move([guild.info], 'leaderUsername', 'motdBy', 'descriptionBy');
      move(guild.members, 'username');
      move(guild.invites, 'username', 'inviterUsername');
      move(guild.applications, 'username');
      move(guild.mutes, 'username');
      move(guild.removedMessages, 'sender');
      move(guild.log?.filter(entry => !GUILD_NAMED_LOG_KINDS.has(entry.kind)), 'actor', 'target');
      move(guild.bank?.log, 'actor');
      move(guild.bank?.taken?.members, 'username');
      move(guild.level?.today?.members, 'username');
      move(guild.events, 'createdBy');
      move(guild.events?.flatMap(event => event.replies), 'username');
      move(Object.values(guild.warTeams ?? {}).flat(), 'username');
      move(guild.allianceOffers, 'by');
    }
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
    const home = this.store.findByMember(reporter);
    const readable = home?.info;
    const events = home ? reportedEvents(home, target, this.limitsOf(home).eventSlots) : [];
    const written = {
      ...(readable?.motd && readable.motdBy === target ? { motd: readable.motd } : {}),
      ...(readable?.description && readable.descriptionBy === target ? { description: readable.description } : {}),
      ...(events.length > 0 ? { events } : {}),
    };
    const info = Object.keys(written).length > 0 ? readable : this.store.findByMember(target)?.info;
    if (!info) return undefined;
    return { id: info.id, name: info.name, ...(info.tag ? { tag: info.tag } : {}), ...written };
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

  rankOf(guild: GuildData, username: string): GuildRank {
    return guildRankOf(guild.info, guild.members.find(m => m.username === username) ?? { username });
  }

  allows(guild: GuildData, username: string, permission: GuildPermission): boolean {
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
    this.liftMute(guild, username);
    guild.members = guild.members.map(m => (m.username === username ? { ...m, role: 'leader' } : m));
    this.record(guild, { kind: 'leader', actor: previous, target: username });
  }

  private moderationRefusal(guild: GuildData, actor: string, target: string): string | null {
    return this.allows(guild, actor, 'moderate_chat') ? this.reachRefusal(guild, actor, target) : RANK_REFUSALS.moderate_chat;
  }

  private getMute(guild: GuildData, username: string): GuildMuteInfo | undefined {
    return guild.mutes?.find(m => m.username === username && isMuteActive(m, this.now()));
  }

  private liftMute(guild: GuildData, username: string): void {
    if (guild.mutes) this.setMutes(guild, guild.mutes.filter(m => m.username !== username));
  }

  private setMutes(guild: GuildData, mutes: GuildMuteInfo[]): void {
    if (mutes.length > 0) guild.mutes = mutes;
    else delete guild.mutes;
  }

  private dropMember(guild: GuildData, username: string): void {
    this.dropFromWar(username);
    if (guild.warTeams) this.warTeamChanges++;
    guild.members = guild.members.filter(m => m.username !== username);
    if (guild.events) guild.events = guild.events.map(event => ({ ...event, replies: event.replies.filter(r => r.username !== username) }));
  }

  private admit(guild: GuildData, username: string): void {
    guild.members.push({ username, joinedAt: this.now(), role: guild.info.joinRank ?? 'member' });
    this.closeOffersTo(username);
  }

  /** False when there was no open application. */
  private closeApplication(guild: GuildData, username: string): boolean {
    const open = this.getApplications(guild);
    const left = open.filter(a => a.username !== username);
    this.setApplications(guild, left);
    return left.length < open.length;
  }

  private setApplications(guild: GuildData, applications: GuildApplicationInfo[]): void {
    if (applications.length > 0) guild.applications = applications;
    else delete guild.applications;
  }

  private checkTag(text: string, ownGuildId?: string): { tag: string } | { refusal: string } {
    const tag = parseGuildTag(text);
    if (!tag) return { refusal: GUILD_TAG_SHAPE };
    if (hasBlockedTerm(tag) || looksLikeStaffTag(tag)) return { refusal: GUILD_TAG_UNAVAILABLE };
    const taken = this.store.getAll().some(g => g.info.id !== ownGuildId && g.info.tag === tag);
    return taken ? { refusal: GUILD_TAG_TAKEN } : { tag };
  }

  record(guild: GuildData, entry: Omit<GuildLogEntry, 'at'>): void {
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

  /** Closes every invite and application of someone who is now in a guild. */
  private closeOffersTo(username: string): void {
    for (const guild of this.store.getAll()) {
      this.closeApplication(guild, username);
      const invites = guild.invites ?? [];
      if (invites.some(invite => invite.username === username)) {
        this.setInvites(guild, invites.filter(invite => invite.username !== username));
      }
    }
  }
}

/** Those planned, and the names of past or cancelled ones the guild's log still shows. */
function reportedEvents(guild: GuildData, planner: string, most: number): ReportedGuildEvent[] {
  const planned = (guild.events ?? []).filter(event => event.createdBy === planner).map(({ id, title }) => ({ id, title }));
  const names = new Set(planned.map(event => event.title));
  const logged: ReportedGuildEvent[] = [];
  for (const { kind, actor, at, detail } of [...(guild.log ?? [])].reverse()) {
    if (kind !== 'event_planned' || actor !== planner || !detail || names.has(detail)) continue;
    names.add(detail);
    logged.push({ id: `log-${at}`, title: detail });
    if (logged.length === most) break;
  }
  return [...planned, ...logged];
}
