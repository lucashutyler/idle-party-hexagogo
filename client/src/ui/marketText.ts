import type { ClientMarketListing, ServerStateMessage } from '@idle-party-rpg/shared';
import { MAX_STACK } from '@idle-party-rpg/shared';

export function priceEach({ price, quantity }: Pick<ClientMarketListing, 'price' | 'quantity'>): string {
  const each = price / quantity;
  return Number.isInteger(each) ? each.toLocaleString('en-US') : each.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: each < 10 ? 2 : 1 });
}

export function timeLeftText(ms: number): string {
  if (ms <= 0) return 'ended';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes}m left`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h left` : `${Math.floor(hours / 24)}d left`;
}

/** What keeps the player from buying a lot, or null. */
export function buyProblem(listing: Pick<ClientMarketListing, 'itemId' | 'quantity' | 'price'>, state: ServerStateMessage | null): string | null {
  const char = state?.character;
  if (!char) return 'Pick a class first.';
  const missing = listing.price - char.gold;
  if (missing > 0) return `You need ${missing.toLocaleString('en-US')} more gold.`;
  const held = char.inventory[listing.itemId] ?? 0;
  if (held + listing.quantity > MAX_STACK) return `Your bags have no room for that. You have ${held} and can carry ${MAX_STACK} of one item.`;
  return null;
}
