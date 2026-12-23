import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { asDeployed, diffSnapshots } from '../../game/ContentDiff.js';
import type { EntryChange, FieldChange, SectionDiff } from '../../game/ContentDiff.js';
import { CONTENT_SECTIONS } from '../../game/ContentSections.js';
import type { ContentSection } from '../../game/ContentSections.js';
import type { DeployResult } from '../../game/DeployScheduler.js';
import { publishChecked } from '../../game/PublishVersion.js';
import type { ContentVersion } from '../../game/VersionStore.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { errorMessage, toolResult } from './mcpResult.js';

export const OVERVIEW_ENTRIES = 20;
export const SECTION_ENTRIES = 50;
/** Removals first: they are what a deploy can lose. */
const CHANGE_ORDER: readonly EntryChange['change'][] = ['removed', 'changed', 'added'];

type SectionSummary = Pick<SectionDiff, 'type' | 'added' | 'removed' | 'changed'>;
type SectionChanges = SectionSummary & { entries: (Omit<EntryChange, 'fields'> & { fields?: (string | FieldChange)[] })[]; notShown?: number };
type Waiting = { scheduledDeploy?: { versionId: string; versionName: string; runAt: string } };
type ToolError = { error: string; problems?: string[] };

const VERSION_ID = z.string().min(1);

