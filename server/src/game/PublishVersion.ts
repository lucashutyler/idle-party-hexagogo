import { needsProblem } from './ContentNeeds.js';
import type { ContentStore } from './ContentStore.js';
import { findContentProblems, formatPublishRefusal } from './ContentValidation.js';
import { loadForChecks } from './VersionChecks.js';
import { withDraftWriteLock } from './DraftEditor.js';
import type { ContentVersion, VersionStore } from './VersionStore.js';

export type PublishResult =
  | { success: true; version: ContentVersion }
  | { success: false; status: 400 | 409; error: string; problems?: string[] };

/** Freezes a draft, or refuses one that has problems. The admin route and the MCP tool both go through here. */
export function publishChecked(versions: VersionStore, versionId: string, live: ContentStore): Promise<PublishResult> {
  return withDraftWriteLock(versions, versionId, () => checkAndPublish(versions, versionId, live));
}

async function checkAndPublish(versions: VersionStore, versionId: string, live: ContentStore): Promise<PublishResult> {
  const version = versions.get(versionId);
  const tooNew = needsProblem(version?.needs);
  if (tooNew) return { success: false, status: 409, error: tooNew };
  if (version?.status === 'draft') {
    const problems = findContentProblems(await loadForChecks(versions, versionId, live));
    if (problems.length > 0) return { success: false, status: 400, error: formatPublishRefusal(problems), problems };
  }
  const result = await versions.publish(versionId);
  if (!result.success || !result.version) return { success: false, status: 400, error: result.error ?? 'Could not publish.' };
  return { success: true, version: result.version };
}
