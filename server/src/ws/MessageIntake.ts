import type { ServerErrorMessage } from '@idle-party-rpg/shared';
import { nameOf } from '../game/UsernameKeyed.js';
import type { LiveName } from '../game/UsernameKeyed.js';
import { RefusalLog } from '../RefusalLog.js';
import { WsRateLimiter } from './WsRateLimiter.js';
import { clientMessageProblem } from './clientMessageSchemas.js';

/** Close code for a socket that keeps sending far past its limits. The client waits longer before it reconnects. */
export const WS_CLOSE_TOO_MANY_MESSAGES = 4008;

export const TOO_FAST_REFUSAL = 'That\'s a lot at once. Wait a few seconds, then try again.';
export const INVALID_MESSAGE_REFUSAL = 'That didn\'t work. If it keeps happening, reload the page.';

const REPLY_EVERY_MS = 1_000;
const ABUSE_WINDOW_MS = 60_000;
const ABUSE_REFUSALS = 1_000;

/** Sent by the page on its own; it asks again later, so a refusal isn't worth a notice. */
const BACKGROUND_TYPES: ReadonlySet<string> = new Set([
  'request_state', 'request_forecast', 'request_bestiary', 'request_codex', 'sync_chat', 'request_player_locations', 'combat_view', 'presence',
  'set_chat_focus', 'set_chat_seen', 'set_chat_preferences', 'inspect_lock', 'quest_screen_opened', 'ack_recap', 'ack_dungeon_result',
  'request_cutscene', 'request_lore', 'ack_cutscene', 'npc_talked', 'request_theme_submissions', 'request_worlds',
]);

/** Sent without anyone asking, so refusing it deserves no notice. */
export function isBackgroundMessage(type: string): boolean {
  return BACKGROUND_TYPES.has(type);
}

export type Received =
  // Untyped, as from JSON.parse: each handler reads the fields its schema has checked.
  | { ok: true; msg: any }
  | { ok: false; reply?: ServerErrorMessage; close?: true };

export interface IntakeConnection {
  receive(raw: { toString(): string }): Received;
}

/** The first stop of every WebSocket message: limits, then shape. A handler only sees what passes both. */
export class MessageIntake {
  private readonly limits: WsRateLimiter;
  private readonly malformed: RefusalLog;
  private readonly tooFast: RefusalLog;

  constructor(private readonly now: () => number = () => Date.now(), write?: (line: string) => void) {
    this.limits = new WsRateLimiter(now);
    this.malformed = new RefusalLog('WS malformed', now, write);
    this.tooFast = new RefusalLog('WS too many messages', now, write);
  }

  /** One per socket: a runaway tab is closed without touching the player's other tabs. */
  connect(name: LiveName): IntakeConnection {
    let repliedAt = -Infinity;
    let refusals = 0;
    let windowStart = this.now();

    const replyOnce = (reply: ServerErrorMessage): ServerErrorMessage | undefined => {
      const now = this.now();
      if (now - repliedAt < REPLY_EVERY_MS) return undefined;
      repliedAt = now;
      return reply;
    };

    const refuse = (log: RefusalLog, what: string, reply: ServerErrorMessage | null): Received => {
      log.note(nameOf(name), what);
      const now = this.now();
      if (now - windowStart > ABUSE_WINDOW_MS) {
        windowStart = now;
        refusals = 0;
      }
      refusals++;
      if (refusals >= ABUSE_REFUSALS) {
        log.note(nameOf(name), 'closed a connection that kept sending');
        return { ok: false, close: true };
      }
      const sent = reply && replyOnce(reply);
      return sent ? { ok: false, reply: sent } : { ok: false };
    };

    const tooFast = (what: string, silent: boolean): Received =>
      refuse(this.tooFast, what, silent ? null : { type: 'error', message: TOO_FAST_REFUSAL, code: 'rate_limited' });

    return {
      receive: (raw) => {
        if (!this.limits.takeAny(nameOf(name))) return tooFast('all types', false);

        const invalid: ServerErrorMessage = { type: 'error', message: INVALID_MESSAGE_REFUSAL, code: 'invalid_message' };
        let msg: unknown;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return refuse(this.malformed, 'not JSON', invalid);
        }
        const problem = clientMessageProblem(msg);
        if (problem) return refuse(this.malformed, problem, invalid);

        const { type } = msg as { type: string };
        if (!this.limits.takeOfType(nameOf(name), type)) return tooFast(type, BACKGROUND_TYPES.has(type));
        return { ok: true, msg };
      },
    };
  }

  rename(oldName: string, newName: string): void {
    for (const counts of [this.limits, this.malformed, this.tooFast]) counts.rename(oldName, newName);
  }

  malformedCount(username: string): number {
    return this.malformed.count(username);
  }
}