export async function compareVersions(
  deps: McpToolDeps,
  { versionId, against, section, offset = 0 }: { versionId: string; against?: string; section?: ContentSection; offset?: number },
): Promise<ToolError | ({ against: string; liveVersionId: string | null; sections: SectionChanges[] } & Waiting)> {
  try {
    if (!deps.versionStore().get(versionId)) return { error: 'Version not found.' };
    if (against !== undefined && !deps.versionStore().get(against)) return { error: 'The version to compare against was not found.' };
    const all = await changesOf(deps, versionId, against);
    const from = section ? offset : 0;
    const to = from + (section ? SECTION_ENTRIES : OVERVIEW_ENTRIES);
    const sections = all.filter(({ type }) => !section || type === section).map(({ entries, ...diff }) => ({
      ...summaryOf(diff),
      entries: CHANGE_ORDER.flatMap(change => entries.filter(entry => entry.change === change)).slice(from, to).map(({ fields, ...entry }) => ({
        ...entry, ...(fields ? { fields: section ? fields : fields.map(({ field }) => field) } : {}),
      })),
      ...(entries.length > to ? { notShown: entries.length - to } : {}),
    }));
    return { against: against ?? 'live', liveVersionId: deps.versionStore().getActiveVersionId(), sections, ...waitingDeploy(deps) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function publishVersion(deps: McpToolDeps, versionId: string): Promise<ToolError | { success: true; version: ContentVersion }> {
  try {
    const result = await publishChecked(deps.versionStore(), versionId, deps.contentStore());
    if (!result.success) return { error: result.error, ...(result.problems ? { problems: result.problems } : {}) };
    console.log(`[MCP] ${deps.callerLabel} published "${result.version.name}" (${versionId})`);
    return { success: true, version: result.version };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function deployVersion(
  deps: McpToolDeps,
  { versionId, liveVersionId }: { versionId: string; liveVersionId: string },
): Promise<ToolError | ({ success: true; undoVersionId: string; relocated: number; changes: SectionSummary[]; backup?: DeployResult['backup']; warnings?: string[] } & Waiting)> {
  const { deploy } = deps;
  if (!deploy) return { error: 'This server cannot deploy over MCP.' };
  let changes: SectionSummary[];
  try {
    if (!deps.versionStore().get(versionId)) return { error: 'Version not found.' };
    changes = (await changesOf(deps, versionId)).map(summaryOf);
  } catch (err) {
    return { error: errorMessage(err) };
  }
  try {
    console.log(`[MCP] ${deps.callerLabel} is deploying ${versionId}`);
    const result = await deploy(versionId, { onlyIfLive: liveVersionId });
    if (!result.success) return { error: result.error ?? 'Could not deploy.' };
    return {
      success: true,
      undoVersionId: result.backup?.id ?? liveVersionId,
      relocated: result.relocated ?? 0,
      changes,
      ...(result.backup ? { backup: result.backup } : {}),
      ...(result.warnings ? { warnings: result.warnings } : {}),
      ...waitingDeploy(deps),
    };
  } catch (err) {
    console.error(`[MCP] Deploy of ${versionId} failed:`, err);
    return { error: `The deploy broke part-way, so the live world may be half updated, and list_versions may still name the old version as live. Tell the user, look with compare_versions, then deploy this version or the old one again. ${errorMessage(err)}` };
  }
}

export function registerVersionTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'compare_versions',
    {
      description: `What deploying a draft or version would change in the live game, or how it differs from another version: per kind of content, how many entries are removed, changed and added, and the first ${OVERVIEW_ENTRIES} with the names of the fields that differ (notShown counts the rest). Give section for ${SECTION_ENTRIES} at a time with the values before and after, and offset for more. Removed or changed entries that this draft never meant to touch mean the live game changed after it was made: deploying would undo that. Also returns liveVersionId, which deploy_version needs, and scheduledDeploy when a version is set to deploy later: that one is refused if another version goes live first.`,
      inputSchema: {
        versionId: VERSION_ID.describe('The draft or published version to look at.'),
        against: VERSION_ID.optional().describe('Another version to compare with. Omit for the live game.'),
        section: z.enum(CONTENT_SECTIONS as [ContentSection, ...ContentSection[]]).optional().describe('Only this kind of content, with values.'),
        offset: z.number().int().min(0).optional().describe('With section: how many entries to skip.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => toolResult(await compareVersions(deps, args)),
  );

  server.registerTool(
    'publish_version',
    {
      description: 'Publish a draft: it is frozen for good and can then be deployed. Players see nothing until then. Refused, with every problem listed, while validate_draft reports problems. Only publish when the user asked for it.',
      inputSchema: { versionId: VERSION_ID.describe('The draft to publish.') },
      annotations: { destructiveHint: false },
    },
    async (args) => toolResult(await publishVersion(deps, args.versionId)),
  );

  server.registerTool(
    'deploy_version',
    {
      description: 'Put a published version into the LIVE game at once, for every player. It replaces all live content, not only what the version changed, so read compare_versions first. Only deploy when the user asked for it. If the live game held edits that no version has, they are first saved as a version, returned as backup. To undo a deploy, deploy undoVersionId from the result; artwork is not part of a version and stays. Returns what changed, how many parties had to be moved, warnings about content that is now broken, and scheduledDeploy when a version waiting for its time will now be refused.',
      inputSchema: {
        versionId: VERSION_ID.describe('The published version to deploy.'),
        liveVersionId: VERSION_ID.describe('The version that is live now, from compare_versions or list_versions. If another one went live since, nothing is deployed.'),
      },
      annotations: { destructiveHint: true },
    },
    async (args) => toolResult(await deployVersion(deps, args)),
  );
}

async function changesOf(deps: McpToolDeps, versionId: string, against?: string): Promise<SectionDiff[]> {
  const versions = deps.versionStore();
  const live = deps.contentStore().toSnapshot();
  const before = against === undefined ? live : asDeployed(await versions.loadSnapshot(against), live);
  return diffSnapshots(before, asDeployed(await versions.loadSnapshot(versionId), live));
}

function waitingDeploy({ scheduledDeploy }: McpToolDeps): Waiting {
  const waiting = scheduledDeploy?.();
  return waiting ? { scheduledDeploy: { versionId: waiting.versionId, versionName: waiting.versionName, runAt: waiting.runAt } } : {};
}

function summaryOf({ type, added, removed, changed }: SectionSummary): SectionSummary {
  return { type, added, removed, changed };
}
