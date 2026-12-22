import { vi } from 'vitest';
import type { CutsceneScript } from '@idle-party-rpg/shared';

/** An invented scene with every kind of step. */
export const SCENE: CutsceneScript = {
  id: 'quiet',
  name: 'The Quiet Harbor',
  cast: [
    { id: 'master', name: 'Aldwin', portrait: { kind: 'npc', id: 'aldwin' } },
    { id: 'you', name: 'You', portrait: { kind: 'player' } },
  ],
  steps: [
    { id: 's0', kind: 'fade', to: 'black', seconds: 0 },
    { id: 's1', kind: 'backdrop', seconds: 0, together: true, alt: 'A harbor with no ships.', layers: [{ art: { kind: 'cutscene', id: 'sky' }, depth: 0.8 }, { art: { kind: 'cutscene', id: 'dock' } }] },
    { id: 's2', kind: 'fade', to: 'clear', seconds: 1.5 },
    { id: 's3', kind: 'camera', x: 70, y: 60, zoom: 1.6, seconds: 3, together: true },
    { id: 's4', kind: 'say', text: 'No bells.' },
    { id: 's5', kind: 'enter', actorId: 'master', at: 'left', together: true },
    { id: 's6', kind: 'enter', actorId: 'you', at: 'right', by: 'fade' },
    { id: 's7', kind: 'say', actorId: 'master', text: 'You came, {player}. <b>Good</b>.' },
    { id: 's8', kind: 'leave', actorId: 'master' },
    { id: 's9', kind: 'wait', seconds: 2 },
    { id: 's10', kind: 'say', actorId: 'you', text: 'The end.' },
  ],
};

export const VIEWER = { name: 'Wren', className: 'Knight' };

/** happy-dom rejects a promise nobody asked for when an animation is cancelled. */
export function stubAnimations(): void {
  Element.prototype.animate = vi.fn(() => ({ playState: 'running', cancel: vi.fn(), pause: vi.fn(), play: vi.fn() })) as unknown as Element['animate'];
}
