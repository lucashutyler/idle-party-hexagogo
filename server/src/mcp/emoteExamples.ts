import type { EmoteDefinition } from '@idle-party-rpg/shared';

/** Returned with the emotes cheat sheet: a room emote, a pose, and one that is both. */
export const EMOTE_EXAMPLES: EmoteDefinition[] = [
  { id: 'example_wave', name: 'Example Wave', icon: '\u{1F44B}', motion: 'wave', uses: ['emote'], line: 'waves hello.', order: 10 },
  { id: 'example_flex', name: 'Example Flex', icon: '\u{1F4AA}', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'], classArt: ['Knight'] },
  { id: 'example_cheer', name: 'Example Cheer', icon: '\u{1F389}', motion: 'cheer', uses: ['emote', 'victory'], line: 'cheers!', order: 20, defaultFor: ['Bard'] },
];
