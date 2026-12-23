import type { BossSchedule } from '@idle-party-rpg/shared';

/** Returned with the timed boss cheat sheet. Its room, encounter and item are made up. */
export const BOSS_SCHEDULE_EXAMPLE: BossSchedule = {
  id: 'example_boss',
  name: 'Example Boss',
  description: 'Rises twice a week and sinks again an hour later.',
  icon: '\u{1F419}',
  tileId: '00000000-0000-4000-8000-000000000000',
  encounterId: 'example_boss_fight',
  schedule: { kind: 'weekly', days: [3, 6], time: '18:00', durationMinutes: 60 },
  announceMinutes: 15,
  rewardXp: 500,
  rewardGold: 250,
  rewards: [
    { itemId: 'example_trophy', chance: 1 },
    { itemId: 'example_blade', chance: 0.1, classRestriction: ['Knight'] },
  ],
};
