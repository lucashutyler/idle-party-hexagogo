import type { ItemStack } from './CraftingTypes.js';
import { idProblems, textProblems } from './CosmeticTypes.js';
import { isFields, isWhole, listProblems, unknownFields } from './FieldChecks.js';
import type { ItemDefinition } from './ItemTypes.js';

export interface HomeSpot {
  col: number;
  row: number;
}

/** Squares a piece of furniture covers, from the square it is placed on to the right and down. */
export interface Furnishing {
  width: number;
  height: number;
}

export const HOME_PLAN_KINDS = ['player', 'guild'] as const;
/** `player`: a home. `guild`: a floor for the guild hall. */
export type HomePlanKind = typeof HOME_PLAN_KINDS[number];

/** A floor furniture stands on. See docs/architecture/social.md → Homes. */
export interface HomePlanDefinition {
  id: string;
  name: string;
  description: string;
  kind: HomePlanKind;
  cols: number;
  rows: number;
  /** Gold, paid each time a player moves in, or from the guild bank each time a guild lays the floor. */
  price: number;
  /** The player's level, or the guild's. */
  requiredLevel?: number;
  /** Squares nothing fits on: a wall, a hearth. */
  blocked?: HomeSpot[];
}

/** A piece where it stands: `col` and `row` are its top left square. */
export interface PlacedPiece extends HomeSpot {
  itemId: string;
}

export const HOME_VISITORS = ['nobody', 'friends', 'known', 'everyone'] as const;
export type HomeVisitors = typeof HOME_VISITORS[number];
export const DEFAULT_HOME_VISITORS: HomeVisitors = 'friends';
export const HOME_VISITOR_LABELS: Readonly<Record<HomeVisitors, string>> = {
  nobody: 'Nobody',
  friends: 'Friends',
  known: 'Friends and guild',
  everyone: 'Everyone',
};

export interface FurnishedFloor {
  planId: string;
  placed: PlacedPiece[];
  /** Pieces that lost their place when the floor or the furniture changed. */
  stored: ItemStack[];
}

export interface HomeState extends FurnishedFloor {
  visitors: HomeVisitors;
}

export const MAX_HOME_PLANS = 50;
export const MAX_HOME_PLAN_NAME = 40;
export const MAX_HOME_PLAN_DESCRIPTION = 500;
export const HOME_COLS = { min: 3, max: 8 } as const;
export const HOME_ROWS = { min: 3, max: 6 } as const;
export const MAX_HOME_PRICE = 100_000_000;
export const MAX_ROOM_HOME_PLANS = 4;
export const MAX_FURNISHING_SIZE = 3;
export const MAX_HOME_PIECES = 48;

const PLAN_FIELDS: readonly (keyof HomePlanDefinition)[] = ['id', 'name', 'description', 'kind', 'cols', 'rows', 'price', 'requiredLevel', 'blocked'];
const NOT_FURNITURE_FIELDS = ['equipSlot', 'potion', 'elixir', 'teachesRecipeId', 'portal', 'rune', 'combatScroll', 'socketable', 'enchantment', 'consumable'] as const;

export const spotKey = ({ col, row }: HomeSpot): string => `${col},${row}`;

function blockedProblems(blocked: unknown, cols: number, rows: number): string[] {
  if (blocked === undefined) return [];
  const problems = listProblems(blocked, 'blocked', 0, cols * rows - 1, (spot, i) => [
    ...unknownFields(spot, ['col', 'row'], `blocked ${i}`),
    ...(isWhole(spot.col, 0, cols - 1) && isWhole(spot.row, 0, rows - 1) ? [] : [`blocked ${i} must be a square on the floor: col 0 to ${cols - 1}, row 0 to ${rows - 1}.`]),
  ]);
  if (problems.length > 0) return problems;
  const spots = (blocked as HomeSpot[]).map(spotKey);
  return new Set(spots).size < spots.length ? ['blocked names a square more than once.'] : [];
}

/** What is wrong with a home plan by itself, whatever it is handed. */
export function homePlanProblems(raw: unknown): string[] {
  if (!isFields(raw)) return ['must be an object.'];
  const { cols, rows } = raw;
  const hasSize = isWhole(cols, HOME_COLS.min, HOME_COLS.max) && isWhole(rows, HOME_ROWS.min, HOME_ROWS.max);
  return [
    ...unknownFields(raw, PLAN_FIELDS, 'the home plan'),
    ...idProblems(raw.id),
    ...textProblems(raw.name, 'name', MAX_HOME_PLAN_NAME),
    ...textProblems(raw.description, 'description', MAX_HOME_PLAN_DESCRIPTION),
    ...((HOME_PLAN_KINDS as readonly unknown[]).includes(raw.kind) ? [] : ["kind must be 'player' or 'guild'."]),
    ...(hasSize ? blockedProblems(raw.blocked, cols, rows) : [`cols must be a whole number from ${HOME_COLS.min} to ${HOME_COLS.max}, and rows one from ${HOME_ROWS.min} to ${HOME_ROWS.max}.`]),
    ...(isWhole(raw.price, 0, MAX_HOME_PRICE) ? [] : [`price must be a whole number of gold from 0 to ${MAX_HOME_PRICE}.`]),
    ...(raw.requiredLevel === undefined || isWhole(raw.requiredLevel, 1, 1000) ? [] : ['requiredLevel must be a whole number of 1 or more, or left out.']),
  ];
}

export function homePlanCountProblem(count: number): string | null {
  return count > MAX_HOME_PLANS ? `There can be at most ${MAX_HOME_PLANS} home plans; this would make ${count}.` : null;
}

