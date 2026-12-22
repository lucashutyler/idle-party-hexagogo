import path from 'path';
import {
  GUILD_ACHIEVEMENTS, GUILD_LOG_KINDS, cleanGuildDescription, cleanGuildEventTitle, cleanGuildMotd, isGuildEventAnswer, isGuildFocus, isWholeItemCount, parseGuildBankLimits, parseGuildPermissions,
  parseGuildTag,
} from '@idle-party-rpg/shared';
import type {
  GuildApplicationInfo, GuildBankLogEntry, GuildEventInfo, GuildEventReply, GuildInfo, GuildLogEntry, GuildMemberEntry, GuildMuteInfo, ItemStack,
} from '@idle-party-rpg/shared';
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

export interface GuildBankData {
  /** Goes up with every change. */
  rev: number;
  gold: number;
  items: ItemStack[];
  /** Oldest first. */
  log: GuildBankLogEntry[];
  /** What members took on the latest day anyone took anything. Kept for those who leave, so coming back doesn't reset it. */
  taken?: { day: number; members: { username: string; items: number; gold: number }[] };
}

export interface SavedGuildEvent extends GuildEventInfo {
  /** The reminder has gone out, or was not due. */
  reminded?: true;
}

export interface GuildProgress {
  kills: number;
  bosses: number;
  clears: number;
  /** Ids of the dungeons cleared at least once. */
  dungeons: string[];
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
  /** Absent until first used. */
  bank?: GuildBankData;
  events?: SavedGuildEvent[];
  /** Absent until something is counted. */
  progress?: GuildProgress;
  achievements?: { id: string; at: number }[];
}

export function bankHoldsAnything({ bank }: GuildData): boolean {
  return !!bank && (bank.gold > 0 || bank.items.length > 0);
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

  /** A copy that later changes don't reach. */
  snapshot(): GuildData[] {
    return structuredClone(Array.from(this.guilds.values()));
  }

  async save(guilds: readonly GuildData[] = this.getAll()): Promise<void> {
    await writeJsonFileAtomic(GUILD_FILE, guilds, { space: 2 });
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

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isItemStack(value: unknown): value is ItemStack {
  return isJsonObject(value) && typeof value.itemId === 'string' && isWholeItemCount(value.quantity);
}

function isBankLogEntry(value: unknown): value is GuildBankLogEntry {
  return isJsonObject(value)
    && Number.isFinite(value.at)
    && (value.kind === 'deposit' || value.kind === 'withdraw')
    && typeof value.actor === 'string'
    && (value.itemId === undefined || typeof value.itemId === 'string')
    && isCount(value.amount);
}

function isTakenEntry(value: unknown): value is { username: string; items: number; gold: number } {
  return isJsonObject(value) && typeof value.username === 'string' && isCount(value.items) && isCount(value.gold);
}

/** The bank holds players' things, so anything left out of it is reported. */
function readableBank(guildId: string, value: unknown): { bank?: GuildBankData } {
  if (value === undefined) return {};
  const { rev, gold, items, log, taken } = isJsonObject(value) ? value : {} as Record<string, unknown>;
  const stacks = Array.isArray(items) ? items.filter(isItemStack) : [];
  if (!isCount(gold) || !Array.isArray(items) || stacks.length < items.length) {
    console.error(`[GuildStore] Left out what couldn't be read in the bank of guild ${guildId}:`, JSON.stringify({ gold, items }));
  }
  return {
    bank: {
      rev: isCount(rev) ? rev : 0,
      gold: isCount(gold) ? gold : 0,
      items: stacks,
      log: Array.isArray(log) ? log.filter(isBankLogEntry) : [],
      ...(isJsonObject(taken) && isCount(taken.day) && Array.isArray(taken.members) ? { taken: { day: taken.day, members: taken.members.filter(isTakenEntry) } } : {}),
    },
  };
}

function isEventReply(value: unknown): value is GuildEventReply {
  return isJsonObject(value) && typeof value.username === 'string' && isGuildEventAnswer(value.answer);
}

function isGuildEvent(value: unknown): value is SavedGuildEvent {
  return isJsonObject(value)
    && typeof value.id === 'string'
    && typeof value.title === 'string' && cleanGuildEventTitle(value.title) !== ''
    && (value.dungeonId === undefined || typeof value.dungeonId === 'string')
    && Number.isFinite(value.startsAt)
    && typeof value.createdBy === 'string'
    && Array.isArray(value.replies);
}

function readableProgress(value: unknown): { progress?: GuildProgress } {
  if (!isJsonObject(value)) return {};
  const count = (n: unknown): number => (isCount(n) ? n : 0);
  const dungeons = Array.isArray(value.dungeons) ? value.dungeons.filter((id): id is string => typeof id === 'string') : [];
  return { progress: { kills: count(value.kills), bosses: count(value.bosses), clears: count(value.clears), dungeons } };
}

function isEarnedAchievement(value: unknown): value is { id: string; at: number } {
  return isJsonObject(value) && GUILD_ACHIEVEMENTS.some(a => a.id === value.id) && Number.isFinite(value.at);
}

function readableList<K extends string, T>(key: K, value: unknown, isReadable: (entry: unknown) => entry is T): { [P in K]?: T[] } {
  const list = Array.isArray(value) ? value.filter(isReadable) : [];
  return (list.length > 0 ? { [key]: list } : {}) as { [P in K]?: T[] };
}

/** Anything unreadable outside `info`'s first fields and `members` is dropped on its own: it must never cost the guild. */
function withReadableExtras(guild: GuildData): GuildData {
  const { invites, log, applications, mutes, removedMessages, bank, events, progress, achievements, ...rest } = guild;
  const { events: readableEvents } = readableList('events', events, isGuildEvent);
  return {
    ...rest,
    info: withReadableInfo(guild.info),
    ...readableList('invites', invites, isGuildInvite),
    ...readableList('log', log, isGuildLogEntry),
    ...readableList('applications', applications, isGuildApplication),
    ...readableList('mutes', mutes, isGuildMute),
    ...readableList('removedMessages', removedMessages, isRemovedMessage),
    ...readableBank(guild.info.id, bank),
    ...(readableEvents ? { events: readableEvents.map(event => ({ ...event, replies: event.replies.filter(isEventReply) })) } : {}),
    ...readableProgress(progress),
    ...readableList('achievements', achievements, isEarnedAchievement),
  };
}

function withReadableInfo(info: GuildInfo): GuildInfo {
  const { tag, motd, motdBy, motdAt, description, descriptionBy, permissions, joinRank, bankLimits, listed, focus, ...rest } = info;
  const readableTag = typeof tag === 'string' ? parseGuildTag(tag) : null;
  const readablePermissions = parseGuildPermissions(permissions);
  const readableBankLimits = parseGuildBankLimits(bankLimits);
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
    ...(readableBankLimits ? { bankLimits: readableBankLimits } : {}),
    ...(listed === false ? { listed } : {}),
    ...(isGuildFocus(focus) ? { focus } : {}),
  };
}
