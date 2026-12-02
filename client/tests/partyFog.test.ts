import { describe, expect, it } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import { nextStepInPartyFog, partyFogPath, sameRoomIds } from '../src/ui/partyFog';

const ROOMS: Record<string, string> = { '1,0': 'next', '2,0': 'after' };
const getTileOn = (_mapId: string, col: number, row: number) => (ROOMS[`${col},${row}`] ? { id: ROOMS[`${col},${row}`] } : undefined);

function state(path: { col: number; row: number }[], partyFog?: string[]): Pick<ServerStateMessage, 'party' | 'partyFog' | 'currentMapId'> {
  return { party: { col: 0, row: 0, state: 'moving', path }, partyFog, currentMapId: 'overworld' };
}

describe('party fog helpers', () => {
  it('compares room lists by content', () => {
    const ids = ['a', 'b'];
    expect(sameRoomIds(ids, ids)).toBe(true);
    expect(sameRoomIds(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameRoomIds(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameRoomIds(['a'], undefined)).toBe(false);
    expect(sameRoomIds(undefined, undefined)).toBe(true);
  });

  it('draws one closed hexagon per room', () => {
    const d = partyFogPath([{ x: 0, y: 0 }, { x: 60, y: 35 }]);
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d.match(/L/g)).toHaveLength(10);
    expect(d.match(/Z/g)).toHaveLength(2);
    expect(partyFogPath([])).toBe('');
  });

  it('flags only a next step into a room the party hasn\'t all explored', () => {
    expect(nextStepInPartyFog(state([{ col: 1, row: 0 }, { col: 2, row: 0 }], ['next']), getTileOn)).toBe(true);
    expect(nextStepInPartyFog(state([{ col: 1, row: 0 }, { col: 2, row: 0 }], ['after']), getTileOn)).toBe(false);
    expect(nextStepInPartyFog(state([], ['next']), getTileOn)).toBe(false);
    expect(nextStepInPartyFog(state([{ col: 1, row: 0 }]), getTileOn)).toBe(false);
    expect(nextStepInPartyFog(state([{ col: 5, row: 5 }], ['next']), getTileOn)).toBe(false);
  });
});
