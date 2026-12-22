import type { ChatRefusalCount } from '@idle-party-rpg/shared';

export function chatRefusalsText(refused: ChatRefusalCount | null | undefined): string {
  if (!refused) return 'None in the last day';
  return `${refused.spam} as spam, ${refused.tooFast} sent too fast; last ${new Date(refused.lastAt).toLocaleString()}`;
}
