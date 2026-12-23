import type { HomePlanDefinition, ItemDefinition } from '@idle-party-rpg/shared';

/** Returned with the home plan cheat sheet. Made up. */
export const HOME_PLAN_EXAMPLE: HomePlanDefinition = {
  id: 'example_attic',
  name: 'Example Attic',
  description: 'One warm room under the roof beams.',
  kind: 'player',
  cols: 6,
  rows: 4,
  price: 500,
  requiredLevel: 5,
  blocked: [{ col: 0, row: 0 }, { col: 5, row: 0 }],
};

export const FURNISHING_EXAMPLE: ItemDefinition = {
  id: 'example_oak_table',
  name: 'Oak Table',
  rarity: 'common',
  description: 'Seats four, or one with a lot of maps.',
  value: 40,
  iconEmoji: '\u{1FA91}',
  furnishing: { width: 2, height: 1 },
};
