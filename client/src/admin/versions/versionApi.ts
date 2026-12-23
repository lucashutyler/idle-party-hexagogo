import { deleteAdmin, fetchAdmin, postAdmin } from '../api';

/** Mirrors `ContentSection` in server/src/game/ContentSections.ts. */
export type ContentSection =
  | 'rooms' | 'maps' | 'world' | 'guildWar' | 'zones' | 'tileTypes' | 'encounters' | 'monsters' | 'items' | 'sets' | 'recipes'
  | 'shops' | 'henchmen' | 'npcs' | 'quests' | 'dungeons' | 'skills' | 'skillSlotSchedules' | 'worldEvents' | 'bossSchedules' | 'mapScenery' | 'cutscenes' | 'lore' | 'themes' | 'cosmetics' | 'seasons' | 'arenas' | 'factions' | 'homePlans' | 'emotes' | 'gameRules' | 'designNotes';

export interface FieldChange { field: string; before?: string; after?: string }

export interface EntryChange {
  id: string;
  name: string;
  change: 'added' | 'removed' | 'changed';
  fields?: FieldChange[];
}

export interface SectionDiff {
  type: ContentSection;
  label: string;
  added: number;
  removed: number;
  changed: number;
  entries: EntryChange[];
}

export interface ContentIssue { type: ContentSection; id: string; message: string; fixable: boolean }
export interface ContentAdvice { rule: string; type: ContentSection; title: string; ids: string[] }
export interface ContentChecks {
  labels: Record<ContentSection, string>;
  problems: ContentIssue[];
  advice: ContentAdvice[];
}

export interface ScheduledDeploy {
  id: string;
  versionId: string;
  versionName: string;
  runAt: string;
  createdAt: string;
  by: string;
  liveVersionName: string;
  status: 'scheduled' | 'running' | 'done' | 'missed' | 'refused' | 'failed' | 'cancelled';
  finishedAt?: string;
  cancelledBy?: string;
  note?: string;
  relocated?: number;
  liveChanged?: true;
}

const versionUrl = (id: string) => `/api/admin/versions/${encodeURIComponent(id)}`;

export const fetchDiff = async (id: string, against = 'live'): Promise<SectionDiff[]> =>
  (await fetchAdmin<{ sections: SectionDiff[] }>(`${versionUrl(id)}/diff?against=${encodeURIComponent(against)}`)).sections;

export const fetchChecks = (id: string): Promise<ContentChecks> => fetchAdmin(`${versionUrl(id)}/problems`);

export const removeBrokenLinks = async (id: string, only: { type: ContentSection; id: string } | null): Promise<number> =>
  (await postAdmin<{ removed: number }>(`${versionUrl(id)}/remove-broken-links`, only ?? {})).removed;

export const publishVersion = (id: string): Promise<unknown> => postAdmin(`${versionUrl(id)}/publish`, {});

export interface DeployOutcome {
  relocated: number;
  /** What the deploy left broken in the live game. */
  warnings: string[];
  /** The version made to keep live edits that no version held. */
  backup?: { id: string; name: string };
}

export const deployVersion = async (id: string): Promise<DeployOutcome> => {
  const { relocated = 0, warnings = [], backup } = await postAdmin<Partial<DeployOutcome>>(`${versionUrl(id)}/deploy`, {});
  return { relocated, warnings, ...(backup ? { backup } : {}) };
};

export const fetchSchedule = async (): Promise<ScheduledDeploy[]> =>
  (await fetchAdmin<{ deploys: ScheduledDeploy[] }>('/api/admin/deploy-schedule')).deploys;

export const scheduleDeploy = (id: string, runAt: string): Promise<unknown> => postAdmin(`${versionUrl(id)}/schedule`, { runAt });

export const cancelDeploy = (id: string): Promise<unknown> => deleteAdmin(`/api/admin/deploy-schedule/${encodeURIComponent(id)}`);
