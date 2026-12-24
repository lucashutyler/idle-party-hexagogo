import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { findContentInfo, findContentProblems } from '../../game/ContentValidation.js';
import { findContentAdvice, findMissingArt, formatContentAdvice } from '../../game/ContentLint.js';
import { loadForChecks } from '../../game/VersionChecks.js';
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

    const snapshot = await loadForChecks(deps.versionStore(), versionId, deps.contentStore());
    return { problems: findContentProblems(snapshot), info: findContentInfo(snapshot), advice: [...await findContentAdvice(snapshot, deps.contentStore()), ...await findMissingArt(snapshot, deps.assetStore)].map(formatContentAdvice) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function registerValidateTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'validate_draft',
    {
      description: "Run referential-integrity and range checks against a draft content version (broken references between monsters/items/quests/zones/tiles/etc, unknown monster skills, monster attackInterval/cooldown/castTime ranges, monster level (whole number 1-200)/tier/enrage ranges, unknown damage types, resistances on items and sets outside 0-40, set looks with an unknown effect or field or a colour that can't be read, invalid skill definitions, recipes started in an unknown or blocked tile type, map scenery with a field out of range or an unknown map, tile type or sprite, tile type looks with a field out of range or an unknown tile type, cutscenes outside their limits or naming a missing room, zone, map, NPC, quest, monster, dungeon floor, item or portrait, lore pages outside their limits or naming a missing room, monster, item, quest or dungeon, timed bosses outside their limits, naming a missing or blocked room, the start room, a missing encounter, one without a boss or a missing item, or up together in one room, themes with an unknown field or a colour that can't be read, guild halls with a shop, an NPC, a dungeon, a waypoint, an inn, a world gate, a harvest node, a guild room or a timed boss, in a start room or on a type players can't walk into, a minGuildLevel that isn't a whole number of at least 1, cosmetics with an unknown field or one their kind can't use, shops selling an unknown cosmetic or a title or badge, seasons outside their limits, on at the same time as another or giving an unknown cosmetic, a dye or a companion, or with a ladder for an unknown arena, arenas outside their limits or with a tournament giving an unknown cosmetic, a dye or a companion, factions outside their limits or naming an unknown rival or title, monsters, quests and shops naming an unknown faction or tier, home plans outside their limits, world gates where nobody can walk, rooms with an unknown home plan, with home plans where nobody can walk, with homes in a guild hall or with a guild hall's floor anywhere else, furniture that has another use, quests of the main story held back by a faction, emotes with an unknown field, motion or class, without a line for room chat, or two that are the pose of one class, game rules with an unknown section or field or a number out of bounds; a draft saved before cutscenes, lore, themes, cosmetics, seasons, arenas, factions, home plans, emotes, timed bosses, game rules or map scenery existed is checked against the live ones it keeps). Returns `problems` (human-readable, empty if the draft is clean), `info` (advisory, never blocking: monsters with no level set and therefore no level scaling, tier hints from HP) and `advice` (also never blocking, one line per kind: gear with no value set, monsters that drop nothing (those met only in guild halls are left out), recipes that start in a kind of room players can't get to, items with a high resistance to one element, monsters with two resistances to one damage type, skills with a damage type whose damage ignores resistances, entries nothing uses or places, cutscenes that never play or crowd one moment, lore pages no player can find or with the same place in a series, rooms no path or door leads to, world gates nobody can reach or with entry requirements, timed bosses up for less than 30 minutes or paying more than a level of XP, scenery pictures nobody can see, styles that fit no room, rooms no style fits, scenery sheets not uploaded yet, tile type looks on a ground that isn't a field, and looks that are live but missing here, themes with nearly the same colours, seasons whose dates have passed, that give no prizes or that leave levels out of their player ladders, prizes of the season under way that are missing here, arenas with a tournament whose dates have passed, prizes of arena tournaments under way that are missing here, factions nothing changes a standing with, home plans no room offers, furniture nobody can get, quests and shops that need more standing than anything gives, sets with a look too dark to show or one that is live but missing here, guild perks that cost more than all levels give, open before a perk they require or pass the most a guild can have, looks for the guild hall with no picture or in a world with no hall, guild halls no path or door leads to, monsters in a hall that deal damage or carry XP, gold or drops, hall encounters with only passive monsters, rooms, doors and guild hall floors that need a guild level no guild can reach).",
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
