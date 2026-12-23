import { MAX_GOLD } from './CharacterStats.js';
import type { AssignableGuildRank } from './GuildTypes.js';
import type { ItemStack } from './CraftingTypes.js';
import type { ItemDefinition } from './ItemTypes.js';

/** Different kinds of item a guild bank holds, and the most copies of one. */
export const GUILD_BANK_SLOTS = 100;
export const GUILD_BANK_MAX_STACK = 9_999;

/** What a rank can take out in a day (UTC); null is no limit. */
export interface GuildBankLimit {
  items: number | null;
  gold: number | null;
}
export type GuildBankLimits = Record<AssignableGuildRank, GuildBankLimit>;

export const NO_GUILD_BANK_LIMIT: Readonly<GuildBankLimit> = { items: null, gold: null };

export const DEFAULT_GUILD_BANK_LIMITS: Readonly<Record<AssignableGuildRank, Readonly<GuildBankLimit>>> = {
  officer: { items: 20, gold: 5_000 },
  member: { items: 5, gold: 500 },
  recruit: { items: 0, gold: 0 },
};

/** Entries of each kind that are kept, newest first to stay, and for how long. */
export const GUILD_BANK_LOG_CAP = 300;
export const GUILD_BANK_LOG_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

/** The last two are furniture for the guild hall, and gold for its floor. */
export const GUILD_BANK_LOG_KINDS = ['deposit', 'withdraw', 'to_hall', 'from_hall'] as const;
export type GuildBankLogKind = typeof GUILD_BANK_LOG_KINDS[number];

/** One member's moves of one thing on one day; repeats are added up. Without an `itemId` it is gold. */
export interface GuildBankLogEntry {
  at: number;
  kind: GuildBankLogKind;
  actor: string;
  itemId?: string;
  itemName?: string;
  amount: number;
}

export function guildBankDay(now: number): number {
  return Math.floor(now / (24 * 60 * 60 * 1000));
}

function parseLimit(value: unknown, max: number): number | null | undefined {
  if (value === null) return null;
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max ? value as number : undefined;
}

/** Null unless every rank has two readable limits. */
export function parseGuildBankLimits(value: unknown): GuildBankLimits | null {
  if (!value || typeof value !== 'object') return null;
  const ranks = value as Record<string, unknown>;
  const pick = (rank: AssignableGuildRank): GuildBankLimit | null => {
    const limit = ranks[rank];
    if (!limit || typeof limit !== 'object') return null;
    const items = parseLimit((limit as Record<string, unknown>).items, GUILD_BANK_MAX_STACK);
    const gold = parseLimit((limit as Record<string, unknown>).gold, MAX_GOLD);
    return items === undefined || gold === undefined ? null : { items, gold };
  };
  const officer = pick('officer');
  const member = pick('member');
  const recruit = pick('recruit');
  return officer && member && recruit ? { officer, member, recruit } : null;
}

/** Naming the guild keeps an old window from acting on a guild the player joined since. */
export interface ClientRequestGuildBankMessage {
  type: 'request_guild_bank';
  guildId: string;
  /** Send the log too. */
  log?: boolean;
}

/** A null `itemId` is gold. */
export interface ClientGuildBankDepositMessage {
  type: 'guild_bank_deposit';
  guildId: string;
  itemId: string | null;
  amount: number;
}

export interface ClientGuildBankWithdrawMessage {
  type: 'guild_bank_withdraw';
  guildId: string;
  itemId: string | null;
  amount: number;
}

export interface ClientSetGuildBankLimitsMessage {
  type: 'set_guild_bank_limits';
  limits: GuildBankLimits;
}

export type ClientGuildBankMessage =
  | ClientRequestGuildBankMessage
  | ClientGuildBankDepositMessage
  | ClientGuildBankWithdrawMessage
  | ClientSetGuildBankLimitsMessage;

export interface ServerGuildBankMessage {
  type: 'guild_bank';
  guildId: string;
  /** Matches `ClientSocialState.guildBankRev` until the bank changes again. */
  rev: number;
  gold: number;
  items: ItemStack[];
  itemDefinitions: Record<string, ItemDefinition>;
  /** Different kinds of item it can hold. */
  slots: number;
  /** What the reader can still take today; null is no limit. */
  left: GuildBankLimit;
  /** Newest first. */
  log?: GuildBankLogEntry[];
}
