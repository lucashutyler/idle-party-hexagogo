import type { LoreDefinition } from '@idle-party-rpg/shared';

/** Returned with the lore cheat sheet. Every id in it is invented. */
export const LORE_EXAMPLE: LoreDefinition = {
  id: 'example_harbor_1',
  title: 'The Night the Bells Stopped',
  text: 'Nobody in the harbor will say who cut the ropes.\n\nThe bells are still down there. On calm nights the nets come up ringing.',
  series: 'The Quiet Harbor',
  order: 1,
  icon: '🔔',
  triggers: [
    { kind: 'quest', questId: 'example_quiet_nets' },
    { kind: 'monster', monsterId: 'example_bell_eel', kills: 25 },
  ],
};
