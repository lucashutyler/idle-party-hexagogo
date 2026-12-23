import { DiscordError } from './DiscordApi.js';

export const SPACING_MS = 250;
export const MAX_WAITING_CALLS = 5_000;
const MAX_PAUSE_MS = 60_000;
const DEFAULT_PAUSE_MS = 5_000;
const FULL_LOG_EVERY_MS = 60 * 60_000;

interface Job {
  run: () => Promise<void>;
  fail: (err: unknown) => void;
}

/** Every call made as the bot goes through here, one at a time. In memory only: what waits at a stop is lost, never repeated. */
export class DiscordQueue {
  private waiting: Job[] = [];
  private running = false;
  private isStopped = false;
  private fullLoggedAt = -Infinity;

  /** `onBotRefused` runs once, when Discord turns the bot's token down. */
  constructor(private readonly onBotRefused: () => void) {}

  /** `call` may run twice, so it must be safe to repeat. `first` is for someone who is waiting for the answer. */
  add<T>(call: () => Promise<T>, { first = false }: { first?: boolean } = {}): Promise<T> {
    if (this.isStopped) return Promise.reject(new Error('Discord is off'));
    if (this.waiting.length >= MAX_WAITING_CALLS) {
      this.logFull();
      return Promise.reject(new Error('Too many Discord messages are waiting'));
    }
    return new Promise<T>((resolve, reject) => {
      const job: Job = { run: async () => resolve(await this.attempt(call)), fail: reject };
      if (first) this.waiting.unshift(job);
      else this.waiting.push(job);
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    for (let job = this.waiting.shift(); job; job = this.waiting.shift()) {
      await job.run().catch(job.fail);
      await wait(SPACING_MS);
    }
    this.running = false;
  }

  private async attempt<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await this.once(call);
    } catch (err) {
      const isPassing = err instanceof DiscordError && (err.status === 429 || err.status === 0 || err.status >= 500);
      if (!isPassing || this.isStopped) throw err;
      if (err.status !== 429) await wait(SPACING_MS);
      return this.once(call);
    }
  }

  /** Too many calls hold up everything behind this one too, or Discord blocks the server's address. */
  private async once<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof DiscordError && err.status === 401) this.stop();
      if (err instanceof DiscordError && err.status === 429) await wait(Math.min(err.retryAfterMs ?? DEFAULT_PAUSE_MS, MAX_PAUSE_MS));
      throw err;
    }
  }

  private stop(): void {
    if (this.isStopped) return;
    this.isStopped = true;
    this.onBotRefused();
    for (const job of this.waiting.splice(0)) job.fail(new Error('Discord is off'));
  }

  private logFull(): void {
    if (Date.now() - this.fullLoggedAt < FULL_LOG_EVERY_MS) return;
    this.fullLoggedAt = Date.now();
    console.warn(`[Discord] ${MAX_WAITING_CALLS} messages are waiting already, so new ones are dropped`);
  }
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms); });
}
