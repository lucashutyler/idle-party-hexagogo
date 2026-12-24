import type { ChatMessage } from './SocialTypes.js';

/** `Ann.east` is one name, so it holds no mention of Ann. */
const NAME_GOES_ON = /^\.?[\p{L}\p{N}_-]/u;
const NAME_WENT_ON = /[\p{L}\p{N}_-]\.?$/u;

/** Case-insensitive, and only where no other name character touches it, so "Bob" is not in "Bobby". */
export function mentionsName(text: string, name: string): boolean {
  const needle = name.toLowerCase();
  if (!needle) return false;
  const haystack = text.toLowerCase();
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    if (!NAME_WENT_ON.test(haystack.slice(Math.max(0, at - 2), at)) && !NAME_GOES_ON.test(haystack.slice(end, end + 2))) return true;
  }
  return false;
}

/** A line from another player that names the reader. */
export function isChatMention(message: Pick<ChatMessage, 'senderUsername' | 'channelType' | 'text' | 'kind' | 'removed'>, me: string | undefined): boolean {
  return !!me && message.senderUsername !== me && message.channelType !== 'server' && message.kind !== 'roll' && !message.removed && mentionsName(message.text, me);
}
