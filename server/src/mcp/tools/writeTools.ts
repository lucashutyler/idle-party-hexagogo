import type { RoguelikeBoon } from '@idle-party-rpg/shared';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ALL_CLASS_NAMES, DEFAULT_MAP_ID, MAX_HARVEST_LOOT, MAX_HARVEST_NAME, MAX_HARVEST_VERB, MAX_HARVEST_WAIT_MINUTES,
  MAX_ROOM_HOME_PLANS, GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS, MAX_ROOM_EFFECTS, MAX_ROOM_EFFECT_PERCENT,
  MAX_ROOM_REWARD_GOLD, MAX_ROOM_REWARD_ITEMS, MAX_ROOM_REWARD_QUANTITY, MAX_INN_NAME, MAX_STACK, MAX_WAYPOINT_COST, MIN_HARVEST_WAIT_MINUTES, ROOM_REWARD_TARGETS, resolveGuildWarSettings,
  GUILD_LEVEL_NUMBERS, GUILD_PERK_EFFECTS, GUILD_PERK_ID_PATTERN, MAX_GUILD_LEVEL_STEPS, MAX_GUILD_PERKS, MAX_GUILD_PERK_DESCRIPTION, MAX_GUILD_PERK_ICON, MAX_GUILD_PERK_NAME,
  MAX_GUILD_PERK_REQUIRES, ECONOMY_RULE_INFO, MENTORING_RULE_INFO, MONSTER_TIERS, SOLO_HELP_RULE_INFO,
} from '@idle-party-rpg/shared';
import type { WholeRuleInfo, DefendableRoom, HarvestOverride, GuildWarSettings, RoomInn, RoomEffectsOverride, ClassName, SkillSlot, SkillSlotType, WorldTileDefinition, MapTransitionLink, RoomEntryRequirements, RoomWaypoint, WorldMapChange } from '@idle-party-rpg/shared';
import type { McpToolDeps } from './McpToolDeps.js';
import { DRAFT_CONTENT_TYPES } from '../../game/DraftEditor.js';
import type { DraftContentType } from '../../game/DraftEditor.js';
import { toolResult, errorMessage } from './mcpResult.js';
import type { MergeZonesInput } from '../../game/ZoneMerge.js';
import {
  describeReplaceTextFields,
  REPLACE_TEXT_DEFAULT_TYPES,
  REPLACE_TEXT_LISTED_CHANGES,
  REPLACE_TEXT_MIN_FIND_LENGTH,
  REPLACE_TEXT_TYPES,
} from '../../game/TextReplace.js';
import type { CutsceneChange, DraftCutsceneResult } from '../../game/DraftEditor.js';
import type { ReplaceTextType } from '../../game/TextReplace.js';

const ENCOUNTER_TABLE_SCHEMA = z.array(z.object({ encounterId: z.string(), weight: z.number() }));

const DRAFT_CONTENT_TYPE_ENUM = z.enum(DRAFT_CONTENT_TYPES);

/**
 * A room / transition entry gate. Every party member must satisfy every field
 * set here; unset fields fall back to the tile type's gate.
 */
const ROOM_REQUIREMENTS_SCHEMA = z.object({
  minLevel: z.number().int().min(1).optional()
    .describe('Minimum character level every party member must have.'),
  requiredItemId: z.string().optional()
    .describe('Item every party member must have equipped.'),
  requiredQuestIds: z.array(z.string()).optional()
    .describe('Quests every party member must have completed (turned in).'),
  minGuildLevel: z.number().int().min(1).optional()
    .describe("Everyone must be in the party owner's guild or its ally, and that guild must have this level. Every guild has level 1, also in a world without guild levels."),
});

/** Loose on purpose: `cutsceneProblems` checks it and says what is wrong. */
const CUTSCENE_PART = z.record(z.string(), z.unknown());

const EFFECT_PERCENT = z.number().int().min(-MAX_ROOM_EFFECT_PERCENT).max(MAX_ROOM_EFFECT_PERCENT).optional();
const EFFECT_HOUR = z.number().int().min(0).max(23);

const ROOM_EFFECT_SCHEMA = z.object({
  name: z.string().optional(),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('party') }),
    z.object({ kind: z.literal('class'), className: z.enum(ALL_CLASS_NAMES as [ClassName, ...ClassName[]]) }),
    z.object({ kind: z.literal('monsters') }),
    z.object({ kind: z.literal('monster_ids'), monsterIds: z.array(z.string()).min(1), groupName: z.string().optional() }),
  ]),
  window: z.object({ fromHour: EFFECT_HOUR, toHour: EFFECT_HOUR }).optional().describe('Whole UTC hours; may pass midnight.'),
  damagePercent: EFFECT_PERCENT,
  damageTakenPercent: EFFECT_PERCENT,
  hpPercent: EFFECT_PERCENT,
  speedPercent: EFFECT_PERCENT,
});

