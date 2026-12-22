import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEPLOY_GRACE_MS, DeployScheduler, MAX_SCHEDULE_AHEAD_MS } from '../src/game/DeployScheduler.js';
import type { DeployResult } from '../src/game/DeployScheduler.js';
import type { ScheduledDeploy } from '../src/game/DeployScheduleStore.js';
import type { ContentVersion } from '../src/game/VersionStore.js';

const START = Date.parse('2026-03-01T12:00:00Z');
const at = (ms: number) => new Date(START + ms).toISOString();
const HOUR = 60 * 60_000;

function setup(saved: ScheduledDeploy[] = [], live = 'v1') {
  const clock = { now: START };
  const disk = { deploys: structuredClone(saved), full: false };
  const versions = new Map(['v1', 'v2', 'v3'].map(id => [id, { id, name: `Name ${id}`, status: 'published' } as ContentVersion]));
  versions.set('d1', { id: 'd1', name: 'Draft', status: 'draft' } as ContentVersion);
  const world = { live };
  const statusAtDeploy: (string | undefined)[] = [];
  const deploy = vi.fn(async (versionId: string): Promise<DeployResult> => {
    statusAtDeploy.push(disk.deploys.at(-1)?.status);
    world.live = versionId;
    return { success: true, relocated: 2 };
  });
  const make = () => new DeployScheduler({
    store: {
      load: async () => structuredClone(disk.deploys),
      save: async deploys => {
        if (disk.full) throw new Error('disk full');
        disk.deploys = structuredClone([...deploys]);
      },
    },
    versions: { get: id => versions.get(id), getActiveVersionId: () => world.live },
    deploy,
    now: () => clock.now,
  });
  return { clock, disk, world, deploy, statusAtDeploy, make, scheduler: make() };
}

async function scheduled(extra: Partial<ScheduledDeploy> = {}) {
  const { scheduler, disk } = setup();
  await scheduler.schedule('v2', at(HOUR), 'boss');
  return { ...disk.deploys[0], ...extra };
}

