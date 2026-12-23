import type { SeasonDefinition } from '@idle-party-rpg/shared';

/** Returned with the season cheat sheet. Its cosmetics are the ones in the cosmetics examples. */
export const SEASON_EXAMPLE: SeasonDefinition = {
  id: 'example_season',
  name: 'Example Season',
  description: 'Three months to climb. Ladders start at zero, and nothing else changes.',
  icon: '\u{1F342}',
  schedule: { kind: 'quarterly' },
  ladders: [
    {
      id: 'low', name: 'Levels 1 to 20', board: { kind: 'player_xp', minLevel: 1, maxLevel: 20 },
      rewards: [{ toRank: 1, cosmeticIds: ['example_title', 'example_badge'] }, { toRank: 10, cosmeticIds: ['example_badge'] }],
    },
    { id: 'high', name: 'Levels 21 and up', board: { kind: 'player_xp', minLevel: 21, maxLevel: 999 }, rewards: [{ toRank: 3, cosmeticIds: ['example_title'] }] },
    { id: 'guilds', name: 'Guilds', board: { kind: 'guild_xp' }, rewards: [{ toRank: 3, cosmeticIds: ['example_badge'] }] },
    { id: 'delvers', name: 'Dungeon guilds', board: { kind: 'guild_clears' }, rewards: [] },
  ],
};
