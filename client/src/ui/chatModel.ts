import type { BlockLevel, ChatChannelType, ChatLineReactions, ChatMessage, ChatReactionChange, RemovedChatLine, ServerStateMessage } from '@idle-party-rpg/shared';
import { CLIENT_CHAT_CAPS, applyChatReaction, canReactTo, isChatMention, removedChatMessage, trimChatHistory } from '@idle-party-rpg/shared';
import { normalizeReactions, reactionChipsHtml } from './chatReactions';
import type { HidesReactor } from './chatReactions';

export const CHAT_ROW_CAP = 200;

export type ChatTab = 'all' | 'party' | 'guild' | 'dm';
export type ChatFilters = Record<ChatChannelType, boolean>;

export interface ChatView {
  tab: ChatTab;
  /** The DM partner on screen; only meaningful on the `dm` tab. */
  thread: string | null;
}

export interface ChatAudience {
  me: string | undefined;
  blocked: Readonly<Record<string, BlockLevel>>;
  filters: ChatFilters;
}

export interface ChatPreview {
  count: number;
  message: ChatMessage | null;
  /** The line is unread and from another player. */
  unread: boolean;
  own: boolean;
  /** The line is unread and names the reader. */
  mention: boolean;
  /** The newest timestamp in the log, shown or not. */
  latestAt: number;
  /** A message request arrived that the player hasn't looked at. */
  request?: boolean;
}

export interface DmThread {
  username: string;
  last: ChatMessage;
  unread: boolean;
}

export type SendTarget = { ok: true; channelId: string } | { ok: false; reason: string };

export const CHANNEL_LABELS: Readonly<Record<ChatChannelType, string>> = {
  global: 'Global',
  zone: 'Zone',
  tile: 'Room',
  party: 'Party',
  guild: 'Guild',
  alliance: 'Alliance',
  dm: 'DM',
  server: 'Server',
};

export const FILTER_CHANNELS: readonly ChatChannelType[] = ['global', 'zone', 'tile', 'party', 'guild', 'alliance', 'dm', 'server'];

/** Where a line sent from the Guild tab can go, for a guild in an alliance. */
export const GUILD_TAB_CHANNELS: readonly ChatChannelType[] = ['guild', 'alliance'];

export const DEFAULT_CHAT_FILTERS: Readonly<ChatFilters> = {
  global: true,
  zone: true,
  tile: true,
  party: true,
  guild: true,
  alliance: true,
  dm: true,
  server: true,
};

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeChatHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
}

/** Saved history outlives the server's `channelId` checks, so nothing on a message can be trusted to be a string. */
export function normalizeChatMessage(raw: ChatMessage): ChatMessage {
  const reactions = normalizeReactions(raw.reactions);
  return {
    id: String(raw.id),
    channelType: raw.channelType,
    channelId: String(raw.channelId ?? ''),
    senderUsername: String(raw.senderUsername ?? ''),
    text: String(raw.text ?? ''),
    timestamp: Number(raw.timestamp) || 0,
    ...(raw.kind === 'roll' || raw.kind === 'action' || raw.kind === 'motd' ? { kind: raw.kind } : {}),
    ...(typeof raw.senderTag === 'string' && raw.senderTag ? { senderTag: raw.senderTag } : {}),
    ...(typeof raw.senderGuildId === 'string' ? { senderGuildId: raw.senderGuildId } : {}),
    ...(typeof raw.emoteId === 'string' && !raw.removed ? { emoteId: raw.emoteId } : {}),
    ...(raw.removed === 'officer' || raw.removed === 'staff' ? { removed: raw.removed } : {}),
    ...(reactions.length > 0 ? { reactions } : {}),
  };
}

/** Messages held in timestamp order, deduplicated by id, each bucket's oldest dropped past its cap. Merges only: never replaces. */
export class ChatLog {
  readonly messages: ChatMessage[] = [];
  private ids = new Set<string>();

  /** `inOrder` is false when something landed before an existing message, so an appended view would be wrong. */
  add(incoming: readonly ChatMessage[]): { added: ChatMessage[]; inOrder: boolean } {
    const added: ChatMessage[] = [];
    let inOrder = true;
    for (const raw of incoming) {
      const message = normalizeChatMessage(raw);
      if (this.ids.has(message.id)) continue;
      const last = this.messages[this.messages.length - 1];
      if (last && message.timestamp < last.timestamp) inOrder = false;
      this.ids.add(message.id);
      this.messages.push(message);
      added.push(message);
    }
    if (!inOrder) this.messages.sort((a, b) => a.timestamp - b.timestamp);
    const kept = trimChatHistory(this.messages, CLIENT_CHAT_CAPS);
    if (kept.length === this.messages.length) return { added, inOrder };
    this.messages.splice(0, this.messages.length, ...kept);
    this.ids = new Set(kept.map(message => message.id));
    return { added: added.filter(message => this.ids.has(message.id)), inOrder };
  }

