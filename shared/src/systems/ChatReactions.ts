import type { ChatMessage } from './SocialTypes.js';

export const CHAT_REACTIONS = ['👍', '❤️', '😂', '🎉', '😮', '😢'] as const;
export type ChatReactionEmoji = typeof CHAT_REACTIONS[number];

/** Spoken names, for screen readers. */
export const CHAT_REACTION_LABELS: Readonly<Record<ChatReactionEmoji, string>> = {
  '👍': 'Thumbs up',
  '❤️': 'Heart',
  '😂': 'Laughing',
  '🎉': 'Party popper',
  '😮': 'Surprised',
  '😢': 'Sad',
};

/** Reactions one message holds, counting each player's each emoji. */
export const MAX_CHAT_REACTIONS = 30;

export interface ChatReaction {
  emoji: ChatReactionEmoji;
  /** Who reacted, first to last. */
  by: string[];
}

/** One player adding or taking back one reaction. */
export interface ChatReactionChange {
  messageId: string;
  emoji: ChatReactionEmoji;
  username: string;
  on: boolean;
}

export interface ChatLineReactions {
  id: string;
  reactions: ChatReaction[];
}

export interface ClientReactChatMessage {
  type: 'react_chat';
  messageId: string;
  emoji: string;
  on: boolean;
}

export interface ServerChatReactionMessage {
  type: 'chat_reaction';
  change: ChatReactionChange;
}

export function isChatReaction(value: unknown): value is ChatReactionEmoji {
  return (CHAT_REACTIONS as readonly unknown[]).includes(value);
}

export function countChatReactions(reactions: readonly ChatReaction[] | undefined): number {
  return (reactions ?? []).reduce((sum, r) => sum + r.by.length, 0);
}

export function hasChatReaction(reactions: readonly ChatReaction[] | undefined, emoji: ChatReactionEmoji, username: string): boolean {
  return (reactions ?? []).some(r => r.emoji === emoji && r.by.includes(username));
}

/** The reactions after a change, or null when it changes nothing or there is no room for it. */
export function applyChatReaction(reactions: readonly ChatReaction[] | undefined, { emoji, username, on }: Pick<ChatReactionChange, 'emoji' | 'username' | 'on'>): ChatReaction[] | null {
  const current = reactions ?? [];
  if (hasChatReaction(current, emoji, username) === on) return null;
  if (on) {
    if (countChatReactions(current) >= MAX_CHAT_REACTIONS) return null;
    if (!current.some(r => r.emoji === emoji)) return [...current, { emoji, by: [username] }];
    return current.map(r => (r.emoji === emoji ? { emoji, by: [...r.by, username] } : r));
  }
  return current
    .map(r => (r.emoji === emoji ? { emoji, by: r.by.filter(name => name !== username) } : r))
    .filter(r => r.by.length > 0);
}

/** Whether a line can be reacted to: something a player said, still there. */
export function canReactTo(message: Pick<ChatMessage, 'channelType' | 'senderUsername' | 'kind' | 'removed'>): boolean {
  return message.channelType !== 'server' && message.senderUsername !== 'Server' && message.kind !== 'motd' && !message.removed;
}
