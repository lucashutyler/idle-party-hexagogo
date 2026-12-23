import crypto from 'crypto';
import { needsProblem } from './ContentNeeds.js';
import type { DeployScheduleStore, ScheduledDeploy } from './DeployScheduleStore.js';
import type { ContentVersion } from './VersionStore.js';

/** A deploy missed by longer than this, because the server was down, does not run. */
export const DEPLOY_GRACE_MS = 60 * 60_000;
export const MAX_SCHEDULE_AHEAD_MS = 90 * 24 * 60 * 60_000;
const RETRY_SAVE_MS = 60_000;
const FINISHED_KEPT = 20;
const WARNINGS_NOTED = 5;
const WITH_TIME_ZONE = /T.*(Z|[+-]\d{2}:?\d{2})$/;

/** `success: false` means it was refused before anything changed; a deploy that breaks part-way throws. */
export type DeployResult = {
  success: boolean;
  error?: string;
  relocated?: number;
  warnings?: string[];
  /** The version made to keep live content that the version it replaced did not hold. */
  backup?: { id: string; name: string };
};

/** What a finished deploy left broken, short enough for the history. */
function warningNote(warnings: readonly string[] = []): { note?: string } {
  if (warnings.length === 0) return {};
  const more = warnings.length - WARNINGS_NOTED;
  return { note: `Now broken in the live game: ${warnings.slice(0, WARNINGS_NOTED).join(' ')}${more > 0 ? ` And ${more} more.` : ''}` };
}

export interface DeploySchedulerDeps {
  store: DeployScheduleStore;
  versions: { get(id: string): ContentVersion | undefined; getActiveVersionId(): string | null };
  deploy: (versionId: string, options: { onlyIfLive: string | null }) => Promise<DeployResult>;
  now?: () => number;
}

export type ScheduleResult =
  | { success: true; deploy: ScheduledDeploy }
  | { success: false; status: 400 | 404 | 409; error: string };

/**
 * Runs one published version at a set time. A run is marked on disk before it starts, so a crash can't repeat it.
 * See docs/architecture/content.md → Scheduled deploys.
 */