  /** False when nothing here was among them, or it already shows the notice. */
  markRemoved(lines: readonly RemovedChatLine[]): boolean {
    let changed = false;
    for (const { id, by } of lines) {
      if (!this.ids.has(id)) continue;
      const index = this.messages.findIndex(message => message.id === id);
      if (this.messages[index].removed) continue;
      this.messages[index] = removedChatMessage(this.messages[index], by);
      changed = true;
    }
    return changed;
  }

  /** False when the line isn't here or already has it so. */
  react({ messageId, ...change }: ChatReactionChange): boolean {
    const index = this.ids.has(messageId) ? this.messages.findIndex(message => message.id === messageId) : -1;
    if (index < 0 || !isReactable(this.messages[index])) return false;
    const reactions = applyChatReaction(this.messages[index].reactions, change);
    if (!reactions) return false;
    this.messages[index] = { ...this.messages[index], reactions };
    return true;
  }

  /** Takes the server's reactions for lines held here; returns the ids it had. */
  setReactions(lines: readonly ChatLineReactions[]): string[] {
    const held = new Map(lines.filter(line => this.ids.has(line.id)).map(line => [line.id, normalizeReactions(line.reactions)]));
    if (held.size === 0) return [];
    this.messages.forEach((message, i) => {
      const reactions = held.get(message.id);
      if (reactions && !message.removed) this.messages[i] = { ...message, reactions };
    });
    return [...held.keys()];
  }

  latestId(): string | undefined {
    return this.messages[this.messages.length - 1]?.id;
  }

  newestTimestamp(): number {
    return this.messages[this.messages.length - 1]?.timestamp ?? 0;
  }
}

/** Whether a line gets the reaction controls. */
export function isReactable(message: ChatMessage): boolean {
  return canReactTo(message);
}

export function sameUser(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function dmPartner(message: ChatMessage, me: string | undefined): string {
  return me && message.senderUsername === me ? message.channelId : message.senderUsername;
}

export function isBlockedMessage(message: ChatMessage, blocked: ChatAudience['blocked']): boolean {
  const level = blocked[message.senderUsername];
  return level === 'all' || (level === 'dm' && message.channelType === 'dm');
}

function passesFilter(message: ChatMessage, filters: ChatFilters): boolean {
  return filters[message.channelType] !== false;
}

/** The tab of its own a channel has besides All. Alliance lines share the Guild tab. */
export function channelTab(channel: ChatChannelType): Exclude<ChatTab, 'all'> | null {
  if (channel === 'party' || channel === 'dm') return channel;
  return GUILD_TAB_CHANNELS.includes(channel) ? 'guild' : null;
}

/** Only the All tab honours the channel filters: Party, Guild and a DM thread are explicit choices. */
export function isShownInView(message: ChatMessage, view: ChatView, audience: ChatAudience): boolean {
  if (isBlockedMessage(message, audience.blocked)) return false;
  switch (view.tab) {
    case 'all':
      return passesFilter(message, audience.filters);
    case 'party':
    case 'guild':
      return channelTab(message.channelType) === view.tab;
    case 'dm':
      return message.channelType === 'dm'
        && view.thread !== null
        && sameUser(dmPartner(message, audience.me), view.thread);
  }
}

function belongsInPreview(message: ChatMessage, audience: ChatAudience): boolean {
  return !isBlockedMessage(message, audience.blocked) && passesFilter(message, audience.filters);
}

/**
 * The strip's line and count: the newest unread DM, else the newest unread line that names the reader,
 * else the newest unread line from another player, else the newest line of any kind. Server lines and your own never count.
 */
export function chatPreview(messages: readonly ChatMessage[], lastSeenAt: number, audience: ChatAudience): ChatPreview {
  let count = 0;
  let newest: ChatMessage | null = null;
  let newestUnread: ChatMessage | null = null;
  let pinnedDm: ChatMessage | null = null;
  let pinnedMention: ChatMessage | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const unread = message.timestamp > lastSeenAt;
    if (!unread && newest) break;
    if (!belongsInPreview(message, audience)) continue;
    newest ??= message;
    if (!unread || message.senderUsername === audience.me || message.channelType === 'server') continue;
    count++;
    newestUnread ??= message;
    if (message.channelType === 'dm') pinnedDm ??= message;
    else if (!pinnedMention && isChatMention(message, audience.me)) pinnedMention = message;
  }
  const unreadLine = pinnedDm ?? pinnedMention ?? newestUnread;
  const message = unreadLine ?? newest;
  return {
    count,
    message,
    unread: unreadLine !== null,
    own: !!message && !!audience.me && message.senderUsername === audience.me,
    mention: !!unreadLine && isChatMention(unreadLine, audience.me),
    latestAt: messages[messages.length - 1]?.timestamp ?? 0,
  };
}