/** What is wrong with an item's `furnishing`, from untrusted input. */
export function furnishingProblems(item: Partial<Record<keyof ItemDefinition, unknown>>): string[] {
  const { furnishing } = item;
  if (furnishing === undefined) return [];
  const isSize = (value: unknown) => isWhole(value, 1, MAX_FURNISHING_SIZE);
  if (!isFields(furnishing) || Object.keys(furnishing).length !== 2 || !isSize(furnishing.width) || !isSize(furnishing.height)) {
    return [`furnishing must be {width, height}, each a whole number from 1 to ${MAX_FURNISHING_SIZE}, or left out.`];
  }
  const others = NOT_FURNITURE_FIELDS.filter(field => item[field]);
  return others.length > 0 ? [`can't be furniture and have ${others.join(', ')} too.`] : [];
}

/** What is wrong with a room's `homePlanIds`, worded to follow the room's name. */
export function roomHomePlansProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_ROOM_HOME_PLANS || !raw.every(id => typeof id === 'string' && id !== '')) {
    return [`homePlanIds must be a list of 1 to ${MAX_ROOM_HOME_PLANS} home plan ids, or left out.`];
  }
  return new Set(raw).size < raw.length ? ['homePlanIds names a home plan more than once.'] : [];
}

type Floor = Pick<HomePlanDefinition, 'cols' | 'rows' | 'blocked'>;
export type SizedPiece = HomeSpot & Furnishing;

export function squaresOf({ col, row, width, height }: SizedPiece): HomeSpot[] {
  return Array.from({ length: width * height }, (_, i) => ({ col: col + i % width, row: row + Math.floor(i / width) }));
}

/** Whether a piece fits where it is, beside the others. */
export function fitsInHome({ cols, rows, blocked = [] }: Floor, others: readonly SizedPiece[], piece: SizedPiece): boolean {
  if (!isWhole(piece.col, 0, cols - piece.width) || !isWhole(piece.row, 0, rows - piece.height)) return false;
  const taken = new Set([...blocked, ...others.flatMap(squaresOf)].map(spotKey));
  return squaresOf(piece).every(spot => !taken.has(spotKey(spot)));
}

/** The first free square a piece fits on, left to right and top down. */
export function firstFreeSpot(plan: Floor, others: readonly SizedPiece[], size: Furnishing): HomeSpot | undefined {
  for (let row = 0; row < plan.rows; row++) {
    for (let col = 0; col < plan.cols; col++) if (fitsInHome(plan, others, { col, row, ...size })) return { col, row };
  }
  return undefined;
}

export function countPieces(stacks: readonly ItemStack[]): number {
  return stacks.reduce((sum, { quantity }) => sum + quantity, 0);
}

/** A player's own home as they see it. */
export interface OwnHome {
  /** Absent when it isn't in the game any more. Everything is in `stored` then. */
  plan?: HomePlanDefinition;
  placed: PlacedPiece[];
  stored: ItemStack[];
  visitors: HomeVisitors;
  /** Who is looking around. */
  inside: string[];
  /** The room it is in: the one the party stands in when that is one, else one the player has found. */
  roomId?: string;
  /** The party stands there. */
  here?: true;
  /** No room has the plan right now, so nobody can visit. */
  nowhere?: true;
}

export interface HomeHereRow {
  username: string;
  className?: string;
  level: number;
  planName: string;
}

export type FloorPlan = Pick<HomePlanDefinition, 'id' | 'name' | 'cols' | 'rows' | 'blocked'>;

export interface HomeView {
  owner: string;
  plan: FloorPlan;
  placed: PlacedPiece[];
  /** Who else is looking around. */
  inside: string[];
}

/** For a guild hall, the guild bank stands in for the bags. */
export type HomeEdit =
  /** From `stored` first, else from the bags. */
  | { op: 'place'; itemId: string; col: number; row: number }
  | { op: 'move'; col: number; row: number; toCol: number; toRow: number }
  /** Into the bags. */
  | { op: 'take'; col: number; row: number }
  /** From `stored` into the bags, as many as fit. */
  | { op: 'unstore'; itemId: string };

export interface ClientRequestHomesMessage {
  type: 'request_homes';
}

export interface ClientClaimHomeMessage {
  type: 'claim_home';
  planId: string;
  /** What the player was shown. */
  seenPrice: number;
}

export type ClientEditHomeMessage = { type: 'edit_home' } & HomeEdit;

export interface ClientSetHomeVisitorsMessage {
  type: 'set_home_visitors';
  visitors: HomeVisitors;
}

/** `owner` is the player themselves for their own home. */
export interface ClientVisitHomeMessage {
  type: 'visit_home';
  owner: string;
}

export interface ClientLeaveHomeMessage {
  type: 'leave_home';
}

export interface ClientInviteToHomeMessage {
  type: 'invite_to_home';
  username: string;
}

export type ClientHomeMessage =
  | ClientRequestHomesMessage | ClientClaimHomeMessage | ClientEditHomeMessage | ClientSetHomeVisitorsMessage
  | ClientVisitHomeMessage | ClientLeaveHomeMessage | ClientInviteToHomeMessage;

/** The homes window: what is in the player's room, and their own home. */
export interface ServerHomesMessage {
  type: 'homes';
  /** Homes to move into here. */
  plans: HomePlanDefinition[];
  /** Homes of friends and guildmates here that would let the player in. */
  homes: HomeHereRow[];
  mine?: OwnHome;
  itemDefinitions: Record<string, ItemDefinition>;
}

/** Sent to everyone inside when something there changes. */
export interface ServerHomeViewMessage {
  type: 'home_view';
  /** Null when the visit is over. */
  view: HomeView | null;
  itemDefinitions?: Record<string, ItemDefinition>;
}

export interface ServerHomeInvitedMessage {
  type: 'home_invited';
  username: string;
}
