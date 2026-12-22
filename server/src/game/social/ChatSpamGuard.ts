import type { ChatChannelType, ChatRefusalCount } from '@idle-party-rpg/shared';
import type { ChatLine } from './chatCommands.js';

export const REPEATED_MESSAGE_REFUSAL = 'You\'ve said that a few times already. Wait a minute before you send it again.';
export const REPEATED_LINK_REFUSAL = 'You\'ve already shared that link. Wait a few minutes before you post it again.';
export const REPEATED_CHARACTER_REFUSAL = 'That message repeats one character too many times.';
const WAIT_REFUSAL = 'You can write in public chat again in ';

/** Whether the refusal is about sending too often, so the client keeps the text for later. */
export function isSpamRefusal(message: string): boolean {
  return [REPEATED_MESSAGE_REFUSAL, REPEATED_LINK_REFUSAL, REPEATED_CHARACTER_REFUSAL].includes(message) || message.startsWith(WAIT_REFUSAL);
}

const PUBLIC_CHANNELS: ReadonlySet<ChatChannelType> = new Set<ChatChannelType>(['global', 'zone', 'tile']);

const SAME_MESSAGE = { limit: 3, windowMs: 60_000 };
const SAME_LINK = { limit: 2, windowMs: 5 * 60_000 };
/** Below either, a line is a greeting, a laugh or a number, and can be said as often as the send limits allow. */
const MIN_LETTERS_TO_COMPARE = 12;
const MIN_DIFFERENT_LETTERS = 6;
/** Digits are left out: "5555" is laughter in Thai. */
const LONG_RUN = /([^\p{N}])\1{79,}/u;
/** "50g", "3rd": the letters go with the number. */
const NUMBER_WITH_UNIT = /\p{N}+[a-z]{0,2}(?![a-z])/gu;
const LINK = /(?:https?:\/\/|www\.)\S+/giu;

const STRIKES_COUNT_FOR_MS = 10 * 60_000;
/** Sending a refused line again at once is one strike, not several. */
const STRIKE_GAP_MS = 5_000;
/** By how many strikes the player has; the last one is the longest a cooldown gets. */
const COOLDOWNS_MS = [0, 0, 15_000, 30_000, 60_000];

const KEEP_COUNT_MS = 24 * 60 * 60_000;
const PRUNE_EVERY_MS = 60_000;

interface Sent {
  at: number;
  key: string;
}

interface Sender {
  messages: Sent[];
  links: Sent[];
  strikes: number[];
  quietUntil: number;
  refusals: ChatRefusalCount;
}

/**
 * Refuses the same thing posted over and over in public chat. In memory, and never more than a short wait:
 * nothing here mutes or suspends anyone. See docs/architecture/social.md → Repeated messages.
 */
export class ChatSpamGuard {
  private readonly senders = new Map<string, Sender>();
  private lastPruneAt: number;

  constructor(private readonly now: () => number = () => Date.now()) {
    this.lastPruneAt = now();
  }

  /** Why this line can't be sent, or null. Call `noteSent` once it has gone. */
  refusalFor(username: string, channelType: ChatChannelType, line: ChatLine): string | null {
    this.pruneIfDue();
    if (!isChecked(channelType, line)) return null;
    const sender = this.senders.get(username);
    const now = this.now();
    if (sender && sender.quietUntil > now) {
      const seconds = Math.ceil((sender.quietUntil - now) / 1000);
      return `${WAIT_REFUSAL}${seconds} ${seconds === 1 ? 'second' : 'seconds'}. Party, guild and direct messages still work.`;
    }
    const refusal = this.spamIn(line.text, sender, now);
    if (refusal) this.strike(username, now);
    return refusal;
  }

  noteSent(username: string, channelType: ChatChannelType, line: ChatLine): void {
    if (!isChecked(channelType, line)) return;
    const at = this.now();
    const key = messageKey(line.text);
    const links = linksIn(line.text);
    if (!key && links.length === 0) return;
    const sender = this.senderFor(username);
    if (key) sender.messages = [...recent(sender.messages, SAME_MESSAGE.windowMs, at), { at, key }];
    sender.links = [...recent(sender.links, SAME_LINK.windowMs, at), ...links.map(link => ({ at, key: link }))];
  }

