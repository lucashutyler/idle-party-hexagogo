import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { WaypointList, waypointEntries } from '../src/ui/WaypointList';

const ROOMS = [
  { id: 'near', mapId: 'vale', name: 'Vale Stone', zoneName: 'Vale' },
  { id: 'far', mapId: 'grotto', name: 'Deep <i>Stone', zoneName: 'Grotto' },
  { id: 'high', mapId: 'vale', name: 'High Stone', zoneName: 'Vale' },
];
const lookups = {
  getTileByGuid: (id: string) => ROOMS.find(r => r.id === id) as never,
  getMaps: () => [{ id: 'grotto', name: 'The Grotto' }, { id: 'vale', name: 'Vale' }] as never,
};
const stateWith = (waypoints: ServerStateMessage['waypoints'], gold = 40): ServerStateMessage =>
  ({ currentMapId: 'vale', character: { gold }, waypoints }) as unknown as ServerStateMessage;

describe('waypointEntries', () => {
  it('puts the party\'s map first and says why a trip is off', () => {
    const entries = waypointEntries(stateWith([
      { roomId: 'far', cost: 50 },
      { roomId: 'near', cost: 40 },
      { roomId: 'high', cost: 0, waitingOn: ['bo', 'cy'] },
      { roomId: 'deleted', cost: 0 },
    ]), lookups);
    expect(entries.map(e => [e.roomId, e.blocked])).toEqual([
      ['high', "bo, cy haven't visited it yet"],
      ['near', null],
      ['far', 'You need 10 more gold'],
    ]);
    expect(entries[2].place).toBe('Grotto · The Grotto');
  });

  it('names a locked room\'s gate', () => {
    expect(waypointEntries(stateWith([{ roomId: 'near', cost: 0, locked: true }]), lookups)[0].blocked).toMatch(/requirements/);
  });
});

describe('WaypointList', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  function mount(state: ServerStateMessage, canMove = true) {
    let push: (s: ServerStateMessage) => void = () => {};
    const client = { lastState: state, subscribe: (l: typeof push) => { push = l; return () => {}; } };
    const onPick = vi.fn();
    new WaypointList(client as unknown as GameClient, lookups as unknown as WorldCache, () => canMove, onPick).open();
    return { onPick, push: (next: ServerStateMessage) => { client.lastState = next; push(next); } };
  }
  const items = () => [...document.querySelectorAll<HTMLElement>('.waypoint-item')];

  it('picks an open one and ignores a blocked one', () => {
    const { onPick } = mount(stateWith([{ roomId: 'near', cost: 0 }, { roomId: 'far', cost: 50 }]));
    expect(items().map(i => i.querySelector('.map-list-tag')!.textContent)).toEqual(['Free', '50 gold']);
    expect(items()[1].querySelector('.map-list-name')!.textContent).toBe('Deep <i>Stone');
    items()[1].click();
    expect(onPick).not.toHaveBeenCalled();
    items()[0].click();
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ roomId: 'near' }));
    expect(items()).toHaveLength(0);
  });

  it('shows a plain member the list but sends nothing', () => {
    const { onPick } = mount(stateWith([{ roomId: 'near', cost: 0 }]), false);
    expect(document.querySelector('.map-search-note')!.textContent).toMatch(/owner or a leader/);
    items()[0].click();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('explains an empty list, and closes once the party leaves', () => {
    const { push } = mount(stateWith([]));
    expect(document.querySelector('.map-list-body')!.textContent).toMatch(/haven't visited another waypoint/);
    push(stateWith(undefined));
    expect(document.querySelector('.map-list-body')).toBeNull();
  });
});
