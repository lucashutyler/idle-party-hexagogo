import type { ChatChannelType } from '@idle-party-rpg/shared';
import { SlidingWindowLimiter } from '../../RateLimiter.js';

export const CHAT_SEND_LIMIT_REFUSAL = 'You\'re sending messages too fast. Wait a few seconds.';
export const FRIEND_REQUEST_LIMIT_REFUSAL = 'You\'ve sent a lot of friend requests. Try again in a few minutes.';
export const GUILD_INVITE_LIMIT_REFUSAL = 'You\'ve sent a lot of guild invites. Try again in a few minutes.';

/** Every player message counts against `perSender`; global messages also count against `global`. See docs/architecture/social.md → Send limits. */
export const CHAT_SEND_LIMITS = {
  perSender: [
    { limit: 5, windowMs: 5_000 },
    { limit: 20, windowMs: 60_000 },
  ],
  global: { limit: 1, windowMs: 3_000 },
} as const;

export interface RequestLimit {
  limit: number;
  windowMs: number;
}

export const FRIEND_REQUEST_LIMIT: RequestLimit = { limit: 20, windowMs: 10 * 60_000 };
/** Links made: taking one back frees its slot, so slots alone don't stop a loop. */
export const FRIEND_INVITE_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const FRIEND_INVITE_LIMIT_REFUSAL = 'You\'ve made a lot of invite links. Try again in a few minutes.';
export const GUILD_INVITE_LIMIT: RequestLimit = { limit: 20, windowMs: 10 * 60_000 };
/** Edits to a guild's message, description, tag and rank permissions, counted together. */
export const GUILD_EDIT_LIMIT: RequestLimit = { limit: 20, windowMs: 10 * 60_000 };
/** Enough to sort a full guild in one go. */
export const GUILD_RANK_LIMIT: RequestLimit = { limit: 100, windowMs: 10 * 60_000 };
/** Rank changes to one member, whoever makes them: each one sends them a notification. */
export const GUILD_MEMBER_RANK_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const GUILD_MEMBER_RANK_LIMIT_REFUSAL = 'Their rank has changed a lot. Try again in a few minutes.';
export const GUILD_EDIT_LIMIT_REFUSAL = 'You\'ve changed the guild a lot. Try again in a few minutes.';
export const GUILD_APPLY_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const GUILD_APPLY_LIMIT_REFUSAL = 'You\'ve applied to a lot of guilds. Try again in a few minutes.';
/** Each one can notify the leader of another guild. */
export const GUILD_ALLIANCE_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const GUILD_ALLIANCE_LIMIT_REFUSAL = 'You\'ve offered a lot of alliances. Try again in a few minutes.';
/** Mutes and unmutes, counted together: each mute sends its target a notification. */
export const GUILD_MUTE_LIMIT: RequestLimit = { limit: 20, windowMs: 10 * 60_000 };
/** Each one rewrites the chat history of everyone who has the line. */
export const GUILD_REMOVE_MESSAGE_LIMIT: RequestLimit = { limit: 60, windowMs: 10 * 60_000 };
export const GUILD_MODERATION_LIMIT_REFUSAL = 'You\'ve moderated a lot in a short time. Try again in a few minutes.';
/** Deposits and withdrawals, counted together: each one refreshes every open guild bank. */
export const GUILD_BANK_LIMIT: RequestLimit = { limit: 40, windowMs: 60_000 };
export const GUILD_BANK_LIMIT_REFUSAL = 'You\'re using the guild bank too fast. Wait a minute.';
/** Planning and cancelling, counted together. */
export const GUILD_EVENT_LIMIT: RequestLimit = { limit: 20, windowMs: 10 * 60_000 };
export const GUILD_EVENT_LIMIT_REFUSAL = 'You\'ve changed a lot of events. Try again in a few minutes.';
export const GUILD_EVENT_ANSWER_LIMIT: RequestLimit = { limit: 30, windowMs: 60_000 };
export const GUILD_EVENT_ANSWER_LIMIT_REFUSAL = 'You\'ve changed your answers a lot. Wait a minute.';
/** Team changes and turning "Fight for my guild" on or off, counted apart. */
export const GUILD_WAR_LIMIT: RequestLimit = { limit: 40, windowMs: 10 * 60_000 };
export const GUILD_WAR_LIMIT_REFUSAL = 'You\'ve changed that a lot. Try again in a few minutes.';
/** Signing up, answering, withdrawing and entering tournaments, counted together. */
export const ARENA_LIMIT: RequestLimit = { limit: 40, windowMs: 10 * 60_000 };
export const ARENA_LIMIT_REFUSAL = 'You\'ve changed that a lot. Try again in a few minutes.';
export const JOIN_REQUEST_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const JOIN_REQUEST_LIMIT_REFUSAL = 'You\'ve asked to join a lot of parties. Try again in a few minutes.';
export const DUNGEON_FINDER_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const DUNGEON_FINDER_LIMIT_REFUSAL = 'You\'ve looked for a lot of groups. Try again in a few minutes.';
/** Answers to an offer and presses of Ready, counted together: each one refreshes the whole group. */
export const DUNGEON_GROUP_LIMIT: RequestLimit = { limit: 40, windowMs: 60_000 };
export const DUNGEON_GROUP_LIMIT_REFUSAL = 'You\'ve changed your answer a lot. Wait a minute.';
/** First messages to players the sender has no conversation or tie with. */
export const NEW_CONTACT_LIMIT: RequestLimit = { limit: 10, windowMs: 10 * 60_000 };
export const NEW_CONTACT_LIMIT_REFUSAL = 'You\'ve messaged a lot of new players. Try again in a few minutes.';
export const REACTION_LIMITS: readonly RequestLimit[] = [{ limit: 10, windowMs: 10_000 }, { limit: 40, windowMs: 60_000 }];
export const REACTION_LIMIT_REFUSAL = 'You\'re reacting too fast. Wait a few seconds.';
/** Each one also counts as a chat message. */
export const EMOTE_LIMIT: RequestLimit = { limit: 3, windowMs: 10_000 };
export const EMOTE_LIMIT_REFUSAL = 'That\'s a lot of emotes. Wait a few seconds.';

