import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HarvestNode, ServerStateMessage, TileTypeDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { mountHarvestNode } from '../src/admin/components/HarvestNode';
import type { HarvestNodeResult } from '../src/admin/components/HarvestNode';
import { TileTypesTab } from '../src/admin/tabs/TileTypesTab';
import { ROOM_ICONS, actionLabel, actionShortLabel, getRoomActions } from '../src/ui/RoomActions';
import type { RoomAction, RoomActionLookups, RoomContents } from '../src/ui/RoomActions';
import { RoomStatusPanel } from '../src/ui/RoomStatusPanel';
import { RoomView } from '../src/ui/RoomView';
import type { TileClickInfo } from '../src/ui/ThreeWorldMap';
import { accessibleName } from './accessibleNames';

const NOW = Date.parse('2027-01-01T00:00:00Z');
const MINUTE = 60_000;
const VEIN: HarvestNode = { name: 'Iron vein', icon: '⛏️', verb: 'Mine', waitMinutes: 60, minLevel: 5, loot: [{ itemId: 'ore', chance: 1, minQty: 1, maxQty: 2 }] };
const REEDS: HarvestNode = { name: 'Reeds', waitMinutes: 30, loot: [{ itemId: 'reed', chance: 0.5, minQty: 1, maxQty: 1, classRestriction: ['Mage'] }] };

const lookups: RoomActionLookups = {
  getNpc: () => undefined, getShop: () => undefined, getDungeon: () => undefined, getTileByGuid: () => undefined, getMaps: () => [],
  getTileTypeDef: id => (id === 'mine' ? { harvest: VEIN } : undefined),
};
const live = (harvest: ServerStateMessage['harvest']): RoomAction[] => getRoomActions({ type: 'mine' }, { ...lookups, getHarvest: () => harvest });

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('harvest among a room\'s actions', () => {
  it.each<[string, RoomContents, Partial<RoomAction>[]]>([
    ['its type\'s', { type: 'mine' }, [{ name: 'Iron vein', icon: '⛏️', detail: 'Needs level 5', fromType: true }]],
    ['its own', { type: 'mine', harvest: REEDS }, [{ name: 'Reeds', icon: ROOM_ICONS.harvest, verb: 'Harvest' }]],
    ['none when the room says so', { type: 'mine', harvest: 'none' }, []],
    ['none without a node', { type: 'plains' }, []],
  ])('a found room shows %s node', (_name, room, expected) => {
    const actions = getRoomActions(room, lookups);
    expect(actions).toHaveLength(expected.length);
    expected.forEach((action, i) => expect(actions[i]).toMatchObject({ kind: 'harvest', ...action }));
    if (room.harvest) expect(actions[0]?.fromType).toBeUndefined();
  });

  it('comes before the exits', () => {
    const room: RoomContents = { type: 'mine', waypoint: { cost: 0 }, transitions: [{ mapId: 'm', tileId: 't' }] };
    expect(getRoomActions(room, lookups).map(({ kind }) => kind)).toEqual(['waypoint', 'harvest', 'travel']);
  });

  it('in the party\'s room is what the server says', () => {
    expect(live(undefined)).toEqual([]);
    const [ready] = live({ name: 'Iron vein', verb: 'Mine' });
    expect([actionLabel(ready), actionShortLabel(ready), ready.blocked]).toEqual(['Mine Iron vein', 'Mine', undefined]);
    expect(live({ name: 'Iron vein', verb: 'Mine', readyAt: NOW - 1 })[0].blocked).toBeUndefined();
    expect(live({ name: 'Iron vein', verb: 'Mine', lockedLevel: 5 })[0].blocked).toBe('Needs level 5');
  });

  it.each([
    [1, 'Ready in 1 min', '1m'],
    [42 * MINUTE, 'Ready in 42 min', '42m'],
    [90 * MINUTE, 'Ready in 1 h 30 min', '2h'],
    [7 * 24 * 60 * MINUTE, 'Ready in 7 days', '7d'],
  ])('says how long %i ms is', (wait, blocked, waitBadge) => {
    expect(live({ name: 'Iron vein', verb: 'Mine', readyAt: NOW + wait })[0]).toMatchObject({ blocked, detail: blocked, waitBadge });
  });
});

it('the status chip shows the wait and still answers a tap', () => {
  const onAction = vi.fn();
  const panel = new RoomStatusPanel(document.body, onAction, () => {});
  const [action] = live({ name: 'Iron vein', verb: 'Mine', readyAt: NOW + 42 * MINUTE });
  panel.update({ zoneName: 'Z', roomName: 'R', actions: [action], othersHere: 0 });
  const chip = document.querySelector<HTMLElement>('.room-status-chip')!;
  expect(accessibleName(chip)).toBe('Mine Iron vein · Ready in 42 min');
  expect(chip.classList.contains('room-status-chip-waiting')).toBe(true);
  expect(chip.querySelector('.room-status-chip-badge')!.textContent).toBe('42m');
  chip.click();
  expect(onAction).toHaveBeenCalledWith(action);
});

