import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemDefinition, RecipeDefinition, ServerStateMessage, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { CharItemsScreen } from '../src/screens/CharItemsScreen';
import { CraftingScreen } from '../src/screens/CraftingScreen';
import { itemWarning } from '../src/ui/bulkSale';
import { renderItemCell } from '../src/ui/ItemIcon';
import { renderItemPopupContent } from '../src/ui/ItemPopup';
import { createItemNamer, runeDestination } from '../src/ui/runes';

const ROOMS = [
  { id: 'square', mapId: 'm', col: 0, row: 0, type: 'plains', zone: 'z', zoneName: 'Vale', name: 'Square' },
  { id: 'mill', mapId: 'm', col: 1, row: 0, type: 'plains', zone: 'z', zoneName: 'Vale', name: 'Old Mill <b>', entryRequirements: { minLevel: 50 } },
  { id: 'cave', mapId: 'm', col: 2, row: 0, type: 'plains', zone: 'z', zoneName: 'Vale', name: 'Hidden Cave' },
] as WorldTileDefinition[];
const RUNE: ItemDefinition = { id: 'rune', name: 'Teleport Rune', rarity: 'common', value: 5, rune: true };
const ORE: ItemDefinition = { id: 'ore', name: 'Ore', rarity: 'common' };
const CARVE: RecipeDefinition = { id: 'carve', name: 'Carve', durationSeconds: 10, ingredients: [{ itemId: 'ore', quantity: 1 }], result: { itemId: 'rune', quantity: 1 } };
const FOUND = ['square', 'mill'];

const runeTo = (roomId: string): ItemDefinition => ({ ...RUNE, id: `rune~t${roomId}`, variant: { baseId: 'rune', upgrade: 0, sockets: [], enchantId: null, destinationTileId: roomId } });
const world = {
  getTileByGuid: (id: string) => ROOMS.find(r => r.id === id), contentGeneration: 1, isWalkableRoom: () => true, getTileOn: () => ROOMS[0],
  getMaps: () => [], getNpc: () => undefined, getShop: () => undefined, getDungeon: () => undefined, getTileTypeDef: () => undefined,
  getEmotes: () => [], getSkillContent: () => ({ skills: {} }), getSlotSchedule: () => [], getSkill: () => null, roomsFoundByMap: () => new Map(),
} as unknown as WorldCache;
const namer = createItemNamer(world);
const q = (selector: string) => document.querySelector<HTMLElement>(selector);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('naming a rune for the player who reads it', () => {
  const defs = { ore: ORE, a: runeTo('mill'), b: runeTo('cave'), c: runeTo('gone') };

  it('names a found room, and says only that much of the others', () => {
    const shown = namer(defs, FOUND);
    expect([shown.a.name, shown.b.name, shown.c.name]).toEqual(['Teleport Rune: Old Mill <b>', "Teleport Rune: a room you haven't found", 'Teleport Rune: a room that is gone']);
    expect(shown.ore).toBe(ORE);
    expect(defs.a.name).toBe('Teleport Rune');
  });

  it('names the room once it is found, and leaves everything alone when nothing changed', () => {
    const first = namer(defs, FOUND);
    expect(namer(first, FOUND)).toBe(first);
    expect(namer(first, [...FOUND, 'cave']).b.name).toBe('Teleport Rune: Hidden Cave');
    const plain = { ore: ORE };
    expect(namer(plain, [])).toBe(plain);
  });

  it('shows the room in the bag and in the popup, as text', () => {
    const { a, b } = namer(defs, FOUND);
    document.body.innerHTML = renderItemCell(a.id, a) + renderItemPopupContent(a);
    expect(q('.item-cell-name')!.textContent).toBe('To Old Mill <b>');
    expect(q('.item-popup-leads')!.textContent).toBe('Leads toOld Mill <b>');
    expect(document.body.textContent).toContain('found the room and be allowed in');
    expect(runeDestination(b)).toBe("a room you haven't found");
    expect(renderItemPopupContent(RUNE)).not.toContain('Leads to');
  });

  it('isn\'t sold with a warning about being enhanced', () => {
    expect(itemWarning('x', runeTo('mill'), new Set(), new Set())).toBeNull();
  });
});

function stateOf(extra: object = {}): ServerStateMessage {
  const inventory = { ore: 2, 'rune~tmill': 1, 'rune~tcave': 1, 'rune~tgone': 1 };
  return {
    username: 'ann', currentMapId: 'm', party: { col: 0, row: 0 }, unlocked: FOUND, setDefinitions: {},
    crafting: { queue: { activeStartedAtMs: 0, jobs: [{ recipeId: 'carve', destinationTileId: 'mill' }, { recipeId: 'carve', destinationTileId: 'square' }] }, activeProgress: null, skillName: 'Smithing', skillLevel: 1, skillXp: 0, skillXpForNext: 100 },
    craftingCatalog: { recipes: [CARVE], itemDefs: { ore: ORE, rune: RUNE } },
    character: { inventory, equipment: {}, className: 'Knight', level: 5, xp: 0, xpForNextLevel: 10, gold: 0, baseDamage: 1, maxHp: 10, skillLoadout: { equippedSkills: [] }, xpRate: { startTime: 0, totalXp: 0 } },
    itemDefinitions: namer({ ore: ORE, 'rune~tmill': runeTo('mill'), 'rune~tcave': runeTo('cave'), 'rune~tgone': runeTo('gone') }, FOUND),
    social: { mailbox: [], proposedTrades: [] }, ...extra,
  } as unknown as ServerStateMessage;
}

