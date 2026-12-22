import { MAX_GIFT_MESSAGE, MAX_STACK, MAX_STAFF_GIFT_GOLD, cleanStaffText, isWholeItemCount } from '@idle-party-rpg/shared';
import type { MailboxContents } from '@idle-party-rpg/shared';
import type { ContentStore } from '../game/ContentStore.js';
import { isJsonObject } from '../game/JsonFiles.js';
import { StaffRefusal } from './StaffPreviews.js';

const CONTENT_KEYS = ['itemId', 'quantity', 'gold', 'message'];

/** Checks what staff want to give against the live game. */
export function parseStaffContents(raw: unknown, content: ContentStore): MailboxContents {
  if (!isJsonObject(raw)) throw new StaffRefusal('Choose an item or some gold.');
  const unknown = Object.keys(raw).find(key => !CONTENT_KEYS.includes(key));
  if (unknown !== undefined) throw new StaffRefusal(`Unknown gift field: ${unknown}`);
  const { itemId, quantity, gold, message } = raw;
  const contents: MailboxContents = {};
  if (itemId !== undefined) {
    const item = typeof itemId === 'string' ? content.getItem(itemId) : undefined;
    if (typeof itemId !== 'string' || !item) throw new StaffRefusal('That item is not in the live game.');
    if (item.rune && !item.variant?.destinationTileId) throw new StaffRefusal('A teleport rune only leads somewhere once a player has crafted it, so it can\'t be given out.');
    if (!isWholeItemCount(quantity) || quantity > MAX_STACK) throw new StaffRefusal(`The quantity must be a whole number from 1 to ${MAX_STACK}.`);
    contents.itemId = itemId;
    contents.quantity = quantity;
  } else if (quantity !== undefined) {
    throw new StaffRefusal('Choose the item that quantity is for.');
  }
  if (gold !== undefined) {
    if (!isWholeItemCount(gold) || gold > MAX_STAFF_GIFT_GOLD) {
      throw new StaffRefusal(`Gold must be a whole number from 1 to ${MAX_STAFF_GIFT_GOLD.toLocaleString('en-US')}.`);
    }
    contents.gold = gold;
  }
  if (!contents.itemId && !contents.gold) throw new StaffRefusal('Choose an item or some gold.');
  if (message !== undefined) {
    if (typeof message !== 'string') throw new StaffRefusal('The message must be text.');
    const text = cleanStaffText(message);
    if (text.length > MAX_GIFT_MESSAGE) throw new StaffRefusal(`The message can be at most ${MAX_GIFT_MESSAGE} characters.`);
    if (text) contents.message = text;
  }
  return contents;
}
