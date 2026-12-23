import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { asDeployed, diffSnapshots } from '../../game/ContentDiff.js';
import type { SectionDiff } from '../../game/ContentDiff.js';
import { publishChecked } from '../../game/PublishVersion.js';
import type { ContentVersion } from '../../game/VersionStore.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { errorMessage, toolResult } from './mcpResult.js';

export const MAX_COMPARED_ENTRIES = 50;

type SectionSummary = Pick<SectionDiff, 'type' | 'added' | 'removed' | 'changed'>;
type SectionChanges = SectionSummary & { entries: { id: string; name: string; change: string; fields?: string[] }[]; notShown?: number };
type ToolError = { error: string; problems?: string[] };

const VERSION_ID = z.string().min(1);

export async function compareVersions(
  deps: McpToolDeps,
  { versionId, against }: { versionId: string; against?: string },
): Promise<ToolError | { against: string; liveVersionId: string | null; sections: SectionChanges[] }> {
  try {
    if (!deps.versionStore().get(versionId)) return { error: 'Version not found.' };
    if (against !== undefined && !deps.versionStore().get(against)) return { error: 'The version to compare against was not found.' };
    const sections = (await changesOf(deps, versionId, against)).map(({ entries, ...diff }) => ({
      ...summaryOf(diff),
      entries: entries.slice(0, MAX_COMPARED_ENTRIES).map(({ id, name, change, fields }) => ({
        id, name, change, ...(fields ? { fields: fields.map(({ field }) => field) } : {}),
      })),
      ...(entries.length > MAX_COMPARED_ENTRIES ? { notShown: entries.length - MAX_COMPARED_ENTRIES } : {}),
    }));
    return { against: against ?? 'live', liveVersionId: deps.versionStore().getActiveVersionId(), sections };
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
): Promise<ToolError | { success: true; previousVersionId: string; relocated: number; changes: SectionSummary[]; warnings?: string[] }> {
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
      previousVersionId: liveVersionId,
      relocated: result.relocated ?? 0,
      changes,
      ...(result.warnings ? { warnings: result.warnings } : {}),
    };
  } catch (err) {
    console.error(`[MCP] Deploy of ${versionId} failed:`, err);
    return { error: `The deploy broke part-way, so the live world may be half updated. Tell the user, and check list_versions before trying again. ${errorMessage(err)}` };
  }
}

export function registerVersionTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'compare_versions',
    {
      description: `What deploying a draft or version would change in the live game, or how it differs from another version: per kind of content, how many entries are added, removed and changed, and up to ${MAX_COMPARED_ENTRIES} of them with the fields that differ. Entries listed as removed that this draft never meant to touch mean live content changed after it was made: deploying would undo that. Also returns liveVersionId, which deploy_version needs.`,
      inputSchema: {
        versionId: VERSION_ID.describe('The draft or published version to look at.'),
        against: VERSION_ID.optional().describe('Another version to compare with. Omit for the live game.'),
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
      description: 'Put a published version into the LIVE game at once, for every player. It replaces all live content, not only what the version changed, so read compare_versions first. Only deploy when the user asked for it. To undo a deploy, deploy previousVersionId from the result; artwork is not part of a version and stays. Returns what changed, how many parties had to be moved, and warnings about content that is now broken.',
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

function summaryOf({ type, added, removed, changed }: SectionSummary): SectionSummary {
  return { type, added, removed, changed };
}