describe('the harvest button in the room card', () => {
  const info = { mapId: 'm', tileId: 'r', col: 0, row: 0, tileType: '', zoneName: 'Z', roomName: 'R', zoneId: 'z', isTraversable: true, isUnlocked: true, isSameZone: true, isCurrentTile: true, playersHere: [], partyMemberUsernames: [] } as TileClickInfo;
  const button = (): HTMLElement => document.querySelector('.room-view-action-harvest')!;

  it('can\'t be used while it waits, and opens up when the wait ends', () => {
    const onAction = vi.fn();
    const view = new RoomView(document.body, () => {}, undefined, onAction);
    view.roomId = 'r';
    view.actions = live({ name: 'Iron <vein>', verb: 'Mine', readyAt: NOW + 2 * MINUTE });
    view.show(info);
    expect(button().textContent).toContain('Mine Iron <vein>Ready in 2 min');
    expect(button().getAttribute('aria-disabled')).toBe('true');
    button().click();
    expect(onAction).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>('.room-view-overlay')!.style.display).toBe('flex');

    const [ready] = live({ name: 'Iron <vein>', verb: 'Mine' });
    view.updateHarvest('elsewhere', ready);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    view.updateHarvest('r', ready);
    expect(button().hasAttribute('aria-disabled')).toBe(false);
    button().click();
    expect(onAction).toHaveBeenCalledWith(ready);
  });
});

describe('the World Manager\'s harvest form', () => {
  const ITEMS = [{ id: 'reed', name: 'Reed' }, { id: 'ore', name: 'Ore' }];

  /** happy-dom picks the wrong option of a select parsed inside other elements. */
  const fixSelects = (root: ParentNode): void => {
    for (const option of root.querySelectorAll<HTMLOptionElement>('select option[selected]')) option.closest('select')!.value = option.value;
  };
  const set = (input: HTMLInputElement | HTMLSelectElement, value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  function mount(harvest?: HarvestNode, readOnly = false) {
    const host = document.body.appendChild(document.createElement('div'));
    const seen: HarvestNodeResult[] = [];
    const editor = mountHarvestNode(host, { harvest, items: ITEMS, readOnly, onChange: result => seen.push(result) });
    fixSelects(host);
    return { host, seen, editor };
  }

  it.each([VEIN, REEDS, { ...VEIN, loot: [{ itemId: 'gone', chance: 1, minQty: 1, maxQty: 1 }] }])('gives back what it was given', (node) => {
    expect(mount(node).editor.read()).toEqual({ harvest: node, problems: [] });
  });

  it('holds a node back until it is complete, and says what is missing', () => {
    const { host, seen } = mount();
    expect(host.querySelector('.hn-problems')!.textContent).toContain('Can\'t be saved yet');
    set(host.querySelector('.hn-name')!, 'Reeds');
    expect(seen.at(-1)!.harvest).toBeUndefined();
    host.querySelector<HTMLElement>('.hn-add')!.click();
    expect(host.querySelector('.hn-problems')!.textContent).toContain('needs an itemId');
    set(host.querySelector('.hn-item')!, 'reed');
    expect(seen.at(-1)).toEqual({ harvest: { name: 'Reeds', waitMinutes: 60, loot: [{ itemId: 'reed', chance: 1, minQty: 1, maxQty: 1 }] }, problems: [] });
    expect(host.querySelector('.hn-problems')!.textContent).toBe('');
    host.querySelector<HTMLElement>('.hn-remove')!.click();
    expect(seen.at(-1)!.harvest).toBeUndefined();
  });

  it('has no buttons when read only', () => {
    expect(mount(VEIN, true).host.querySelectorAll('button')).toHaveLength(0);
  });

  it.each([['keeps', true], ['takes away', false]])('the tile type form %s the node', async (_name, keep) => {
    const mine: TileTypeDefinition = { id: 'mine', name: 'Mine', icon: 'm', color: '#888888', traversable: true, harvest: VEIN };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ tileTypes: { mine } })));
    vi.stubGlobal('fetch', fetchMock);
    const content = { tileTypes: { mine }, items: Object.fromEntries(ITEMS.map(item => [item.id, item])), monsters: {}, quests: {} };
    const ctx = {
      getDisplayContent: () => content, isReadOnly: () => false, versionQueryParam: () => '', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
    } as unknown as AdminContext;
    new TileTypesTab().openEntry('mine', ctx);
    fixSelects(document);
    const on = document.querySelector<HTMLInputElement>('#ttf-harvest-on')!;
    if (!keep) {
      on.checked = false;
      on.dispatchEvent(new Event('change'));
      expect(document.querySelector<HTMLElement>('#ttf-harvest')!.hidden).toBe(true);
    }
    document.querySelector<HTMLElement>('#ttf-save')!.click();
    const saved = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(String(saved[1]!.body)).harvest).toEqual(keep ? VEIN : undefined);
  });
});
