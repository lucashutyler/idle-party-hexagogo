import {
  DEFAULT_GUILD_BANK_LIMITS, GUILD_BANK_LOG_CAP, GUILD_BANK_LOG_KEEP_MS, GUILD_BANK_MAX_STACK, MAX_GOLD, NO_GUILD_BANK_LIMIT, guildBankDay, parseGuildBankLimits,
} from '@idle-party-rpg/shared';
import type { GuildBankLimit, GuildBankLogEntry, ItemStack } from '@idle-party-rpg/shared';
import type { GuildBankData, GuildData, HeldWarReward } from './GuildStore.js';
import { GUILD_LEADER_ONLY, NOT_IN_A_GUILD } from './GuildSystem.js';
import type { GuildSystem } from './GuildSystem.js';

/** An item, or gold when `itemId` is null. */
export interface GuildBankMove {
  itemId: string | null;
  itemName?: string;
  amount: number;
}

const NONE_TODAY = 'Your guild rank can\'t take more from the bank today.';
const NOT_ALLOWED = 'Your guild rank can\'t take that from the bank.';

/**
 * What guild banks hold and who may take it. The caller moves the other half, in the player's bags, in the same step.
 * See docs/architecture/social.md → Guild bank.
 */
export class GuildBanks {
  constructor(private readonly guilds: GuildSystem, private readonly now: () => number = () => Date.now()) {}

  held(guild: GuildData, itemId: string | null): number {
    if (itemId === null) return guild.bank?.gold ?? 0;
    return guild.bank?.items.find(stack => stack.itemId === itemId)?.quantity ?? 0;
  }

  /** What `username` can still take today. */
  leftToday(guild: GuildData, username: string): GuildBankLimit {
    const rank = this.guilds.rankOf(guild, username);
    const limit = rank === 'leader' ? NO_GUILD_BANK_LIMIT : (guild.info.bankLimits ?? DEFAULT_GUILD_BANK_LIMITS)[rank];
    const taken = this.takenToday(guild, username);
    const left = (most: number | null, used: number): number | null => (most === null ? null : Math.max(0, most - used));
    return { items: left(limit.items, taken.items), gold: left(limit.gold, taken.gold) };
  }

  depositRefusal(guild: GuildData, { itemId, amount }: GuildBankMove): string | null {
    const held = this.held(guild, itemId);
    if (itemId === null) return held + amount > MAX_GOLD ? 'The guild bank can\'t hold that much gold.' : null;
    const { bankSlots } = this.guilds.limitsOf(guild);
    if (held === 0 && (guild.bank?.items.length ?? 0) >= bankSlots) return `The guild bank is full (${bankSlots} kinds of item).`;
    if (held + amount > GUILD_BANK_MAX_STACK) return `The guild bank can only hold ${GUILD_BANK_MAX_STACK.toLocaleString('en-US')} of one item.`;
    return null;
  }

  withdrawRefusal(guild: GuildData, username: string, { itemId, amount }: GuildBankMove): string | null {
    const held = this.held(guild, itemId);
    if (held < amount) return held === 0 ? 'That is no longer in the guild bank.' : `Only ${held.toLocaleString('en-US')} left in the guild bank.`;
    const left = this.leftToday(guild, username)[itemId === null ? 'gold' : 'items'];
    if (left === null || amount <= left) return null;
    if (left > 0) return `You can take ${left.toLocaleString('en-US')} more ${itemId === null ? 'gold' : left === 1 ? 'item' : 'items'} today.`;
    return this.takenToday(guild, username)[itemId === null ? 'gold' : 'items'] > 0 ? NONE_TODAY : NOT_ALLOWED;
  }

  /** Call only once `depositRefusal` has passed. */
  deposit(guild: GuildData, username: string, move: GuildBankMove, kind: 'deposit' | 'from_hall' = 'deposit'): void {
    this.change(guild, move, move.amount);
    this.record(guild, kind, username, move);
  }

  /** Call only once `withdrawRefusal` has passed. */
  withdraw(guild: GuildData, username: string, move: GuildBankMove, kind: 'withdraw' | 'to_hall' = 'withdraw'): void {
    this.change(guild, move, -move.amount);
    const day = guildBankDay(this.now());
    const taken = this.takenToday(guild, username);
    const next = { username, ...taken, [move.itemId === null ? 'gold' : 'items']: taken[move.itemId === null ? 'gold' : 'items'] + move.amount };
    const others = guild.bank?.taken?.day === day ? guild.bank.taken.members.filter(m => m.username !== username) : [];
    this.bankOf(guild).taken = { day, members: [...others, next] };
    this.record(guild, kind, username, move);
  }

  /** Furniture for the guild's own hall, which counts towards nobody's daily limit. The bank must hold it. */
  furnish(guild: GuildData, username: string, move: GuildBankMove): void {
    this.change(guild, move, -move.amount);
    this.record(guild, 'to_hall', username, move);
  }

