import path from 'path';
import {
  GUILD_ACHIEVEMENTS, GUILD_BANK_LOG_KINDS, GUILD_LOG_KINDS, cleanGuildDescription, cleanGuildEventTitle, cleanGuildMotd, isGuildEventAnswer, isGuildFocus, isWholeItemCount, parseGuildBankLimits, parseGuildPermissions,
  parseGuildTag,
} from '@idle-party-rpg/shared';
import type {
  FurnishedFloor, GuildApplicationInfo, GuildBankLogEntry, GuildEventInfo, GuildEventReply, GuildInfo, GuildLogEntry, GuildMemberEntry, GuildMuteInfo, ItemStack, WarFighterSlot,
} from '@idle-party-rpg/shared';
import { piecesIn, readFloor } from '../HomeKeeping.js';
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

export interface GuildLevelProgress {
  xp: number;
  /** What members earned on the latest day anyone did. Kept for those who leave, so coming back doesn't give a second share. */
  today?: { day: number; members: { username: string; xp: number }[] };
}

/** Held by both guilds, with the same `id`. */
export interface SavedAlliance {
  id: string;
  /** The other guild. */
  guildId: string;
  since: number;
}

/** Kept by the guild that was asked. */
export interface SavedAllianceOffer {
  guildId: string;
  by: string;
  createdAt: number;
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
  /** Absent until something is earned. Its level is worked out from `xp`, never saved. */
  level?: GuildLevelProgress;
  /** Ids of the perks bought, also those the content no longer has. */
  perks?: string[];
  /** The perk whose look the guild hall has, kept while the content doesn't have it. */
  hallStyle?: string;
  /** The floor laid in the guild hall and what stands on it, kept while the content doesn't have it. */
  hall?: FurnishedFloor;
  /** Teams for guild rooms, by room id. A room without fighters has no entry. */
  warTeams?: Record<string, WarFighterSlot[]>;
  /** Room rewards the bank had no room for. They go in as it empties. */
  warRewards?: HeldWarReward[];
  /** The saved `permissions` were chosen after `war` existed, so leaving it out was meant. */
  knowsWarPermission?: true;
  /** The same for `hall`. */
  knowsHallPermission?: true;
  alliance?: SavedAlliance;
  /** Oldest first. Absent whenever there are none. */
  allianceOffers?: SavedAllianceOffer[];
}

/** An item, or gold when `itemId` is null. */
export interface HeldWarReward {
  itemId: string | null;
  amount: number;
}

export function bankHoldsAnything({ bank, warRewards }: GuildData): boolean {
  return !!warRewards?.length || (!!bank && (bank.gold > 0 || bank.items.length > 0));
}

