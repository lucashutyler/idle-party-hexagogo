import type { ServerGuildWarMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { guestRefusal } from './visiting';

const ASK_GAP_MS = 1500;
const ANSWER_TIMEOUT_MS = 8000;
/** Members' levels, the rooms they have found and their hours in the guild move without changing the stamp. */
const ANSWER_LASTS_MS = 45_000;
const FAILURE_CODES: ReadonlySet<string | undefined> = new Set(['guild_refused', 'rate_limited', 'view_only']);

/** Moves whenever `guild_war` would say something else. `guildWarRev` leaves out who is ready, ranks and newly found rooms. */
function stampOf(state: ServerStateMessage | null): string {
  const social = state?.social;
  return JSON.stringify([
    state?.username, social?.guildWarRev, social?.guild?.id, social?.guild?.permissions,
    (social?.guildMembers ?? []).map(m => [m.username, m.role, !!m.warReady]),
    (state?.guildWarRooms ?? []).map(r => r.roomId),
  ]);
}

/** The latest `guild_war`, shared by every window and sheet that shows it. */
export class GuildWarFeed {
  private readonly listeners = new Set<() => void>();
  private latest: ServerGuildWarMessage | null = null;
  private latestFor: string | undefined;
  private stamp = '';
  private askedAt = -Infinity;
  private answeredAt = -Infinity;
  private waiting = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Why there is nothing to show. */
  problem = '';

  constructor(private readonly gameClient: GameClient) {
    gameClient.onGuildWar((message) => {
      this.waiting = false;
      this.problem = '';
      this.latest = message;
      this.latestFor = gameClient.lastState?.username;
      this.stamp = stampOf(gameClient.lastState);
      this.answeredAt = Date.now();
      this.notify();
    });
    gameClient.onServerError((message, code) => {
      if (!this.waiting || this.data || !FAILURE_CODES.has(code)) return;
      this.waiting = false;
      this.problem = message;
      this.notify();
    });
  }

  get data(): ServerGuildWarMessage | null {
    return this.latestFor === this.gameClient.lastState?.username ? this.latest : null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.cancelTimer();
    };
  }

  /** For a window that opens: asks once more, whatever there is already. */
  refresh(): void {
    this.answeredAt = -Infinity;
    this.ensure();
  }

  /** Asks if there is nothing yet, or what there is has aged. Call it on every state push while showing it. */
  ensure(): void {
    const refusal = guestRefusal('guild');
    if (refusal !== null) {
      this.problem = refusal;
      return;
    }
    const fresh = this.data !== null && Date.now() - this.answeredAt < ANSWER_LASTS_MS && stampOf(this.gameClient.lastState) === this.stamp;
    const settling = (this.waiting || this.problem !== '') && Date.now() - this.askedAt < ANSWER_TIMEOUT_MS;
    if (fresh || this.timer || settling) return;
    this.timer = setTimeout(() => this.ask(), Math.max(0, this.askedAt + ASK_GAP_MS - Date.now()));
  }

  retry(): void {
    this.problem = '';
    this.ask();
  }

  private ask(): void {
    this.cancelTimer();
    this.askedAt = Date.now();
    this.waiting = this.gameClient.sendRequestGuildWar();
    if (!this.waiting && !this.data) this.problem = OFFLINE_NOTICE;
    this.notify();
  }

  private cancelTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

const feeds = new WeakMap<GameClient, GuildWarFeed>();

export function guildWarFeed(gameClient: GameClient): GuildWarFeed {
  let feed = feeds.get(gameClient);
  if (!feed) feeds.set(gameClient, feed = new GuildWarFeed(gameClient));
  return feed;
}
