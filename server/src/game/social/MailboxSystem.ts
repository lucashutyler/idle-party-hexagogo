import { randomUUID } from 'crypto';
import type { MailboxContents, MailboxEntry } from '@idle-party-rpg/shared';

/** `boxes`, plus any entry of `earlier` it no longer holds, except the ids in `sentBack`: those live on under a new id, or were dropped for good. */
export function mailboxesWithEntriesFrom(
  earlier: ReadonlyMap<string, MailboxEntry[]>,
  boxes: ReadonlyMap<string, MailboxEntry[]>,
  sentBack: ReadonlySet<string> = new Set(),
): Map<string, MailboxEntry[]> {
  const union = new Map(boxes);
  for (const [username, entries] of earlier) {
    const current = union.get(username) ?? [];
    const known = new Set(current.map(entry => entry.id));
    const missing = entries.filter(entry => !known.has(entry.id) && !sentBack.has(entry.id));
    if (missing.length > 0) union.set(username, [...current, ...missing]);
  }
  return union;
}

/** The boxes with a renamed player's under their new name, and named so as the sender of what they gave. */
export function mailboxesAfterRename(boxes: ReadonlyMap<string, MailboxEntry[]>, oldUsername: string, newUsername: string): Map<string, MailboxEntry[]> {
  const moved = new Map<string, MailboxEntry[]>();
  for (const [username, entries] of boxes) {
    const owner = username === oldUsername ? newUsername : username;
    const named = entries.map(entry => (isFromPlayer(entry, oldUsername) ? { ...entry, fromUsername: newUsername } : entry));
    moved.set(owner, [...(moved.get(owner) ?? []), ...named]);
  }
  return moved;
}

/**
 * MailboxSystem manages per-player gift mailboxes.
 *
 * Each entry is an item stack, gold, or both from a sender. Entries are NOT
 * grouped or merged — multiple gifts of the same item produce multiple entries.
 * This intentionally allows a player to "hold" more than MAX_STACK of an item
 * by leaving copies in their mailbox; accepting a gift still has to fit in the
 * 99-stack inventory cap.
 *
 * Pure stateful logic. PlayerManager wires inventory mutations + persistence.
 */
export class MailboxSystem {
  private boxes = new Map<string, MailboxEntry[]>();
  private removed = new Map<string, MailboxEntry[]>();
  private sentBack = new Set<string>();

  /** Restore every mailbox at startup. */
  restore(boxes: ReadonlyMap<string, MailboxEntry[]>): void {
    this.boxes = new Map(Array.from(boxes, ([username, entries]) => [username, [...entries]]));
  }

  /** Every mailbox with its entries, for saving. */
  snapshot(): Map<string, MailboxEntry[]> {
    return new Map(Array.from(this.boxes, ([username, entries]) => [username, [...entries]]));
  }

  /** Takes in entries from an old save file, skipping any it already holds. True if any were new. */
  mergeEntries(username: string, entries: MailboxEntry[]): boolean {
    const known = new Set(this.getMailbox(username).map(entry => entry.id));
    const added = entries.filter(entry => !known.has(entry.id));
    if (added.length === 0) return false;
    this.boxes.set(username, [...this.getMailbox(username), ...added]);
    return true;
  }

  /** Moves a player's mailbox to their new name, and has the gifts they sent go back there. */
  rename(oldUsername: string, newUsername: string): void {
    this.boxes = mailboxesAfterRename(this.boxes, oldUsername, newUsername);
    this.removed = mailboxesAfterRename(this.removed, oldUsername, newUsername);
  }

  getMailbox(username: string): MailboxEntry[] {
    return this.boxes.get(username) ?? [];
  }

  hasEntries(username: string): boolean {
    return (this.boxes.get(username)?.length ?? 0) > 0;
  }

  /** Append a gift entry to a player's mailbox. */
  addEntry(
    toUsername: string,
    fromUsername: string,
    itemId: string,
    quantity: number,
    options?: { returned?: boolean; commission?: boolean; market?: MailboxEntry['market'] },
  ): MailboxEntry {
    return this.addContents(toUsername, fromUsername, { itemId, quantity }, options);
  }

