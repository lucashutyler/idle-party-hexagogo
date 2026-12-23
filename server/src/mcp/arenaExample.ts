import type { ArenaDefinition } from '@idle-party-rpg/shared';

/** Returned with the arena cheat sheet. Its cosmetics are the ones in the cosmetics examples. */
export const ARENA_EXAMPLE: ArenaDefinition = {
  id: 'example_arena',
  name: 'Example Arena',
  description: 'Teams of three meet every hour. Sign up once and keep playing.',
  icon: '\u{1F3DF}\uFE0F',
  teamSize: 3,
  maxSameClass: 2,
  minLevel: 10,
  roundMinutes: 60,
  rules: { suddenDeathSeconds: 60 },
  tournaments: [{
    id: 'weekend', name: 'Weekend Cup', schedule: { kind: 'weekly', days: [6], time: '12:00', durationMinutes: 360 }, maxTeams: 16, roundMinutes: 15,
    rewards: [{ toPlace: 1, cosmeticIds: ['example_title', 'example_badge'] }, { toPlace: 4, cosmeticIds: ['example_badge'] }],
  }],
};