export class DeployScheduler {
  private deploys: readonly ScheduledDeploy[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private current: Promise<void> | null = null;
  private notBefore = 0;
  private stopped = false;
  private readonly now: () => number;

  constructor(private readonly deps: DeploySchedulerDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Call once the version list is loaded: it settles a run the last shutdown cut short. */
  async load(): Promise<void> {
    this.deploys = await this.deps.store.load();
    for (const { id, versionId } of this.deploys.filter(d => d.status === 'running')) {
      const live = this.deps.versions.getActiveVersionId() === versionId;
      await this.settle(id, live
        ? { status: 'done', note: 'The server stopped right after this version went live.' }
        : { status: 'failed', note: 'The server stopped during this deploy, so the live world may be half updated. Deploy a version by hand.' });
    }
  }

  /** Newest first. */
  list(): (ScheduledDeploy & { liveChanged?: true })[] {
    const live = this.deps.versions.getActiveVersionId();
    return [...this.deploys].reverse().map(d => (d.status === 'scheduled' && d.liveVersionId !== live ? { ...d, liveChanged: true } : d));
  }

  /** The deploy waiting or running, if any. */
  pending(): ScheduledDeploy | undefined {
    return this.deploys.find(d => d.status === 'scheduled' || d.status === 'running');
  }

  schedule(versionId: string, runAt: unknown, by: string): Promise<ScheduleResult> {
    return this.inOrder(async () => {
      const version = this.deps.versions.get(versionId);
      if (!version) return refuse(404, 'Version not found.');
      if (version.status !== 'published') return refuse(400, 'Only published versions can be scheduled.');
      const tooNew = needsProblem(version.needs);
      if (tooNew) return refuse(409, tooNew);
      const time = typeof runAt === 'string' && WITH_TIME_ZONE.test(runAt) ? Date.parse(runAt) : NaN;
      if (!Number.isFinite(time)) return refuse(400, 'runAt must be a date and time with a time zone, like 2026-01-31T18:00:00Z.');
      if (time <= this.now()) return refuse(400, 'Pick a time in the future.');
      if (time > this.now() + MAX_SCHEDULE_AHEAD_MS) return refuse(400, 'Pick a time in the next 90 days.');
      const liveVersionId = this.deps.versions.getActiveVersionId();
      if (liveVersionId === versionId) return refuse(409, 'This version is already live.');
      const pending = this.pending();
      if (pending) return refuse(409, `"${pending.versionName}" is already scheduled. Cancel it first.`);

      const deploy: ScheduledDeploy = {
        id: crypto.randomUUID(),
        versionId,
        versionName: version.name,
        runAt: new Date(time).toISOString(),
        createdAt: new Date(this.now()).toISOString(),
        by,
        liveVersionId,
        liveVersionName: this.nameOf(liveVersionId),
        status: 'scheduled',
      };
      await this.save([...this.deploys, deploy]);
      console.log(`[DeployScheduler] ${by} scheduled "${deploy.versionName}" for ${deploy.runAt}`);
      return { success: true, deploy };
    });
  }

  cancel(id: string, by: string): Promise<ScheduleResult> {
    return this.inOrder(async () => {
      const deploy = this.deploys.find(d => d.id === id);
      if (!deploy) return refuse(404, 'Scheduled deploy not found.');
      if (deploy.status !== 'scheduled') return refuse(409, deploy.status === 'running' ? 'This deploy is running now.' : 'This deploy is already over.');
      const cancelled: ScheduledDeploy = { ...deploy, status: 'cancelled', cancelledBy: by, finishedAt: new Date(this.now()).toISOString() };
      await this.save(this.replaced(cancelled));
      console.log(`[DeployScheduler] ${by} cancelled the deploy of "${deploy.versionName}"`);
      return { success: true, deploy: cancelled };
    });
  }

  /** Runs the deploy that is due, if any. Safe to call as often as you like. */
  tick(): Promise<void> {
    if (this.current) return this.current;
    const due = this.deploys.find(d => d.status === 'scheduled' && Date.parse(d.runAt) <= this.now());
    if (!due || this.stopped || this.now() < this.notBefore) return Promise.resolve();
    this.current = this.run(due.id).finally(() => { this.current = null; });
    return this.current;
  }

  /** Starts nothing more, and waits for a deploy in flight. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.current;
    await this.queue;
  }

  private async run(id: string): Promise<void> {
    const deploy = await this.inOrder(() => this.start(id)).catch((err: unknown) => {
      this.notBefore = this.now() + RETRY_SAVE_MS;
      console.error('[DeployScheduler] Could not mark a deploy as started, so it did not run. Trying again in a minute:', err);
      return null;
    });
    if (!deploy) return;

    let outcome: Partial<ScheduledDeploy>;
    try {
      const result = await this.deps.deploy(deploy.versionId, { onlyIfLive: deploy.liveVersionId });
      outcome = result.success ? { status: 'done', relocated: result.relocated, ...warningNote(result.warnings) } : { status: 'refused', note: result.error };
    } catch (err) {
      console.error(`[DeployScheduler] Deploy of "${deploy.versionName}" failed:`, err);
      outcome = { status: 'failed', note: 'The deploy broke part-way, so the live world may be half updated. Check the server log and deploy a version by hand.' };
    }
    await this.settle(id, outcome);
    console.log(`[DeployScheduler] "${deploy.versionName}", scheduled by ${deploy.by}: ${outcome.status}${outcome.note ? ` (${outcome.note})` : ''}`);
  }

  /** Marks a due deploy as running, or as missed when its time is long past. Returns it only when it should run. */
  private async start(id: string): Promise<ScheduledDeploy | null> {
    const deploy = this.deploys.find(d => d.id === id);
    if (deploy?.status !== 'scheduled') return null;
    if (this.now() - Date.parse(deploy.runAt) > DEPLOY_GRACE_MS) {
      await this.save(this.replaced({
        ...deploy,
        status: 'missed',
        finishedAt: new Date(this.now()).toISOString(),
        note: 'The server was not running at the set time and came back more than an hour later.',
      }));
      console.log(`[DeployScheduler] Missed the deploy of "${deploy.versionName}" set for ${deploy.runAt}`);
      return null;
    }
    const running: ScheduledDeploy = { ...deploy, status: 'running' };
    await this.save(this.replaced(running));
    return running;
  }

  /** Records how a run ended, in memory even when the disk refuses: the next boot works it out again from the live version. */
  private settle(id: string, outcome: Partial<ScheduledDeploy>): Promise<void> {
    return this.inOrder(async () => {
      const deploy = this.deploys.find(d => d.id === id);
      if (!deploy) return;
      const next = this.replaced({ ...deploy, ...outcome, finishedAt: new Date(this.now()).toISOString() });
      try {
        await this.save(next);
      } catch (err) {
        this.deploys = next;
        console.error('[DeployScheduler] Could not save how a deploy ended:', err);
      }
    });
  }

  private replaced(deploy: ScheduledDeploy): ScheduledDeploy[] {
    return this.deploys.map(d => (d.id === deploy.id ? deploy : d));
  }

  private async save(deploys: readonly ScheduledDeploy[]): Promise<void> {
    const waiting = (d: ScheduledDeploy) => d.status === 'scheduled' || d.status === 'running';
    const [oldest] = deploys.filter(d => !waiting(d)).slice(-FINISHED_KEPT);
    const next: readonly ScheduledDeploy[] = oldest ? deploys.slice(deploys.indexOf(oldest)) : deploys;
    await this.deps.store.save(next);
    this.deploys = next;
  }

  private nameOf(versionId: string | null): string {
    return (versionId && this.deps.versions.get(versionId)?.name) || 'an unknown version';
  }

  private inOrder<R>(task: () => Promise<R>): Promise<R> {
    const done = this.queue.then(task);
    this.queue = done.catch(() => {});
    return done;
  }
}

function refuse(status: 400 | 404 | 409, error: string): ScheduleResult {
  return { success: false, status, error };
}