/** One row per DM partner, newest first. `seenAt` answers when that partner's thread was last on screen. */
export function buildDmThreads(
  messages: readonly ChatMessage[],
  audience: Pick<ChatAudience, 'me' | 'blocked'>,
  seenAt: (username: string) => number,
): DmThread[] {
  const threads = new Map<string, DmThread>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.channelType !== 'dm' || isBlockedMessage(message, audience.blocked)) continue;
    const partner = dmPartner(message, audience.me);
    if (!partner) continue;
    const key = partner.toLowerCase();
    const thread = threads.get(key) ?? { username: partner, last: message, unread: false };
    if (message.senderUsername !== audience.me) {
      thread.username = message.senderUsername;
      if (message.timestamp > seenAt(key)) thread.unread = true;
    }
    threads.set(key, thread);
  }
  return [...threads.values()];
}

export interface ChatMembership {
  inParty: boolean;
  /** The party that party chat reaches; null when solo. */
  partyId: string | null;
  guildId: string | null;
  allianceId: string | null;
}

export function chatMembership(state: Pick<ServerStateMessage, 'social'> | null | undefined): ChatMembership {
  const social = state?.social;
  const inParty = (social?.party?.members.length ?? 0) > 1;
  return {
    inParty,
    partyId: inParty ? social?.party?.id ?? null : null,
    guildId: social?.guild?.id ?? null,
    allianceId: social?.guildAlliance?.id ?? null,
  };
}

export function sendableChannels(membership: ChatMembership): ChatChannelType[] {
  const channels: ChatChannelType[] = ['global', 'zone', 'tile'];
  if (membership.inParty) channels.push('party');
  if (membership.guildId) channels.push('guild');
  if (membership.allianceId) channels.push('alliance');
  channels.push('dm');
  return channels;
}

/** A typed name takes the known player's spelling, because threads and DM focus compare names exactly. */
export function canonicalUsername(typed: string, known: readonly { username: string }[] | undefined): string {
  const trimmed = typed.trim();
  return known?.find(player => sameUser(player.username, trimmed))?.username ?? trimmed;
}

/** What goes in `channelId`: the server compares zone against the party's raw zone key, not its display name. */
export function resolveSendTarget(
  channel: ChatChannelType,
  dmTarget: string,
  state: ServerStateMessage | null | undefined,
): SendTarget {
  switch (channel) {
    case 'dm': {
      const username = canonicalUsername(dmTarget, state?.social?.allPlayers);
      return username ? { ok: true, channelId: username } : { ok: false, reason: 'Choose who to message first.' };
    }
    case 'zone':
      return state?.zone ? { ok: true, channelId: state.zone } : { ok: false, reason: 'Zone chat isn\'t available in this room.' };
    case 'guild': {
      const guildId = state?.social?.guild?.id;
      return guildId ? { ok: true, channelId: guildId } : { ok: false, reason: 'You aren\'t in a guild.' };
    }
    case 'alliance': {
      const allianceId = state?.social?.guildAlliance?.id;
      return allianceId ? { ok: true, channelId: allianceId } : { ok: false, reason: 'Your guild isn\'t in an alliance.' };
    }
    default:
      return { ok: true, channelId: '' };
  }
}

export function formatChatTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}

export function isSameChatDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