describe('DeployScheduler', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('runs once at its time, marked on disk before the deploy starts, and records who set it', async () => {
    const { scheduler, clock, deploy, statusAtDeploy, disk } = setup();
    expect(await scheduler.schedule('v2', at(HOUR), 'boss')).toMatchObject({ success: true, deploy: { by: 'boss', liveVersionId: 'v1', versionName: 'Name v2' } });

    clock.now = START + HOUR - 1;
    await scheduler.tick();
    expect(deploy).not.toHaveBeenCalled();

    clock.now = START + HOUR;
    await Promise.all([scheduler.tick(), scheduler.tick()]);
    await scheduler.tick();
    expect(deploy.mock.calls).toEqual([['v2', { onlyIfLive: 'v1' }]]);
    expect(statusAtDeploy).toEqual(['running']);
    expect(disk.deploys).toMatchObject([{ status: 'done', relocated: 2, by: 'boss' }]);
  });

  it('never repeats a deploy the server stopped during', async () => {
    const running = await scheduled({ status: 'running' });
    const cut = setup([running]);
    await cut.scheduler.load();
    cut.clock.now = START + 2 * HOUR;
    await cut.scheduler.tick();
    expect(cut.deploy).not.toHaveBeenCalled();
    expect(cut.disk.deploys[0]).toMatchObject({ status: 'failed', note: expect.stringContaining('half updated') });

    const landed = setup([running], 'v2');
    await landed.scheduler.load();
    expect(landed.disk.deploys[0].status).toBe('done');
  });

  it('catches up after a short outage, and gives up on a long one', async () => {
    const short = setup([await scheduled()]);
    short.clock.now = START + HOUR + DEPLOY_GRACE_MS;
    await short.scheduler.load();
    await short.scheduler.tick();
    expect(short.disk.deploys[0].status).toBe('done');

    const long = setup([await scheduled()]);
    long.clock.now = START + HOUR + DEPLOY_GRACE_MS + 1;
    await long.scheduler.load();
    await long.scheduler.tick();
    await long.scheduler.tick();
    expect(long.deploy).not.toHaveBeenCalled();
    expect(long.disk.deploys[0]).toMatchObject({ status: 'missed', note: expect.stringContaining('more than an hour') });
  });

  it('keeps the reason when the deploy is refused or breaks, and tries neither again', async () => {
    const { scheduler, clock, deploy, disk, world } = setup();
    await scheduler.schedule('v2', at(HOUR), 'boss');
    expect(scheduler.list()[0].liveChanged).toBeUndefined();
    world.live = 'v3';
    expect(scheduler.list()[0].liveChanged).toBe(true);

    deploy.mockResolvedValueOnce({ success: false, error: 'The live version changed.' });
    clock.now = START + HOUR;
    await scheduler.tick();
    expect(deploy.mock.calls).toEqual([['v2', { onlyIfLive: 'v1' }]]);
    expect(disk.deploys[0]).toMatchObject({ status: 'refused', note: 'The live version changed.' });

    await scheduler.schedule('v2', at(2 * HOUR), 'boss');
    deploy.mockRejectedValueOnce(new Error('no snapshot'));
    clock.now = START + 2 * HOUR;
    await scheduler.tick();
    await scheduler.tick();
    expect(deploy).toHaveBeenCalledTimes(2);
    expect(disk.deploys[1]).toMatchObject({ status: 'failed', note: expect.stringContaining('half updated') });
  });

  it('keeps what a deploy left broken, and says how much more there is', async () => {
    const { scheduler, clock, deploy, disk } = setup();
    await scheduler.schedule('v2', at(HOUR), 'boss');
    deploy.mockResolvedValueOnce({ success: true, relocated: 0, warnings: Array.from({ length: 7 }, (_, i) => `Problem ${i}.`) });
    clock.now = START + HOUR;
    await scheduler.tick();
    expect(disk.deploys[0]).toMatchObject({ status: 'done', note: 'Now broken in the live game: Problem 0. Problem 1. Problem 2. Problem 3. Problem 4. And 2 more.' });
  });

  it('does not deploy while it can\'t write the mark, and tries again a minute later', async () => {
    const { scheduler, clock, deploy, disk } = setup();
    await scheduler.schedule('v2', at(HOUR), 'boss');
    clock.now = START + HOUR;
    disk.full = true;
    await scheduler.tick();
    disk.full = false;
    await scheduler.tick();
    expect(deploy).not.toHaveBeenCalled();
    clock.now += 60_000;
    await scheduler.tick();
    expect(disk.deploys[0].status).toBe('done');
  });

  it('refuses a draft, an unknown or live version, a bad time and a second schedule', async () => {
    const { scheduler } = setup();
    const status = async (versionId: string, runAt: unknown) => {
      const result = await scheduler.schedule(versionId, runAt, 'boss');
      return result.success ? 200 : result.status;
    };
    expect(await status('nope', at(HOUR))).toBe(404);
    expect(await status('d1', at(HOUR))).toBe(400);
    expect(await status('v1', at(HOUR))).toBe(409);
    for (const bad of [undefined, 5, 'soon', '2026-03-01T18:00', '2026-03-02', at(0), at(-HOUR), at(MAX_SCHEDULE_AHEAD_MS + 1)]) {
      expect(await status('v2', bad)).toBe(400);
    }
    const both = await Promise.all([status('v2', '2026-03-01T18:00:00+02:00'), status('v3', at(HOUR))]);
    expect(both).toEqual([200, 409]);
    expect(scheduler.pending()?.runAt).toBe('2026-03-01T16:00:00.000Z');
  });

  it('cancels a waiting deploy, but not one that is running or over', async () => {
    const { scheduler, clock, deploy, disk } = setup();
    await scheduler.schedule('v2', at(HOUR), 'boss');
    const { id } = scheduler.pending()!;
    expect(await scheduler.cancel('nope', 'other')).toMatchObject({ status: 404 });
    expect(await scheduler.cancel(id, 'other')).toMatchObject({ success: true });
    expect(disk.deploys[0]).toMatchObject({ status: 'cancelled', cancelledBy: 'other' });
    expect(await scheduler.cancel(id, 'other')).toMatchObject({ status: 409 });
    clock.now = START + HOUR;
    await scheduler.tick();
    expect(deploy).not.toHaveBeenCalled();

    await scheduler.schedule('v2', at(2 * HOUR), 'boss');
    let finish = () => {};
    deploy.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ success: true }); }));
    clock.now = START + 2 * HOUR;
    void scheduler.tick();
    await vi.waitFor(() => expect(deploy).toHaveBeenCalled());
    expect(await scheduler.cancel(scheduler.pending()!.id, 'other')).toMatchObject({ status: 409 });

    let stopped = false;
    const stop = scheduler.stop().then(() => { stopped = true; });
    await new Promise(resolve => setImmediate(resolve));
    expect(stopped).toBe(false);
    finish();
    await stop;
    expect(disk.deploys[1].status).toBe('done');
  });

  it('starts nothing after it is stopped', async () => {
    const { scheduler, clock, deploy } = setup();
    await scheduler.schedule('v2', at(HOUR), 'boss');
    await scheduler.stop();
    clock.now = START + HOUR;
    await scheduler.tick();
    expect(deploy).not.toHaveBeenCalled();
  });

  it('keeps the last twenty finished deploys', async () => {
    const { scheduler, disk } = setup();
    for (let i = 0; i < 23; i++) {
      await scheduler.schedule('v2', at(HOUR), `boss ${i}`);
      await scheduler.cancel(scheduler.pending()!.id, 'boss');
    }
    await scheduler.schedule('v3', at(HOUR), 'last');
    expect(disk.deploys).toHaveLength(21);
    expect(disk.deploys[0].by).toBe('boss 3');
    expect(scheduler.list()[0].by).toBe('last');
  });
});
