import type { ChatMessage, ChatReaction } from '@idle-party-rpg/shared';
import { CHAT_REACTIONS, CHAT_REACTION_LABELS, hasChatReaction, isChatReaction } from '@idle-party-rpg/shared';
import { escapeChatHtml } from './chatModel';

export type HidesReactor = (username: string) => boolean;

/** Saved history can hold anything, so only well-formed reactions are kept. */
export function normalizeReactions(raw: unknown): ChatReaction[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Partial<ChatReaction> | null): ChatReaction[] => {
    if (!isChatReaction(r?.emoji) || !Array.isArray(r.by)) return [];
    const by = r.by.filter(name => typeof name === 'string');
    return by.length > 0 ? [{ emoji: r.emoji, by }] : [];
  });
}

function shownReactions(message: ChatMessage, hides: HidesReactor): ChatReaction[] {
  return (message.reactions ?? []).map(r => ({ emoji: r.emoji, by: r.by.filter(name => !hides(name)) })).filter(r => r.by.length > 0);
}

/** The chips under a line; empty without reactions. */
export function reactionChipsHtml(message: ChatMessage, me: string | undefined, hides: HidesReactor): string {
  const reactions = shownReactions(message, hides);
  if (reactions.length === 0) return '';
  const id = escapeChatHtml(message.id);
  const chips = reactions.map(({ emoji, by }) => {
    const mine = !!me && by.includes(me);
    return `<button type="button" class="chat-reaction${mine ? ' mine' : ''}" data-message-id="${id}" data-emoji="${emoji}" aria-pressed="${mine}"`
      + ` aria-label="${CHAT_REACTION_LABELS[emoji]}, ${by.length}" title="${escapeChatHtml(by.join(', '))}">${emoji} <span class="chat-reaction-count">${by.length}</span></button>`;
  }).join('');
  return `<span class="chat-reactions">${chips}</span>`;
}

/** The bar for reacting to one line: what it says, who reacted, and the choices. */
export function reactionBarHtml(message: ChatMessage, me: string | undefined, hides: HidesReactor): string {
  const choices = CHAT_REACTIONS.map(emoji => {
    const mine = !!me && hasChatReaction(message.reactions, emoji, me);
    return `<button type="button" class="chat-react-choice${mine ? ' mine' : ''}" data-emoji="${emoji}" aria-pressed="${mine}" aria-label="${CHAT_REACTION_LABELS[emoji]}">${emoji}</button>`;
  }).join('');
  const who = shownReactions(message, hides).map(r => `<span class="chat-react-who-item">${r.emoji} ${escapeChatHtml(r.by.join(', '))}</span>`).join('');
  return `
    <div class="chat-react-head">
      <span class="chat-react-quote">${escapeChatHtml(message.senderUsername)}: ${escapeChatHtml(message.text)}</span>
      <button type="button" class="chat-react-close" aria-label="Close reactions">×</button>
    </div>
    ${who ? `<div class="chat-react-who">${who}</div>` : ''}
    <div class="chat-react-choices" role="group" aria-label="React to this message">${choices}</div>`;
}
