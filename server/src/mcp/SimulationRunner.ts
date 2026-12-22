import { performance } from 'perf_hooks';
import type { ForecastClock } from '../game/ForecastService.js';
import { SlidingWindowLimiter } from '../RateLimiter.js';

export const SIMULATION_CALLS = { limit: 10, windowMs: 60_000 };
export const SIMULATION_SLICE_MS = 5;
export const SIMULATION_MAX_DUTY = 0.2;
export const SIMULATION_STEPS_PER_CHECK = 32;
/** Three of these in a row must stay under the 60 s a proxy waits for an answer. */
export const SIMULATION_MAX_MS = 15_000;
export const SIMULATION_MAX_WAITING = 2;

export interface SimulationJob {
  readonly done: boolean;
  /** Works for up to `maxSteps` combat steps. */
  advance(maxSteps: number): void;
}

/** `stopped`: out of time, with whatever the job got done. */
export type SimulationEnd = 'done' | 'stopped' | 'cancelled';

interface QueuedJob {
  job: SimulationJob;
  startedAt: number | null;
  settle: (end: SimulationEnd) => void;
  fail: (err: unknown) => void;
}

const DEFAULT_CLOCK: ForecastClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Runs test fights on the main thread, one job at a time, in short, spaced slices. See docs/architecture/mcp.md → Simulate battle. */
export class SimulationRunner {
  private readonly calls: SlidingWindowLimiter;
  private readonly queue: QueuedJob[] = [];
  private timer: unknown = null;
  private nextSliceAt = 0;

  constructor(private readonly clock: ForecastClock = DEFAULT_CLOCK) {
    this.calls = new SlidingWindowLimiter(SIMULATION_CALLS.limit, SIMULATION_CALLS.windowMs, () => clock.now());
  }

  get full(): boolean {
    return this.queue.length > SIMULATION_MAX_WAITING;
  }

  allowCall(caller: string): boolean {
    this.calls.prune();
    return this.calls.tryTake(caller);
  }

  /** Null when too many jobs are waiting already. */
  run(job: SimulationJob, signal?: AbortSignal): Promise<SimulationEnd> | null {
    if (this.full) return null;
    if (signal?.aborted) return Promise.resolve('cancelled');
    return new Promise<SimulationEnd>((resolve, reject) => {
      const cancel = (): void => { this.finish(queued); resolve('cancelled'); };
      const queued: QueuedJob = {
        job,
        startedAt: null,
        settle: end => { signal?.removeEventListener('abort', cancel); resolve(end); },
        fail: err => { signal?.removeEventListener('abort', cancel); reject(err); },
      };
      signal?.addEventListener('abort', cancel, { once: true });
      this.queue.push(queued);
      this.schedule();
    });
  }

  private finish(queued: QueuedJob): void {
    const index = this.queue.indexOf(queued);
    if (index >= 0) this.queue.splice(index, 1);
    if (this.queue.length > 0 || this.timer === null) return;
    this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.timer !== null || this.queue.length === 0) return;
    this.timer = this.clock.setTimeout(() => this.runSlice(), Math.max(0, this.nextSliceAt - this.clock.now()));
  }

  private runSlice(): void {
    this.timer = null;
    const [queued] = this.queue;
    const start = this.clock.now();
    queued.startedAt ??= start;
    const { job, startedAt } = queued;
    try {
      while (!job.done && this.clock.now() - start < SIMULATION_SLICE_MS) job.advance(SIMULATION_STEPS_PER_CHECK);
      const outOfTime = this.clock.now() - startedAt >= SIMULATION_MAX_MS;
      if (job.done || outOfTime) {
        this.finish(queued);
        queued.settle(job.done ? 'done' : 'stopped');
      }
    } catch (err) {
      this.finish(queued);
      queued.fail(err);
    }
    const end = this.clock.now();
    this.nextSliceAt = end + ((end - start) * (1 - SIMULATION_MAX_DUTY)) / SIMULATION_MAX_DUTY;
    this.schedule();
  }
}