function clientWith(state: ServerStateMessage) {
  const off = () => () => {};
  return {
    lastState: state, lastStateAt: 0, subscribe: off, onEquipBlocked: off, onLoadoutApplied: off, onServerError: off, onBestiary: off,
    requestBestiary: vi.fn(), sendCraftQueue: vi.fn(), sendCraftRune: vi.fn(), sendUsePortal: vi.fn(),
  };
}

describe('crafting a rune', () => {
  function open(extra: object = {}) {
    document.body.innerHTML = '<div id="craft"></div>';
    const client = clientWith(stateOf(extra));
    const screen = new CraftingScreen('craft', client as unknown as GameClient, world);
    screen.onActivate();
    return { client, screen };
  }
  const openPicker = async () => {
    const button = q('.craft-queue-btn')!;
    expect(button.textContent).toBe('Pick room');
    button.click();
    await vi.waitFor(() => expect(q('.map-search-modal')).toBeTruthy(), 20_000);
  };

  it('offers this room first, asks once more, then sends the room', async () => {
    const { client } = open();
    await openPicker();
    expect(q('.map-search-item')!.textContent).toBe('SquareThis roomVale');
    q('.map-search-item')!.click();
    expect(q('.confirm-title')!.textContent).toBe('Make Teleport Rune to Square?');
    q('.confirm-cancel')!.click();
    await Promise.resolve();
    expect(client.sendCraftRune).not.toHaveBeenCalled();

    await openPicker();
    const input = q('.map-search-input') as HTMLInputElement;
    for (const [text, count] of [['cave', 0], ['mill', 1]] as const) {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      expect(document.querySelectorAll('.map-search-item')).toHaveLength(count);
    }
    expect(q('.map-search-item')!.textContent).toContain('Locked to your party for now');
    q('.map-search-item')!.click();
    expect(q('.confirm-overlay')!.textContent).toContain('found the room and be allowed in');
    q('.confirm-ok')!.click();
    await vi.waitFor(() => expect(client.sendCraftRune).toHaveBeenCalledWith('carve', 'mill'));
    expect(client.sendCraftQueue).not.toHaveBeenCalled();
  }, 30_000);

  it('offers no room of its own in a dungeon, and closes with the screen', async () => {
    const { screen } = open({ dungeon: {} });
    await openPicker();
    expect(q('.map-search-item')).toBeNull();
    screen.onDeactivate();
    expect(q('.map-search-modal')).toBeNull();
  }, 30_000);

  it('names each queued rune\'s room on a row of its own', () => {
    open();
    expect([...document.querySelectorAll('.craft-queue-name')].map(el => el.textContent)).toEqual(['Carve to Old Mill <b>', 'Carve to Square']);
  });
});

describe('using a rune', () => {
  function use(itemId: string, extra: object = {}) {
    document.body.innerHTML = '<div id="hero"></div>';
    const client = clientWith(stateOf(extra));
    new CharItemsScreen('hero', client as unknown as GameClient, world).onActivate();
    q(`.items-inv-grid .item-square[data-item="${itemId}"]`)!.click();
    q('.popup-action-portal')!.click();
    return client;
  }

  it('names the room, asks, then goes', async () => {
    const client = use('rune~tmill');
    expect(q('.confirm-title')!.textContent).toBe('Use the rune to Old Mill <b>?');
    q('.confirm-ok')!.click();
    await vi.waitFor(() => expect(client.sendUsePortal).toHaveBeenCalledWith('rune~tmill'));
  });

  it.each([
    ['rune~tcave', {}, /find the room/],
    ['rune~tgone', {}, /is gone/],
    ['rune~tmill', { dungeon: {} }, /dungeon/],
    ['rune~tmill', { social: { mailbox: [], proposedTrades: [], party: { members: [{ username: 'ann', role: 'member' }] } } }, /leader can use a teleport rune/],
  ])('explains why %s can\'t be used', (itemId, extra, message) => {
    const client = use(itemId, extra);
    expect(q('.confirm-overlay')).toBeNull();
    expect(q('.item-popup')!.textContent).toMatch(message);
    expect(document.body.textContent).not.toContain('Hidden Cave');
    expect(client.sendUsePortal).not.toHaveBeenCalled();
  });
});