const HARVEST_SCHEMA = z.strictObject({
  name: z.string().min(1).max(MAX_HARVEST_NAME).describe("What players read, such as 'Iron vein'."),
  icon: z.string().optional().describe('One emoji.'),
  verb: z.string().min(1).max(MAX_HARVEST_VERB).optional().describe("The button's word, such as 'Mine'. Absent = 'Harvest'."),
  waitMinutes: z.number().int().min(MIN_HARVEST_WAIT_MINUTES).max(MAX_HARVEST_WAIT_MINUTES).describe('How long each player waits before using it again.'),
  minLevel: z.number().int().min(1).optional(),
  loot: z.array(z.strictObject({
    itemId: z.string(),
    chance: z.number().gt(0).max(1),
    minQty: z.number().int().min(1).max(MAX_STACK).optional(),
    maxQty: z.number().int().min(1).max(MAX_STACK).optional(),
    classRestriction: z.array(z.enum(ALL_CLASS_NAMES as [ClassName, ...ClassName[]])).optional(),
  })).min(1).max(MAX_HARVEST_LOOT),
});

const DEFENDABLE_SCHEMA = z.strictObject({
  gold: z.number().int().min(1).max(MAX_ROOM_REWARD_GOLD).optional(),
  items: z.array(z.strictObject({
    itemId: z.string().min(1),
    quantity: z.number().int().min(1).max(MAX_ROOM_REWARD_QUANTITY),
    chance: z.number().gt(0).max(1).optional().describe('0-1, rolled once a day for the whole amount. Absent = always.'),
  })).max(MAX_ROOM_REWARD_ITEMS).optional(),
  to: z.enum(ROOM_REWARD_TARGETS).describe("'bank' = the owner guild's bank, 'defenders' = shared out among the fighters it put on this room."),
});

function guildWarSettingSchema(key: keyof GuildWarSettings): z.ZodType {
  const info = GUILD_WAR_SETTING_INFO[key];
  const number = info.kind === 'number' ? z.number().min(info.min).max(info.max) : null;
  const value = number ? (info.kind === 'number' && info.whole ? number.int() : number) : info.kind === 'flag' ? z.boolean() : z.string();
  return value.nullish().describe(`${info.description} Default ${GUILD_WAR_DEFAULTS[key]}.`);
}

function guildLevelNumber(key: keyof typeof GUILD_LEVEL_NUMBERS) {
  const { min, max, description } = GUILD_LEVEL_NUMBERS[key];
  return z.number().int().min(min).max(max).describe(description);
}

const GUILD_PERK_SCHEMA = z.strictObject({
  id: z.string().regex(GUILD_PERK_ID_PATTERN).describe('Guilds save it when they buy the perk, so keep it when the perk is edited.'),
  name: z.string().min(1).max(MAX_GUILD_PERK_NAME),
  description: z.string().min(1).max(MAX_GUILD_PERK_DESCRIPTION),
  icon: z.string().min(1).max(MAX_GUILD_PERK_ICON).optional().describe('One emoji.'),
  level: z.number().int().min(1).max(MAX_GUILD_LEVEL_STEPS + 1).describe('The guild level it can be bought from.'),
  cost: guildLevelNumber('perkCost'),
  requires: z.array(z.string()).max(MAX_GUILD_PERK_REQUIRES).optional().describe('Ids of perks the guild needs first.'),
  effect: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('bank_slots'), amount: z.number().int().min(1).max(GUILD_PERK_EFFECTS.bank_slots.max) }),
    z.strictObject({ kind: z.literal('event_slots'), amount: z.number().int().min(1).max(GUILD_PERK_EFFECTS.event_slots.max) }),
    z.strictObject({ kind: z.literal('hall_style') }).describe("A look the leader can give the guild hall. Its picture is asset kind 'guild-hall' under the perk's id."),
  ]),
});

const rulesPatchSchema = (info: Readonly<Record<string, WholeRuleInfo>>) => z.strictObject(Object.fromEntries(
  Object.entries(info).map(([key, { min, max, description, whenAbsent }]) => {
    const value = z.number().int().min(min).max(max);
    return [key, whenAbsent === undefined ? value.optional().describe(description) : value.nullish().describe(`${description} ${whenAbsent} while left out; null goes back to that.`)];
  }))).nullish();

