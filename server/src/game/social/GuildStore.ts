import path from 'path';
import { GUILD_LOG_KINDS, cleanGuildDescription, cleanGuildMotd, isGuildFocus, parseGuildPermissions, parseGuildTag } from '@idle-party-rpg/shared';
import type { GuildApplicationInfo, GuildInfo, GuildLogEntry, GuildMemberEntry, GuildMuteInfo } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../JsonFiles.js';

export interface GuildInvite {
  username: string;
  inviterUsername: string;
  createdAt: number;
}

/** A guild chat line someone took down. */
export interface RemovedGuildMessage {
  id: string;
  sender: string;
  /** Kept for reports, for a limited time. */
  text?: string;
  removedAt: number;
}

export interface GuildData {
  info: GuildInfo;
  members: GuildMemberEntry[];
  /** Absent in files written before invites, and whenever none are open. */
  invites?: GuildInvite[];
  /** Oldest first. Absent until something is recorded. */
  log?: GuildLogEntry[];
  /** Absent whenever there are none, like the two below. */
  applications?: GuildApplicationInfo[];
  /** Kept when a member leaves, so coming back doesn't end a mute. */
  mutes?: GuildMuteInfo[];
  /** Oldest first. */
  removedMessages?: RemovedGuildMessage[];
}

const GUILD_FILE = path.resolve('data', 'guilds.json');

/**
 * Persists guild data to data/guilds.json.
 * Shared state — not per-player.
 */
export class GuildStore {
  private guilds = new Map<string, GuildData>();

  /** A damaged file is moved aside and the store starts empty, so the next save can't write over it. A failed read throws. */
  async load(): Promise<void> {
    let saved: GuildData[] | undefined;
    try {
      saved = await readGuilds();
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(GUILD_FILE);
      console.error(`[GuildStore] Moved an unreadable file to ${aside}; starting with no guilds:`, err.cause);
      return;
    }
    if (!saved) return;
    for (const g of saved) {
      this.guilds.set(g.info.id, withReadableExtras(g));
    }
    console.log(`[GuildStore] Loaded ${this.guilds.size} guilds`);
  }

  async save(): Promise<void> {
    await writeJsonFileAtomic(GUILD_FILE, Array.from(this.guilds.values()), { space: 2 });
  }

  get(id: string): GuildData | undefined {
    return this.guilds.get(id);
  }

  set(id: string, data: GuildData): void {
    this.guilds.set(id, data);
  }

  delete(id: string): void {
    this.guilds.delete(id);
  }

  getAll(): GuildData[] {
    return Array.from(this.guilds.values());
  }

  /** Find the guild a player belongs to. */
  findByMember(username: string): GuildData | undefined {
    for (const g of this.guilds.values()) {
      if (g.members.some(m => m.username === username)) {
        return g;
      }
    }
    return undefined;
  }
}

async function readGuilds(): Promise<GuildData[] | undefined> {
  const value = await readJsonFile<unknown>(GUILD_FILE);
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(isGuild)) {
    throw new UnreadableDataFileError(GUILD_FILE, new Error('it holds something other than a list of guilds'));
  }
  return value;
}

function isGuild(value: unknown): value is GuildData {
  return isJsonObject(value) && isJsonObject(value.info) && typeof value.info.id === 'string' && Array.isArray(value.members);
}

function isGuildInvite(value: unknown): value is GuildInvite {
  return isJsonObject(value)
    && typeof value.username === 'string'
    && typeof value.inviterUsername === 'string'
    && Number.isFinite(value.createdAt);
}

function isGuildLogEntry(value: unknown): value is GuildLogEntry {
  return isJsonObject(value)
    && Number.isFinite(value.at)
    && (GUILD_LOG_KINDS as readonly unknown[]).includes(value.kind)
    && typeof value.actor === 'string'
    && (value.target === undefined || typeof value.target === 'string');
}

function isGuildApplication(value: unknown): value is GuildApplicationInfo {
  return isJsonObject(value) && typeof value.username === 'string' && Number.isFinite(value.createdAt);
}

function isGuildMute(value: unknown): value is GuildMuteInfo {
  return isJsonObject(value) && typeof value.username === 'string' && (value.until === null || Number.isFinite(value.until));
}

function isRemovedMessage(value: unknown): value is RemovedGuildMessage {
  return isJsonObject(value)
    && typeof value.id === 'string'
    && typeof value.sender === 'string'
    && (value.text === undefined || typeof value.text === 'string')
    && Number.isFinite(value.removedAt);
}

function readableList<K extends string, T>(key: K, value: unknown, isReadable: (entry: unknown) => entry is T): { [P in K]?: T[] } {
  const list = Array.isArray(value) ? value.filter(isReadable) : [];
  return (list.length > 0 ? { [key]: list } : {}) as { [P in K]?: T[] };
}

/** Anything unreadable outside `info`'s first fields and `members` is dropped on its own: it must never cost the guild. */
function withReadableExtras(guild: GuildData): GuildData {
  const { invites, log, applications, mutes, removedMessages, ...rest } = guild;
  return {
    ...rest,
    info: withReadableInfo(guild.info),
    ...readableList('invites', invites, isGuildInvite),
    ...readableList('log', log, isGuildLogEntry),
    ...readableList('applications', applications, isGuildApplication),
    ...readableList('mutes', mutes, isGuildMute),
    ...readableList('removedMessages', removedMessages, isRemovedMessage),
  };
}

function withReadableInfo(info: GuildInfo): GuildInfo {
  const { tag, motd, motdBy, motdAt, description, descriptionBy, permissions, joinRank, listed, focus, ...rest } = info;
  const readableTag = typeof tag === 'string' ? parseGuildTag(tag) : null;
  const readablePermissions = parseGuildPermissions(permissions);
  const hasMotd = typeof motd === 'string' && cleanGuildMotd(motd) !== '' && Number.isFinite(motdAt);
  const hasDescription = typeof description === 'string' && cleanGuildDescription(description) !== '';
  return {
    ...rest,
    ...(readableTag ? { tag: readableTag } : {}),
    ...(hasMotd ? { motd: cleanGuildMotd(motd), motdAt } : {}),
    ...(hasMotd && typeof motdBy === 'string' ? { motdBy } : {}),
    ...(hasDescription ? { description: cleanGuildDescription(description) } : {}),
    ...(hasDescription && typeof descriptionBy === 'string' ? { descriptionBy } : {}),
    ...(readablePermissions ? { permissions: readablePermissions } : {}),
    ...(joinRank === 'member' || joinRank === 'recruit' ? { joinRank } : {}),
    ...(listed === false ? { listed } : {}),
    ...(isGuildFocus(focus) ? { focus } : {}),
  };
}
