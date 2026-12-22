import path from 'path';
import { JsonStaffLogStore } from '../staff/StaffLogStore.js';
import type { StaffLogStore } from '../staff/StaffLogStore.js';

export type ScheduledDeployStatus = 'scheduled' | 'running' | 'done' | 'missed' | 'refused' | 'failed' | 'cancelled';

/** One deploy set to run by itself. Times are ISO strings. */
export interface ScheduledDeploy {
  id: string;
  versionId: string;
  versionName: string;
  runAt: string;
  createdAt: string;
  /** The staff member who scheduled it. */
  by: string;
  /** The version that was live then. The deploy is refused when another one is live at `runAt`. */
  liveVersionId: string | null;
  liveVersionName: string;
  status: ScheduledDeployStatus;
  finishedAt?: string;
  cancelledBy?: string;
  /** Why it did not run, or what happened when it did. */
  note?: string;
  relocated?: number;
}

/** The pending deploy and the last finished ones, oldest first. */
export type DeployScheduleStore = StaffLogStore<ScheduledDeploy>;

/** Its own folder, so a player can still be called `schedule`. */
export const DEPLOY_SCHEDULE_FILE = path.resolve('data', 'deploy-schedule', 'schedule.json');

export const createDeployScheduleStore = (): DeployScheduleStore => new JsonStaffLogStore<ScheduledDeploy>(DEPLOY_SCHEDULE_FILE);
