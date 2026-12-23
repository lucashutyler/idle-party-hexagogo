import { describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import { MapList, recallRow } from '../src/ui/MapList';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';

const NOW = 1_800_000_000_000;
const TOWN = { id: 'inn', name: 'Lantern <Inn>', mapId: 'm1', col: 2, row: 2 };
const rooms = {
  getTileByGuid: (id: string) => (id === 'inn' ? TOWN : undefined),
  roomsFoundByMap: () => new Map([['m1', { name: 'Dell', found: 1, total: 2 }]]),
} as unknown as WorldCache;

function state(character: object, over: object = {}): ServerStateMessage {
  return { character: { boundRoomId: 'inn', ...character }, currentMapId: 'm1', party: { col: 0, row: 0 }, unlocked: [], ...over } as unknown as ServerStateMessage;
}

describe('recallRow', () => {
  it('calls an inn by its name', () => {
    const inn = { getTileByGuid: () => ({ ...TOWN, inn: { open: true, name: 'The Lantern' } }) } as unknown as WorldCache;
    expect(recallRow(state({}), inn, true, NOW)!.roomName).toBe('The Lantern');
  });

  it.each([
    ['ready', state({}), true, true, /once every 30 minutes/],
    ['after the wait', state({ recallReadyAt: NOW }), true, true, /Free/],
    ['during the wait', state({ recallReadyAt: NOW + 61_000 }), true, false, /in 2 min/],
    ['with a clock that is far off', state({ recallReadyAt: NOW + 86_400_000 }), true, false, /in 30 min/],
    ['in a dungeon', state({}, { dungeon: {} }), true, false, /dungeon/],
    ['for a plain member', state({}), false, false, /owner or a leader/],
    ['in the town itself', state({}, { party: { col: 2, row: 2 } }), true, false, /is here/],
  ])('%s', (_what, s, canMove, ready, detail) => {
    expect(recallRow(s, rooms, canMove, NOW)).toEqual({ roomName: TOWN.name, ready, detail: expect.stringMatching(detail) });
  });

  it('is not there without a town', () => {
    expect(recallRow(state({ boundRoomId: undefined }), rooms, true, NOW)).toBeNull();
    expect(recallRow(null, rooms, true, NOW)).toBeNull();
  });
});

describe('the Maps sheet', () => {
  it('offers the way back to town, once', () => {
    const onRecall = vi.fn();
    const onPick = vi.fn();
    const client = { lastState: state({}), subscribe: () => () => {} } as unknown as GameClient;
    const list = new MapList(client, rooms, () => 'm1', onPick, { canMove: () => true, onRecall });
    list.open();
    const button = document.querySelector<HTMLButtonElement>('.map-list-recall')!;
    expect(button.textContent).toContain('Return to Lantern <Inn>');
    button.click();
    expect(onRecall).toHaveBeenCalledOnce();
    expect(onPick).not.toHaveBeenCalled();
    expect(list.isOpen).toBe(false);
  });
});