const GAME_RULES_PATCH_SCHEMA = z.object({
  mentoring: rulesPatchSchema(MENTORING_RULE_INFO).describe('Extra XP while a mentor and a new player fight together. null turns it off.'),
  economy: rulesPatchSchema(ECONOMY_RULE_INFO).describe('What selling pays, and the numbers of the player Market. null turns it off, so everything sells for its full value and the Market uses its usual numbers.'),
  guildLevels: z.strictObject({
    killXp: z.strictObject(Object.fromEntries(MONSTER_TIERS.map(tier => [tier, guildLevelNumber('killXp').optional()]))).optional().describe('By monster tier; a tier left out gives nothing. Replaced whole.'),
    clearXp: guildLevelNumber('clearXp').optional(),
    memberDailyCap: guildLevelNumber('memberDailyCap').optional(),
    levels: z.array(z.strictObject({ xp: guildLevelNumber('levelXp'), points: guildLevelNumber('levelPoints').optional() })).min(1).max(MAX_GUILD_LEVEL_STEPS).optional()
      .describe('The first entry is level 2. Replaced whole.'),
    perks: z.array(GUILD_PERK_SCHEMA).max(MAX_GUILD_PERKS).optional().describe('Replaced whole.'),
  }).nullish().describe('Guilds earn XP from their members\' kills and dungeon clears, and levels give points for perks. null turns it off.'),
  soloHelp: rulesPatchSchema(SOLO_HELP_RULE_INFO).describe('How much of the level gap a lone fighter of each class is spared against monsters above their level. null turns it off.'),
}).catchall(z.null());

const GUILD_WAR_SETTINGS_SCHEMA = z.strictObject(Object.fromEntries(GUILD_WAR_SETTING_KEYS.map(key => [key, guildWarSettingSchema(key)])));

const TILE_INPUT_SHAPE = {
  mapId: z.string().optional(),
  col: z.number(),
  row: z.number(),
  type: z.string(),
  zone: z.string(),
  name: z.string(),
  encounterTable: ENCOUNTER_TABLE_SCHEMA.optional(),
  shopId: z.string().optional(),
  npcId: z.string().optional(),
  dungeonId: z.string().optional(),
  requiredItemId: z.string().optional()
    .describe('Legacy item gate. Prefer entryRequirements.requiredItemId — both are honoured.'),
  entryRequirements: ROOM_REQUIREMENTS_SCHEMA.optional()
    .describe('Gate on entering this room. Overrides the tile type gate field by field.'),
  transitions: z.array(z.object({
    mapId: z.string(),
    tileId: z.string(),
    entryRequirements: ROOM_REQUIREMENTS_SCHEMA.optional()
      .describe('Gate on taking this exit, applied on top of the destination room gate.'),
  })).optional(),
  waypoint: z.object({
    cost: z.number().int().min(0).max(MAX_WAYPOINT_COST)
      .describe('Gold the owner or leader who sends the party to this room pays, once per trip. 0 = free.'),
  }).optional()
    .describe('Makes the room a fast-travel stop. A party standing at any waypoint can travel to another one every member has already stood in and may enter. Needs a walkable room, and at least two waypoints to be of use.'),
  inn: z.strictObject({
    open: z.literal(true),
    name: z.string().min(1).max(MAX_INN_NAME).optional().describe("Absent = the room's own name."),
  }).optional()
    .describe('Makes the room an inn, such as {open: true, name: "The Lantern"}. Players there read and post on the notice board for finding a party, which all inns share. They can also make it their town, where Return to town and town portals lead. Needs a walkable room.'),
  worldGate: z.literal(true).optional()
    .describe('Makes the room a world gate, such as {worldGate: true}: players there can visit the worlds this server is linked with. It names no world: links are in the server\'s settings, and without any no player sees the gate. Needs a walkable room.'),
  homePlanIds: z.array(z.string().min(1)).min(1).max(MAX_ROOM_HOME_PLANS).optional()
    .describe('Ids of homePlans entries this room has, such as ["example_attic"]. Needs a walkable room. Plans of kind \'player\' are homes, not allowed in a guild hall: the room is the address, where players live and visit, and one plan can be in several rooms. In a guild hall only plans of kind \'guild\', the floors guilds can lay there.'),
  effects: z.union([z.literal('none'), z.array(ROOM_EFFECT_SCHEMA).max(MAX_ROOM_EFFECTS)]).optional()
    .describe('Small changes to fights in this room, in place of its tile type\'s effects; \'none\' only takes those away. See the tileTypes schema for the caps.'),
  harvest: z.union([z.literal('none'), HARVEST_SCHEMA]).optional()
    .describe('A node each player can gather from by hand in this room, in place of its tile type\'s; \'none\' only takes that away. See the tileTypes schema.'),
  defendable: DEFENDABLE_SCHEMA.optional()
    .describe('Makes this a guild room: guilds fight over it once a day and its owner gets this reward. Needs a walkable room. See get_content_schema type guildWar.'),
};