  /** Puts in what fits, in `actor`'s name, and keeps the rest for `takeInHeld`. */
  receive(guild: GuildData, actor: string, moves: readonly GuildBankMove[]): void {
    const held = new Map((guild.warRewards ?? []).map(({ itemId, amount }) => [itemId, amount]));
    for (const move of moves) {
      const fits = Math.min(move.amount, this.roomFor(guild, move.itemId));
      if (fits > 0) this.deposit(guild, actor, { ...move, amount: fits });
      if (move.amount > fits) held.set(move.itemId, (held.get(move.itemId) ?? 0) + move.amount - fits);
    }
    this.setHeld(guild, [...held].map(([itemId, amount]) => ({ itemId, amount })));
  }

  /** Whether any of what was held back went in. */
  takeInHeld(guild: GuildData, actor: string, itemName: (itemId: string) => string): boolean {
    const held = guild.warRewards;
    if (!held?.some(({ itemId }) => this.roomFor(guild, itemId) > 0)) return false;
    delete guild.warRewards;
    this.receive(guild, actor, held.map(({ itemId, amount }) => ({ itemId, amount, ...(itemId === null ? {} : { itemName: itemName(itemId) }) })));
    return true;
  }

  private setHeld(guild: GuildData, held: HeldWarReward[]): void {
    if (held.length > 0) guild.warRewards = held;
    else delete guild.warRewards;
  }

  /** How much more of an item, or of gold when `itemId` is null, fits. */
  roomFor(guild: GuildData, itemId: string | null): number {
    const held = this.held(guild, itemId);
    if (itemId === null) return Math.max(0, MAX_GOLD - held);
    if (held === 0 && (guild.bank?.items.length ?? 0) >= this.guilds.limitsOf(guild).bankSlots) return 0;
    return Math.max(0, GUILD_BANK_MAX_STACK - held);
  }

  /** Leader only. */
  setLimits(leader: string, value: unknown): GuildData | string {
    const guild = this.guilds.getPlayerGuild(leader);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.leaderUsername !== leader) return GUILD_LEADER_ONLY;
    const limits = parseGuildBankLimits(value);
    if (!limits) return 'Those bank limits can\'t be read.';
    if (JSON.stringify(limits) === JSON.stringify(guild.info.bankLimits ?? DEFAULT_GUILD_BANK_LIMITS)) return guild;
    guild.info = { ...guild.info, bankLimits: limits };
    this.guilds.record(guild, { kind: 'bank_limits', actor: leader });
    return guild;
  }

  /** Newest first. */
  log(guild: GuildData): GuildBankLogEntry[] {
    return this.recent(guild.bank?.log ?? []).reverse();
  }

  /** Every bank stays, with nothing in it. The guild halls lose their floors and furniture. */
  emptyAll(): void {
    for (const guild of this.guilds.getAll()) {
      delete guild.hall;
      const { bank } = guild;
      if (!bank) continue;
      bank.gold = 0;
      bank.items = [];
      bank.rev++;
    }
  }

  prune(): void {
    for (const { bank } of this.guilds.getAll()) {
      if (bank) bank.log = this.recent(bank.log);
    }
  }

  private recent(log: readonly GuildBankLogEntry[]): GuildBankLogEntry[] {
    const cutoff = this.now() - GUILD_BANK_LOG_KEEP_MS;
    return log.filter(entry => entry.at > cutoff);
  }

  private bankOf(guild: GuildData): GuildBankData {
    guild.bank ??= { rev: 0, gold: 0, items: [], log: [] };
    return guild.bank;
  }

  private takenToday({ bank }: GuildData, username: string): { items: number; gold: number } {
    const taken = bank?.taken?.day === guildBankDay(this.now()) ? bank.taken.members.find(m => m.username === username) : undefined;
    return { items: taken?.items ?? 0, gold: taken?.gold ?? 0 };
  }

  private change(guild: GuildData, { itemId }: GuildBankMove, by: number): void {
    const bank = this.bankOf(guild);
    const after = this.held(guild, itemId) + by;
    if (after < 0) throw new Error('A guild bank can\'t go below zero');
    if (itemId === null) {
      bank.gold = after;
    } else {
      const stack: ItemStack = { itemId, quantity: after };
      const others = bank.items.filter(s => s.itemId !== itemId);
      bank.items = after === 0 ? others : bank.items.some(s => s.itemId === itemId) ? bank.items.map(s => (s.itemId === itemId ? stack : s)) : [...others, stack];
    }
    bank.rev++;
  }

  /** Repeats on one day are added up, so moving things back and forth can't push older entries out. */
  private record(guild: GuildData, kind: GuildBankLogEntry['kind'], actor: string, { itemId, itemName, amount }: GuildBankMove): void {
    const bank = this.bankOf(guild);
    const at = this.now();
    const same = bank.log.find(e => e.kind === kind && e.actor === actor && e.itemId === (itemId ?? undefined) && guildBankDay(e.at) === guildBankDay(at));
    const entry: GuildBankLogEntry = { at, kind, actor, ...(itemId === null ? {} : { itemId, ...(itemName ? { itemName } : {}) }), amount: amount + (same?.amount ?? 0) };
    const log = [...bank.log.filter(e => e !== same), entry];
    const sameKind = log.filter(e => e.kind === kind);
    const dropped = sameKind.length > GUILD_BANK_LOG_CAP ? sameKind[0] : null;
    bank.log = log.filter(e => e !== dropped);
  }
}
