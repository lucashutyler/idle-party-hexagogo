import type { FactionDefinition } from '@idle-party-rpg/shared';

/** Returned with the faction cheat sheet. The rival and the title are made up. */
export const FACTION_EXAMPLE: FactionDefinition = {
  id: 'example_wardens',
  name: 'Example Wardens',
  description: 'They keep the example roads safe, and remember who helped.',
  icon: '\u{1F6E1}\uFE0F',
  min: -1000,
  max: 1000,
  killFloor: -300,
  killCap: 400,
  tiers: [
    { name: 'Hunted', at: -1000 },
    { name: 'Distrusted', at: -300 },
    { name: 'Stranger', at: 0 },
    { name: 'Friend', at: 200 },
    { name: 'Honored', at: 700, cosmeticId: 'example_warden_title' },
  ],
  opposes: [{ factionId: 'example_raiders', percent: 50 }],
};