  /** Counted for staff only: running into the send limits brings no wait of its own. */
  noteTooFast(username: string): void {
    const { refusals } = this.senderFor(username);
    refusals.tooFast++;
    refusals.lastAt = this.now();
  }

  refusalsOf(username: string): ChatRefusalCount | null {
    const refusals = this.senders.get(username)?.refusals;
    return refusals && refusals.spam + refusals.tooFast > 0 && refusals.lastAt > this.now() - KEEP_COUNT_MS ? { ...refusals } : null;
  }

  get senderCount(): number {
    return this.senders.size;
  }

  private spamIn(text: string, sender: Sender | undefined, now: number): string | null {
    if (LONG_RUN.test(text)) return REPEATED_CHARACTER_REFUSAL;
    if (!sender) return null;
    const key = messageKey(text);
    const same = key ? recent(sender.messages, SAME_MESSAGE.windowMs, now).filter(sent => sent.key === key).length : 0;
    if (same >= SAME_MESSAGE.limit) return REPEATED_MESSAGE_REFUSAL;
    const shared = recent(sender.links, SAME_LINK.windowMs, now);
    const isRepeatedLink = linksIn(text).some(link => shared.filter(sent => sent.key === link).length >= SAME_LINK.limit);
    return isRepeatedLink ? REPEATED_LINK_REFUSAL : null;
  }

  private strike(username: string, now: number): void {
    const sender = this.senderFor(username);
    sender.refusals.spam++;
    sender.refusals.lastAt = now;
    const strikes = sender.strikes.filter(at => now - at < STRIKES_COUNT_FOR_MS);
    const last = strikes[strikes.length - 1];
    if (last !== undefined && now - last < STRIKE_GAP_MS) return;
    sender.strikes = [...strikes, now];
    sender.quietUntil = now + COOLDOWNS_MS[Math.min(sender.strikes.length, COOLDOWNS_MS.length) - 1];
  }

  private senderFor(username: string): Sender {
    let sender = this.senders.get(username);
    if (!sender) {
      sender = { messages: [], links: [], strikes: [], quietUntil: 0, refusals: { spam: 0, tooFast: 0, lastAt: 0 } };
      this.senders.set(username, sender);
    }
    return sender;
  }

  private pruneIfDue(): void {
    const now = this.now();
    if (now - this.lastPruneAt < PRUNE_EVERY_MS) return;
    this.lastPruneAt = now;
    for (const [username, sender] of this.senders) {
      sender.messages = recent(sender.messages, SAME_MESSAGE.windowMs, now);
      sender.links = recent(sender.links, SAME_LINK.windowMs, now);
      const isIdle = sender.messages.length === 0 && sender.links.length === 0;
      if (isIdle && sender.refusals.lastAt <= now - KEEP_COUNT_MS) this.senders.delete(username);
    }
  }
}

function isChecked(channelType: ChatChannelType, line: ChatLine): boolean {
  return PUBLIC_CHANNELS.has(channelType) && line.kind !== 'roll';
}

function recent(sent: readonly Sent[], windowMs: number, now: number): Sent[] {
  return sent.filter(({ at }) => now - at < windowMs);
}

/** The letters of a line, so a changed price, case or punctuation doesn't make it a new one. Empty when it is too short to compare. */
function messageKey(text: string): string {
  const letters = text.normalize('NFKC').toLowerCase().replace(NUMBER_WITH_UNIT, '').replace(/[^\p{L}\p{M}]+/gu, '');
  const all = [...letters];
  return all.length >= MIN_LETTERS_TO_COMPARE && new Set(all).size >= MIN_DIFFERENT_LETTERS ? letters : '';
}

/** Each link once, however often the line holds it, without the parts that are easy to vary. */
function linksIn(text: string): string[] {
  const links = text.match(LINK) ?? [];
  return [...new Set(links.map(link => link.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/[^\p{L}\p{N}]+$/u, '')))];
}
