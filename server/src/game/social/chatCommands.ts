import type { ChatMessageKind } from '@idle-party-rpg/shared';

export interface ChatLine {
  text: string;
  kind?: ChatMessageKind;
}

const DEFAULT_ROLL_MAX = 100;
const MAX_ROLL = 1_000_000;
const MAX_DICE = 20;

const ROLL_HELP = `Try /roll, /roll 20 or /roll 2d6 (up to ${MAX_DICE} dice).`;
export const UNKNOWN_COMMAND = 'Unknown command. You can use /roll, /roll 20, /roll 2d6 and /me.';
const ME_HELP = 'Say what you do, for example /me waves.';

type Command = (args: string, random: () => number) => ChatLine | string;

const COMMANDS: ReadonlyMap<string, Command> = new Map<string, Command>([
  ['roll', roll],
  ['me', args => (args ? { text: args, kind: 'action' } : ME_HELP)],
]);

const REFUSALS: ReadonlySet<string> = new Set([ROLL_HELP, UNKNOWN_COMMAND, ME_HELP]);

export function isCommandRefusal(message: string): boolean {
  return REFUSALS.has(message);
}

/** What a line typed into chat sends, or why it can't be sent. Anything not shaped like a command is plain text. */
export function parseChatLine(text: string, random: () => number = Math.random): ChatLine | string {
  const match = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return { text };
  const command = COMMANDS.get(match[1].toLowerCase());
  return command ? command((match[2] ?? '').trim(), random) : UNKNOWN_COMMAND;
}

function roll(args: string, random: () => number): ChatLine | string {
  const match = /^(?:(\d{0,7})d)?(\d{1,7})?$/i.exec(args);
  if (!match) return ROLL_HELP;
  const isDice = match[1] !== undefined;
  if (isDice && !match[2]) return ROLL_HELP;
  const dice = isDice ? Number(match[1] || 1) : 1;
  const sides = match[2] ? Number(match[2]) : DEFAULT_ROLL_MAX;
  if (dice < 1 || dice > MAX_DICE || sides < 2 || sides > MAX_ROLL) return ROLL_HELP;

  const rolls = Array.from({ length: dice }, () => 1 + Math.floor(random() * sides));
  const total = rolls.reduce((sum, n) => sum + n, 0);
  const text = isDice
    ? `rolled ${dice}d${sides}: ${total}${dice > 1 ? ` (${rolls.join(' + ')})` : ''}`
    : `rolled ${total} (1 to ${sides})`;
  return { text, kind: 'roll' };
}
