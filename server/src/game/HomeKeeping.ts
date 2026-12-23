import { DEFAULT_HOME_VISITORS, HOME_VISITORS, MAX_HOME_PIECES, countPieces, fitsInHome } from '@idle-party-rpg/shared';
import type { FurnishedFloor, HomeEdit, HomePlanDefinition, HomeState, ItemDefinition, ItemStack, PlacedPiece, SizedPiece } from '@idle-party-rpg/shared';
import { isFurniture } from './HomeContent.js';

export type ItemLookup = (itemId: string) => ItemDefinition | undefined;

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '';

export function readHome(raw: unknown, username: string): HomeState | undefined {
  const floor = readFloor(raw, `home of "${username}"`);
  if (!floor) return undefined;
  const { visitors } = raw as Record<string, unknown>;
  return { ...floor, visitors: HOME_VISITORS.find(known => known === visitors) ?? DEFAULT_HOME_VISITORS };
}

/** A saved floor. A piece whose place can't be read is stored; only one whose item can't be read is left out, with a log line. */
export function readFloor(raw: unknown, what: string): FurnishedFloor | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    console.error(`[Homes] The saved ${what} can't be read:`, JSON.stringify(raw));
    return undefined;
  }
  const { planId, placed, stored } = raw as Record<string, unknown>;
  const lost: unknown[] = [];
  const home: FurnishedFloor = {
    planId: isId(planId) ? planId : '',
    placed: [],
    stored: [],
  };
  const list = (value: unknown): unknown[] => {
    if (Array.isArray(value)) return value;
    if (value !== undefined) lost.push(value);
    return [];
  };
  for (const stack of list(stored)) {
    const { itemId, quantity } = (stack ?? {}) as Partial<ItemStack>;
    if (isId(itemId) && isCount(quantity)) store(home.stored, itemId, quantity);
    else lost.push(stack);
  }
  for (const piece of list(placed)) {
    const { itemId, col, row } = (piece ?? {}) as Partial<PlacedPiece>;
    if (!isId(itemId)) lost.push(piece);
    else if (Number.isSafeInteger(col) && Number.isSafeInteger(row)) home.placed.push({ itemId, col: col!, row: row! });
    else store(home.stored, itemId, 1);
  }
  if (lost.length > 0) console.error(`[Homes] Left out of the ${what}, unreadable:`, JSON.stringify(lost));
  return home;
}

export function store(stacks: ItemStack[], itemId: string, quantity: number): void {
  const stack = stacks.find(s => s.itemId === itemId);
  if (stack) stack.quantity += quantity;
  else stacks.push({ itemId, quantity });
}

export function unstore(stacks: ItemStack[], itemId: string, quantity: number): void {
  const index = stacks.findIndex(s => s.itemId === itemId);
  if (index < 0) return;
  stacks[index].quantity -= quantity;
  if (stacks[index].quantity <= 0) stacks.splice(index, 1);
}

/** The placed pieces with their sizes. One that is no furniture any more is left out. */
export function sized(placed: readonly PlacedPiece[], itemOf: ItemLookup): SizedPiece[] {
  return placed.flatMap(({ itemId, col, row }) => {
    const item = itemOf(itemId);
    return item && isFurniture(item) ? [{ col, row, ...item.furnishing! }] : [];
  });
}

/** Stores every piece that has no place on `plan` any more, in the order they stand. Returns whether any moved. */
export function settleHome(home: FurnishedFloor, plan: HomePlanDefinition | undefined, itemOf: ItemLookup): boolean {
  const kept: PlacedPiece[] = [];
  const standing: SizedPiece[] = [];
  for (const piece of home.placed) {
    const [size] = sized([piece], itemOf);
    if (plan && size && fitsInHome(plan, standing, size)) {
      kept.push(piece);
      standing.push(size);
    } else {
      store(home.stored, piece.itemId, 1);
    }
  }
  const moved = kept.length < home.placed.length;
  home.placed = kept;
  return moved;
}

/** Where furniture comes from and goes back to: a player's bags, or the guild bank. */
export interface PieceSource {
  /** What the floor is called in a refusal: home, guild hall. */
  place: string;
  /** Takes one out. Returns why it can't, or null. */
  takeOne(itemId: string): string | null;
  /** Puts back as many as fit, up to `most`, and returns how many did. */
  putBack(itemId: string, most: number): number;
  /** Why none fit. */
  noRoomFor(itemId: string): string;
  storedTooFull: string;
}

const NOTHING_THERE = 'Nothing stands there any more.';
const NO_ROOM_THERE = "It doesn't fit there.";

/** Every piece stays in exactly one of `placed`, `stored` and the source. Returns why the edit was refused, or null. */
export function editFloor(floor: FurnishedFloor, plan: HomePlanDefinition | undefined, edit: HomeEdit, itemOf: ItemLookup, source: PieceSource): string | null {
  if (edit.op === 'unstore') {
    const stack = floor.stored.find(({ itemId }) => itemId === edit.itemId);
    if (!stack) return "That isn't stored any more.";
    const moved = source.putBack(edit.itemId, stack.quantity);
    if (moved === 0) return source.noRoomFor(edit.itemId);
    unstore(floor.stored, edit.itemId, moved);
    return null;
  }
  if (!plan) return `This ${source.place} isn't there any more.`;
  if (edit.op === 'place') {
    const item = itemOf(edit.itemId);
    if (!item || !isFurniture(item)) return "That isn't furniture.";
    if (floor.placed.length >= MAX_HOME_PIECES) return `A ${source.place} holds at most ${MAX_HOME_PIECES} pieces.`;
    if (!fitsInHome(plan, sized(floor.placed, itemOf), { col: edit.col, row: edit.row, ...item.furnishing! })) return NO_ROOM_THERE;
    if (floor.stored.some(({ itemId }) => itemId === edit.itemId)) {
      unstore(floor.stored, edit.itemId, 1);
    } else {
      if (countPieces(floor.stored) > MAX_HOME_PIECES) return source.storedTooFull;
      const refusal = source.takeOne(edit.itemId);
      if (refusal) return refusal;
    }
    floor.placed.push({ itemId: edit.itemId, col: edit.col, row: edit.row });
    return null;
  }
  const index = floor.placed.findIndex(({ col, row }) => col === edit.col && row === edit.row);
  const piece = floor.placed[index];
  const item = piece && itemOf(piece.itemId);
  if (!item) return NOTHING_THERE;
  const others = floor.placed.filter(other => other !== piece);
  if (edit.op === 'move') {
    if (!fitsInHome(plan, sized(others, itemOf), { col: edit.toCol, row: edit.toRow, ...item.furnishing! })) return NO_ROOM_THERE;
    floor.placed[index] = { ...piece, col: edit.toCol, row: edit.toRow };
    return null;
  }
  if (source.putBack(piece.itemId, 1) === 0) return source.noRoomFor(piece.itemId);
  floor.placed = others;
  return null;
}

/** Every piece on the floor or stored with it. */
export function piecesIn(home: FurnishedFloor): number {
  return home.placed.length + countPieces(home.stored);
}