const PRUNE_EVERY_MS = 60_000;

type Clock = () => number;

/** Prunes its limiters at most once a minute, when asked. */
class PrunedLimiters {
  private lastPruneAt: number;

  constructor(private readonly limiters: readonly SlidingWindowLimiter[], private readonly now: Clock) {
    this.lastPruneAt = now();
  }

  pruneIfDue(): void {
    const now = this.now();
    if (now - this.lastPruneAt < PRUNE_EVERY_MS) return;
    this.lastPruneAt = now;
    for (const limiter of this.limiters) limiter.prune();
  }
}

export class ChatRateLimiter {
  private readonly perSender: SlidingWindowLimiter[];
  private readonly global: SlidingWindowLimiter;
  private readonly pruning: PrunedLimiters;

  constructor(now: Clock = () => Date.now()) {
    this.perSender = CHAT_SEND_LIMITS.perSender.map(({ limit, windowMs }) => new SlidingWindowLimiter(limit, windowMs, now));
    this.global = new SlidingWindowLimiter(CHAT_SEND_LIMITS.global.limit, CHAT_SEND_LIMITS.global.windowMs, now);
    this.pruning = new PrunedLimiters([...this.perSender, this.global], now);
  }

  /** Counts one message against every limit that applies, or none when any of them is reached. */
  tryTake(sender: string, channelType: ChatChannelType): boolean {
    this.pruning.pruneIfDue();
    const limiters = channelType === 'global' ? [...this.perSender, this.global] : this.perSender;
    if (!limiters.every(limiter => limiter.allows(sender))) return false;
    for (const limiter of limiters) limiter.tryTake(sender);
    return true;
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const limiter of [...this.perSender, this.global]) limiter.rename(oldUsername, newUsername);
  }

  get keyCount(): number {
    return Math.max(...this.perSender.map(limiter => limiter.keyCount), this.global.keyCount);
  }
}

/** Counts only requests that went through: ask `allows` first, then `take` once the request has gone. */
export class RequestLimiter {
  private readonly limiter: SlidingWindowLimiter;
  private readonly pruning: PrunedLimiters;

  constructor({ limit, windowMs }: RequestLimit, now: Clock = () => Date.now()) {
    this.limiter = new SlidingWindowLimiter(limit, windowMs, now);
    this.pruning = new PrunedLimiters([this.limiter], now);
  }

  allows(sender: string): boolean {
    this.pruning.pruneIfDue();
    return this.limiter.allows(sender);
  }

  take(sender: string): void {
    this.limiter.tryTake(sender);
  }

  rename(oldUsername: string, newUsername: string): void {
    this.limiter.rename(oldUsername, newUsername);
  }

  get keyCount(): number {
    return this.limiter.keyCount;
  }
}