export function hallHoldsAnything({ hall }: GuildData): boolean {
  return hall !== undefined && piecesIn(hall) > 0;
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
    dropBrokenAlliances(this.guilds);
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
    && (GUILD_BANK_LOG_KINDS as readonly unknown[]).includes(value.kind)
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

function readableLevel(value: unknown): { level?: GuildLevelProgress } {
  if (!isJsonObject(value)) return {};
  const { xp, today } = value;
  const isEarner = (m: unknown): m is { username: string; xp: number } => isJsonObject(m) && typeof m.username === 'string' && isCount(m.xp);
  return {
    level: {
      xp: isCount(xp) ? xp : 0,
      ...(isJsonObject(today) && isCount(today.day) && Array.isArray(today.members) ? { today: { day: today.day, members: today.members.filter(isEarner) } } : {}),
    },
  };
}

function readablePerks(value: unknown): { perks?: string[] } {
  const ids = Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : [];
  return ids.length > 0 ? { perks: ids } : {};
}

function isWarFighterSlot(value: unknown): value is WarFighterSlot {
  return isJsonObject(value) && typeof value.username === 'string' && Number.isInteger(value.position) && (value.position as number) >= 0 && (value.position as number) <= 8;
}

function isHeldWarReward(value: unknown): value is HeldWarReward {
  return isJsonObject(value) && (value.itemId === null || typeof value.itemId === 'string') && isWholeItemCount(value.amount);
}

function readableWarTeams(value: unknown, members: readonly GuildMemberEntry[]): { warTeams?: Record<string, WarFighterSlot[]> } {
  if (!isJsonObject(value)) return {};
  const ready = new Set(members.filter(m => m.warReady).map(m => m.username));
  const teams = Object.entries(value).flatMap(([roomId, slots]): [string, WarFighterSlot[]][] => {
    const fighters = Array.isArray(slots) ? slots.filter(isWarFighterSlot).filter(slot => ready.has(slot.username)) : [];
    return fighters.length > 0 ? [[roomId, fighters]] : [];
  });
  return teams.length > 0 ? { warTeams: Object.fromEntries(teams) } : {};
}

/** Officers get `permission` once in a guild whose own rank settings are older than it; after that the leader's choice stands. */
function withNewPermission(permission: 'war' | 'hall', marker: 'knowsWarPermission' | 'knowsHallPermission', guild: GuildData): GuildData {
  const { permissions } = guild.info;
  if (!permissions || guild[marker]) return guild;
  const officer = permissions.officer.includes(permission) ? permissions.officer : [...permissions.officer, permission];
  return { ...guild, info: { ...guild.info, permissions: { ...permissions, officer } }, [marker]: true };
}

function isAlliance(value: unknown): value is SavedAlliance {
  return isJsonObject(value) && typeof value.id === 'string' && typeof value.guildId === 'string' && Number.isFinite(value.since);
}

function isAllianceOffer(value: unknown): value is SavedAllianceOffer {
  return isJsonObject(value) && typeof value.guildId === 'string' && typeof value.by === 'string' && Number.isFinite(value.createdAt);
}

/** An alliance only one side knows of, and offers from guilds that are gone. */
function dropBrokenAlliances(guilds: ReadonlyMap<string, GuildData>): void {
  const oneSided = [...guilds].filter(([id, { alliance }]) => {
    const back = alliance && guilds.get(alliance.guildId)?.alliance;
    return alliance && (alliance.guildId === id || back?.guildId !== id || back.id !== alliance.id);
  });
  for (const [id, guild] of oneSided) {
    console.error(`[GuildStore] Dropped an alliance of guild ${id} that the other guild doesn't have:`, JSON.stringify(guild.alliance));
    delete guild.alliance;
  }
  for (const [id, guild] of guilds) {
    const offers = guild.alliance ? [] : (guild.allianceOffers ?? []).filter(({ guildId }) => guildId !== id && guilds.has(guildId) && !guilds.get(guildId)!.alliance);
    if (offers.length > 0) guild.allianceOffers = offers;
    else delete guild.allianceOffers;
  }
}

function readableList<K extends string, T>(key: K, value: unknown, isReadable: (entry: unknown) => entry is T): { [P in K]?: T[] } {
  const list = Array.isArray(value) ? value.filter(isReadable) : [];
  return (list.length > 0 ? { [key]: list } : {}) as { [P in K]?: T[] };
}

/** Anything unreadable outside `info`'s first fields and `members` is dropped on its own: it must never cost the guild. */
function withReadableExtras(guild: GuildData): GuildData {
  const { invites, log, applications, mutes, removedMessages, bank, events, progress, achievements, level, perks, hallStyle, warTeams, warRewards, knowsWarPermission, hall, knowsHallPermission, alliance, allianceOffers, ...rest } = guild;
  const { events: readableEvents } = readableList('events', events, isGuildEvent);
  const readableHall = readFloor(hall, `guild hall of ${guild.info.id}`);
  return withNewPermission('hall', 'knowsHallPermission', withNewPermission('war', 'knowsWarPermission', {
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
    ...readableLevel(level),
    ...readablePerks(perks),
    ...(typeof hallStyle === 'string' ? { hallStyle } : {}),
    ...readableWarTeams(warTeams, guild.members),
    ...readableList('warRewards', warRewards, isHeldWarReward),
    ...(knowsWarPermission === true ? { knowsWarPermission } : {}),
    ...(readableHall ? { hall: readableHall } : {}),
    ...(knowsHallPermission === true ? { knowsHallPermission } : {}),
    ...(isAlliance(alliance) ? { alliance } : {}),
    ...readableList('allianceOffers', allianceOffers, isAllianceOffer),
  }));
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
