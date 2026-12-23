import type { ArenaView } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';

const TICK_MS = 30_000;
const ANSWER_TIMEOUT_MS = 8000;
const NO_ANSWER = 'No answer from the game yet. Try again.';
const FAILURE_CODES: ReadonlySet<string | undefined> = new Set(['arena_refused', 'rate_limited', 'view_only']);

/** Whether something in the last answer has changed by now, or can change when a team mate answers. */
export function isArenaNewsDue(arenas: readonly ArenaView[], now: number): boolean {
  return arenas.some(({ nextRoundAt, proposals, tournaments }) => proposals.length > 0
    || [nextRoundAt, ...tournaments.flatMap(({ closesAt, opensAt, nextRoundAt: roundAt }) => [closesAt, opensAt, roundAt])].some(at => at !== undefined && at <= now));
}

/** The arenas as an open window needs them: asked for when it opens and when a time in them has passed, since nothing is pushed. */
export class ArenaFeed {
  /** Null until the first answer. */
  arenas: ArenaView[] | null = null;
  /** Why there is no answer. */
  problem = '';
  /** Why the last change didn't go through. */
  notice = '';
  private wasDue = false;
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly clock: ReturnType<typeof setInterval>;
  private readonly unsubscribe: (() => void)[];

  constructor(private readonly gameClient: GameClient, private readonly onChange: () => void, private readonly isShown: () => boolean = () => true) {
    this.unsubscribe = [
      gameClient.onArenas(({ arenas }) => {
        this.arenas = arenas;
        this.problem = '';
        this.settle();
        onChange();
      }),
      gameClient.onServerError((message, code) => {
        if (!FAILURE_CODES.has(code)) return;
        if (this.isChanging) this.notice = message;
        else if (!this.arenas) this.problem = message;
        else return;
        this.settle();
        onChange();
      }),
    ];
    this.clock = setInterval(() => this.tick(), TICK_MS);
  }

  get isChanging(): boolean {
    return this.answerTimer !== undefined;
  }

  ask(): void {
    const isSent = this.gameClient.sendRequestArenas();
    this.problem = isSent ? '' : OFFLINE_NOTICE;
  }

  /** Sends a change unless one is still waiting for its answer, which is the arenas again. */
  change(send: () => boolean): void {
    if (this.isChanging) return;
    if (send()) {
      this.notice = '';
      this.answerTimer = setTimeout(() => {
        this.notice = NO_ANSWER;
        this.settle();
        this.onChange();
      }, ANSWER_TIMEOUT_MS);
    } else this.notice = OFFLINE_NOTICE;
    this.onChange();
  }

  destroy(): void {
    clearInterval(this.clock);
    this.settle();
    for (const stop of this.unsubscribe) stop();
  }

  private settle(): void {
    clearTimeout(this.answerTimer);
    this.answerTimer = undefined;
  }

  /** Asks once more after a due answer, which can come before the round's last match. */
  private tick(): void {
    if (document.hidden || !this.isShown() || this.isChanging) return;
    const isDue = !this.arenas || isArenaNewsDue(this.arenas, Date.now());
    if (isDue || this.wasDue) this.ask();
    this.wasDue = isDue;
    this.onChange();
  }
}
