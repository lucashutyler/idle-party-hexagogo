import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { SceneryFeature, SceneryStyle } from '@idle-party-rpg/shared';
import type { DraftSceneryResult } from '../../game/DraftEditor.js';
import type { FeatureChange } from '../../game/SceneryEdits.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { toolResult, errorMessage } from './mcpResult.js';

// not z.tuple: its array-form `items` fails JSON Schema 2020-12, and ChatGPT then lists no tools at all
const POINT = z.array(z.number()).length(2);
const BEFORE = z.string().nullish().describe('Draw it under this feature. Features later in the list are drawn on top; null puts it on top of all.');
const MAP_ID = z.string().describe('The map whose scenery to edit.');
const AT = 'Middle of the picture as [column, row], fractions allowed. The middle of a room in an odd column is at row + 0.5.';
const SIZE = 'Width, and height too unless that is given, 8 to 256. A room is 80 wide.';
const HEIGHT = 'Height where it differs from the width, 8 to 256.';
const REVEAL_AT = '[column, row] of a room that must have been found before the picture shows.';

async function edited(edit: Promise<DraftSceneryResult>, describe: (result: Extract<DraftSceneryResult, { success: true }>) => object) {
  try {
    const result = await edit;
    return result.success ? { success: true, ...describe(result) } : { error: result.error };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function registerSceneryTools(server: McpServer, deps: McpToolDeps): void {
  const { draftEditor } = deps;

  server.registerTool(
    'add_scenery_feature',
    {
      description: 'Place one more picture on a map in a draft version, without resending the rest of its scenery. The map needs a mapScenery entry with a sheet that has the sprite. See get_content_schema type mapScenery.',
      inputSchema: {
        versionId: z.string(),
        mapId: MAP_ID,
        sprite: z.string().describe('Name of a sprite on the map\'s sheet.'),
        at: POINT.describe(AT),
        size: z.number().describe(SIZE),
        height: z.number().optional().describe(HEIGHT),
        id: z.string().optional().describe('Unique on the map. Made from the sprite when left out.'),
        revealAt: POINT.optional().describe(REVEAL_AT),
        before: BEFORE,
      },
    },
    async ({ versionId, mapId, before, ...feature }) => toolResult(await edited(
      draftEditor.addSceneryFeature(versionId, mapId, feature as SceneryFeature, before),
      ({ scenery: { features = [] } }) => {
        const above = before ? features.findIndex(f => f.id === before) : features.length;
        return { mapId, feature: features[above - 1], totalFeatures: features.length };
      },
    )),
  );

  server.registerTool(
    'update_scenery_feature',
    {
      description: 'Move, resize or change one placed picture on a map in a draft version. Only the fields given change; get_content type mapScenery lists the ids.',
      inputSchema: {
        versionId: z.string(),
        mapId: MAP_ID,
        id: z.string().describe('The feature\'s id.'),
        at: POINT.optional().describe(AT),
        size: z.number().optional().describe(SIZE),
        height: z.number().nullish().describe(`${HEIGHT} null makes it as high as wide.`),
        sprite: z.string().optional(),
        revealAt: POINT.nullish().describe(`${REVEAL_AT} null clears it.`),
        before: BEFORE,
      },
    },
    async ({ versionId, mapId, id, ...change }) => toolResult(await edited(
      draftEditor.changeSceneryFeature(versionId, mapId, id, change as FeatureChange),
      ({ scenery }) => ({ mapId, feature: scenery.features?.find(f => f.id === id) }),
    )),
  );

  server.registerTool(
    'remove_scenery_feature',
    {
      description: 'Take one placed picture off a map in a draft version.',
      inputSchema: { versionId: z.string(), mapId: MAP_ID, id: z.string().describe('The feature\'s id.') },
    },
    async ({ versionId, mapId, id }) => toolResult(await edited(
      draftEditor.removeSceneryFeature(versionId, mapId, id),
      ({ scenery }) => ({ mapId, removed: id, totalFeatures: scenery.features?.length ?? 0 }),
    )),
  );

  server.registerTool(
    'set_scenery_type_style',
    {
      description: 'Set how rooms of one tile type look on one map in a draft version, or clear it with style null, leaving every other style alone. A type that shared a style with others is taken out of it first. Styles for an area or for named rooms are untouched and win where they come earlier; the result lists those under earlierStyles. Creates the scenery entry when the map has none.',
      inputSchema: {
        versionId: z.string(),
        mapId: MAP_ID,
        tileType: z.string().describe('Tile type id.'),
        style: z.object({
          ground: z.record(z.string(), z.unknown()).optional(),
          paint: z.array(z.record(z.string(), z.unknown())).optional(),
          over: z.array(z.record(z.string(), z.unknown())).optional(),
        }).strict().nullable().describe('ground, paint and over as in get_content_schema type mapScenery, without where. null clears the style.'),
      },
    },
    async ({ versionId, mapId, tileType, style }) => toolResult(await edited(
      draftEditor.setSceneryTypeStyle(versionId, mapId, tileType, style as Omit<SceneryStyle, 'where'> | null),
      ({ scenery: { styles } }) => {
        if (!style) return { mapId, cleared: tileType, totalStyles: styles.length };
        const index = styles.findIndex(({ where }) => where?.types?.includes(tileType) && !where.area && !where.rooms);
        const earlierStyles = styles.slice(0, index).flatMap(({ where }, i) => (!where?.types || where.types.includes(tileType) ? [i] : []));
        return { mapId, tileType, styleIndex: index, totalStyles: styles.length, ...(earlierStyles.length > 0 ? { earlierStyles } : {}) };
      },
    )),
  );
}
