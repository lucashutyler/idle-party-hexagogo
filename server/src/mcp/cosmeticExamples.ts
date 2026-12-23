import type { CosmeticDefinition } from '@idle-party-rpg/shared';

/** Returned with the cosmetics cheat sheet: one of each kind. */
export const COSMETIC_EXAMPLES: CosmeticDefinition[] = [
  { id: 'example_dye', kind: 'dye', name: 'Example Dye', description: 'Two colours, for the border and backdrop.', colors: ['#7a1020', '#e0b040'] },
  { id: 'example_companion', kind: 'companion', name: 'Example Hedgehog', description: 'Sits on the corner of the portrait.', emoji: '\u{1F994}' },
  { id: 'example_title', kind: 'title', name: 'the Example' },
  { id: 'example_badge', kind: 'badge', name: 'Example Badge', emoji: '\u{1F3C5}' },
];
