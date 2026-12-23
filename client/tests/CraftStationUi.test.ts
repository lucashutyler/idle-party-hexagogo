import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientCommission, RecipeDefinition, ServerStateMessage, TileTypeDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { closeAllModals } from '../src/admin/components/Modal';
import { RecipesTab } from '../src/admin/tabs/RecipesTab';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { CraftingScreen } from '../src/screens/CraftingScreen';
import { stationNote } from '../src/ui/craftStation';
import { unnamedControls } from './accessibleNames';

const TYPES: Record<string, TileTypeDefinition> = {
  forge: { id: 'forge', name: 'Forge <1>', icon: '🔥', color: '#aa3300', traversable: true },
  lab: { id: 'lab', name: 'Alchemy Lab', icon: '', color: '#00aa33', traversable: true },
  lake: { id: 'lake', name: 'Lake', icon: '💧', color: '#0033aa', traversable: false },
  plains: { id: 'plains', name: 'Plains', icon: '', color: '#aaaa00', traversable: true },
};
const LOOSE: RecipeDefinition = { id: 'loose', name: 'Loose Bar', durationSeconds: 10, ingredients: [{ itemId: 'ore', quantity: 1 }], result: { itemId: 'bar', quantity: 1 } };
const BAR: RecipeDefinition = { ...LOOSE, id: 'bar', name: 'Bar', stationTypeIds: ['forge', 'lab'] };
const HONE: RecipeDefinition = { id: 'hone', name: 'Hone', durationSeconds: 10, ingredients: [], enhance: { action: 'upgrade', toLevel: 1 }, stationTypeIds: ['forge'] };
const SWORD = { id: 'sword', name: 'Sword', rarity: 'common', equipSlot: 'mainhand', bonusAttackMax: 5 };

