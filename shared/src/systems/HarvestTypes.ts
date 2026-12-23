import type { TileTypeDefinition } from '../hex/HexTile.js';
import type { WorldTileDefinition } from '../hex/MapSchema.js';
import { ALL_CLASS_NAMES } from './CharacterStats.js';
import type { DungeonReward } from './DungeonTypes.js';
import { MAX_STACK } from './ItemTypes.js';

/** Something a room lets each player gather by hand. See docs/architecture/content.md → Harvest nodes. */
export interface HarvestNode {
  /** "Iron vein" */
  name: string;
  /** One emoji. */
  icon?: string;
  /** "Mine". Absent: DEFAULT_HARVEST_VERB. */
  verb?: string;
  /** How long a player waits before gathering here again. */
  waitMinutes: number;
  minLevel?: number;
  loot: DungeonReward[];
}

/** A room's own node, which replaces its tile type's; 'none' only takes that away. */
export type HarvestOverride = HarvestNode | 'none';

/** What clients may know of a node: never what it gives. */
export type PublicHarvestNode = Omit<HarvestNode, 'loot'>;

/** The node in the viewer's room. */
export interface ClientHarvest {
  name: string;
  icon?: string;
  verb: string;
  /** When this player can harvest here again (epoch ms). Absent when they can now. */
  readyAt?: number;
  /** The level the node needs, while this player is below it. */
  lockedLevel?: number;
}

export interface HarvestSpot {
  /** What the wait is kept under: rooms that share a tile type's node share its wait. */
  key: string;
  node: HarvestNode;
}

export const DEFAULT_HARVEST_VERB = 'Harvest';
export const MAX_HARVEST_NAME = 40;
export const MAX_HARVEST_VERB = 16;
export const MAX_HARVEST_ICON = 16;
export const MIN_HARVEST_WAIT_MINUTES = 5;
export const MAX_HARVEST_WAIT_MINUTES = 7 * 24 * 60;
export const MAX_HARVEST_LOOT = 12;

const NODE_FIELDS: ReadonlySet<string> = new Set<keyof HarvestNode>(['name', 'icon', 'verb', 'waitMinutes', 'minLevel', 'loot']);
const LOOT_FIELDS: ReadonlySet<string> = new Set<keyof DungeonReward>(['itemId', 'chance', 'minQty', 'maxQty', 'classRestriction']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isWhole = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isText = (value: unknown, max: number): boolean => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const unknownFields = (value: Record<string, unknown>, known: ReadonlySet<string>): string[] =>
  Object.keys(value).filter(key => !known.has(key)).map(key => `has an unknown field '${key}'.`);

/** What is wrong with one reward line by itself. */
export function lootProblems(raw: unknown): string[] {
  if (!isRecord(raw)) return ['must be an object.'];
  const problems = unknownFields(raw, LOOT_FIELDS);
  const { itemId, chance, minQty = 1, maxQty = minQty, classRestriction } = raw;
  if (typeof itemId !== 'string' || !itemId) problems.push('needs an itemId.');
  if (typeof chance !== 'number' || !(chance > 0 && chance <= 1)) problems.push('chance must be above 0 and at most 1.');
  if (!isWhole(minQty, 1, MAX_STACK) || !isWhole(maxQty, 1, MAX_STACK)) problems.push(`minQty and maxQty must be whole numbers from 1 to ${MAX_STACK}.`);
  else if (minQty > maxQty) problems.push('minQty can\'t be above maxQty.');
  if (classRestriction !== undefined
    && !(Array.isArray(classRestriction) && classRestriction.every(name => (ALL_CLASS_NAMES as readonly unknown[]).includes(name)))) {
    problems.push(`classRestriction may only list ${ALL_CLASS_NAMES.join(', ')}.`);
  }
  return problems;
}

/** What is wrong with a node by itself. Empty when it can be saved. Item ids are checked against content elsewhere. */
export function harvestProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!isRecord(raw)) return ['harvest must be an object.'];
  const problems = unknownFields(raw, NODE_FIELDS);
  const { name, icon, verb, waitMinutes, minLevel, loot } = raw;
  if (!isText(name, MAX_HARVEST_NAME)) problems.push(`name must be 1 to ${MAX_HARVEST_NAME} characters.`);
  if (icon !== undefined && !isText(icon, MAX_HARVEST_ICON)) problems.push('icon must be one emoji.');
  if (verb !== undefined && !isText(verb, MAX_HARVEST_VERB)) problems.push(`verb must be 1 to ${MAX_HARVEST_VERB} characters.`);
  if (!isWhole(waitMinutes, MIN_HARVEST_WAIT_MINUTES, MAX_HARVEST_WAIT_MINUTES)) {
    problems.push(`waitMinutes must be a whole number from ${MIN_HARVEST_WAIT_MINUTES} to ${MAX_HARVEST_WAIT_MINUTES}.`);
  }
  if (minLevel !== undefined && !isWhole(minLevel, 1, Number.MAX_SAFE_INTEGER)) problems.push('minLevel must be a whole number of at least 1.');
  if (!Array.isArray(loot) || loot.length < 1 || loot.length > MAX_HARVEST_LOOT) problems.push(`loot must list 1 to ${MAX_HARVEST_LOOT} items.`);
  else loot.forEach((entry, index) => problems.push(...lootProblems(entry).map(problem => `loot ${index + 1} ${problem}`)));
  return problems.map(problem => `harvest ${problem}`);
}

export const harvestRoomKey = (roomId: string): string => `room:${roomId}`;
export const harvestTypeKey = (typeId: string): string => `type:${typeId}`;

/** The node a room offers: its own when it has any say, else its tile type's. A malformed node is none. */
export function harvestSpotOf(
  room: Pick<WorldTileDefinition, 'id' | 'harvest'> | undefined,
  tileType: Pick<TileTypeDefinition, 'id' | 'harvest'> | undefined,
): HarvestSpot | null {
  if (!room || room.harvest === 'none') return null;
  const spot = room.harvest
    ? { key: harvestRoomKey(room.id), node: room.harvest }
    : tileType?.harvest && { key: harvestTypeKey(tileType.id), node: tileType.harvest };
  return spot && harvestProblems(spot.node).length === 0 ? spot : null;
}

/** The node a found room shows on the client, whose copy has no loot. */
export function publicHarvestOf(
  room: { harvest?: PublicHarvestNode | 'none' },
  tileType: { harvest?: PublicHarvestNode } | undefined,
): PublicHarvestNode | undefined {
  return room.harvest === 'none' ? undefined : room.harvest ?? tileType?.harvest;
}

/** A room or tile type as clients may see it: its node without the loot. */
export function withoutHarvestLoot<T extends { harvest?: HarvestOverride }>(entry: T): Omit<T, 'harvest'> & { harvest?: PublicHarvestNode | 'none' } {
  const { harvest } = entry;
  if (!harvest || harvest === 'none') return entry as Omit<T, 'harvest'> & { harvest?: 'none' };
  const { name, icon, verb, waitMinutes, minLevel } = harvest;
  return { ...entry, harvest: { name, icon, verb, waitMinutes, minLevel } };
}

/** The items a room's or tile type's node can give; empty without a node of its own. */
export function harvestLoot({ harvest }: { harvest?: HarvestOverride }): readonly DungeonReward[] {
  return harvest && harvest !== 'none' && Array.isArray(harvest.loot) ? harvest.loot : [];
}
