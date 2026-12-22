import { MAX_STACK } from '../systems/ItemTypes.js';
import type { WorldData, WorldTileDefinition } from './MapSchema.js';

export const ROOM_REWARD_TARGETS = ['bank', 'defenders'] as const;
export type RoomRewardTarget = (typeof ROOM_REWARD_TARGETS)[number];

export interface RoomRewardItem {
  itemId: string;
  quantity: number;
  /** Rolled once a day for the whole amount. Absent is always. */
  chance?: number;
}

/** Makes a room one guilds fight over, and says what its owner gets each day. */
export interface DefendableRoom {
  gold?: number;
  items?: RoomRewardItem[];
  to: RoomRewardTarget;
}

/** Of a whole world: every one is looked at for every guild when the daily battles start. */
export const MAX_GUILD_ROOMS = 200;
export const MAX_ROOM_REWARD_GOLD = 1_000_000;
export const MAX_ROOM_REWARD_ITEMS = 5;
/** One defender can get it all, in mails of at most MAX_STACK each. */
export const MAX_ROOM_REWARD_QUANTITY = 5 * MAX_STACK;

function isWholeUpTo(value: unknown, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
}

/** What is wrong with a room's `defendable`, worded to follow the room's name. Unknown items are not checked here. */
export function defendableProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['defendable must be an object.'];
  const { gold, items, to } = raw as Record<string, unknown>;
  const problems: string[] = [];
  if (!ROOM_REWARD_TARGETS.includes(to as RoomRewardTarget)) problems.push(`defendable.to must be one of ${ROOM_REWARD_TARGETS.join(', ')}.`);
  if (gold !== undefined && !isWholeUpTo(gold, MAX_ROOM_REWARD_GOLD)) {
    problems.push(`defendable.gold must be a whole number from 1 to ${MAX_ROOM_REWARD_GOLD}; leave it out for none.`);
  }
  if (items !== undefined && !Array.isArray(items)) return [...problems, 'defendable.items must be a list.'];
  const list = (items ?? []) as unknown[];
  if (list.length > MAX_ROOM_REWARD_ITEMS) problems.push(`defendable.items can hold at most ${MAX_ROOM_REWARD_ITEMS} entries.`);
  list.forEach((entry, index) => {
    const { itemId, quantity, chance } = (entry ?? {}) as Record<string, unknown>;
    const at = `defendable.items[${index}]`;
    if (typeof itemId !== 'string' || !itemId) problems.push(`${at} needs an itemId.`);
    if (!isWholeUpTo(quantity, MAX_ROOM_REWARD_QUANTITY)) problems.push(`${at} quantity must be a whole number from 1 to ${MAX_ROOM_REWARD_QUANTITY}.`);
    if (chance !== undefined && !(typeof chance === 'number' && chance > 0 && chance <= 1)) problems.push(`${at} chance must be above 0 and at most 1.`);
  });
  if (gold === undefined && list.length === 0) problems.push('defendable needs a reward: gold, items or both.');
  return problems;
}

/** A room whose guild reward has this item. */
export function roomRewarding(world: Pick<WorldData, 'tiles'>, itemId: string): WorldTileDefinition | undefined {
  return world.tiles.find(tile => tile.defendable?.items?.some(entry => entry.itemId === itemId));
}

/** The known fields only, for a value `defendableProblems` accepts. */
export function cleanDefendable({ gold, items, to }: DefendableRoom): DefendableRoom {
  return {
    ...(gold !== undefined ? { gold } : {}),
    ...(items?.length ? {
      items: items.map(({ itemId, quantity, chance }) => ({ itemId, quantity, ...(chance !== undefined ? { chance } : {}) })),
    } : {}),
    to,
  };
}