  /** Append an entry holding an item, gold or both. One whose `id` is already in the box is left as it is. */
  addContents(
    toUsername: string,
    fromUsername: string,
    contents: MailboxContents,
    options?: { returned?: boolean; commission?: boolean; expiresAt?: number; war?: boolean; market?: MailboxEntry['market']; goldReason?: MailboxEntry['goldReason'] },
    id = `gift_${randomUUID()}`,
  ): MailboxEntry {
    const known = this.findEntry(toUsername, id);
    if (known) return known;
    const entry: MailboxEntry = {
      id,
      fromUsername,
      ...contents,
      sentAt: Date.now(),
      ...(options?.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
      ...(options?.returned ? { returned: true } : {}),
      ...(options?.commission ? { commission: true } : {}),
      ...(options?.war ? { war: true as const } : {}),
      ...(options?.market ? { market: options.market } : {}),
      ...(options?.goldReason ? { goldReason: options.goldReason } : {}),
    };
    let list = this.boxes.get(toUsername);
    if (!list) {
      list = [];
      this.boxes.set(toUsername, list);
    }
    list.push(entry);
    return entry;
  }

  /** Look up a single entry by ID, returning the owner and entry. */
  findEntry(toUsername: string, entryId: string): MailboxEntry | null {
    const list = this.boxes.get(toUsername);
    if (!list) return null;
    return list.find(e => e.id === entryId) ?? null;
  }

  /** Remove an entry. Returns the removed entry, or null if not found. */
  removeEntry(toUsername: string, entryId: string): MailboxEntry | null {
    const entry = this.takeOut(toUsername, entryId);
    if (entry) this.removed.set(toUsername, [...(this.removed.get(toUsername) ?? []), entry]);
    return entry;
  }

  /** Moves a gift to `returnTo` as a new, returned entry. The two never exist together, on disk either. */
  sendBack(fromBox: string, entryId: string, returnTo: string): MailboxEntry | null {
    const entry = this.takeOut(fromBox, entryId);
    if (!entry) return null;
    this.sentBack.add(entry.id);
    const { itemId, quantity, gold } = entry;
    return this.addContents(returnTo, fromBox, { ...(itemId ? { itemId, quantity } : {}), ...(gold ? { gold } : {}) }, { returned: true });
  }

  /** Drops everything but gifts from staff for good: the next save doesn't keep these for the players' files to catch up. */
  dropPlayerGifts(): void {
    for (const [username, entries] of [...this.boxes, ...this.removed]) {
      for (const entry of entries) if (entry.staffGiftId === undefined) this.sentBack.add(entry.id);
      const left = this.getMailbox(username).filter(entry => entry.staffGiftId !== undefined);
      if (left.length > 0) this.boxes.set(username, left);
      else this.boxes.delete(username);
    }
  }

  /** Empties one mailbox for good, as {@link dropPlayerGifts} does, gifts from staff included. */
  discard(username: string): void {
    for (const entry of [...this.getMailbox(username), ...this.removed.get(username) ?? []]) this.sentBack.add(entry.id);
    this.boxes.delete(username);
  }

  /** Players' gifts whose time is up at `now`. One from before gifts expired gets `ttlMs` from now. */
  expired(now: number, ttlMs: number): { username: string; entry: MailboxEntry }[] {
    const due: { username: string; entry: MailboxEntry }[] = [];
    for (const [username, entries] of this.boxes) {
      entries.forEach((entry, i) => {
        if (entry.returned || entry.commission || entry.war || entry.staffGiftId !== undefined) return;
        if (typeof entry.expiresAt !== 'number') entries[i] = { ...entry, expiresAt: now + ttlMs };
        else if (entry.expiresAt <= now) due.push({ username, entry });
      });
    }
    return due;
  }

  /** Ids sent back or dropped for good whose old entry may still be in the saved file. */
  sentBackIds(): Set<string> {
    return new Set(this.sentBack);
  }

  /** Call once a file without these entries is written. */
  forgetSentBack(ids: Iterable<string>): void {
    for (const id of ids) this.sentBack.delete(id);
  }

  /** Drops entries whose contents the player's own save already holds. */
  dropClaimed(username: string, entryIds: readonly string[]): void {
    const list = this.boxes.get(username);
    if (!list || entryIds.length === 0) return;
    const left = list.filter(entry => !entryIds.includes(entry.id));
    if (left.length > 0) this.boxes.set(username, left);
    else this.boxes.delete(username);
  }

  holdsStaffGift(staffGiftId: string): boolean {
    for (const entries of this.boxes.values()) {
      if (entries.some(entry => entry.staffGiftId === staffGiftId)) return true;
    }
    return false;
  }

  holdsEntry(entryId: string): boolean {
    for (const entries of this.boxes.values()) {
      if (entries.some(entry => entry.id === entryId)) return true;
    }
    return false;
  }

  /** Entries removed since the last call. A save keeps these until the players' files have caught up. */
  takeRemoved(): Map<string, MailboxEntry[]> {
    const removed = this.removed;
    this.removed = new Map();
    return removed;
  }

  /** Undoes `takeRemoved` for a save that failed. */
  putBackRemoved(earlier: ReadonlyMap<string, MailboxEntry[]>): void {
    this.removed = mailboxesWithEntriesFrom(earlier, this.removed);
  }

  /** All current usernames with mailbox entries. */
  getAllUsernames(): string[] {
    return Array.from(this.boxes.keys());
  }

  private takeOut(username: string, entryId: string): MailboxEntry | null {
    const list = this.boxes.get(username);
    const idx = list?.findIndex(e => e.id === entryId) ?? -1;
    if (!list || idx < 0) return null;
    const [entry] = list.splice(idx, 1);
    if (list.length === 0) this.boxes.delete(username);
    return entry;
  }
}

function isFromPlayer(entry: MailboxEntry, username: string): boolean {
  return entry.fromUsername === username && entry.staffGiftId === undefined && !entry.war && !entry.market;
}
