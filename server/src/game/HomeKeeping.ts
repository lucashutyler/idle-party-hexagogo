import { DEFAULT_HOME_VISITORS, HOME_VISITORS, countPieces, fitsInHome } from '@idle-party-rpg/shared';
import type { HomePlanDefinition, HomeState, ItemDefinition, ItemStack, PlacedPiece, SizedPiece } from '@idle-party-rpg/shared';
import { isFurniture } from './HomeContent.js';

export type ItemLookup = (itemId: string) => ItemDefinition | undefined;

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** A saved home. A piece whose place can't be read is stored; only one whose item can't be read is left out, with a log line. */
export function readHome(raw: unknown, username: string): HomeState | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    console.error(`[Homes] The saved home of "${username}" can't be read:`, JSON.stringify(raw));
    return undefined;
  }
  const { planId, placed, stored, visitors } = raw as Record<string, unknown>;
  const lost: unknown[] = [];
  const home: HomeState = {
    planId: isId(planId) ? planId : '',
    placed: [],
    stored: [],
    visitors: HOME_VISITORS.find(known => known === visitors) ?? DEFAULT_HOME_VISITORS,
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
  if (lost.length > 0) console.error(`[Homes] Left out of the home of "${username}", unreadable:`, JSON.stringify(lost));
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
export function settleHome(home: HomeState, plan: HomePlanDefinition | undefined, itemOf: ItemLookup): boolean {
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

/** Every piece in the home, placed or not. */
export function piecesIn(home: HomeState): number {
  return home.placed.length + countPieces(home.stored);
}
