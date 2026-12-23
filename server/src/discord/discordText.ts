/** Discord allows 2000 characters; the game's address comes after this. */
export const MAX_DISCORD_TEXT = 1900;

/** Addresses stay as they are, since a backslash would break them. Everything Discord reads as formatting is escaped. */
const ADDRESS_OR_MARK = /https?:\/\/[\w./?=&%#:+-]+|[\\*_~|>#\-[\]()<@`]/g;

/** A message as Discord will show it, without lines that only repeat the title, and with nothing in `title` or `lines` read as formatting, a mention or a hidden link. */
export function discordMessage(title: string, lines: readonly string[], appUrl: string): string {
  const text = [`**${plain(title)}**`, ...lines.filter(line => line !== title).map(plain)].join('\n');
  return `${cut(text)}\n${appUrl}`;
}

function plain(line: string): string {
  return line.replace(/\s+/g, ' ').trim().replace(ADDRESS_OR_MARK, found => (found.length > 1 ? found : `\\${found}`));
}

function cut(text: string): string {
  if (text.length <= MAX_DISCORD_TEXT) return text;
  const kept = text.slice(0, MAX_DISCORD_TEXT - 1).replace(/[\uD800-\uDBFF]$/, '');
  const [slashes] = /\\*$/.exec(kept)!;
  return `${slashes.length % 2 === 1 ? kept.slice(0, -1) : kept}…`;
}