export async function upsertContent(deps: McpToolDeps, type: DraftContentType, versionId: string, entry: Record<string, unknown>) {
  try {
    const result = await deps.draftEditor.upsertContent(type, versionId, entry);
    if (!result.success) return { error: result.error };
    return { success: true, type, upserted: [entry.id], totalOfType: result.entries.length };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function upsertContentBulk(deps: McpToolDeps, type: DraftContentType, versionId: string, entries: Record<string, unknown>[]) {
  try {
    const result = await deps.draftEditor.upsertContentBulk(type, versionId, entries);
    if (!result.success) return { error: result.error };
    return { success: true, type, upserted: entries.map(e => e.id), totalOfType: result.entries.length };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function deleteContent(deps: McpToolDeps, type: DraftContentType, versionId: string, id: string) {
  try {
    const result = await deps.draftEditor.deleteContent(type, versionId, id);
    if (!result.success) return { error: result.error };
    return { success: true, type, deleted: id, totalOfType: result.entries.length };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

interface UpsertTileInput {
  mapId?: string;
  col: number;
  row: number;
  type: string;
  zone: string;
  name: string;
  encounterTable?: { encounterId: string; weight: number }[];
  shopId?: string;
  npcId?: string;
  dungeonId?: string;
  requiredItemId?: string;
  entryRequirements?: RoomEntryRequirements;
  transitions?: MapTransitionLink[];
  waypoint?: RoomWaypoint;
  inn?: RoomInn;
  worldGate?: true;
  homePlanIds?: string[];
  effects?: RoomEffectsOverride;
  harvest?: HarvestOverride;
  defendable?: DefendableRoom;
}

interface ClearedRoomFields {
  mapId: string;
  col: number;
  row: number;
  /** Field name → the value it held before this upsert overwrote the room. */
  cleared: Record<string, unknown>;
}

const SERVER_OWNED_TILE_FIELDS = new Set(['id', 'zoneName']);

function tileKey(tile: { mapId: string; col: number; row: number }): string {
  return `${tile.mapId}:${tile.col}:${tile.row}`;
}

/** Fields an existing room had that the upsert's input omitted — the upsert replaces the whole room, so these are now gone. */
function findClearedFields(before: WorldTileDefinition[], inputs: Omit<WorldTileDefinition, 'id'>[]): ClearedRoomFields[] {
  const priorByKey = new Map(before.map(tile => [tileKey(tile), tile]));
  const cleared: ClearedRoomFields[] = [];
  for (const input of inputs) {
    const prior = priorByKey.get(tileKey(input)) as Record<string, unknown> | undefined;
    if (!prior) continue;
    const fields: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(prior)) {
      if (SERVER_OWNED_TILE_FIELDS.has(field) || value === undefined) continue;
      if ((input as Record<string, unknown>)[field] === undefined) fields[field] = value;
    }
    if (Object.keys(fields).length > 0) cleared.push({ mapId: input.mapId, col: input.col, row: input.row, cleared: fields });
  }
  return cleared;
}

export async function upsertTiles(deps: McpToolDeps, versionId: string, tiles: UpsertTileInput[]) {
  try {
    const withMapIds: Omit<WorldTileDefinition, 'id'>[] = tiles.map(tile => ({ ...tile, mapId: tile.mapId ?? DEFAULT_MAP_ID }));
    const before = deps.versionStore().get(versionId) ? (await deps.versionStore().loadSnapshot(versionId)).world.tiles : [];
    const result = await deps.draftEditor.upsertTilesBulk(versionId, withMapIds);
    if (!result.success) return { error: result.error };
    const byKey = new Map(result.world.tiles.map(tile => [tileKey(tile), tile.id]));
    const rooms = withMapIds.map(input => ({ id: byKey.get(tileKey(input)), mapId: input.mapId, col: input.col, row: input.row }));
    const clearedFields = findClearedFields(before, withMapIds);
    if (clearedFields.length === 0) return { success: true, rooms };
    return {
      success: true,
      rooms,
      warning: `Upsert replaces the whole room: ${clearedFields.length} existing room(s) lost fields the input omitted. clearedFields lists the old values — re-upsert with them included if that was unintended.`,
      clearedFields,
    };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

interface DeleteTileInput {
  mapId?: string;
  col: number;
  row: number;
}

export async function deleteTiles(deps: McpToolDeps, versionId: string, tiles: DeleteTileInput[]) {
  try {
    const refs = tiles.map(tile => ({ mapId: tile.mapId ?? DEFAULT_MAP_ID, col: tile.col, row: tile.row }));
    const result = await deps.draftEditor.deleteTilesBulk(versionId, refs);
    if (!result.success) return { error: result.error };
    return { success: true, deleted: refs };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function createMap(deps: McpToolDeps, versionId: string, change: Omit<WorldMapChange, 'startTile'> & Partial<Pick<WorldMapChange, 'startTile'>>) {
  try {
    const result = await deps.draftEditor.upsertMap(versionId, { ...change, startTile: change.startTile ?? { col: 0, row: 0 } });
    if (!result.success) return { error: result.error };
    return { success: true, map: result.world.maps.find(m => m.id === change.id) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function deleteMap(deps: McpToolDeps, versionId: string, mapId: string) {
  try {
    const result = await deps.draftEditor.deleteMap(versionId, mapId);
    if (!result.success) return { error: result.error };
    return { success: true, deleted: mapId };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function setStartTile(deps: McpToolDeps, versionId: string, mapId: string | undefined, col: number, row: number) {
  try {
    const result = await deps.draftEditor.setStartTile(versionId, mapId, col, row);
    if (!result.success) return { error: result.error };
    return { success: true, mapId: mapId || result.world.defaultMapId, startTile: { col, row } };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function setGuildWarSettings(deps: McpToolDeps, versionId: string, change: Record<string, unknown>) {
  try {
    const result = await deps.draftEditor.setGuildWarSettings(versionId, change);
    if (!result.success) return { error: result.error };
    return { success: true, authored: result.world.guildWar ?? {}, inForce: resolveGuildWarSettings(result.world.guildWar) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function setGameRules(deps: McpToolDeps, versionId: string, patch: Record<string, unknown>) {
  try {
    const result = await deps.draftEditor.setGameRules(versionId, patch);
    return result.success ? { success: true, gameRules: result.gameRules } : { error: result.error };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function mergeZones(deps: McpToolDeps, versionId: string, input: MergeZonesInput) {
  try {
    const result = await deps.draftEditor.mergeZones(versionId, input);
    if (!result.success) return { error: result.error };
    const { success, zone, removedZoneIds, roomsRepointed, roomsPinned, dungeonFloorsPinned, huntsRepointed, cutscenesRepointed } = result;
    return { success, zone, removedZoneIds, roomsRepointed, roomsPinned, dungeonFloorsPinned, huntsRepointed, cutscenesRepointed };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

interface ReplaceTextToolInput {
  find: string;
  replace: string;
  types?: ReplaceTextType[];
  dryRun?: boolean;
}

export async function replaceText(deps: McpToolDeps, versionId: string, input: ReplaceTextToolInput) {
  try {
    const result = await deps.draftEditor.replaceText(versionId, {
      find: input.find,
      replace: input.replace,
      types: input.types ?? REPLACE_TEXT_DEFAULT_TYPES,
      dryRun: input.dryRun ?? true,
    });
    if (!result.success) return { error: result.error };
    const listed = result.changes.slice(0, REPLACE_TEXT_LISTED_CHANGES);
    return {
      success: true,
      applied: result.applied,
      totalMatches: result.totalMatches,
      fieldsMatched: result.changes.length,
      changes: listed,
      ...(listed.length < result.changes.length ? { unlistedFields: result.changes.length - listed.length } : {}),
    };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

async function cutsceneEdit(edit: () => Promise<DraftCutsceneResult & { stepId?: string }>) {
  try {
    const result = await edit();
    if (!result.success) return { error: result.error };
    const { scene, stepId } = result;
    return { success: true, id: scene.id, ...(stepId === undefined ? {} : { stepId }), stepIds: scene.steps.map(step => step.id) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function updateCutscene(deps: McpToolDeps, versionId: string, id: string, set: CutsceneChange) {
  return cutsceneEdit(() => deps.draftEditor.updateCutscene(versionId, id, set));
}

export function upsertCutsceneStep(deps: McpToolDeps, versionId: string, id: string, step: Record<string, unknown>, afterStepId?: string) {
  return cutsceneEdit(() => deps.draftEditor.upsertCutsceneStep(versionId, id, step, afterStepId));
}

export function moveCutsceneStep(deps: McpToolDeps, versionId: string, id: string, stepId: string, afterStepId: string) {
  return cutsceneEdit(() => deps.draftEditor.moveCutsceneStep(versionId, id, stepId, afterStepId));
}

export function deleteCutsceneStep(deps: McpToolDeps, versionId: string, id: string, stepId: string) {
  return cutsceneEdit(() => deps.draftEditor.deleteCutsceneStep(versionId, id, stepId));
}

export async function editDungeonBoon(deps: McpToolDeps, versionId: string, dungeonId: string, boon?: Record<string, unknown>, removeBoonId?: string) {
  if ((boon === undefined) === (removeBoonId === undefined)) return { error: 'Give exactly one of boon and removeBoonId.' };
  try {
    const edit = boon === undefined ? { removeBoonId: removeBoonId! } : { boon: boon as unknown as RoguelikeBoon };
    const result = await deps.draftEditor.editDungeonBoon(versionId, dungeonId, edit);
    return result.success ? { success: true, id: dungeonId, boonIds: result.boonIds } : { error: result.error };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

interface SetSkillSlotsInput {
  type: SkillSlotType;
  unlocksAtLevel: number;
}

export async function setSkillSlots(deps: McpToolDeps, versionId: string, className: string, slots: SetSkillSlotsInput[]) {
  try {
    if (!ALL_CLASS_NAMES.includes(className as ClassName)) {
      return { error: `Invalid class. Valid classes: ${ALL_CLASS_NAMES.join(', ')}` };
    }
    const schedule: SkillSlot[] = slots.map(s => ({ type: s.type, unlocksAtLevel: s.unlocksAtLevel }));
    const result = await deps.draftEditor.setSkillSlotSchedule(versionId, className, schedule);
    if (!result.success) return { error: result.error };
    return { success: true, className, slots: schedule };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export function registerWriteTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'upsert_content',
    {
      description: 'Create or update one entry of a content type in a draft version.',
      inputSchema: {
        type: DRAFT_CONTENT_TYPE_ENUM,
        versionId: z.string(),
        entry: z.record(z.string(), z.unknown()),
      },
    },
    async (args) => {
      const result = await upsertContent(deps, args.type as DraftContentType, args.versionId, args.entry as Record<string, unknown>);
      return toolResult(result);
    },
  );

  server.registerTool(
    'upsert_content_bulk',
    {
      description: 'Create or update several entries of a content type in a draft version, in order.',
      inputSchema: {
        type: DRAFT_CONTENT_TYPE_ENUM,
        versionId: z.string(),
        entries: z.array(z.record(z.string(), z.unknown())),
      },
    },
    async (args) => {
      const result = await upsertContentBulk(deps, args.type as DraftContentType, args.versionId, args.entries as Record<string, unknown>[]);
      return toolResult(result);
    },
  );

  server.registerTool(
    'delete_content',
    {
      description: 'Delete one entry of a content type from a draft version by id.',
      inputSchema: {
        type: DRAFT_CONTENT_TYPE_ENUM,
        versionId: z.string(),
        id: z.string(),
      },
    },
    async (args) => {
      const result = await deleteContent(deps, args.type as DraftContentType, args.versionId, args.id);
      return toolResult(result);
    },
  );

  server.registerTool(
    'upsert_tiles',
    {
      description: 'Create or update one or more world rooms (tiles) in a draft version, in order. mapId defaults to the overworld map when omitted. Updating an existing room REPLACES it — any optional field you omit (shopId, npcId, transitions, entryRequirements, waypoint, inn, worldGate, homePlanIds, effects, harvest, defendable, ...) is cleared; the result reports those as clearedFields with their old values. Rooms and individual transitions can carry entryRequirements — every party member must satisfy every requirement to enter.',
      inputSchema: {
        versionId: z.string(),
        tiles: z.array(z.object(TILE_INPUT_SHAPE)),
      },
    },
    async (args) => {
      const result = await upsertTiles(deps, args.versionId, args.tiles as UpsertTileInput[]);
      return toolResult(result);
    },
  );

  server.registerTool(
    'delete_tiles',
    {
      description: 'Delete one or more world rooms (tiles) from a draft version by map/col/row, in order. mapId defaults to the overworld map when omitted.',
      inputSchema: {
        versionId: z.string(),
        tiles: z.array(z.object({
          mapId: z.string().optional(),
          col: z.number(),
          row: z.number(),
        })),
      },
    },
    async (args) => {
      const result = await deleteTiles(deps, args.versionId, args.tiles as DeleteTileInput[]);
      return toolResult(result);
    },
  );

  server.registerTool(
    'create_map',
    {
      description: "Create a world map in a draft version, or rename or place an existing one. worldPosition is the map's cell on the players' world view (whole numbers from 0 to 19; without one the view places it itself) and parentMapId the map it is inside, such as a cave under an island (one level). Both keep their value when left out and are cleared by null.",
      inputSchema: {
        versionId: z.string(),
        id: z.string(),
        name: z.string(),
        startTile: z.object({ col: z.number(), row: z.number() }).optional(),
        worldPosition: z.object({ col: z.number(), row: z.number() }).nullish(),
        parentMapId: z.string().nullish(),
      },
    },
    async (args) => {
      const result = await createMap(deps, args.versionId, {
        id: args.id, name: args.name, startTile: args.startTile, worldPosition: args.worldPosition, parentMapId: args.parentMapId,
      });
      return toolResult(result);
    },
  );

  server.registerTool(
    'delete_map',
    {
      description: 'Delete a world map from a draft version. Fails if it is the default map or still has rooms/inbound transitions.',
      inputSchema: {
        versionId: z.string(),
        mapId: z.string(),
      },
    },
    async (args) => {
      const result = await deleteMap(deps, args.versionId, args.mapId);
      return toolResult(result);
    },
  );

  server.registerTool(
    'set_start_tile',
    {
      description: 'Set the start room (col/row) for a map in a draft version. mapId defaults to the draft\'s default map when omitted.',
      inputSchema: {
        versionId: z.string(),
        mapId: z.string().optional(),
        col: z.number(),
        row: z.number(),
      },
    },
    async (args) => {
      const result = await setStartTile(deps, args.versionId, args.mapId, args.col, args.row);
      return toolResult(result);
    },
  );

  server.registerTool(
    'set_guild_war_settings',
    {
      description: 'Change how the daily battles for guild rooms run in a draft version. Only the keys given change; null puts one back to its default. Returns the authored values and all settings in force. Rooms are marked with upsert_tiles (defendable).',
      inputSchema: { versionId: z.string(), settings: GUILD_WAR_SETTINGS_SCHEMA },
    },
    async (args) => {
      const result = await setGuildWarSettings(deps, args.versionId, args.settings);
      return toolResult(result);
    },
  );

  server.registerTool(
    'set_game_rules',
    {
      description: 'Change the game rules (world-wide numbers) in a draft version. Only the sections and fields given change; null turns a section off, and turning one on needs all its fields. A section saved by a newer version of the game, which this one does not know, can only be cleared with null. Returns every section as it would be after a deploy. See get_content_schema type gameRules.',
      inputSchema: { versionId: z.string(), patch: GAME_RULES_PATCH_SCHEMA },
    },
    async (args) => {
      const result = await setGameRules(deps, args.versionId, args.patch);
      return toolResult(result);
    },
  );

  server.registerTool(
    'merge_zones',
    {
      description: 'Fold one or more zones into one in a draft version, in one atomic save. Every `from` zone is absorbed and deleted and its rooms are repointed to `into.id`. `into.id` may be an existing zone (kept; given fields update it) or a new one (then displayName is required). All zones involved must sit on one map and share one starterZone flag, or the merge is refused. Fights never change: with pinEncounterTables (default true) every walkable room with no encounter table of its own whose zone table would differ gets its old zone table copied onto it, and dungeon floors with no table of their own get their entrance zone table. Hunt objectives and cutscene triggers that name an absorbed zone now name the merged one. The merged zone defaults to the union level range and to the existing target\'s table, else the first absorbed zone\'s. Zone artwork (zone, combat-bg and room-bg art filed under a zone id, and legacy per-room art filed as zoneId-col-row) is not moved: re-upload it under the merged zone or room ids. Players in rooms of the merged zone share one zone chat and see each other. Returns the merged zone, removed ids and counts only.',
      inputSchema: {
        versionId: z.string(),
        into: z.object({
          id: z.string().min(1),
          displayName: z.string().min(1).optional(),
          // not z.tuple: its array-form `items` fails JSON Schema 2020-12, and ChatGPT then lists no tools at all
          levelRange: z.array(z.number().int().min(1)).length(2).optional(),
          encounterTable: ENCOUNTER_TABLE_SCHEMA.optional(),
          starterZone: z.boolean().optional(),
        }),
        from: z.array(z.string().min(1)).min(1),
        pinEncounterTables: z.boolean().optional(),
      },
    },
    async (args) => {
      const result = await mergeZones(deps, args.versionId, {
        into: { ...args.into, levelRange: args.into.levelRange as [number, number] | undefined },
        from: args.from,
        pinEncounterTables: args.pinEncounterTables,
      });
      return toolResult(result);
    },
  );

  server.registerTool(
    'replace_text',
    {
      description: `Replace an exact, case-sensitive phrase in player-facing text across a draft version, e.g. to rename a place everywhere it is named. Searches only these fields, never ids or references: ${describeReplaceTextFields()}. types defaults to ${REPLACE_TEXT_DEFAULT_TYPES.join(' and ')}. dryRun defaults to TRUE and only reports; pass dryRun:false to write every reported change in one save. find must be at least ${REPLACE_TEXT_MIN_FIND_LENGTH} characters and differ from replace. Returns totalMatches and up to ${REPLACE_TEXT_LISTED_CHANGES} changed fields as {type, id, field, matches, before, after} snippets.`,
      inputSchema: {
        versionId: z.string(),
        find: z.string(),
        replace: z.string(),
        types: z.array(z.enum(REPLACE_TEXT_TYPES)).min(1).optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async (args) => {
      const result = await replaceText(deps, args.versionId, args);
      return toolResult(result);
    },
  );

  server.registerTool(
    'update_cutscene',
    {
      description: "Change a cutscene's name, triggers, repeat or cast in a draft version. Only the fields in `set` change, each replaced as a whole; its steps are untouched. repeat: null makes it play once per player. Refused, with the reasons, if the scene would break a rule. Create a scene with upsert_content; see get_content_schema for the fields.",
      inputSchema: {
        versionId: z.string(),
        id: z.string().describe('Cutscene id.'),
        set: z.strictObject({
          name: z.string().optional(),
          triggers: z.array(CUTSCENE_PART).optional(),
          repeat: z.object({ everyMinutes: z.number() }).nullable().optional(),
          cast: z.array(CUTSCENE_PART).optional(),
        }),
      },
    },
    async (args) => toolResult(await updateCutscene(deps, args.versionId, args.id, args.set)),
  );

  server.registerTool(
    'upsert_cutscene_step',
    {
      description: "Add or replace one step of a cutscene in a draft version. A step whose id already exists is replaced where it stands (leave out afterStepId). Any other is added after afterStepId: '' puts it first, left out puts it last; without an id it gets the lowest free s1, s2, …. Returns its stepId and every step id in order. Refused, with the reasons, if the scene would break a rule.",
      inputSchema: {
        versionId: z.string(),
        id: z.string().describe('Cutscene id.'),
        step: CUTSCENE_PART.describe("The whole step, e.g. {kind: 'say', actorId: 'guide', text: 'Hello.'}. See cutsceneSteps in get_content_schema."),
        afterStepId: z.string().optional(),
      },
    },
    async (args) => toolResult(await upsertCutsceneStep(deps, args.versionId, args.id, args.step, args.afterStepId)),
  );

  server.registerTool(
    'move_cutscene_step',
    {
      description: "Move one step of a cutscene in a draft version to just after another; afterStepId '' moves it to the front. Returns every step id in order.",
      inputSchema: {
        versionId: z.string(),
        id: z.string().describe('Cutscene id.'),
        stepId: z.string(),
        afterStepId: z.string(),
      },
    },
    async (args) => toolResult(await moveCutsceneStep(deps, args.versionId, args.id, args.stepId, args.afterStepId)),
  );

  server.registerTool(
    'delete_cutscene_step',
    {
      description: 'Remove one step of a cutscene from a draft version. Returns the step ids left, in order.',
      inputSchema: {
        versionId: z.string(),
        id: z.string().describe('Cutscene id.'),
        stepId: z.string(),
      },
    },
    async (args) => toolResult(await deleteCutsceneStep(deps, args.versionId, args.id, args.stepId)),
  );

  server.registerTool(
    'edit_dungeon_boon',
    {
      description: 'Add, replace or remove one boon of a roguelike dungeon in a draft version, in place of resending the dungeon. Give boon to add it or to replace the one with its id, or removeBoonId to take one out. Returns every boon id in order. Refused, with the reasons, if the dungeon would break a rule.',
      inputSchema: {
        versionId: z.string(),
        dungeonId: z.string(),
        boon: z.looseObject({ id: z.string() }).optional().describe("The whole boon, e.g. {id: 'thick_hide', name: 'Thick Hide', icon: '\u{1F6E1}', weight: 1, target: {kind: 'party'}, bonuses: {percentHp: 10}}. See dungeons in get_content_schema."),
        removeBoonId: z.string().optional(),
      },
    },
    async (args) => toolResult(await editDungeonBoon(deps, args.versionId, args.dungeonId, args.boon, args.removeBoonId)),
  );

  server.registerTool(
    'set_skill_slots',
    {
      description: 'Set the full skill-slot unlock schedule for a class in a draft version.',
      inputSchema: {
        versionId: z.string(),
        className: z.string(),
        slots: z.array(z.object({
          type: z.enum(['passive', 'active']),
          unlocksAtLevel: z.number().int().min(1).max(100),
        })).min(1),
      },
    },
    async (args) => {
      const result = await setSkillSlots(deps, args.versionId, args.className, args.slots as SetSkillSlotsInput[]);
      return toolResult(result);
    },
  );
}
