import type { ChatMessage } from './SocialTypes.js';

const NAME_CHAR = /[\p{L}\p{N}_-]/u;

/** Case-insensitive, and only where no other name character touches it, so "Bob" is not in "Bobby". */
export function mentionsName(text: string, name: string): boolean {
  const needle = name.toLowerCase();
  if (!needle) return false;
  const haystack = text.toLowerCase();
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    if (!NAME_CHAR.test(haystack.charAt(at - 1)) && !NAME_CHAR.test(haystack.charAt(at + needle.length))) return true;
  }
  return false;
}

/** A line from another player that names the reader. */
export function isChatMention(message: Pick<ChatMessage, 'senderUsername' | 'channelType' | 'text' | 'kind' | 'removed'>, me: string | undefined): boolean {
  return !!me && message.senderUsername !== me && message.channelType !== 'server' && message.kind !== 'roll' && !message.removed && mentionsName(message.text, me);
}
