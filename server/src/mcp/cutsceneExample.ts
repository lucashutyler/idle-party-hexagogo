import type { CutsceneDefinition } from '@idle-party-rpg/shared';

/** Returned with the cutscenes cheat sheet. Every id in it is invented. */
export const CUTSCENE_EXAMPLE: CutsceneDefinition = {
  id: 'example_harbor',
  name: 'The Quiet Harbor',
  triggers: [
    { kind: 'enter_zone', zoneId: 'example_zone' },
    { kind: 'npc_talk', npcId: 'example_harbormaster' },
  ],
  repeat: { everyMinutes: 1440 },
  cast: [
    { id: 'master', name: 'Harbormaster', portrait: { kind: 'npc', id: 'example_harbormaster' } },
    { id: 'you', name: 'You', portrait: { kind: 'player' } },
  ],
  steps: [
    { id: 's1', kind: 'fade', to: 'black', seconds: 0 },
    {
      id: 's2', kind: 'backdrop', seconds: 0, together: true, alt: 'A harbor at dawn, with no ships in it.',
      layers: [
        { art: { kind: 'cutscene', id: 'example-harbor-sky' }, depth: 0.8 },
        { art: { kind: 'cutscene', id: 'example-harbor-docks' } },
      ],
    },
    { id: 's3', kind: 'fade', to: 'clear', seconds: 1.5 },
    { id: 's4', kind: 'camera', x: 70, y: 60, zoom: 1.6, seconds: 3, together: true },
    { id: 's5', kind: 'say', text: 'No bells. No gulls. No ships.' },
    { id: 's6', kind: 'enter', actorId: 'master', at: 'left', by: 'slide', together: true },
    { id: 's7', kind: 'enter', actorId: 'you', at: 'right', by: 'fade' },
    { id: 's8', kind: 'say', actorId: 'master', text: 'You came, {player}. Nobody else did.' },
    { id: 's9', kind: 'leave', actorId: 'master', by: 'slide' },
    { id: 's10', kind: 'wait', seconds: 1 },
  ],
};
