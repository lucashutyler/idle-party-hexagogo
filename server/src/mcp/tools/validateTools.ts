import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { findContentInfo, findContentProblems } from '../../game/ContentValidation.js';
import { findContentAdvice, formatContentAdvice } from '../../game/ContentLint.js';
import { liveScenes, withLiveCutscenes } from '../../game/CutsceneContent.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { toolResult, errorMessage } from './mcpResult.js';

export async function validateDraft(
  deps: McpToolDeps,
  versionId: string,
): Promise<{ error?: string; problems?: string[]; info?: string[]; advice?: string[] }> {
  try {
    const version = deps.versionStore().get(versionId);
    if (!version) return { error: 'Version not found.' };
    if (version.status !== 'draft') return { error: 'Only drafts can be validated (this is a published/active version).' };

    const snapshot = withLiveCutscenes(await deps.versionStore().loadSnapshot(versionId), liveScenes(deps.contentStore()));
    return { problems: findContentProblems(snapshot), info: findContentInfo(snapshot), advice: findContentAdvice(snapshot).map(formatContentAdvice) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function registerValidateTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'validate_draft',
    {
      description: "Run referential-integrity and range checks against a draft content version (broken references between monsters/items/quests/zones/tiles/etc, unknown monster skills, monster attackInterval/cooldown/castTime ranges, monster level (whole number 1-200)/tier/enrage ranges, invalid skill definitions, cutscenes outside their limits or naming a missing room, zone, map, NPC, quest, monster, dungeon floor, item or portrait; a draft saved before cutscenes existed is checked against the live ones it keeps). Returns `problems` (human-readable, empty if the draft is clean), `info` (advisory, never blocking: monsters with no level set and therefore no level scaling, tier hints from HP) and `advice` (also never blocking, one line per kind: gear with no value set, monsters that drop nothing, entries nothing uses or places, cutscenes that never play or crowd one moment, rooms no path or door leads to).",
      inputSchema: {
        versionId: z.string(),
      },
    },
    async (args) => {
      const result = await validateDraft(deps, args.versionId);
      return toolResult(result);
    },
  );
}
