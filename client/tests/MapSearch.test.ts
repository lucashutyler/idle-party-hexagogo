import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { MapSearch } from '../src/ui/MapSearch';
import { dismissTop } from '../src/ui/ModalStack';

const ROOMS = [
  { id: 'a', mapId: 'vale', col: 1, row: 0, type: 'plains', zone: 'z', zoneName: 'Vale', name: 'Mill <b>' },
  { id: 'b', mapId: 'vale', col: 2, row: 0, type: 'plains', zone: 'z', zoneName: 'Vale', name: 'Mill Pond' },
];

function mount() {
  let push: (state: ServerStateMessage) => void = () => {};
  const client = {
    lastState: { unlocked: ['a'], currentMapId: 'vale', party: { col: 0, row: 0 } } as unknown as ServerStateMessage,
    subscribe: (listener: typeof push) => { push = listener; return () => {}; },
  };
  const cache = {
    getTileByGuid: (id: string) => ROOMS.find(r => r.id === id),
    getMaps: () => [], getNpc: () => undefined, getShop: () => undefined, getDungeon: () => undefined,
    getTileTypeDef: () => undefined, isWalkableRoom: () => true,
  };
  const onPick = vi.fn();
  const search = new MapSearch(client as unknown as GameClient, cache as unknown as WorldCache, onPick);
  search.open();
  const input = document.querySelector<HTMLInputElement>('.map-search-input')!;
  return {
    onPick, input, search,
    type: (text: string) => { input.value = text; input.dispatchEvent(new Event('input')); },
    find: (...unlocked: string[]) => { client.lastState = { ...client.lastState, unlocked }; push(client.lastState); },
  };
}

const items = () => [...document.querySelectorAll<HTMLElement>('.map-search-item')];

describe('MapSearch', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('lists matches as text, picks one and closes', () => {
    const m = mount();
    expect(document.activeElement).toBe(m.input);
    m.type('mill');
    expect(items().map(i => i.querySelector('.map-list-name')!.textContent)).toEqual(['Mill <b>']);
    items()[0].click();
    expect(m.onPick).toHaveBeenCalledWith('a');
    expect(document.querySelector('.map-search-modal')).toBeNull();
  });

  it('adds a room found while it is open, keeping the text field', () => {
    const m = mount();
    m.type('mill');
    m.find('a', 'b');
    expect(items()).toHaveLength(2);
    expect(document.querySelector('.map-search-input')).toBe(m.input);
  });

  it('takes the first match on Enter, says when there is none, and closes on Back', () => {
    const m = mount();
    m.type('pond');
    expect(document.querySelector('.map-search-results')!.textContent).toBe('No room you have found matches.');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    m.input.dispatchEvent(enter);
    expect(enter.defaultPrevented, 'the opener, focused again, is not pressed').toBe(true);
    expect(m.onPick).not.toHaveBeenCalled();
    dismissTop();
    expect(document.querySelector('.map-search-modal')).toBeNull();
  });
});