afterEach(() => {
  closeAllModals();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

interface Scene { here?: string; dungeon?: boolean; ore?: number; recipes?: RecipeDefinition[]; crafters?: object[]; commissions?: Partial<ClientCommission>[] }

function open(scene: Scene) {
  document.body.innerHTML = '<div id="craft"></div>';
  let listener = () => {};
  const stateOf = ({ dungeon, ore = 3, recipes = [BAR, LOOSE], commissions = [], crafters = [] }: Scene) => ({
    username: 'ann', currentMapId: 'm', party: { col: 0, row: 0 }, dungeon: dungeon ? {} : undefined,
    crafting: { queue: { activeStartedAtMs: null, jobs: [] }, activeProgress: null, skillName: 'Smithing', skillLevel: 1, skillXp: 0, skillXpForNext: 100 },
    craftingCatalog: { recipes, itemDefs: { ore: { id: 'ore', name: 'Ore', rarity: 'common' }, bar: { id: 'bar', name: 'Bar', rarity: 'common' }, sword: SWORD } },
    character: { inventory: { ore, sword: 1 }, equipment: {}, className: 'Knight', level: 5 }, itemDefinitions: { sword: SWORD },
    social: { commissions, commissionCrafters: crafters }, unlocked: ['hall'],
  }) as unknown as ServerStateMessage;
  let now = scene;
  const client = {
    get lastState() { return stateOf(now); },
    subscribe: (l: () => void) => { listener = l; return () => {}; }, sendCraftQueue: vi.fn(), sendCommissionRespond: vi.fn(), sendCommissionRequest: vi.fn(),
  };
  const world = { getTileOn: () => ({ type: now.here ?? 'plains' }), getTileTypeDef: (id: string) => TYPES[id], getTileByGuid: (id: string) => (id === 'hall' ? { id, mapId: 'm', col: 4, row: 4, type: 'forge', zoneName: 'Vale', name: 'Ember Hall' } : undefined), getMaps: () => [], isWalkableRoom: () => true } as unknown as WorldCache;
  const screen = new CraftingScreen('craft', client as unknown as GameClient, world);
  screen.onActivate();
  const card = (id: string) => document.querySelector(`.craft-queue-btn[data-recipe-id="${id}"]`)!.closest<HTMLElement>('.craft-recipe-card')!;
  return {
    screen, client, card,
    move: (next: Scene) => { now = { ...now, ...next }; listener(); },
    station: (root: ParentNode) => root.querySelector('.craft-station')?.textContent,
    reason: (root: ParentNode) => root.querySelector('.craft-recipe-reason')?.textContent,
    button: (root: ParentNode) => root.querySelector<HTMLButtonElement>('.craft-queue-btn')!,
    order: () => [...document.querySelectorAll('.craft-recipe-name')].map(el => el.textContent),
  };
}

describe('Craft screen', () => {
  it('names the rooms, says when the player is there, and turns the button on only then', () => {
    const t = open({});
    expect(t.station(t.card('bar'))).toBe('Start it in: 🔥 Forge <1> or Alchemy Lab');
    expect(t.reason(t.card('bar'))).toBe("Go there to start this. You can leave once it's queued.");
    expect(t.button(t.card('bar')).disabled).toBe(true);
    expect(t.station(t.card('loose'))).toBeUndefined();
    expect(t.button(t.card('loose')).disabled).toBe(false);
    const before = t.order();

    t.move({ here: 'lab' });
    expect(t.station(t.card('bar'))).toBe('Start it in: 🔥 Forge <1> or Alchemy Lab. You are there now.');
    expect(t.reason(t.card('bar'))).toBeUndefined();
    t.button(t.card('bar')).click();
    expect(t.client.sendCraftQueue).toHaveBeenCalledWith('bar');
    expect(t.order()).toEqual(before);
    expect(unnamedControls(document.body)).toEqual([]);
  });

  it('counts a dungeon as nowhere, whatever room it was entered from', () => {
    const t = open({ here: 'forge', dungeon: true });
    expect(t.button(t.card('bar')).disabled).toBe(true);
    expect(t.reason(t.card('bar'))).toBe("Leave the dungeon and go there to start this. You can leave once it's queued.");
  });

  it('still names missing materials, and copes with a type the game doesn\'t know', () => {
    const t = open({ ore: 0, recipes: [{ ...BAR, stationTypeIds: ['gone'] }] });
    expect(t.reason(t.card('bar'))).toBe('Missing materials');
    expect(t.station(t.card('bar'))).toBe('Start it in: a certain kind of room');
  });

  it('holds back work on an item too, and lets it start there', () => {
    const t = open({ recipes: [HONE] });
    expect(t.button(t.card('hone')).disabled).toBe(true);
    t.move({ here: 'forge' });
    t.button(t.card('hone')).click();
    document.querySelector<HTMLButtonElement>('.enhance-confirm')!.click();
    expect(t.client.sendCraftQueue).toHaveBeenCalledWith('hone', { targetKey: 'sword' });
  });

  it('tells a crafter where to go before accepting, and the owner what they wait for', () => {
    const request = { id: 'c1', recipeId: 'hone', recipeName: 'Hone', targetKey: 'sword', tipGold: 0, successChance: 1, accepted: false, expiresAt: Date.now() + 1000 };
    const t = open({ recipes: [HONE], commissions: [{ ...request, owner: 'bo', crafter: 'ann' }, { ...request, id: 'c2', owner: 'ann', crafter: 'cy' }] });
    t.screen.setSubTab('commissions');
    t.move({});
    const accept = () => document.querySelector<HTMLButtonElement>('[data-answer="accept"]')!;
    expect(accept().disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-answer="decline"]')!.disabled).toBe(false);
    expect([...document.querySelectorAll('.craft-station')].map(el => el.textContent)).toEqual(['Start it in: 🔥 Forge <1>', 'cy has to start it in: 🔥 Forge <1>']);
    t.move({ here: 'forge' });
    accept().click();
    expect(t.client.sendCommissionRespond).toHaveBeenCalledWith('c1', true);
  });

  it('says where the crafter has to be before anything is sent to them', () => {
    const cy = { username: 'cy', className: 'Knight', level: 5, craftLevel: 1 };
    const t = open({ recipes: [HONE], crafters: [cy] });
    document.querySelector<HTMLButtonElement>('.craft-ask-btn')!.click();
    expect(t.station(document.querySelector('.enhance-picker')!)).toBe('To accept, cy has to be in: 🔥 Forge <1>');
    document.querySelector<HTMLButtonElement>('.enhance-confirm')!.click();
    expect(t.client.sendCommissionRequest).toHaveBeenCalledWith('cy', 'hone', { targetKey: 'sword' }, 0);
    const anywhere = open({ recipes: [{ ...HONE, stationTypeIds: undefined }], crafters: [cy] });
    document.querySelector<HTMLButtonElement>('.craft-ask-btn')!.click();
    expect(anywhere.station(document.querySelector('.enhance-picker')!)).toBeUndefined();
  });

  it('finds a room of that kind on the map from the recipe, whatever the room is called', async () => {
    const t = open({});
    const showRoom = vi.fn();
    t.screen.setShowRoom(showRoom);
    t.move({ ore: 2 });
    expect(t.station(t.card('bar'))).toBe('Start it in: 🔥 Forge <1> or Alchemy Lab');
    t.card('bar').querySelector<HTMLButtonElement>('.craft-station-find')!.click();
    await vi.waitFor(() => expect(document.querySelector('.map-search-item')).toBeTruthy(), 20_000);
    expect(document.querySelector<HTMLInputElement>('.map-search-input')!.value).toBe('Forge <1>');
    expect(document.querySelector('.map-search-item')!.textContent).toBe('Ember HallValeForge <1>');
    document.querySelector<HTMLElement>('.map-search-item')!.click();
    expect(showRoom).toHaveBeenCalledWith('hall');
    expect(t.client.sendCraftQueue).not.toHaveBeenCalled();
  }, 30_000);
});

describe('stationNote', () => {
  it('speaks only of kinds of room a recipe the player sees starts in', () => {
    const state = { craftingCatalog: { recipes: [BAR], commissionRecipes: [HONE], itemDefs: {} } } as never;
    const world = { getTileTypeDef: (id: string) => TYPES[id] };
    expect(stationNote('forge', state, world)).toBe('🔥 Forge <1>: some recipes start here');
    expect(stationNote('lab', state, world)).toBe('Alchemy Lab: some recipes start here');
    for (const typeId of ['plains', undefined]) expect(stationNote(typeId, state, world)).toBeNull();
    expect(stationNote('forge', null, world)).toBeNull();
  });
});

describe('World Manager recipes', () => {
  function openForm(recipe: RecipeDefinition) {
    const sent: RecipeDefinition[] = [];
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ recipes: {} }) };
    }));
    const ctx = {
      getDisplayContent: () => ({ recipes: { [recipe.id]: recipe }, items: { ore: { id: 'ore', name: 'Ore' }, bar: { id: 'bar', name: 'Bar' } }, tileTypes: TYPES }),
      isReadOnly: () => false, versionQueryParam: () => '', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
    } as unknown as AdminContext;
    const page = document.body.appendChild(document.createElement('div'));
    const tab = new RecipesTab();
    tab.render(page, ctx);
    tab.openEntry(recipe.id, ctx);
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.rcf-station')];
    const save = async () => { document.querySelector<HTMLButtonElement>('#rcf-save')!.click(); await Promise.resolve(); };
    return { page, sent, boxes, save };
  }

  it('lists the rooms in the table and offers every type that can be walked into', () => {
    const { page, boxes } = openForm(BAR);
    expect(page.querySelector('tbody')!.textContent).toContain('Forge <1>, Alchemy Lab');
    expect(boxes().map(b => [b.value, b.checked])).toEqual([['lab', true], ['forge', true], ['plains', false]]);
  });

  it('saves what is ticked, and leaves the field out when nothing is', async () => {
    const { sent, boxes, save } = openForm(BAR);
    boxes().find(b => b.value === 'lab')!.checked = false;
    await save();
    expect(sent[0].stationTypeIds).toEqual(['forge']);
    closeAllModals();
    const second = openForm(LOOSE);
    await second.save();
    expect(second.sent[0]).not.toHaveProperty('stationTypeIds');
  });

  it('keeps showing a chosen type that is gone or blocked, so it can be taken off', () => {
    const { boxes } = openForm({ ...BAR, stationTypeIds: ['lake', 'gone'] });
    expect(boxes().filter(b => b.checked).map(b => b.parentElement!.textContent!.trim())).toEqual(["💧 Lake (can't be walked into)", 'gone (missing)']);
  });
});