export function formatChatDay(timestamp: number, now: number = Date.now()): string {
  if (isSameChatDay(timestamp, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameChatDay(timestamp, yesterday.getTime())) return 'Yesterday';
  const d = new Date(timestamp);
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

export function renderDaySeparator(timestamp: number): string {
  return `<div class="chat-day-separator"><span>${escapeChatHtml(formatChatDay(timestamp))}</span></div>`;
}

export const MOTD_LABEL = 'Message of the day';

/** Guild chat leaves it out: everyone there has the same one. */
export function senderTagHtml(message: ChatMessage): string {
  return message.senderTag && message.channelType !== 'guild' ? ` <span class="guild-tag">[${escapeChatHtml(message.senderTag)}]</span>` : '';
}

export interface ChatRowOptions {
  me: string | undefined;
  /** Off when the view already says which channel this is; an alliance line always says it. */
  showChannel: boolean;
  /** Set while the reader is moderating: which lines get a Remove button. */
  canRemove?: (message: ChatMessage) => boolean;
  /** Reactions from these players stay hidden. */
  hidesReactor?: HidesReactor;
}

export function renderChatRow(message: ChatMessage, options: ChatRowOptions): string {
  const channelType = escapeChatHtml(message.channelType);
  const sender = escapeChatHtml(message.senderUsername || 'Server');
  const text = escapeChatHtml(message.text);
  const time = `<span class="chat-msg-time">${formatChatTime(message.timestamp)}</span>`;

  if (message.channelType === 'server') {
    return `<div class="chat-msg chat-msg-server" data-ch="server">${time}<span class="chat-msg-sender">${sender}:</span> <span class="chat-msg-text">${text}</span></div>`;
  }

  const label = escapeChatHtml(CHANNEL_LABELS[message.channelType] ?? message.channelType);
  const isDm = message.channelType === 'dm';
  const mine = !!options.me && message.senderUsername === options.me;
  const channelIdAttr = isDm ? ` data-channel-id="${escapeChatHtml(message.channelId)}"` : '';
  const tag = options.showChannel || message.channelType === 'alliance'
    ? `<button type="button" class="chat-msg-tag chat-msg-tag-btn" data-channel="${channelType}"${channelIdAttr} data-sender="${sender}">${label}</button>`
    : '';
  const senderClass = `chat-msg-sender chat-msg-sender-btn${mine ? ' chat-msg-mine' : ''}`;
  const recipient = isDm && mine && options.showChannel ? escapeChatHtml(message.channelId) : '';
  const colon = message.kind && message.kind !== 'motd' ? '' : ':';
  const senderTag = senderTagHtml(message);
  const motdLabel = message.kind === 'motd' ? `<span class="chat-msg-motd-label">${MOTD_LABEL}</span> ` : '';
  const names = recipient
    ? `<button type="button" class="${senderClass}" data-user="${sender}">${sender}${senderTag}</button>`
      + `<span class="chat-msg-dm-to">to</span>`
      + `<button type="button" class="chat-msg-sender chat-msg-sender-btn" data-user="${recipient}">${recipient}${colon}</button>`
    : `<button type="button" class="${senderClass}" data-user="${sender}">${sender}${senderTag}${colon}</button>`;
  const rowClass = `chat-msg${message.kind === 'motd' ? ' chat-msg-motd' : message.kind ? ' chat-msg-command' : ''}${message.removed ? ' chat-msg-removed' : ''}${isChatMention(message, options.me) ? ' chat-msg-mention' : ''}`;
  const remove = options.canRemove?.(message)
    ? `<button type="button" class="chat-msg-remove" data-message-id="${escapeChatHtml(message.id)}" aria-label="Remove ${sender}'s message: ${text}">Remove</button>`
    : '';
  const id = escapeChatHtml(message.id);
  const react = isReactable(message)
    ? `<button type="button" class="chat-msg-react" data-message-id="${id}" aria-label="React to ${sender}'s message">☺</button>`
    : '';
  const chips = reactionChipsHtml(message, options.me, options.hidesReactor ?? (() => false));
  return `<div class="${rowClass}" data-ch="${channelType}" data-line="${id}">${time}${tag}${motdLabel}${names} <span class="chat-msg-text">${text}</span>${react}${remove}${chips}</div>`;
}

/** Message rows for the view: the newest `CHAT_ROW_CAP`, with day separators. */
export function renderChatRows(
  messages: readonly ChatMessage[],
  options: ChatRowOptions,
): { html: string; rows: number; lastTimestamp: number | null } {
  const shown = messages.slice(-CHAT_ROW_CAP);
  let html = '';
  let lastTimestamp: number | null = null;
  for (const message of shown) {
    if (lastTimestamp === null || !isSameChatDay(lastTimestamp, message.timestamp)) html += renderDaySeparator(message.timestamp);
    html += renderChatRow(message, options);
    lastTimestamp = message.timestamp;
  }
  return { html, rows: shown.length, lastTimestamp };
}
