import { DEFAULT_PRIVACY, sanitizePrivacy } from '@idle-party-rpg/shared';
import type { ChatMessage, MessageRequest, PrivacySettings } from '@idle-party-rpg/shared';
import { renamed } from '../UsernameKeyed.js';

export const MAX_MESSAGE_REQUESTS = 20;
/** Lines kept from one stranger before the player answers; the first ones, so flooding gains nothing. */
export const MAX_REQUEST_LINES = 5;
export const MESSAGE_REQUEST_TTL_MS = 30 * 24 * 60 * 60_000;
export const MAX_ACCEPTED_CONTACTS = 500;
export const MAX_DECLINED_CONTACTS = 200;
export const MAX_RECENT_PARTY_MEMBERS = 20;

/** Every part optional, so a save from before any of it loads. */
export interface SavedContacts {
  privacy?: PrivacySettings;
  accepted?: string[];
  declined?: string[];
  requests?: MessageRequest[];
  recentParty?: string[];
}

function names(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((name): name is string => typeof name === 'string'))] : [];
}

function savedRequests(raw: unknown): MessageRequest[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry: Partial<MessageRequest> | null): MessageRequest[] => {
    if (typeof entry?.username !== 'string' || !Array.isArray(entry.messages)) return [];
    const messages = entry.messages.filter(m => typeof m?.id === 'string' && typeof m.text === 'string' && Number.isFinite(m.timestamp)).slice(0, MAX_REQUEST_LINES);
    return messages.length > 0 ? [{ username: entry.username, messages }] : [];
  }).slice(-MAX_MESSAGE_REQUESTS);
}

/** Copies rather than mutates: every recipient's history holds the same message object. */
export function withRenamedUser(message: ChatMessage, oldUsername: string, newUsername: string): ChatMessage {
  const isSender = message.senderUsername === oldUsername;
  const isDmPartner = message.channelType === 'dm' && message.channelId === oldUsername;
  const reactions = message.reactions?.some(r => r.by.includes(oldUsername))
    ? message.reactions.map(r => ({ ...r, by: r.by.map(name => renamed(name, oldUsername, newUsername)) }))
    : message.reactions;
  if (!isSender && !isDmPartner && reactions === message.reactions) return message;
  return {
    ...message,
    ...(reactions ? { reactions } : {}),
    senderUsername: isSender ? newUsername : message.senderUsername,
    channelId: isDmPartner ? newUsername : message.channelId,
  };
}

/** The other side of each direct message in a chat history, oldest first. */
function messagePartners(username: string, history: readonly ChatMessage[]): string[] {
  return names(history.filter(m => m.channelType === 'dm').flatMap(m => [m.senderUsername, m.channelId])).filter(name => name !== username);
}

/** Moves `name` to the end, dropping the oldest past `cap`. */
function withNewest(list: readonly string[], name: string, cap: number): string[] {
  return [...list.filter(other => other !== name), name].slice(-cap);
}

/**
 * One player's privacy settings and what they remember about others: who may write to them, message requests waiting for an
 * answer, and who they partied with. See docs/architecture/social.md → Who can reach a player.
 */
export class ContactBook {
  private privacy: PrivacySettings = { ...DEFAULT_PRIVACY };
  private accepted: string[] = [];
  private declined: string[] = [];
  private requests: MessageRequest[] = [];
  /** Latest last. */
  private recentParty: string[] = [];

  /** A save from before message requests keeps every conversation it holds. */
  static fromSave(raw: unknown, username: string, history: readonly ChatMessage[]): ContactBook {
    const saved = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof SavedContacts, unknown>>;
    const book = new ContactBook();
    book.privacy = sanitizePrivacy(saved.privacy);
    book.accepted = (Array.isArray(saved.accepted) ? names(saved.accepted) : messagePartners(username, history)).slice(-MAX_ACCEPTED_CONTACTS);
    book.declined = names(saved.declined).slice(-MAX_DECLINED_CONTACTS);
    book.requests = savedRequests(saved.requests);
    book.recentParty = names(saved.recentParty).slice(-MAX_RECENT_PARTY_MEMBERS);
    return book;
  }

  toSave(): SavedContacts {
    return {
      privacy: { ...this.privacy },
      accepted: [...this.accepted],
      ...(this.declined.length > 0 ? { declined: [...this.declined] } : {}),
      ...(this.requests.length > 0 ? { requests: this.requests.map(r => ({ ...r, messages: [...r.messages] })) } : {}),
      ...(this.recentParty.length > 0 ? { recentParty: [...this.recentParty] } : {}),
    };
  }

  getPrivacy(): PrivacySettings { return { ...this.privacy }; }
  /** Settings left out keep their value. */
  setPrivacy(changes: unknown): void { this.privacy = sanitizePrivacy(changes, this.privacy); }

  isAccepted(name: string): boolean { return this.accepted.includes(name); }
  isDeclined(name: string): boolean { return this.declined.includes(name); }

  accept(name: string): void {
    this.declined = this.declined.filter(other => other !== name);
    this.accepted = withNewest(this.accepted, name, MAX_ACCEPTED_CONTACTS);
  }

  decline(name: string): void {
    this.accepted = this.accepted.filter(other => other !== name);
    this.declined = withNewest(this.declined, name, MAX_DECLINED_CONTACTS);
    this.takeRequest(name);
  }

  /** Open requests, oldest first. */
  getRequests(now = Date.now()): MessageRequest[] {
    this.requests = this.requests.filter(r => now - r.messages[r.messages.length - 1].timestamp < MESSAGE_REQUEST_TTL_MS);
    return this.requests;
  }

  /** Keeps a stranger's line for the player to answer; null when it adds nothing they would see. */
  holdRequest(message: ChatMessage): MessageRequest | null {
    const username = message.senderUsername;
    const open = this.getRequests(message.timestamp).find(r => r.username === username);
    if (open && open.messages.length >= MAX_REQUEST_LINES) return null;
    const request: MessageRequest = { username, messages: [...(open?.messages ?? []), message] };
    this.requests = [...this.requests.filter(r => r.username !== username), request].slice(-MAX_MESSAGE_REQUESTS);
    return request;
  }

  /** Closes a request and returns its lines. */
  takeRequest(name: string): ChatMessage[] {
    const messages = this.requests.find(r => r.username === name)?.messages ?? [];
    this.requests = this.requests.filter(r => r.username !== name);
    return messages;
  }

  /** Latest first. */
  getRecentParty(): string[] { return [...this.recentParty].reverse(); }

  notePartied(name: string): void {
    this.recentParty = withNewest(this.recentParty, name, MAX_RECENT_PARTY_MEMBERS);
  }

  /** Whether anything here named the player. The owner's own name is in the lines written to them. */
  rename(oldName: string, newName: string): boolean {
    const isNamed = (m: ChatMessage): boolean => withRenamedUser(m, oldName, newName) !== m;
    const known = [this.accepted, this.declined, this.recentParty].some(list => list.includes(oldName))
      || this.requests.some(r => r.username === oldName || r.messages.some(isNamed));
    if (!known) return false;
    const move = (list: readonly string[]): string[] => names(list.map(name => renamed(name, oldName, newName)));
    this.accepted = move(this.accepted);
    this.declined = move(this.declined);
    this.recentParty = move(this.recentParty);
    this.requests = this.requests.map(r => ({
      username: renamed(r.username, oldName, newName),
      messages: r.messages.map(m => withRenamedUser(m, oldName, newName)),
    }));
    return true;
  }
}
