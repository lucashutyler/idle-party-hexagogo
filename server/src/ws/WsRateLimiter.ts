import { renameMapKey } from '../game/UsernameKeyed.js';

const PRUNE_EVERY_MS = 60_000;

export interface Budget {
  /** Messages that may arrive at once. */
  burst: number;
  perSecond: number;
}

/**
 * Every message of one player, over all their tabs. The client sends one shop_buy per item, so one tap can be 99 messages.
 * See docs/architecture/input-limits.md.
 */
export const OVERALL_BUDGET: Budget = { burst: 600, perSecond: 30 };
export const DEFAULT_BUDGET: Budget = { burst: 80, perSecond: 8 };

const UNLIMITED_BY_TYPE = OVERALL_BUDGET;
const SNAPSHOT_REQUEST: Budget = { burst: 60, perSecond: 2 };
const REACHES_ANOTHER_PLAYER: Budget = { burst: 40, perSecond: 1 };
const ASKS_ANOTHER_WORLD: Budget = { burst: 12, perSecond: 0.5 };

export const TYPE_BUDGETS: Readonly<Record<string, Budget>> = {
  shop_buy: { burst: 500, perSecond: 20 },
  // Losing one of these would leave the server with the wrong idea of what is on screen.
  combat_view: UNLIMITED_BY_TYPE,
  presence: UNLIMITED_BY_TYPE,
  set_chat_focus: UNLIMITED_BY_TYPE,

  request_state: SNAPSHOT_REQUEST,
  request_bestiary: SNAPSHOT_REQUEST,
  request_codex: SNAPSHOT_REQUEST,
  request_cutscene: SNAPSHOT_REQUEST,
  request_lore: SNAPSHOT_REQUEST,
  submit_theme: SNAPSHOT_REQUEST,
  withdraw_theme: SNAPSHOT_REQUEST,
  request_theme_submissions: SNAPSHOT_REQUEST,
  sync_chat: SNAPSHOT_REQUEST,
  view_player: SNAPSHOT_REQUEST,
  request_market: SNAPSHOT_REQUEST,
  request_guild_war: SNAPSHOT_REQUEST,
  request_guild_war_history: SNAPSHOT_REQUEST,
  request_inn_board: SNAPSHOT_REQUEST,
  request_homes: SNAPSHOT_REQUEST,
  request_guild_hall_floor: SNAPSHOT_REQUEST,

  play_dice: { burst: 10, perSecond: 1 },
  // Each asks another server.
  request_worlds: ASKS_ANOTHER_WORLD,
  visit_world: ASKS_ANOTHER_WORLD,
  leave_visit: ASKS_ANOTHER_WORLD,

  // The client sends one per kind of item picked.
  send_gift: { burst: 300, perSecond: 5 },
  propose_trade: REACHES_ANOTHER_PLAYER,
  counter_trade: REACHES_ANOTHER_PLAYER,
  commission_request: REACHES_ANOTHER_PLAYER,
  market_list: REACHES_ANOTHER_PLAYER,
  market_buy: REACHES_ANOTHER_PLAYER,
  market_cancel: REACHES_ANOTHER_PLAYER,
  invite_party: REACHES_ANOTHER_PLAYER,
  request_party_join: REACHES_ANOTHER_PLAYER,
  offer_guild_alliance: REACHES_ANOTHER_PLAYER,
  join_dungeon_finder: REACHES_ANOTHER_PLAYER,
  post_inn_notice: REACHES_ANOTHER_PLAYER,
  invite_to_home: REACHES_ANOTHER_PLAYER,
};

interface Bucket {
  left: number;
  at: number;
}

class BucketSet {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly budget: Budget, private readonly now: () => number) {}

  take(key: string): boolean {
    const bucket = this.refilled(key);
    this.buckets.set(key, bucket);
    if (bucket.left < 1) return false;
    bucket.left -= 1;
    return true;
  }

  prune(): void {
    for (const key of [...this.buckets.keys()]) {
      if (this.refilled(key).left >= this.budget.burst) this.buckets.delete(key);
    }
  }

  rename(oldKey: string, newKey: string): void {
    renameMapKey(this.buckets, oldKey, newKey);
  }

  get keyCount(): number {
    return this.buckets.size;
  }

  private refilled(key: string): Bucket {
    const now = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket) return { left: this.budget.burst, at: now };
    const seconds = Math.max(0, now - bucket.at) / 1000;
    return { left: Math.min(this.budget.burst, bucket.left + seconds * this.budget.perSecond), at: now };
  }
}

/** How many messages a player may send, in all and of each type. Keyed by username, so extra tabs share it. */
export class WsRateLimiter {
  private readonly overall: BucketSet;
  private readonly byType = new Map<string, BucketSet>();
  private lastPruneAt: number;

  constructor(private readonly now: () => number = () => Date.now()) {
    this.overall = new BucketSet(OVERALL_BUDGET, now);
    this.lastPruneAt = now();
  }

  takeAny(username: string): boolean {
    this.pruneIfDue();
    return this.overall.take(username);
  }

  /** `type` must be one the server knows: each new one gets a set of its own. */
  takeOfType(username: string, type: string): boolean {
    let buckets = this.byType.get(type);
    if (!buckets) {
      buckets = new BucketSet(TYPE_BUDGETS[type] ?? DEFAULT_BUDGET, this.now);
      this.byType.set(type, buckets);
    }
    return buckets.take(username);
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const buckets of [this.overall, ...this.byType.values()]) buckets.rename(oldUsername, newUsername);
  }

  get keyCount(): number {
    return [this.overall, ...this.byType.values()].reduce((sum, buckets) => sum + buckets.keyCount, 0);
  }

  private pruneIfDue(): void {
    const now = this.now();
    if (now - this.lastPruneAt < PRUNE_EVERY_MS) return;
    this.lastPruneAt = now;
    for (const buckets of [this.overall, ...this.byType.values()]) buckets.prune();
  }
}
