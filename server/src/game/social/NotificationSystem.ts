import { getNotificationEventDefinition } from '@idle-party-rpg/shared';
import type { NotificationEntry } from '@idle-party-rpg/shared';
import { renameMapKey } from '../UsernameKeyed.js';

/** Where an entry's payload names a player: a click or a later change looks them up by it. */
const PLAYER_PAYLOAD_KEYS = ['fromUsername', 'inviterUsername', 'requesterUsername', 'applicant', 'leftUsername', 'joinedUsername', 'username'];

/** The entry's title and body stay as they were sent. */
function renameInPayload(entry: NotificationEntry, oldUsername: string, newUsername: string): void {
  const { payload } = entry;
  const named = PLAYER_PAYLOAD_KEYS.filter(key => payload?.[key] === oldUsername);
  if (named.length > 0) entry.payload = { ...payload, ...Object.fromEntries(named.map(key => [key, newUsername])) };
}

/** Inbox entries are capped per-player; oldest entries are evicted first. */
const MAX_NOTIFICATIONS = 50;

/**
 * NotificationSystem manages per-player notification inboxes.
 *
 * Pure stateful logic. PlayerManager wires delivery + persistence, the same
 * way it wires MailboxSystem.
 */
export class NotificationSystem {
  private inboxes = new Map<string, NotificationEntry[]>();
  /** Hears which entries a player read or removed. An entry pushed out by newer ones is neither. */
  onSettled?: (username: string, ids: ReadonlySet<string>) => void;

  /** Restore inbox contents at startup. */
  setInbox(username: string, entries: NotificationEntry[]): void {
    if (entries.length === 0) {
      this.inboxes.delete(username);
      return;
    }
    this.inboxes.set(username, trimInbox(entries));
  }

  getInbox(username: string): NotificationEntry[] {
    return this.inboxes.get(username) ?? [];
  }

  unreadCount(username: string): number {
    return this.getInbox(username).filter(n => n.readAt === null).length;
  }

  /** Append a notification entry, evicting the oldest if over the cap. An unread required one goes last. */
  addEntry(username: string, entry: NotificationEntry): NotificationEntry {
    this.inboxes.set(username, trimInbox([...this.getInbox(username), entry]));
    return entry;
  }

  markRead(username: string, id: string): boolean {
    const entry = this.inboxes.get(username)?.find(n => n.id === id);
    if (!entry || entry.readAt !== null) return false;
    entry.readAt = Date.now();
    this.onSettled?.(username, new Set([id]));
    return true;
  }

  markAllRead(username: string): void {
    const list = this.inboxes.get(username);
    if (!list) return;
    const now = Date.now();
    for (const entry of list) {
      if (entry.readAt === null) entry.readAt = now;
    }
    this.onSettled?.(username, new Set(list.map(entry => entry.id)));
  }

  /** Replaces the quote in every entry about a chat line that was taken down. False when there was none. */
  replaceQuotedMessage(username: string, messageId: string, body: string): boolean {
    const quoting = this.getInbox(username).filter(n => n.payload?.messageId === messageId);
    for (const entry of quoting) entry.body = body;
    return quoting.length > 0;
  }

  /** Remove a single entry. Returns true if it existed and was removed. */
  removeEntry(username: string, id: string): boolean {
    const list = this.inboxes.get(username);
    if (!list) return false;
    const idx = list.findIndex(n => n.id === id);
    if (idx < 0) return false;
    list.splice(idx, 1);
    if (list.length === 0) this.inboxes.delete(username);
    this.onSettled?.(username, new Set([id]));
    return true;
  }

  /** Moves a renamed player's entries, so whoever takes the old name next doesn't get them, and the player in everyone else's. */
  rename(oldUsername: string, newUsername: string): void {
    renameMapKey(this.inboxes, oldUsername, newUsername);
    for (const entry of [...this.inboxes.values()].flat()) renameInPayload(entry, oldUsername, newUsername);
  }

  /** Remove every entry for a user (bulk clear). */
  clearAll(username: string): void {
    const ids = new Set(this.getInbox(username).map(entry => entry.id));
    this.inboxes.delete(username);
    this.onSettled?.(username, ids);
  }

  /** All current usernames with inbox entries. */
  getAllUsernames(): string[] {
    return Array.from(this.inboxes.keys());
  }
}

function trimInbox(entries: readonly NotificationEntry[]): NotificationEntry[] {
  const kept = [...entries];
  while (kept.length > MAX_NOTIFICATIONS) {
    const oldest = kept.findIndex(n => n.readAt !== null || !getNotificationEventDefinition(n.eventKey)?.required);
    kept.splice(Math.max(oldest, 0), 1);
  }
  return kept;
}
